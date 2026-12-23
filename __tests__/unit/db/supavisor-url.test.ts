import { vercelPoolUrl } from '@/lib/db/supavisor-url';

const url = 'postgresql://postgres.example:p%40ss@aws-0-test.pooler.supabase.com:5432/postgres?sslmode=require';

it('uses transaction pooling on Vercel while preserving credentials and TLS parameters', () => {
  expect(vercelPoolUrl(url, true)).toBe(url.replace(':5432', ':6543'));
  expect(vercelPoolUrl(url.replace(':5432', ''), true)).toBe(url.replace(':5432', ':6543'));
  expect(vercelPoolUrl(url, false)).toBe(url);
});

it.each([
  undefined,
  'placeholder',
  'postgres://localhost:5432/test',
  'postgres://db.example.supabase.co:5432/postgres',
  url.replace('.com', '.com.invalid'),
  url.replace(':5432', ':6543'),
  url + '&host=localhost',
])('leaves other database settings unchanged (%#)', (dsn) => {
  expect(vercelPoolUrl(dsn, true)).toBe(dsn);
});
