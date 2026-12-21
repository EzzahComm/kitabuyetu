// From repo root with Playwright, Chromium and esbuild available:
// node scripts/browser/settlement-retry.cjs
// Render the real Treasury page and API client. No requests leave Chromium.
const assert = require('node:assert/strict');
const { existsSync } = require('node:fs');
const { chromium } = require('playwright');
const { build } = require('esbuild');

async function bundle() {
  const result = await build({
    stdin: {
      resolveDir: process.cwd(),
      loader: 'tsx',
      contents: `
        import { createRoot } from 'react-dom/client';
        import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
        import Treasury from './app/(dashboard)/treasury/page';
        createRoot(document.getElementById('root')).render(
          <QueryClientProvider client={new QueryClient()}><Treasury /></QueryClientProvider>
        );
      `,
    },
    plugins: [
      {
        name: 'local-session',
        setup(builder) {
          builder.onResolve({ filter: /^(next\/navigation|@\/lib\/auth\/(context|use-permission))$/ }, () => ({
            path: 'session',
            namespace: 'fixture',
          }));
          builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
            contents: `
          export const useSearchParams = () => new URLSearchParams();
          export const useHasPermission = () => true;
          export const useAuth = () => ({user: null});
          export const isTenantUser = () => false;
        `,
          }));
        },
      },
    ],
    define: { 'process.env': '{}', 'process.env.NODE_ENV': '"production"' },
    jsx: 'automatic',
    bundle: true,
    write: false,
  });
  return result.outputFiles[0].text;
}

async function run(browser, script, width) {
  const page = await browser.newPage({ viewport: { width, height: 850 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  const attempts = [];
  const accepted = new Map();
  const fixtures = {
    '/api/v1/mpesa/transactions': { items: [], total: 0, totalPages: 0 },
    '/api/v1/mpesa/balance': null,
    '/api/v1/treasury/settlements': [],
    '/api/v1/treasury/bank-accounts': ['A', 'B'].map((id) => ({
      id,
      bank_name: 'Fixture',
      account_number: id,
      status: 'active',
    })),
  };
  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin === 'https://treasury.invalid') {
      if (url.pathname === '/')
        return route.fulfill({ contentType: 'text/html', body: '<!doctype html><div id="root"></div>' });
      if (req.method() === 'GET' && Object.hasOwn(fixtures, url.pathname))
        return route.fulfill({ json: { success: true, data: fixtures[url.pathname] } });
      if (req.method() === 'POST' && url.pathname === '/api/v1/treasury/settlements') {
        const key = req.headers()['idempotency-key'];
        const body = req.postDataJSON();
        attempts.push({ key, body });
        if (!key || (accepted.has(key) && JSON.stringify(accepted.get(key)) !== JSON.stringify(body)))
          errors.push('Invalid key or conflicting payload');
        accepted.set(key, body);
        // Accept the request, then lose its response before the browser sees it.
        if ([1, 4, 6].includes(attempts.length)) return route.abort('connectionreset');
        return route.fulfill({ status: 201, json: { success: true, data: { id: key } } });
      }
    }
    errors.push(req.method() + ' ' + url.pathname);
    return route.abort();
  });
  try {
    await page.goto('https://treasury.invalid/');
    await page.addScriptTag({ content: script });
    await page.getByRole('tab', { name: 'Settlements' }).click();
    const dialog = page.getByRole('dialog');
    const request = dialog.getByRole('button', { name: 'Request', exact: true });
    async function open() {
      await page.getByRole('button', { name: 'Request settlement' }).click();
      await dialog.locator('select').selectOption('A');
      await dialog.getByRole('spinbutton').fill('200');
    }
    await open();
    await request.click();
    const warning = dialog.getByRole('alert');
    await warning.waitFor();
    assert.match(await warning.innerText(), /Funds may already be reserved/);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('button', { name: 'Request settlement' }).click();
    await warning.waitFor();
    await request.click();
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(attempts.length, 2);
    assert.deepEqual(attempts[0].body, { bankAccountId: 'A', amount: 200 });
    assert.deepEqual(attempts[0], attempts[1]);
    assert.equal(accepted.size, 1);
    await open();
    await request.click();
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(accepted.size, 2);
    for (const field of ['account', 'amount']) {
      await open();
      await request.click();
      await warning.waitFor();
      const original = attempts.at(-1);
      if (field === 'account') await dialog.locator('select').selectOption('B');
      else await dialog.getByRole('spinbutton').fill('201');
      await request.click();
      await dialog.waitFor({ state: 'hidden' });
      const changed = attempts.at(-1);
      assert.notEqual(original.key, changed.key);
      assert.deepEqual(
        changed.body,
        field === 'account' ? { bankAccountId: 'B', amount: 200 } : { bankAccountId: 'A', amount: 201 },
      );
    }
    assert.equal(attempts.length, 7);
    assert.equal(accepted.size, 6);
    assert.deepEqual(errors, []);
    console.log(width + 'px passed: lost response, reopen, retry, fresh request, edited destination and amount');
  } catch (error) {
    console.error(errors, (await page.locator('body').innerText()).slice(-380));
    throw error;
  } finally {
    await page.close();
  }
}

(async () => {
  const script = await bundle();
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  });
  try {
    for (const width of [1280, 390]) await run(browser, script, width);
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
