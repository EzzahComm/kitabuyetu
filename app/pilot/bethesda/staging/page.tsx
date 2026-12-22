import Link from 'next/link';
import { notFound } from 'next/navigation';
import { stagingReady } from './check';

export const dynamic = 'force-dynamic';
export default async function Entry() {
  if (process.env.VERCEL_ENV !== 'preview') notFound();
  return (
    <main className="mx-auto max-w-lg space-y-6 p-10">
      <h1 className="text-3xl font-bold">Bethesda Ministries · Staging</h1>
      {(await stagingReady()) ? (
        <>
          <p>Sign in with your staging account and select Bethesda Ministries. Use fictional records only.</p>
          <Link className="block underline" href="/login">
            Sign in
          </Link>
          <Link className="block underline" href="/bethesda">
            Open church workspace
          </Link>
        </>
      ) : (
        <p>Staging connection unverified. Sign-in is unavailable here.</p>
      )}
    </main>
  );
}
