import { z } from 'zod/v3';
import { AppError } from '@/lib/utils/errors';
import { NextRequest } from 'next/server';
import { acceptingVacancy } from '@/lib/services/hr-vacancies';
import { submitApplication } from '@/lib/services/careers.service';
import {
  readApplicationForm,
  readCv,
  reserveApplicationEmail,
  reserveApplicationIp,
} from '@/lib/services/careers-admission';
import { SubmitApplicationSchema } from '@/lib/validators/careers.schema';
import { created, errorResponse, handleError, notFound } from '@/lib/utils/response';

export const dynamic = 'force-dynamic';

function busy(seconds: number, status: 429 | 503) {
  const result = errorResponse(
    'Applications are temporarily unavailable. Please try again shortly.',
    'INTAKE_BUSY',
    status,
  );
  result.headers.set('Retry-After', String(seconds));
  return result;
}

export async function POST(req: NextRequest): Promise<Response> {
  try {
    const wait = await reserveApplicationIp(req);
    if (wait > 0) return busy(wait, 429);
    const form = await readApplicationForm(req);
    const input = SubmitApplicationSchema.parse({
      jobSlug: form.get('jobSlug'),
      jobTitle: form.get('jobTitle'),
      applicantName: form.get('applicantName'),
      applicantEmail: form.get('applicantEmail'),
      applicantPhone: form.get('applicantPhone') || undefined,
      coverNote: form.get('coverNote') || undefined,
    });
    const vacancy = await acceptingVacancy(input.jobSlug).catch(() => undefined);
    if (vacancy === undefined) return busy(60, 503);
    if (!vacancy) return notFound('This vacancy is no longer accepting applications.');
    const resume = await readCv(form.get('resume'));
    if (vacancy.cvRequired && !resume)
      return errorResponse('A PDF CV is required for this vacancy.', 'CV_REQUIRED', 422);

    // Invalid or incomplete CVs should not consume the address/vacancy allowance.
    const addressWait = await reserveApplicationEmail(input.applicantEmail, input.jobSlug);
    if (addressWait > 0) return busy(addressWait, 429);

    const application = await submitApplication({ ...input, jobTitle: vacancy.title }, resume);
    if (!application?.id) return busy(60, 503);
    return created({ status: 'submitted' });
  } catch (error) {
    if (error instanceof Error && 'statusCode' in error && error.statusCode === 503) return busy(60, 503);
    if (error instanceof AppError || error instanceof z.ZodError) return handleError(error);
    return busy(60, 503);
  }
}
