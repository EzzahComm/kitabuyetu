import { readFileSync } from 'fs';
import { migrationTransactionBody } from '@/scripts/ops/migration-transaction';

describe('migrationTransactionBody', () => {
  it('leaves normal SQL unchanged', () => {
    const sql = 'CREATE TABLE example (id int);\n';
    expect(migrationTransactionBody(sql)).toBe(sql);
  });

  it('keeps the SQL and comments but removes the standalone envelope', () => {
    const body = '-- Header\nselect 1;\n';
    expect(migrationTransactionBody('-- Header\nbegin;\nselect 1;\ncommit;\n')).toBe(body);
  });

  it('preserves PL/pgSQL function bodies', () => {
    const body = 'create function f() returns void language plpgsql as $$\nbegin\nnull;\nend;\n$$;\n';
    expect(migrationTransactionBody('BEGIN;\n' + body + 'COMMIT;\n')).toBe(body);
  });

  it.each(['begin;\nselect 1;\n', 'select 1;\ncommit;\n'])('rejects unpaired wrappers', (sql) => {
    expect(() => migrationTransactionBody(sql)).toThrow('Unpaired migration transaction wrapper');
  });

  it.each(['20261212165952_231_mpesa_collection_ownership.sql', '20261212181815_232_mpesa_dispute_review.sql'])(
    'keeps the actual wrapped migration inside the caller transaction: %s',
    (filename) => {
      const sql = readFileSync('supabase/migrations/' + filename, 'utf8');
      const body = migrationTransactionBody(sql);
      expect(body).not.toMatch(/^begin;$/im);
      expect(body).not.toMatch(/^commit;$/im);
      expect(body).toContain('set local');
      expect(body).toContain('create table');
    },
  );
});
