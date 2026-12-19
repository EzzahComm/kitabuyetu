import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inspect } from './preview-isolation.mjs';
const keys = [
  'DATABASE_URL',
  'TENANT_DATABASE_URL',
  'JWT_SECRET',
  'CRON_SECRET',
  'WORKER_SECRET',
  'ENCRYPTION_KEY',
  'REDIS_URL',
];
const safe = keys.map((key) => ({ key, target: ['preview'] }));
const shared = { key: 'DATABASE_URL', target: ['production', 'preview'], value: 'test-secret' };
test('a different branch cannot isolate preview', () => {
  const result = inspect([...safe.slice(2), shared, { ...safe[0], gitBranch: 'other' }]);
  assert.deepEqual(result, [
    ['DATABASE_URL', 'shared with production'],
    ['TENANT_DATABASE_URL', 'missing'],
  ]);
  assert.ok(!JSON.stringify(result).includes('test-secret'));
});
test('checks effective overrides and ignores production-only settings', () => {
  assert.deepEqual(
    inspect([
      ...safe.slice(1),
      shared,
      { ...safe[0], gitBranch: 'preview' },
      { key: 'MPESA_PASSKEY', target: ['production'] },
    ]),
    [],
  );
  assert.deepEqual(inspect([...safe, safe[1]]), [['TENANT_DATABASE_URL', 'ambiguous']]);
});
test('empty and malformed inputs fail closed', () => {
  assert.equal(inspect([]).length, keys.length);
  assert.throws(() => inspect([{ key: 'DATABASE_URL' }]));
});
