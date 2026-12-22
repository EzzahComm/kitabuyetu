import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { inbox } from '../inbox.ts';
import { reconcile } from '../receipts.ts';
import { setTimeout as wait } from 'node:timers/promises';
import { existsSync } from 'node:fs';
async function main() {
  const { KY_REVIEW_DB: path, ZAPIER_MCP_TOKEN: token, VERCEL_ENV } = process.env;
  if (!path?.startsWith('/') || !existsSync(path) || !token || VERCEL_ENV === 'production')
    throw Error('Sandbox configuration missing');
  const box = inbox(path);
  const client = new Client({ name: 'ky-sandbox-monitor', version: '1.0.0' });
  try {
    await client.connect(
      new StreamableHTTPClientTransport(new URL('https://mcp.zapier.com/api/v1/connect'), {
        requestInit: { redirect: 'error', headers: { Authorization: 'Bearer ' + token } },
      }),
    );
    const tools = [];
    let cursor;
    do {
      const page = await client.listTools({ cursor });
      tools.push(...page.tools);
      cursor = page.nextCursor;
    } while (cursor);
    const query = async (tool, args) => {
      const matches = tools.filter((t) => t.name === tool || t.name.endsWith('_' + tool));
      if (matches.length !== 1) throw Error('Ambiguous or unavailable read tool');
      const result = await client.callTool({ name: matches[0].name, arguments: args });
      if (result.isError) throw Error('Read failed');
      const data = result.structuredContent ?? JSON.parse(result.content[0].text);
      return data.data ?? data;
    };
    for (;;) {
      console.log('Confirmed reviews', await reconcile(box, query));
      if (process.argv.includes('--once')) break;
      await wait(30000);
    }
  } finally {
    box.db.close();
    await client.close();
  }
}
main().catch(() => {
  console.error('Monitor stopped. Check sandbox credentials, run history and relay database.');
  process.exitCode = 1;
});
