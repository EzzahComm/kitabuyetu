import type { NextRequest } from 'next/server';
import { z } from 'zod/v3';
import { withSuperAdminRole } from '@/lib/auth/middleware';
import { withAdminDb } from '@/lib/db';
import { env } from '@/lib/env';
import { unlock, type Binding } from '@/lib/communications/sender';
import { audit } from '@/lib/communications/wallet';
import { ConflictError } from '@/lib/utils/errors';
import { ok } from '@/lib/utils/response';

const id = z.string().regex(/^\d{1,30}$/);
const input = z.object({
  account: id,
  action: z.enum(['save', 'submit', 'sync']),
  draft: z.object({
    name: z.string().regex(/^[a-z0-9_]{1,80}$/),
    language: z.enum(['en', 'sw']),
    category: z.enum(['UTILITY', 'MARKETING', 'AUTHENTICATION']),
    body: z.string().trim().min(1).max(1024),
    examples: z.array(z.string().trim().min(1).max(120)).max(12),
  }),
});
const status = z.object({
  id,
  status: z.string(),
  category: z.string().optional(),
  name: z.string().optional(),
  language: z.string().optional(),
});

export function GET(req: NextRequest) {
  return withSuperAdminRole(req, () =>
    withAdminDb(async (db) => {
      const { rows: [{ available }] } = await db.query("select to_regclass('communications.whatsapp_connections') is not null as available");
      const { rows: accounts }: { rows: { id: string; label: string }[] } = available ? await db.query<{ id: string; label: string }>(
        'select w.business_id as id,g.name as label from communications.whatsapp_connections w join groups g on g.id=w.group_id where w.credential is not null order by g.name',
      ) : { rows: [] };
      if (env.WHATSAPP_BUSINESS_ID)
        accounts.unshift({ id: env.WHATSAPP_BUSINESS_ID, label: 'Kitabu Yetu common account' });
      return ok({
        accounts,
        rows: (await db.query('select * from communications.template_reviews order by name,language')).rows,
      });
    }),
  );
}
export function POST(req: NextRequest) {
  return withSuperAdminRole(req, async (auth) => {
    const { account, action, draft } = input.parse(await req.json());
    const slots = draft.body.match(/{{\d+}}/g) ?? [];
    if (slots.length !== draft.examples.length || slots.some((slot, i) => slot !== '{{' + (i + 1) + '}}'))
      throw new ConflictError('Add one sample per consecutive numbered variable.');
    const key = [account, draft.name, draft.language];
    const prepared = await withAdminDb(async (db) => {
      const shared = account === env.WHATSAPP_BUSINESS_ID;
      const { rows: [{ available }] } = await db.query("select to_regclass('communications.whatsapp_connections') is not null as available");
      const linked = shared || !available
        ? undefined
        : (
            await db.query<Binding>(
              'select * from communications.whatsapp_connections where business_id=$1 and credential is not null for share',
              [account],
            )
          ).rows[0];
      if (!shared && !linked) throw new ConflictError('Choose a connected account.');
      if (action !== 'sync')
        await db.query(
          `insert into communications.template_reviews(account,name,language,draft) values($1,$2,$3,$4)
 on conflict(account,name,language) do update set draft=excluded.draft where template_reviews.status='DRAFT'`,
          [...key, draft],
        );
      const {
        rows: [row],
      } = await db.query(
        'select * from communications.template_reviews where account=$1 and name=$2 and language=$3 for update',
        key,
      );
      if (!row || (action !== 'sync' && row.status !== 'DRAFT'))
        throw new ConflictError('Save a draft first or use a new name for a revised submission.');
      await audit(db, auth.userId, 'whatsapp.template.' + action, auth.userId, {
        account,
        name: draft.name,
        language: draft.language,
      });
      if (action === 'save') return null;
      const token = shared ? process.env.WHATSAPP_TEMPLATE_MANAGEMENT_TOKEN : linked && unlock(linked);
      const version = env.WHATSAPP_GRAPH_VERSION;
      if (!token || !version) throw new ConflictError('Configure Meta template management access first.');
      if (action === 'submit')
        await db.query(
          "update communications.template_reviews set status='SUBMITTING',checked_at=now() where account=$1 and name=$2 and language=$3",
          key,
        );
      return { token, version, providerId: row.provider_id };
    });
    if (!prepared) return ok({ status: 'DRAFT' });
    const endpoint = 'https://graph.facebook.com/' + prepared.version + '/' + account + '/message_templates';
    const submitting = action === 'submit';
    let item: z.infer<typeof status> | undefined;
    try {
      const components =
        draft.category === 'AUTHENTICATION'
          ? [
              { type: 'BODY', add_security_recommendation: true },
              {
                type: 'BUTTONS',
                buttons: [
                  { type: 'OTP', otp_type: 'COPY_CODE', text: draft.language === 'sw' ? 'Nakili msimbo' : 'Copy code' },
                ],
              },
            ]
          : [
              {
                type: 'BODY',
                text: draft.body,
                ...(draft.examples.length ? { example: { body_text: [draft.examples] } } : {}),
              },
            ];
      const res = await fetch(
        submitting
          ? endpoint
          : endpoint +
              '?' +
              new URLSearchParams({ name: draft.name, fields: 'id,name,language,status,category', limit: '100' }),
        {
          method: submitting ? 'POST' : 'GET',
          headers: { Authorization: 'Bearer ' + prepared.token, 'Content-Type': 'application/json' },
          body: submitting
            ? JSON.stringify({ name: draft.name, language: draft.language, category: draft.category, components })
            : undefined,
          signal: AbortSignal.timeout(10000),
          redirect: 'error',
          cache: 'no-store',
        },
      );
      if (!res.ok) throw new Error();
      const payload = await res.json();
      item = submitting
        ? status.parse(payload)
        : z
            .array(status)
            .parse(payload.data)
            .find(
              (r) =>
                r.name === draft.name &&
                r.language === draft.language &&
                (!prepared.providerId || r.id === prepared.providerId),
            );
    } catch {
      if (!submitting) throw new ConflictError('Meta status refresh failed.');
    }
    if (!item && !submitting)
      throw new ConflictError('Meta returned no matching template for that account and language.');
    const result = item?.status ?? 'SUBMISSION_UNKNOWN';
    await withAdminDb((db) =>
      db.query(
        `update communications.template_reviews set status=$4,provider_id=coalesce($5,provider_id),
 provider_category=coalesce($6,provider_category),checked_at=now() where account=$1 and name=$2 and language=$3
 and (not $7::boolean or status='SUBMITTING')`,
        [...key, result, item?.id ?? null, item?.category ?? null, submitting],
      ),
    );
    return ok({ status: result });
  });
}
