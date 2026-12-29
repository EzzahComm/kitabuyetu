import { HeartHandshake } from 'lucide-react';
import Link from 'next/link';
export function WelfareBrand() {
  return (
    <Link
      href="/welfare-yetu"
      className="inline-flex items-center gap-2 text-xl font-bold tracking-tight text-teal-950"
    >
      <span className="rounded-xl bg-teal-800 p-2 text-white">
        <HeartHandshake aria-hidden />
      </span>
      Welfare Yetu
    </Link>
  );
}
