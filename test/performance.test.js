import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, migrate } from '../server/db.js';
import { createApp } from '../server/app.js';
import { createMailer } from '../server/lib/mailer.js';

test('lead list uses a fixed number of database queries for hundreds of leads', async () => {
  const db = openDb(':memory:');
  migrate(db);

  db.prepare(`
    INSERT INTO users (id, name, email, role, team)
    VALUES (1, 'Admin User', 'admin@test.example', 'admin', 'sales')
  `).run();

  const insertLead = db.prepare(`
    INSERT INTO leads (name, email, message, team, owner_id)
    VALUES (?, ?, ?, ?, ?)
  `);

  const leadIds = [];

  for (let i = 1; i <= 250; i++) {
    const result = insertLead.run(
      `Lead ${i}`,
      `lead${i}@test.example`,
      'Performance test lead',
      'sales',
      1
    );
    leadIds.push(Number(result.lastInsertRowid));
  }

  const insertNote = db.prepare(`
    INSERT INTO notes (lead_id, author_id, body, content)
    VALUES (?, ?, ?, ?)
  `);

  insertNote.run(leadIds[0], 1, 'First note', 'First note');
  insertNote.run(leadIds[0], 1, 'Second note', 'Second note');

  let prepareCount = 0;

  const trackedDb = new Proxy(db, {
    get(target, property) {
      if (property === 'prepare') {
        return (...args) => {
          prepareCount++;
          return target.prepare(...args);
        };
      }

      const value = Reflect.get(target, property, target);
      return typeof value === 'function' ? value.bind(target) : value;
    }
  });

  const app = createApp({
    db: trackedDb,
    mailer: createMailer(db, { delayMs: 0 })
  });

  const server = await new Promise((resolve) => {
    const instance = app.listen(0, () => resolve(instance));
  });

  try {
    prepareCount = 0;

    const response = await fetch(
      `http://127.0.0.1:${server.address().port}/api/leads`,
      { headers: { 'x-user-id': '1' } }
    );

    assert.equal(response.status, 200);

    const leads = await response.json();

    assert.equal(leads.length, 250);

    const firstLead = leads.find((lead) => lead.id === leadIds[0]);

    assert.equal(firstLead.owner_name, 'Admin User');
    assert.equal(firstLead.notes_count, 2);

    // One query identifies the user; one fetches the complete lead list.
    assert.equal(prepareCount, 2);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  }
});
