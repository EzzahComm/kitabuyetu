import { DatabaseSync } from 'node:sqlite';
import { createServer } from 'node:http';
import { verifyEvent } from '../../lib/services/group-envelope';
export function inbox(file: string) {
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE IF NOT EXISTS reviews (id TEXT PRIMARY KEY, body TEXT NOT NULL, run TEXT UNIQUE);
 CREATE TABLE IF NOT EXISTS tasks (ref TEXT PRIMARY KEY, list TEXT NOT NULL, task TEXT)`);
  const server = createServer(async (req, res) => {
    const reply = (code: number, value: object = {}) => {
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(value));
    };
    if (req.method !== 'POST' || req.url !== '/ky/group-review') return reply(404);
    try {
      let body = '';
      req.setEncoding('utf8');
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 512) return reply(413);
      }
      const event = verifyEvent(String(req.headers['x-ky-time']), String(req.headers['x-ky-signature']), body);
      const id = event.ref + ':' + event.milestone;
      const canonical = JSON.stringify(event);
      db.prepare('INSERT INTO reviews(id,body) VALUES(?,?) ON CONFLICT(id) DO NOTHING').run(id, canonical);
      if (db.prepare('SELECT body FROM reviews WHERE id=?').get(id)?.body !== canonical) return reply(409);
      reply(202, { accepted: id });
    } catch {
      reply(400);
    }
  });
  return {
    server,
    db,
    pending: () =>
      db
        .prepare('SELECT body FROM reviews WHERE run IS NULL')
        .all()
        .map((r) => JSON.parse(String(r.body))),
    confirm(run: { id: string; status: string; output: Record<string, unknown> }) {
      const o = run.output;
      if (
        !run.id ||
        run.status !== 'finished' ||
        o.send !== false ||
        o.contact !== 'hold' ||
        o.verified !== true ||
        !o.action ||
        o.key !== o.ref + ':' + o.milestone
      )
        throw Error('Invalid result');
      const body = JSON.stringify({ ref: o.ref, milestone: o.milestone, taskId: o.taskId });
      if (
        !db.prepare('UPDATE reviews SET run=? WHERE id=? AND body=? AND run IS NULL').run(run.id, String(o.key), body)
          .changes
      )
        throw Error('Unmatched run');
    },
  };
}
