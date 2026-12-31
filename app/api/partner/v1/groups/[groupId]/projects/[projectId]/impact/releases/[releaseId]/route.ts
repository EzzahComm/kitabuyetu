import { z } from 'zod/v3';
import { authenticateEnterpriseClient } from '@/lib/enterprise-integration/auth';
import { enterpriseResponse } from '@/lib/enterprise-integration/response';
import { readEnterpriseImpactRelease } from '@/lib/enterprise-integration/impact';

const paramsSchema = z.object({
  groupId: z.string().uuid(),
  projectId: z.string().uuid(),
  releaseId: z.string().uuid(),
});
export function GET(
  request: Request,
  context: { params: Promise<{ groupId: string; projectId: string; releaseId: string }> },
) {
  return enterpriseResponse(async () => {
    const client = await authenticateEnterpriseClient(request, 'impact.read');
    const { groupId, projectId, releaseId } = paramsSchema.parse(await context.params);
    return readEnterpriseImpactRelease(client, groupId, projectId, releaseId);
  });
}
