import { renderToStaticMarkup } from 'react-dom/server';
import ProjectImpactPage from '@/app/(dashboard)/projects/[projectId]/impact/page';
import type { ImpactPage } from '@/lib/groups/project-impact';

let mockRole = 'chairperson',
  mockUser = 'maker';
const mockPage: ImpactPage = {
  enabled: true,
  project: { id: 'project', name: 'Synthetic project' },
  page: 1,
  hasNext: false,
  selectedImportId: 'batch',
  indicators: [
    {
      id: 'indicator',
      code: 'sales',
      version: 1,
      name: 'Sales',
      unit: 'KES',
      definition: 'Synthetic sales',
      aggregation: 'sum',
      cadence: 'monthly',
      target: null,
      ownerLabel: 'Officer',
    },
  ],
  imports: [
    {
      id: 'batch',
      sourceLabel: 'Synthetic source',
      sourceVersion: 'v1',
      status: 'pending',
      createdBy: 'maker',
      createdAt: '2026-01-01',
      reviewedAt: null,
      reviewedBy: null,
      valueCount: 2,
      locationCount: 0,
    },
  ],
  values: [
    {
      id: 'zero',
      indicatorId: 'indicator',
      importId: 'batch',
      periodStart: '2026-01-01',
      periodEnd: '2026-01-31',
      value: '0',
      sourceRef: 'Row A',
      sourceLabel: 'Synthetic source',
      sourceVersion: 'v1',
      status: 'pending',
    },
    {
      id: 'blank',
      indicatorId: 'indicator',
      importId: 'batch',
      periodStart: '2026-02-01',
      periodEnd: '2026-02-28',
      value: null,
      sourceRef: 'Row B',
      sourceLabel: 'Synthetic source',
      sourceVersion: 'v1',
      status: 'pending',
    },
  ],
  locations: [],
};
jest.mock('next/navigation', () => ({ useParams: () => ({ projectId: 'project' }) }));
jest.mock('@/lib/auth/context', () => ({
  useAuth: () => ({ user: { groupId: 'group', id: mockUser, groupRole: mockRole }, sessionRevision: 0 }),
  isTenantUser: () => true,
}));
jest.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: mockPage, isPending: false, isError: false }),
  useMutation: () => ({ isPending: false, isError: false, mutate: jest.fn() }),
  useQueryClient: () => ({ invalidateQueries: jest.fn() }),
}));
jest.mock('@/lib/api/client', () => ({ api: {} }));
describe('Project Impact private workspace entry', () => {
  beforeEach(() => {
    mockRole = 'chairperson';
    mockUser = 'maker';
  });
  it('shows selected project, source, zero and missing separately; maker cannot review', () => {
    const markup = renderToStaticMarkup(<ProjectImpactPage />);
    expect(markup).toContain('Synthetic project');
    expect(markup).toContain('Synthetic source');
    expect(markup).toContain('Missing');
    expect(markup).toContain('Second officer required');
    expect(markup).not.toContain('Approve internal data');
    expect(markup).toContain('Not an approved result');
    expect(markup).toContain('Open prepared aggregate CSV or JSON');
  });
  it('shows review controls to another officer', () => {
    mockRole = 'treasurer';
    mockUser = 'reviewer';
    expect(renderToStaticMarkup(<ProjectImpactPage />)).toContain('Approve internal data');
  });
  it('denies non-officers and hides report data', () => {
    mockRole = 'member';
    const markup = renderToStaticMarkup(<ProjectImpactPage />);
    expect(markup).toContain('authorized project officers');
    expect(markup).not.toContain('Synthetic source');
  });
});
