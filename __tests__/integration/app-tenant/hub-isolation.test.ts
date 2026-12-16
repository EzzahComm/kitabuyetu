import { tenantPool } from '@/lib/db';

describe('platform-owned hub is not a tenant entitlement', () => {
  it('denies an actual app_tenant connection, including reads of the public projection', async () => {
    const client = await tenantPool.connect();
    try {
      const { rows } = await client.query('SELECT current_user AS role');
      expect(rows[0].role).toBe('app_tenant');
      await expect(client.query('SELECT id FROM kitabu_hub.visible_items')).rejects.toMatchObject({ code: '42501' });
      await expect(client.query('SELECT id FROM kitabu_hub.sources')).rejects.toMatchObject({ code: '42501' });
      await expect(client.query('UPDATE kitabu_hub.controls SET public_enabled=true')).rejects.toMatchObject({
        code: '42501',
      });
    } finally {
      client.release();
    }
  });
});
