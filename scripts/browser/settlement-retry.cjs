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
          export const useAuth = () => ({user: window.fixtureUser});
          export const isTenantUser = user => !!user?.groupId;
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
        if ([1, 4, 6, 11, 13].includes(attempts.length)) return route.abort('connectionreset');
        return route.fulfill({ status: 201, json: { success: true, data: { id: key } } });
      }
    }
    errors.push(req.method() + ' ' + url.pathname);
    return route.abort();
  });
  try {
    await page.goto('https://treasury.invalid/');
    async function mount(groupId = 'group1', id = 'user1') {
      await page.reload();
      await page.evaluate(
        (user) => {
          window.fixtureUser = user;
        },
        { groupId, id },
      );
      await page.addScriptTag({ content: script });
      await page.getByRole('tab', { name: 'Settlements' }).click();
    }
    await mount();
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
    await mount();
    await open();
    assert.equal(attempts.length, 1, 'reloading must not submit automatically');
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
    // Editing the request did not resolve the original pending amount.
    assert.equal(accepted.size, 5);
    assert.equal(attempts[3].key, attempts[5].key);
    for (const identity of [
      ['group2', 'user1'],
      ['group1', 'user2'],
      ['group1', 'user1'],
    ]) {
      await mount(...identity);
      await open();
      await request.click();
      await dialog.waitFor({ state: 'hidden' });
    }
    assert.equal(new Set(attempts.slice(7).map((a) => a.key)).size, 3);
    assert.equal(attempts[9].key, attempts[3].key);
    assert.equal(await page.evaluate(() => sessionStorage.length), 0);
    await open();
    await request.click();
    await warning.waitFor();
    const stored = await page.evaluate(() => Object.entries(sessionStorage));
    assert.equal(stored.length, 1);
    assert.match(stored[0][0], /^ky:settlement:[0-9a-f]{64}$/);
    assert.equal(stored[0][1], attempts[10].key);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('tab', { name: 'Transactions' }).click();
    await page.getByRole('tab', { name: 'Settlements' }).click();
    await open();
    await request.click();
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(attempts[10].key, attempts[11].key);
    await page.evaluate(
      () =>
        Object.defineProperty(window, 'sessionStorage', {
          get() {
            throw new Error('Storage blocked');
          },
        }) && true,
    );
    await open();
    await request.click();
    await warning.waitFor();
    assert.match(await warning.innerText(), /limited to this form/);
    await request.click();
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(attempts[12].key, attempts[13].key);
    assert.deepEqual(errors, []);
    console.log(width + 'px passed: reload, tab remount, edits, officer and group isolation, storage fallback');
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
