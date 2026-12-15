import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { DomainSettings } from '@/components/enterprise/domain-settings';
import type { DomainRecord } from '@/lib/enterprise-host';

function renderSettings(records: DomainRecord[]) {
  const client = new QueryClient();
  client.setQueryData(['enterprise', 'domains', 'org'], records);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <DomainSettings organizationId="org" />
    </QueryClientProvider>,
  );
}

const pending: DomainRecord = {
  id: 'request',
  hostname: 'portal.example.org',
  challenge: 'example',
  status: 'pending',
  verifiedAt: null,
  expiresAt: null,
};

it('requests a TXT record with a submit button and only shows one pending request', () => {
  expect(renderSettings([])).toMatch(/<button[^>]*type="submit"[^>]*>Get TXT record<\/button>/);
  const html = renderSettings([pending]);
  expect(html).toContain('_kitabuyetu.portal.example.org');
  expect(html).toContain('ky=example');
  expect(html).toContain('Verify DNS');
  expect(html).not.toContain('Get TXT record');
});

it('distinguishes an expired address from its pending replacement and offers renewal in Nairobi time', () => {
  const expired: DomainRecord = {
    ...pending,
    id: 'existing',
    hostname: 'previous.example.org',
    status: 'expired',
    verifiedAt: '2026-01-01T08:00:00Z',
    expiresAt: '2026-04-01T08:00:00Z',
  };
  const html = renderSettings([expired, pending]);
  expect(html).toContain('Verification expired');
  expect(html).toMatch(/11:00(?:\s*am)? EAT/i);
  expect(html).toContain('Renew verification');
  expect(html).toContain('Verify DNS');
  expect(renderSettings([{ ...expired, status: 'verified' }])).toContain('Verified');
});
