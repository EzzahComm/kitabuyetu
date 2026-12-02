import type { StaticImageData } from 'next/image';
import bookkeeperImg from '@/public/img/kitabu-bookkeeper.webp';
import remindersImg from '@/public/img/kitabu-reminders.webp';
import recordsImg from '@/public/img/kitabu-group-records.webp';
import reviewImg from '@/public/img/kitabu-record-review.webp';
import fundraisingImg from '@/public/img/kitabu-fundraising.webp';
import enterpriseImg from '@/public/img/kitabu-enterprise.webp';
import platformImg from '@/public/img/kitabu-platform.webp';

/* ────────────────────────────────────────────────────────────────────────────
 * Every marketing photo, by what it depicts. Pages ask for a photo by role
 * ("the VSLA photo", "the youth-and-technology photo"), never by file, so
 * replacing a picture site-wide is one line here plus the file in public/img.
 *
 * Art direction: East African people, groups and phones. Women's savings
 * groups/VSLAs and young people organising with technology first, generic
 * office stock never. Provenance of every file is in public/img/IMAGE_SOURCES.md.
 * ──────────────────────────────────────────────────────────────────────────── */

export interface Photo {
  src: StaticImageData;
  alt: string;
  /** CSS object-position for cropped (fill) placements, so faces stay in frame. */
  position?: string;
  /**
   * True while the slot still holds generic stock that does not match the art
   * direction above. The site renders it; it is listed so the replacement
   * brief (IMAGE_SOURCES.md) and this file stay in step.
   */
  placeholder?: boolean;
}

export const PHOTOS: Record<
  'platform' | 'youthTech' | 'memberPhone' | 'vslaRecords' | 'vslaReading' | 'payments' | 'organisations',
  Photo
> = {
  platform: {
    src: platformImg,
    alt: 'Three community group officials reviewing a laptop and ledger in a community hall',
    position: '88% 50%',
  },
  youthTech: {
    src: bookkeeperImg,
    alt: 'Four women meeting around a laptop and notebook in a community hall',
    position: '50% 43%',
  },
  memberPhone: {
    src: remindersImg,
    alt: 'A man checking his phone outside a kiosk',
    position: '50% 40%',
  },
  vslaRecords: {
    src: recordsImg,
    alt: 'Two group officials reviewing an open ledger',
    position: '50% 40%',
  },
  vslaReading: {
    src: reviewImg,
    alt: 'A woman comparing notes in a ledger with a tablet',
    position: '50% 42%',
  },
  payments: {
    src: fundraisingImg,
    alt: 'A market vendor checking her phone at a produce stall',
    position: '50% 40%',
  },
  organisations: {
    src: enterpriseImg,
    alt: 'A field coordinator and group representatives reviewing records around a laptop',
    position: '50% 45%',
  },
};

export type PhotoKey = keyof typeof PHOTOS;

/** The photo each product is shown with, in the hero carousel and the product tabs. */
export const PRODUCT_PHOTOS = {
  bookkeeper: PHOTOS.youthTech,
  chamaReminder: PHOTOS.memberPhone,
  fundraise: PHOTOS.payments,
  enterprise: PHOTOS.organisations,
} satisfies Record<string, Photo>;

/**
 * Stand-in artwork for CMS content without its own image (blog posts, campaigns).
 * Deterministic per key, so a card keeps the same photo between renders.
 */
const FALLBACK_ROTATION: Photo[] = [PHOTOS.vslaRecords, PHOTOS.youthTech, PHOTOS.memberPhone, PHOTOS.vslaReading];

export function fallbackPhoto(key: string): Photo {
  let hash = 0;
  for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return FALLBACK_ROTATION[hash % FALLBACK_ROTATION.length];
}
