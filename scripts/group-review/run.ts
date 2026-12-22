import { sandboxRelay } from './relay';
import { inbox } from './inbox';
import { sandboxTask, ref } from './sandbox';
import { deliver, destination } from '../../lib/services/group-envelope';
import { readFileSync } from 'node:fs';
async function main() {
  process.umask(0o077);
  const path = process.env.KY_REVIEW_DB;
  if (!path?.startsWith('/') || process.env.VERCEL_ENV === 'production')
    throw Error('Use a dedicated absolute sandbox database path');
  const box = inbox(path);
  switch (process.argv[2]) {
    case 'relay': {
      const dispatch = sandboxRelay(box.db, process.env.KY_SANDBOX_CATCH ?? '', process.env.KY_SANDBOX_KEY_FILE ?? '');
      const tick = () =>
        void dispatch().catch(() => {
          console.error('Sandbox relay stopped');
          process.exitCode = 1;
          clearInterval(timer);
        });
      const timer = setInterval(tick, 1000);
      tick();
      return;
    }
    case 'serve':
      box.server.listen(8791, '127.0.0.1');
      return;
    case 'send': {
      const url = destination(process.env.KY_GROUP_REVIEW_HOOK || '');
      await deliver(url, { ref, milestone: 'registration', taskId: await sandboxTask(box.db) });
      break;
    }
    case 'confirm':
      box.confirm(JSON.parse(readFileSync(0, 'utf8')));
      break;
    case 'pending':
      break;
    default:
      throw Error('Expected relay, serve, send, pending or confirm');
  }
  console.log(JSON.stringify(box.pending()));
  box.db.close();
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
