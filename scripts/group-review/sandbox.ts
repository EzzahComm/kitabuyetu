import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod/v3';
export const ref = 'a'.repeat(32);
export async function sandboxTask(db: DatabaseSync) {
  const env = process.env;
  const token = env.KY_SANDBOX_TOKEN ?? '';
  const number = z.string().regex(/^[1-9]\d*$/);
  const space = number.parse(env.KY_SANDBOX_SPACE),
    list = number.parse(env.KY_SANDBOX_LIST);
  if (
    !token ||
    token === env.CLICKUP_API_TOKEN ||
    space === env.CLICKUP_SPACE_ID ||
    list === env.CLICKUP_CUSTOMER_LIST ||
    env.VERCEL_ENV === 'production'
  )
    throw Error('Sandbox credentials required');
  async function api(path: string, body?: object) {
    const response = await fetch('https://api.clickup.com/api/v2/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw Error('ClickUp request failed');
    return response.json();
  }
  const s = await api('space/' + space);
  const l = await api('list/' + list);
  if (
    s.id !== space ||
    s.name !== 'Kitabu Yetu Sandbox' ||
    s.private !== true ||
    l.space?.id !== space ||
    l.id !== list ||
    l.name !== 'Group Review Sandbox' ||
    l.archived ||
    s.archived
  )
    throw Error('Wrong sandbox');
  const reserved = db.prepare('INSERT INTO tasks(ref,list) VALUES(?,?) ON CONFLICT DO NOTHING').run(ref, list);
  if (reserved.changes) {
    const created = await api('list/' + list + '/task', {
      name: '[TEST] KY registration ' + ref,
      description: 'Synthetic only. No outreach.',
      notify_all: false,
    });
    const id = z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,64}$/)
      .parse(created.id);
    db.prepare('UPDATE tasks SET task=? WHERE ref=?').run(id, ref);
  }
  const row = db.prepare('SELECT * FROM tasks WHERE ref=?').get(ref);
  if (!row?.task || row.list !== list) throw Error('Reconcile ambiguous task before retry');
  const found = await api('task/' + row.task);
  if (found.id !== row.task || found.list?.id !== list || found.name !== '[TEST] KY registration ' + ref)
    throw Error('Task mismatch');
  return String(row.task);
}
