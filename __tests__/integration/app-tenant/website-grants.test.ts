import { tenantPool } from '@/lib/db';

it('keeps site provisioning and counters outside tenant write access', async () => {
  const { rows } = await tenantPool.query(`SELECT current_user AS role,
    has_column_privilege('public.group_websites','draft','UPDATE') AS edit,
    has_column_privilege('public.group_websites','enabled','UPDATE') AS enable,
    has_column_privilege('public.group_websites','slug','UPDATE') AS rename,
    has_table_privilege('public.group_websites','INSERT,DELETE') AS provision,
    has_table_privilege('public.group_website_views','INSERT,UPDATE,DELETE') AS counters,
    has_table_privilege('public.group_website_orders','DELETE') AS delete_order,
    has_table_privilege('public.enterprise_sites','DELETE') AS delete_site`);
  expect(rows[0]).toEqual({
    role: 'app_tenant',
    edit: true,
    enable: false,
    rename: false,
    provision: false,
    counters: false,
    delete_order: false,
    delete_site: false,
  });
});
