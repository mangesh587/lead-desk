import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, migrate } from '../server/db.js';

const migrationsDir = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'server',
  'migrations',
);

test('migration restores existing notes into the content column', () => {
  const tempDir = mkdtempSync(join(tmpdir(), 'lead-desk-migrations-'));
  const db = openDb(':memory:');

  try {
    // Start with the original database migrations.
    copyFileSync(join(migrationsDir, '001_init.sql'), join(tempDir, '001_init.sql'));
    copyFileSync(join(migrationsDir, '002_notes.sql'), join(tempDir, '002_notes.sql'));

    migrate(db, tempDir);

    // Create an existing user, lead, and note.
    db.prepare(`
      INSERT INTO users (id, name, email, role, team)
      VALUES (1, 'Test User', 'test@example.com', 'member', 'sales')
    `).run();

    db.prepare(`
      INSERT INTO leads (id, name, email, message, team)
      VALUES (1, 'Test Lead', 'lead@example.com', 'Test message', 'sales')
    `).run();

    const originalText = 'This is an existing note.';
    db.prepare(`
      INSERT INTO notes (lead_id, author_id, body)
      VALUES (1, 1, ?)
    `).run(originalText);

    // Apply migration 003, which introduces the content column.
    copyFileSync(join(migrationsDir, '003_notes_content.sql'), join(tempDir, '003_notes_content.sql'));
    migrate(db, tempDir);

    const oldNote = db.prepare(
      'SELECT body, content FROM notes WHERE id = 1',
    ).get();

    // Reproduce the original issue.
    assert.equal(oldNote.body, originalText);
    assert.equal(oldNote.content, null);

    // Apply the corrective migration.
    copyFileSync(join(migrationsDir, '005_backfill_notes_content.sql'), join(tempDir, '005_backfill_notes_content.sql'));
    migrate(db, tempDir);

    const restoredNote = db.prepare(
      'SELECT body, content FROM notes WHERE id = 1',
    ).get();

    assert.equal(restoredNote.content, originalText);
  } finally {
    db.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
});
