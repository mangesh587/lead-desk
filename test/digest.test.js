import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

test('digest window uses IST boundaries regardless of server timezone', () => {
  const code = `
    import { digestWindow } from './server/lib/digest.js';
    const result = digestWindow(new Date('2026-12-23T03:30:00Z'));
    console.log(JSON.stringify({
      date: result.ymd,
      start: result.start.toISOString(),
      end: result.end.toISOString()
    }));
  `;

  const result = spawnSync(
    process.execPath,
    ['--input-type=module', '-e', code],
    {
      encoding: 'utf8',
      env: { ...process.env, TZ: 'UTC' }
    }
  );

  assert.equal(result.status, 0, result.stderr);

  const actual = JSON.parse(result.stdout);

  assert.deepEqual(actual, {
    date: '2026-12-22',
    start: '2026-12-21T18:30:00.000Z',
    end: '2026-12-22T18:29:59.999Z'
  });
});
