import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer } from './helpers.js';

test('today stats counts leads from the database using IST boundaries', async () => {
  const { db, request, close } = await startTestServer({
    clock: () => new Date('2026-12-22T06:30:00.000Z')
  });

  try {
    const insertLead = db.prepare(`
      INSERT INTO leads (name, email, message, team, created_at)
      VALUES (?, ?, ?, ?, ?)
    `);

    // Just before today's IST window: should not be counted.
    insertLead.run(
      'Yesterday Lead',
      'yesterday@test.example',
      'Test message',
      'sales',
      '2026-12-21T18:29:59.999Z'
    );

    // Start of today's IST window: should be counted.
    insertLead.run(
      'Today Lead 1',
      'today1@test.example',
      'Test message',
      'sales',
      '2026-12-21T18:30:00.000Z'
    );

    // Inside today's IST window: should be counted.
    insertLead.run(
      'Today Lead 2',
      'today2@test.example',
      'Test message',
      'sales',
      '2026-12-22T10:00:00.000Z'
    );

    // Start of the next IST day: should not be counted.
    insertLead.run(
      'Tomorrow Lead',
      'tomorrow@test.example',
      'Test message',
      'sales',
      '2026-12-22T18:30:00.000Z'
    );

    const response = await request('/api/stats');

    assert.equal(response.status, 200);
    assert.equal(response.body.leadsToday, 2);
  } finally {
    await close();
  }
});

test('submitting an enquiry updates today stats', async () => {
  const { request, close } = await startTestServer();

  try {
    const submission = await request('/api/leads', {
      method: 'POST',
      body: {
        name: 'Counter Test',
        email: 'counter@test.example',
        message: 'Testing the dashboard counter'
      }
    });

    assert.equal(submission.status, 201);

    const stats = await request('/api/stats');

    assert.equal(stats.status, 200);
    assert.equal(stats.body.leadsToday, 1);
  } finally {
    await close();
  }
});