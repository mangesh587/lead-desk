import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer } from './helpers.js';

test('same email and same message cannot create duplicate leads', async () => {
  const t = await startTestServer();

  try {
    const first = await t.request('/api/leads', {
      method: 'POST',
      body: {
        name: 'Test Person',
        email: 'test@mail.example',
        message: 'I need more information',
        submission_id: 'submission-first',
      },
    });

    const second = await t.request('/api/leads', {
      method: 'POST',
      body: {
        name: 'Test Person',
        email: 'test@mail.example',
        message: 'I need more information',
        submission_id: 'submission-second',
      },
    });

    assert.equal(first.status, 201);
    assert.equal(second.status, 200);
    assert.equal(second.body.id, first.body.id);
    assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM leads').get().n, 1);
    assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM outbox').get().n, 1);
  } finally {
    await t.close();
  }
});

test('same email with a different message creates a new lead', async () => {
  const t = await startTestServer();

  try {
    const first = await t.request('/api/leads', {
      method: 'POST',
      body: {
        name: 'Test Person',
        email: 'test@mail.example',
        message: 'I need pricing information',
        submission_id: 'different-message-first',
      },
    });

    const second = await t.request('/api/leads', {
      method: 'POST',
      body: {
        name: 'Test Person',
        email: 'test@mail.example',
        message: 'I need product information',
        submission_id: 'different-message-second',
      },
    });

    assert.equal(first.status, 201);
    assert.equal(second.status, 201);
    assert.notEqual(second.body.id, first.body.id);
    assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM leads').get().n, 2);
    assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM outbox').get().n, 2);
  } finally {
    await t.close();
  }
});

test('different emails with the same message create separate leads', async () => {
  const t = await startTestServer();

  try {
    const first = await t.request('/api/leads', {
      method: 'POST',
      body: {
        name: 'Person One',
        email: 'one@mail.example',
        message: 'Please contact me',
        submission_id: 'different-email-first',
      },
    });

    const second = await t.request('/api/leads', {
      method: 'POST',
      body: {
        name: 'Person Two',
        email: 'two@mail.example',
        message: 'Please contact me',
        submission_id: 'different-email-second',
      },
    });

    assert.equal(first.status, 201);
    assert.equal(second.status, 201);
    assert.notEqual(second.body.id, first.body.id);
    assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM leads').get().n, 2);
    assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM outbox').get().n, 2);
  } finally {
    await t.close();
  }
});

test('same email and message with different casing and whitespace is a duplicate', async () => {
  const t = await startTestServer();

  try {
    const first = await t.request('/api/leads', {
      method: 'POST',
      body: {
        name: 'Test Person',
        email: 'test@mail.example',
        message: 'Please contact me',
        submission_id: 'normalized-first',
      },
    });

    const second = await t.request('/api/leads', {
      method: 'POST',
      body: {
        name: 'Test Person',
        email: ' TEST@MAIL.EXAMPLE ',
        message: '  PLEASE CONTACT ME  ',
        submission_id: 'normalized-second',
      },
    });

    assert.equal(first.status, 201);
    assert.equal(second.status, 200);
    assert.equal(second.body.id, first.body.id);
    assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM leads').get().n, 1);
    assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM outbox').get().n, 1);
  } finally {
    await t.close();
  }
});