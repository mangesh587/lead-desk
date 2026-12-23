import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leadScope } from '../server/lib/access.js';

test('admin can access leads from all teams', () => {
  assert.deepEqual(
    leadScope({ id: 1, role: 'admin', team: 'sales' }),
    { where: '1 = 1', params: [] },
  );
});

test('sales manager can access only sales team leads', () => {
  assert.deepEqual(
    leadScope({ id: 2, role: 'manager', team: 'sales' }),
    { where: 'leads.team = ?', params: ['sales'] },
  );
});

test('accounts manager can access only accounts team leads', () => {
  assert.deepEqual(
    leadScope({ id: 3, role: 'manager', team: 'accounts' }),
    { where: 'leads.team = ?', params: ['accounts'] },
  );
});

test('member can access assigned and unassigned leads in their own team', () => {
  assert.deepEqual(
    leadScope({ id: 4, role: 'member', team: 'sales' }),
    {
      where: 'leads.team = ? AND (leads.owner_id = ? OR leads.owner_id IS NULL)',
      params: ['sales', 4],
    },
  );
});
