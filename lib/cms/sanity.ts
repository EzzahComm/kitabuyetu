import type { ZodType, ZodTypeDef } from 'zod/v3';
import { EventSchema, ProductSchema } from './community';
/**
 * Read-only client for Sanity (kitabuyetu-studio — see project memory) that
 * backs the public Resources hub. Provisioned through Vercel's Marketplace
 * Sanity integration on the kitabuyetu Vercel project, so projectId/dataset
 * arrive as ordinary Vercel env vars rather than anything hand-configured.
 */
import { createClient, type SanityClient } from '@sanity/client';
import { createImageUrlBuilder } from '@sanity/image-url';
import type { PortableTextBlock } from '@portabletext/react';
import type { ArbitraryTypedObject } from '@portabletext/types';

const projectId = process.env.NEXT_PUBLIC_SANITY_PROJECT_ID;
const dataset = process.env.NEXT_PUBLIC_SANITY_DATASET ?? 'production';

// Validate projectId format: only a-z, 0-9, and dashes allowed
function isValidProjectId(id: string | undefined): id is string {
  if (!id) return false;
  return /^[a-z0-9-]+$/.test(id);
}

/** Revalidate published posts every 5 minutes — content is edited by hand
 *  in Sanity Studio, not on every request. */
const REVALIDATE_SECONDS = 300;

export type PostCategory = 'blog' | 'guide' | 'case-study' | 'education' | 'announcement';

export interface FaqItem {
  question: string;
  answer: string;
}

export interface HowToStep {
  name: string;
  text: string;
}

export interface Post {
  slug: string;
  title: string;
  excerpt: string;
  content: (PortableTextBlock | ArbitraryTypedObject)[];
  category: PostCategory;
  authorName: string | null;
  seoDescription: string | null;
  coverImage: { asset: { _ref: string } } | null;
  publishedAt: string | null;
  updatedAt: string | null;
  mainQuery: string | null;
  productLink: string | null;
  reviewedOn: string | null;
  relatedSlugs: string[] | null;
  faq: FaqItem[] | null;
  howToSteps: HowToStep[] | null;
}

export interface RelatedPost {
  slug: string;
  title: string;
  excerpt: string;
}

const client: SanityClient | null = isValidProjectId(projectId)
  ? createClient({
      projectId,
      dataset,
      apiVersion: '2026-01-01',
      useCdn: false,
      perspective: 'published',
    })
  : null;

const builder = client ? createImageUrlBuilder(client) : null;

/** Resolves a Sanity image reference to a usable URL. Returns null if the
 *  client isn't configured yet (NEXT_PUBLIC_SANITY_PROJECT_ID unset) or the
 *  post has no cover image. */
export function urlForImage(image: Post['coverImage']): string | null {
  if (!builder || !image) return null;
  return builder.image(image).width(1200).fit('max').auto('format').url();
}

export type PostSummary = Pick<Post, 'slug' | 'title' | 'excerpt' | 'category' | 'coverImage' | 'publishedAt'>;

const POST_LIST =
  '*[_type == "post" && defined(publishedAt) && defined(slug.current)] | order(publishedAt desc, _id asc)';
const SUMMARY_FIELDS = `"slug": slug.current, title, excerpt, category, coverImage, publishedAt`;

const POST_FIELDS = `
  "slug": slug.current,
  title,
  excerpt,
  content,
  category,
  authorName,
  seoDescription,
  coverImage,
  publishedAt,
  "updatedAt": _updatedAt,
  mainQuery,
  productLink,
  reviewedOn,
  relatedSlugs,
  faq,
  howToSteps
`;

async function sanityFetch<T>(
  type: 'post' | 'job',
  query: string,
  params: Record<string, unknown> = {},
): Promise<T | null> {
  if (!client) return null;
  try {
    return await client.fetch<T>(query, params, {
      next: { revalidate: REVALIDATE_SECONDS, tags: ['sanity-public-' + type] },
    });
  } catch {
    // Studio/API unreachable or misconfigured — pages fall back to an empty
    // list rather than crashing the public site over a content-hub outage.
    return null;
  }
}

export async function getPosts(scope: 'all' | 'latest' = 'all'): Promise<PostSummary[]> {
  const slice = scope === 'latest' ? '[0...3]' : '';
  const posts = await sanityFetch<PostSummary[]>('post', `${POST_LIST}${slice} { ${SUMMARY_FIELDS} }`);
  return posts ?? [];
}

export async function getPostSlugs(): Promise<string[]> {
  return (await sanityFetch<string[]>('post', `(${POST_LIST})[].slug.current`)) ?? [];
}

export async function getPostBySlug(slug: string): Promise<Post | null> {
  return sanityFetch<Post | null>('post', `*[_type == "post" && slug.current == $slug][0] { ${POST_FIELDS} }`, {
    slug,
  });
}

/** Titles/excerpts for a post's `relatedSlugs`, in the order given — for the
 *  "related guides" links at the end of an article. Slugs with no matching
 *  published post (not yet written, or a typo) are silently dropped. */
export async function getRelatedPosts(slugs: string[]): Promise<RelatedPost[]> {
  if (slugs.length === 0) return [];
  const posts = await sanityFetch<RelatedPost[]>(
    'post',
    `*[_type == "post" && defined(publishedAt) && slug.current in $slugs] { "slug": slug.current, title, excerpt }`,
    { slugs },
  );
  if (!posts) return [];
  const bySlug = new Map(posts.map((post) => [post.slug, post]));
  return slugs.map((slug) => bySlug.get(slug)).filter((post): post is RelatedPost => post !== undefined);
}

export type EmploymentType = 'full-time' | 'part-time' | 'contract' | 'internship';

export interface Job {
  slug: string;
  title: string;
  department: string;
  location: string;
  employmentType: EmploymentType;
  summary: string;
  description: PortableTextBlock[];
  postedAt: string | null;
  isOpen?: boolean;
  cvRequired?: boolean;
}

const JOB_FIELDS = `
  "slug": slug.current,
  title,
  department,
  location,
  employmentType,
  summary,
  description,
  postedAt,
  isOpen,
  cvRequired
`;

export async function getOpenJobs(): Promise<Job[]> {
  const jobs = await sanityFetch<Job[]>(
    'job',
    `*[_type == "job" && isOpen != false] | order(postedAt desc) { ${JOB_FIELDS} }`,
  );
  return jobs ?? [];
}

export async function getJobBySlug(slug: string): Promise<Job | null> {
  return sanityFetch<Job | null>('job', `*[_type == "job" && slug.current == $slug][0] { ${JOB_FIELDS} }`, { slug });
}

/** Intake uses the authoritative content API so a recently closed vacancy cannot accept a new application. */
export async function getApplicationVacancy(slug: string): Promise<Pick<Job, 'title' | 'cvRequired'> | null> {
  if (!client) throw new Error('Vacancy configuration unavailable');
  return client
    .withConfig({ useCdn: false, timeout: 3500 })
    .fetch(
      '*[_type == "job" && slug.current == $slug && isOpen != false][0] { title, cvRequired }',
      { slug },
      { cache: 'no-store' },
    );
}

// Public editorial content only. Never merge these with private group meetings or ledgers.

async function publicDocuments<T>(
  query: string,
  schema: ZodType<T, ZodTypeDef, unknown>,
  { slug, cacheSeconds }: { slug?: string; cacheSeconds?: number } = {},
): Promise<T[] | null> {
  if (!client) return [];
  try {
    const rows = await client
      .withConfig({ useCdn: false, perspective: 'published', timeout: 4000 })
      .fetch<unknown[]>(
        query,
        { slug: slug ?? null },
        cacheSeconds
          ? { next: { revalidate: cacheSeconds, tags: ['sanity-public-communityEvent'] } }
          : { cache: 'no-store' },
      );
    return rows.flatMap((row) => {
      const parsed = schema.safeParse(row);
      return parsed.success ? [parsed.data] : [];
    });
  } catch {
    return null;
  }
}

export const getCommunityEvents = ({ home = false, slug }: { home?: boolean; slug?: string } = {}) =>
  publicDocuments(
    `*[_type=="communityEvent" && dateTime(visibleFrom)<=dateTime(now()) && ($slug == null || slug.current == $slug)] | order(startsAt asc) {
   "slug":slug.current,title,summary,organiser,kind,venue,startsAt,endsAt,visibleFrom,status,registrationClosesAt,registrationUrl,ticketPriceKes,soldOut,admission,featured,banner,replayUrl,highlights,gallery
  }`,
    EventSchema,
    { slug, cacheSeconds: home ? 60 : undefined },
  );
export const getStoreProducts = (slug?: string) =>
  publicDocuments(
    `*[_type=="storeProduct" && ($slug == null || slug.current == $slug)] | order(title asc) {"slug":slug.current,title,category,description,photo,delivery,variants[]{label,priceKes,inStock,checkoutUrl}}`,
    ProductSchema,
    { slug },
  );

export const getFundingWatch = () => getRelatedPosts(['d-prize-2027-funding-watch']).catch(() => []);
