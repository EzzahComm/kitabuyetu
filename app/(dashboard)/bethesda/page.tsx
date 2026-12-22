import { notFound } from 'next/navigation';
import { stagingReady } from '@/app/pilot/bethesda/staging/check';
import Workspace from './workspace';

export const dynamic = 'force-dynamic';
export default function Page() {
  if (!stagingReady()) notFound();
  return <Workspace />;
}
