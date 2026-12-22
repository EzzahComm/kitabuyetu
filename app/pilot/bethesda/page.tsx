import { notFound } from 'next/navigation';
import Pilot from './pilot';

export const metadata = { title: 'Bethesda Ministries | Kitabu Yetu pilot', robots: { index: false, follow: false } };

export default function Page() {
  if (process.env.VERCEL_ENV !== 'preview' && process.env.NODE_ENV !== 'development') notFound();
  return <Pilot />;
}
