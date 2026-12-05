import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';
import { redis } from '@/lib/redis';
import { env } from '@/lib/env';
import { AppError, ValidationError } from '@/lib/utils/errors';

export const MAX_CV_BYTES = 4 * 1024 * 1024;
const MAX_APPLICATION_BYTES = MAX_CV_BYTES + 32 * 1024;

function limit(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isSafeInteger(value) && value > 0 ? value : fallback;
}

function key(scope: string, value: string): string {
  const digest = createHmac('sha256', env.JWT_SECRET).update(value).digest('hex');
  return `${process.env.REDIS_PREFIX ?? 'ky:'}careers:${scope}:${digest}`;
}

// Check all buckets and increment them together. Rejected IP requests never spend global capacity.
const reserve = `
  local wait = 0
  for i,key in ipairs(KEYS) do
    local current = tonumber(redis.call('GET', key) or '0')
    if current >= tonumber(ARGV[(i-1)*2+1]) then
      wait = math.max(wait, redis.call('TTL', key), 1)
    end
  end
  if wait > 0 then return wait end
  for i,key in ipairs(KEYS) do
    if redis.call('INCR', key) == 1 then redis.call('EXPIRE', key, ARGV[(i-1)*2+2]) end
  end
  return 0
`;

async function capacity(keys: string[], values: number[]) {
  try {
    return await redis.eval<number[], number>(reserve, keys, values);
  } catch {
    throw new AppError(
      'Applications are temporarily unavailable. Please try again shortly.',
      'ADMISSION_UNAVAILABLE',
      503,
    );
  }
}

export function reserveApplicationIp(req: Request) {
  const ip = process.env.VERCEL === '1' ? (req.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim() ?? '') : '';
  // A missing or malformed trusted header shares a single bucket.
  return capacity(
    [key('ip', isIP(ip) ? ip.toLowerCase() : 'unknown'), key('global', 'application')],
    [limit('CAREERS_IP_ATTEMPTS_PER_10M', 5), 600, limit('CAREERS_GLOBAL_ATTEMPTS_PER_10M', 120), 600],
  );
}

export function reserveApplicationEmail(email: string, role: string) {
  return capacity(
    [key('address-role', JSON.stringify([email, role]))],
    [limit('CAREERS_EMAIL_ROLE_ATTEMPTS_PER_HOUR', 3), 3600],
  );
}

export async function readApplicationForm(req: Request): Promise<FormData> {
  const type = req.headers.get('content-type') ?? '';
  if (!type.toLowerCase().startsWith('multipart/form-data;'))
    throw new ValidationError('Send the application form as multipart data.');
  if (Number(req.headers.get('content-length')) > MAX_APPLICATION_BYTES) {
    throw new AppError('Application upload exceeds the size limit.', 'PAYLOAD_TOO_LARGE', 413);
  }
  const reader = req.body?.getReader();
  if (!reader) throw new ValidationError('The application is empty.');

  const chunks: Uint8Array[] = [];
  let total = 0;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    void reader.cancel().catch(() => {});
  }, 10000);

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (timedOut) throw new AppError('The upload timed out. Please try again.', 'UPLOAD_TIMEOUT', 408);
      if (done) break;
      total += value.byteLength;
      if (total > MAX_APPLICATION_BYTES) {
        void reader.cancel().catch(() => {});
        throw new AppError('Application upload exceeds the size limit.', 'PAYLOAD_TOO_LARGE', 413);
      }
      chunks.push(value);
    }
  } finally {
    clearTimeout(timer);
    reader.releaseLock();
  }

  try {
    return await new Response(Buffer.concat(chunks), { headers: { 'Content-Type': type } }).formData();
  } catch {
    throw new ValidationError('The application form could not be read.');
  }
}

export async function readCv(file: FormDataEntryValue | null) {
  if (file === null || (typeof file !== 'string' && file.size === 0)) return undefined;
  if (typeof file === 'string' || file.size > MAX_CV_BYTES || !/\.pdf$/i.test(file.name)) {
    throw new ValidationError('Upload a PDF CV of up to 4 MB.');
  }
  const buffer = Buffer.from(await file.arrayBuffer());
  if (
    !/^%PDF-[12]\.\d/.test(buffer.subarray(0, 9).toString('ascii')) ||
    !/%%EOF\s*$/.test(buffer.subarray(-1024).toString('latin1'))
  ) {
    throw new ValidationError('The uploaded CV is not a valid PDF.');
  }
  return buffer;
}
