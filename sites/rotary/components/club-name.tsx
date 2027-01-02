import Image from 'next/image';
import clubLogo from '../public/images/rotary-bungoma.webp';

export function ClubName({ footer = false }: { footer?: boolean }) {
  return (
    <Image
      src={clubLogo}
      alt="Rotary Club of Bungoma — People of Action, established 2014"
      loading={footer ? 'lazy' : 'eager'}
      className={
        footer
          ? 'h-auto w-64 max-w-full object-contain'
          : 'h-auto w-40 rounded-sm bg-white object-contain lg:w-48 xl:w-44 2xl:w-52'
      }
    />
  );
}
