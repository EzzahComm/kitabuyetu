import { readFileSync } from 'node:fs';
import { recordedVersion } from '@/scripts/ops/migration-history';

const name = '262_vendor_phone_approval';
const version = '20261223155400';
const sql = readFileSync('supabase/migrations/' + version + '_' + name + '.sql', 'utf8');
const row = { name, version: '20261228160810', statements: [sql] };
const check = (rows: Parameters<typeof recordedVersion>[3]) => recordedVersion(version, name, sql, rows);
it('allows a fresh database and skips identical records', () => {
  expect(check([])).toBeNull();
  expect(check([{ ...row, version }])).toBe(version);
  expect(check([{ ...row, statements: [sql.replace(/\r?\n/g, '\r\n')] }])).toBe(row.version);
});
it('blocks ambiguous history or changed DDL', () => {
  for (const rows of [
    [row, row],
    [{ ...row, name: 'other' }],
    [{ ...row, version: '20261228160811' }],
    [{ ...row, statements: null }],
    [{ ...row, statements: ['SELECT 1'] }],
  ]) {
    expect(() => check(rows)).toThrow();
  }
});

it('recognizes the hosted wallet migration only when its name and SQL match', () => {
  const wallet = '276_wallet_control';
  const local = '20261230170000';
  const source = readFileSync(`supabase/migrations/${local}_${wallet}.sql`, 'utf8');
  const hosted = { version: '20261230165453', name: wallet, statements: [source] };
  expect(recordedVersion(local, wallet, source, [hosted])).toBe(hosted.version);
  expect(() => recordedVersion(local, wallet, source + 'SELECT 1;', [hosted])).toThrow();
});
