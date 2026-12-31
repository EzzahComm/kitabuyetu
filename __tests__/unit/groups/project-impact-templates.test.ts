import { ImpactActionSchema, ImpactIndicatorSchema, type ImpactIndicator } from '@/lib/groups/project-impact';
import {
  getImpactTemplate,
  IMPACT_TEMPLATES,
  impactTemplateStarterCsv,
  planImpactTemplate,
} from '@/lib/groups/project-impact-templates';

describe('Impact project starter catalog', () => {
  it('has versioned, valid, distinct definitions with no committed targets or observations', () => {
    for (const template of IMPACT_TEMPLATES) {
      expect(template.version).toBe(1);
      expect(template.definitions).toHaveLength(6);
      expect(new Set(template.definitions.map((d) => d.code)).size).toBe(6);
      for (const definition of template.definitions) {
        expect(ImpactIndicatorSchema.parse(definition)).toEqual(definition);
        expect(definition.target).toBeNull();
      }
      expect(planImpactTemplate(template, []).every((row) => row.status === 'missing')).toBe(true);
    }
    expect(getImpactTemplate('wein', 2)).toBeUndefined();
    expect(getImpactTemplate('water', 1)?.definitions.find((d) => d.code === 'households_served')?.aggregation).toBe(
      'non_additive',
    );
    expect(
      getImpactTemplate('wein', 1)?.definitions.find((d) => d.code === 'positive_sales_records')?.aggregation,
    ).toBe('non_additive');
  });
  it('generates a blank reporting starter with only indicator codes and versions', () => {
    const lines = impactTemplateStarterCsv(IMPACT_TEMPLATES[0]).trim().split('\r\n');
    expect(lines[0]).toBe('indicator_code,indicator_version,period_start,period_end,value,source_ref');
    expect(lines).toHaveLength(7);
    lines.slice(1).forEach((row) => {
      const cells = row.split(',');
      expect(cells).toHaveLength(6);
      expect(cells.slice(2)).toEqual(['', '', '', '']);
    });
  });
  it('distinguishes existing exact definitions from a collision rather than overwriting', () => {
    const template = IMPACT_TEMPLATES[0];
    const existing: ImpactIndicator[] = [
      { id: 'exact', ...template.definitions[0] },
      { id: 'conflict', ...template.definitions[1], definition: 'Different meaning' },
    ];
    expect(planImpactTemplate(template, [{ id: 'newer', ...template.definitions[0], version: 2 }])[0].status).toBe(
      'conflict',
    );
    expect(planImpactTemplate(template, existing).map((row) => row.status)).toEqual([
      'present',
      'conflict',
      'missing',
      'missing',
      'missing',
      'missing',
    ]);
  });
  it('requires explicit definition-only confirmation and rejects arbitrary template data', () => {
    const request = {
      action: 'template',
      projectId: '10000000-0000-4000-8000-000000000001',
      templateId: 'water',
      templateVersion: 1,
      confirmDefinitionsOnly: true,
    };
    expect(ImpactActionSchema.safeParse(request).success).toBe(true);
    for (const invalid of [
      { ...request, confirmDefinitionsOnly: false },
      { ...request, templateId: 'anything' },
      { ...request, templateVersion: 0 },
      { ...request, groupId: 'other' },
      { ...request, values: [{ value: '1' }] },
      { ...request, target: '100' },
    ])
      expect(ImpactActionSchema.safeParse(invalid).success).toBe(false);
  });
});
