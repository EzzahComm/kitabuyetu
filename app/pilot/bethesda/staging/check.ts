import { unstable_cache } from 'next/cache';

const groupId = 'f7eb3bbf-7fe7-4b2d-862e-a9179bcba977';

// Check both pools against the staging fixture. Never return tenant rows or connection details.
const verify = unstable_cache(
  async () => {
    let stage = 'configuration';
    try {
      const { withAdminDb, withDb } = await import('@/lib/db');
      stage = 'group';
      const dsn = new URL(process.env.DATABASE_URL ?? '');
      const endpoint = dsn.hostname.endsWith('.pooler.supabase.com')
        ? 'pooler'
        : dsn.hostname.endsWith('.supabase.co')
          ? 'direct'
          : 'other';
      stage = 'group-' + endpoint + (dsn.password ? '-configured' : '-missing-password');
      const found = await withAdminDb(
        async (db) =>
          (
            await db.query("SELECT 1 FROM groups WHERE id=$1 AND group_code='KY0000001' AND type='faith_based'", [
              groupId,
            ])
          ).rowCount === 1,
      );
      if (!found) {
        console.warn('Bethesda staging fixture absent');
        return false;
      }
      stage = 'tenant';
      return await withDb({ groupId, role: 'member', userId: '00000000-0000-0000-0000-000000000000' }, async (db) => {
        const result = await db.query(
          `
        SELECT 1 WHERE current_user='app_tenant'
        AND row_security_active('public.accounts')
        AND row_security_active('public.sms_templates')
        AND EXISTS (SELECT 1 FROM accounts WHERE group_id=$1 AND account_code='4101')
        AND EXISTS (SELECT 1 FROM sms_templates WHERE group_id=$1 AND template_key='bethesda_service')
      `,
          [groupId],
        );
        if (result.rowCount !== 1) console.warn('Bethesda staging tenant checks failed');
        return result.rowCount === 1;
      });
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? String(error.code) : '';
      console.warn('Bethesda staging check failed', stage, /^[A-Z0-9_]{4,32}$/.test(code) ? code : 'unknown');
      return false;
    }
  },
  ['bethesda-staging-readiness-v1'],
  { revalidate: 60 },
);

export async function stagingReady() {
  return (
    process.env.VERCEL_ENV === 'preview' &&
    process.env.VERCEL_GIT_COMMIT_REF === 'readiness/reconcile-main' &&
    (await verify())
  );
}
