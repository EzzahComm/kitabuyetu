'use client';
import Image from 'next/image';
import { useState } from 'react';
import { safeLogo, type PortalBrand } from '@/lib/enterprise-host';

export function accent(color: string | null) {
  const backgroundColor = color && /^#[a-f0-9]{6}$/i.test(color) ? color : '#085f3f';
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(backgroundColor.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return { backgroundColor, color: 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? '#000' : '#fff' };
}
// Keep white button labels readable even with a very light customer accent.
export function portalTheme(brand?: PortalBrand | null) {
  if (!brand?.primaryColor) return undefined;
  const { backgroundColor, color } = accent(brand.primaryColor);
  const channels = [1, 3, 5].map((i) => parseInt(backgroundColor.slice(i, i + 2), 16));
  const mix = (factor: number, base = 0) => channels.map((c) => Math.round(c * factor + base * (1 - factor))).join(' ');
  const strength = color === '#fff' ? 1 : 0.45;
  return {
    '--brand-scale-50': mix(0.08, 255),
    '--brand-scale-100': mix(0.14, 255),
    '--brand-scale-500': mix(strength),
    '--brand-scale-600': mix(strength * 0.9),
    '--brand-scale-700': mix(strength * 0.78),
    '--brand': backgroundColor,
  } as React.CSSProperties;
}
export function PortalMark({ brand, compact = false }: { brand: PortalBrand; compact?: boolean }) {
  const [broken, setBroken] = useState('');
  const src = safeLogo(brand.logoUrl);
  return (
    <span className="inline-flex min-w-0 max-w-full items-center gap-2" title={brand.name}>
      {src && broken !== src ? (
        <Image
          src={src}
          alt={compact ? brand.name : ''}
          width={36}
          height={36}
          className="size-9 shrink-0 rounded-md object-contain"
          unoptimized
          referrerPolicy="no-referrer"
          onError={() => setBroken(src)}
        />
      ) : (
        <span
          className="grid size-9 shrink-0 place-items-center rounded-md font-bold"
          style={accent(brand.primaryColor)}
        >
          {brand.name.trim().slice(0, 1).toUpperCase()}
        </span>
      )}
      {!compact && <span className="truncate font-semibold">{brand.name}</span>}
    </span>
  );
}
