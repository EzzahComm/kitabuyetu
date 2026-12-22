'use client';

import { useEffect } from 'react';
import fields from '../lib/fields.json';

// Keep the complete static export usable even when the editor is offline.
export function PublishedCopy() {
  useEffect(() => {
    const controller = new AbortController();
    fetch('https://www.kitabuyetu.co.ke/website-content/subira', {
      credentials: 'omit',
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) return;
        const data = await response.json();
        if (controller.signal.aborted) return;
        for (const [key, [selector, index]] of Object.entries(fields)) {
          const node = document.querySelectorAll(String(selector))[Number(index)];
          if (node && typeof data[key] === 'string' && data[key]) node.textContent = data[key];
        }
        if (/^#[a-f0-9]{6}$/i.test(data.accent)) {
          document.documentElement.style.setProperty('--color-brand-500', data.accent);
          document.documentElement.style.setProperty('--color-brand-600', data.accent);
        }
        const notice = document.getElementById('site-notice');
        if (notice && typeof data.notice === 'string' && data.notice) {
          notice.textContent = data.notice;
          notice.hidden = false;
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);
  return <aside hidden id="site-notice" className="bg-brand-600 px-6 py-3 text-center text-white" />;
}
