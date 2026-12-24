
import express from 'express';
import { createMailer } from './lib/mailer.js';
import { leadScope } from './lib/access.js';
import { runDigest, istDayWindow } from './lib/digest.js';

const TEAMS = ['sales', 'accounts'];

export function createApp({
  db,
  mailer = createMailer(db),
  clock = () => new Date(),
} = {}) {
  const app = express();
  app.use(express.json());

  function currentUser(req) {
    const id = Number(req.get('x-user-id'));
    if (!id) return null;
    return db.prepare('SELECT * FROM users WHERE id = ?').get(id) ?? null;
  }

  function requireUser(req, res, next) {
    const user = currentUser(req);
    if (!user) return res.status(401).json({ error: 'Not signed in' });
    req.user = user;
    next();
  }

  app.get('/api/health', (req, res) => res.json({ ok: true }));

  app.get('/api/users', (req, res) => {
    res.json(
      db.prepare('SELECT id, name, role, team FROM users ORDER BY id').all(),
    );
  });

  // Leads created today, using the IST date boundary.
  app.get('/api/stats', (req, res) => {
    const { start, endExclusive } = istDayWindow(clock());

    const result = db.prepare(`
      SELECT COUNT(*) AS count
      FROM leads
      WHERE created_at >= ? AND created_at < ?
    `).get(start.toISOString(), endExclusive.toISOString());

    res.json({ leadsToday: result.count });
  });

  // Optimized lead list with owner and note counts.
  app.get('/api/leads', requireUser, (req, res) => {
    const scope = leadScope(req.user);

    const leads = db.prepare(`
      SELECT
        leads.*,
        users.name AS owner_name,
        COALESCE(note_counts.count, 0) AS notes_count
      FROM leads
      LEFT JOIN users ON users.id = leads.owner_id
      LEFT JOIN (
        SELECT lead_id, COUNT(*) AS count
        FROM notes
        GROUP BY lead_id
      ) AS note_counts ON note_counts.lead_id = leads.id
      WHERE ${scope.where}
      ORDER BY leads.created_at DESC
    `).all(...scope.params);

    res.json(leads);
  });

  app.get('/api/leads/:id', requireUser, (req, res) => {
    const lead = db.prepare(
      'SELECT * FROM leads WHERE id = ?',
    ).get(Number(req.params.id));

    if (!lead) {
      return res.status(404).json({ error: 'Lead not found' });
    }

    const notes = db.prepare(`
      SELECT
        notes.id,
        notes.content AS text,
        notes.created_at,
        users.name AS author
      FROM notes
      JOIN users ON users.id = notes.author_id
      WHERE notes.lead_id = ?
      ORDER BY notes.created_at
    `).all(lead.id);

    res.json({ ...lead, notes });
  });

  app.post('/api/leads/:id/notes', requireUser, (req, res) => {
    const text = req.body?.text?.trim();

    if (!text) {
      return res.status(400).json({ error: 'Note text is required' });
    }

    const lead = db.prepare(
      'SELECT id FROM leads WHERE id = ?',
    ).get(Number(req.params.id));

    if (!lead) {
      return res.status(404).json({ error: 'Lead not found' });
    }

    const result = db.prepare(`
      INSERT INTO notes (lead_id, author_id, body, content)
      VALUES (?, ?, ?, ?)
    `).run(lead.id, req.user.id, text, text);

    res.status(201).json({ id: Number(result.lastInsertRowid) });
  });

    // Public enquiry form with submission-ID and content-based duplicate protection.
  app.post('/api/leads', async (req, res) => {
    const { name, email, phone, message, team, submission_id } =
      req.body ?? {};

    if (!name?.trim() || !email?.includes('@') || !message?.trim()) {
      return res.status(400).json({
        error: 'Name, a valid email and a message are required',
      });
    }

    const leadTeam = TEAMS.includes(team) ? team : 'sales';
    const emailKey = email.trim().toLowerCase();
    const messageKey = message.trim().toLowerCase();

    let result = null;
    let duplicateId = null;

    db.exec('BEGIN IMMEDIATE');

    try {
      // First check whether this exact submission was already processed.
      if (submission_id) {
        const existingSubmission = db.prepare(
          'SELECT id FROM leads WHERE submission_id = ?',
        ).get(submission_id);

        if (existingSubmission) {
          duplicateId = Number(existingSubmission.id);
        }
      }

      // Also check email + message, even if the submission ID is new.
      if (!duplicateId) {
        const existingEnquiry = db.prepare(`
          SELECT lead_id
          FROM lead_enquiry_dedup
          WHERE email_key = ? AND message_key = ?
        `).get(emailKey, messageKey);

        if (existingEnquiry) {
          duplicateId = Number(existingEnquiry.lead_id);
        }
      }

      if (!duplicateId) {
        const inserted = db.prepare(`
          INSERT INTO leads (
            name, email, phone, message, team, submission_id
          )
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(
          name.trim(),
          email.trim(),
          phone ?? null,
          message.trim(),
          leadTeam,
          submission_id ?? null,
        );

        const id = Number(inserted.lastInsertRowid);

        db.prepare(`
          INSERT INTO lead_enquiry_dedup (
            email_key, message_key, lead_id
          )
          VALUES (?, ?, ?)
        `).run(emailKey, messageKey, id);

        result = { id };
      }

      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    if (duplicateId) {
      return res.status(200).json({ id: duplicateId });
    }

    await mailer.send({
      to: email.trim(),
      subject: 'Thanks for your enquiry',
      body: `Hi ${name.trim()}, thanks for getting in touch. Our ${leadTeam} team will reply shortly.`,
    });

    res.status(201).json({ id: result.id });
  });
  // Called by the scheduler every morning at 9:00 AM IST.
  app.post('/api/internal/digest', async (req, res) => {
    res.json(await runDigest(db, mailer, clock()));
  });

  return app;
}

