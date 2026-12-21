import { withDb } from '@/lib/db';
import { createTestGroup } from '../helpers/fixtures';
import { rawQuery } from '../helpers/db';

it('keeps source permissions, candidate data and review history inaccessible to app_tenant', async () => {
  const { groupId, officerId: userId } = await createTestGroup('chairperson');
  const ctx = { groupId, userId, role: 'chairperson' as const };
  for (const table of ['opportunity_sources', 'opportunity_imports', 'opportunity_queue', 'opportunity_history']) {
    const relation = 'private.' + table;
    const [grants] = await rawQuery(
      `SELECT bool_or(has_table_privilege(r,$1,'SELECT,INSERT,UPDATE,DELETE')) AS accessible
       FROM unnest(ARRAY['app_tenant','anon','authenticated','service_role']) r`,
      [relation],
    );
    expect(grants.accessible).toBe(false);
    await expect(withDb(ctx, (db) => db.query('SELECT * FROM ' + relation))).rejects.toMatchObject({ code: '42501' });
  }
});
