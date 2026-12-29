// Run against a local pilot with playwright-core and Chromium installed.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium' });
  try {
    for (const width of [360, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 820 }, isMobile: true, hasTouch: true });
      page.setDefaultTimeout(90000);
      page.on('pageerror', (e) => console.error(e.message.slice(0, 160)));
      const origin = 'http://127.0.0.1:3116';
      await page.route('**/*', (route) =>
        new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
      );
      await page.route('**/jurisdictions/counties', (route) =>
        route.fulfill({ json: { success: true, data: [{ id: 1, name: 'Nairobi' }] } }),
      );
      await page.goto(origin + '/welfare-yetu', { timeout: 120000 });
      for (const href of ['/register?product=welfare', '/login?product=welfare', '/register?product=welfare']) {
        const link = page.locator('a[href="' + href + '"]').first();
        await link.waitFor();
        assert(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          page.url() + ' overflows',
        );
        console.log(width, page.url());
        await link.tap();
        await page.waitForURL(origin + href);
        await page.locator('a[href="/welfare-yetu"]').first().waitFor();
      }
      await page.close();
    }
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
