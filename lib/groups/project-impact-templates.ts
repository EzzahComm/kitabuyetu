import type { ImpactIndicator, ImpactIndicatorInput } from './project-impact';
import { IMPACT_CSV_HEADER } from './project-impact-csv';

export interface ImpactTemplate {
  id: 'wein' | 'water';
  version: 1;
  title: string;
  description: string;
  definitions: readonly ImpactIndicatorInput[];
}

// Versioned, definitions-only catalog. Never add private observations, locations,
// target commitments, consent claims, partner grants or actual project records here.
export const IMPACT_TEMPLATES = [
  {
    id: 'wein',
    version: 1,
    title: 'WEIN / women entrepreneurs and nutrition',
    description:
      'Start with the six monthly reporting definitions used in the WEIN aggregate pilot. They monitor business performance, not confirmed nutrition outcomes.',
    definitions: [
      {
        code: 'production_cost',
        version: 1,
        name: 'Reported production cost',
        definition: 'Total reported production cost from the ACDT monthly workbook, not total business expenditure.',
        unit: 'KES',
        cadence: 'monthly',
        aggregation: 'sum',
        target: null,
        ownerLabel: 'Project reporting officer',
      },
      {
        code: 'sales',
        version: 1,
        name: 'Reported sales',
        definition: 'Total recorded sales in the ACDT monthly report, not reconciled receipts.',
        unit: 'KES',
        cadence: 'monthly',
        aggregation: 'sum',
        target: null,
        ownerLabel: 'Project reporting officer',
      },
      {
        code: 'reported_profit',
        version: 1,
        name: 'Reported profit',
        definition: 'Workbook sales less reported production cost. Not independently audited net income.',
        unit: 'KES',
        cadence: 'monthly',
        aggregation: 'sum',
        target: null,
        ownerLabel: 'Project reporting officer',
      },
      {
        code: 'positive_sales_records',
        version: 1,
        name: 'Records with positive sales',
        definition:
          'Number of entrepreneur rows with sales greater than zero in the period. Not verified unique beneficiaries across periods.',
        unit: 'records',
        cadence: 'monthly',
        aggregation: 'non_additive',
        target: null,
        ownerLabel: 'Project reporting officer',
      },
      {
        code: 'zero_sales_records',
        version: 1,
        name: 'Records with zero sales',
        definition:
          'Number with recorded zero sales in the period; zero does not establish inactivity or non-reporting.',
        unit: 'records',
        cadence: 'monthly',
        aggregation: 'non_additive',
        target: null,
        ownerLabel: 'Project reporting officer',
      },
      {
        code: 'missing_sales_records',
        version: 1,
        name: 'Records with blank sales',
        definition: 'Count of blank sales cells in the source period, not zero sales.',
        unit: 'records',
        cadence: 'monthly',
        aggregation: 'non_additive',
        target: null,
        ownerLabel: 'Project reporting officer',
      },
    ],
  },
  {
    id: 'water',
    version: 1,
    title: 'Water and sanitation / Ndengelwa-style project',
    description:
      'Proposed definitions for review by water-project officers. No Ndengelwa results, targets, locations or beneficiary counts are supplied.',
    definitions: [
      {
        code: 'functional_water_points',
        version: 1,
        name: 'Functional water points',
        definition:
          'Count of project water points verified functional at the end of the period. Do not count planned or unverified installations.',
        unit: 'points',
        cadence: 'monthly',
        aggregation: 'latest',
        target: null,
        ownerLabel: 'Water project reporting officer',
      },
      {
        code: 'water_delivered_litres',
        version: 1,
        name: 'Measured water delivered',
        definition:
          'Volume delivered during the reporting period in litres, supported by meter readings or a documented measurement method; no estimates presented as measurements.',
        unit: 'litres',
        cadence: 'monthly',
        aggregation: 'sum',
        target: null,
        ownerLabel: 'Water project reporting officer',
      },
      {
        code: 'households_served',
        version: 1,
        name: 'Households served (period)',
        definition:
          'Distinct households served within the period using a verified counting methodology. Not an unduplicated count across periods.',
        unit: 'households',
        cadence: 'monthly',
        aggregation: 'non_additive',
        target: null,
        ownerLabel: 'Water project reporting officer',
      },
      {
        code: 'water_quality_tests',
        version: 1,
        name: 'Water quality tests completed',
        definition:
          'Number of distinct completed water quality tests in the period with recorded laboratory or approved field evidence.',
        unit: 'tests',
        cadence: 'monthly',
        aggregation: 'sum',
        target: null,
        ownerLabel: 'Water project reporting officer',
      },
      {
        code: 'water_quality_tests_passing',
        version: 1,
        name: 'Water quality tests meeting criteria',
        definition:
          'Number of completed tests meeting the applicable documented criteria; report the criteria and test denominator in the source. Does not establish all delivered water is safe.',
        unit: 'tests',
        cadence: 'monthly',
        aggregation: 'sum',
        target: null,
        ownerLabel: 'Water project reporting officer',
      },
      {
        code: 'downtime_hours',
        version: 1,
        name: 'Water service downtime',
        definition:
          'Total measured service outage hours for a single defined service scope in the period. Do not add overlapping outages or infer availability without a documented denominator.',
        unit: 'hours',
        cadence: 'monthly',
        aggregation: 'sum',
        target: null,
        ownerLabel: 'Water project reporting officer',
      },
    ],
  },
] as const satisfies readonly ImpactTemplate[];

export function getImpactTemplate(id: ImpactTemplate['id'], version: number): ImpactTemplate | undefined {
  return IMPACT_TEMPLATES.find((item) => item.id === id && item.version === version);
}

// PostgreSQL returns numeric targets at a fixed scale. Compare decimal strings
// without floating point rounding, and compare every immutable definition field.
const canonicalTarget = (value: string | null): string | null => {
  if (value === null) return null;
  const [whole, fraction = ''] = value.split('.');
  const trimmed = fraction.replace(/0+$/, '');
  return whole === '-0' && !trimmed ? '0' : trimmed ? whole + '.' + trimmed : whole;
};

export function planImpactTemplate(template: ImpactTemplate, existing: readonly ImpactIndicator[]) {
  return template.definitions.map((definition) => {
    const prior = existing.find((i) => i.code === definition.code && i.version === definition.version);
    const newer = existing.some((i) => i.code === definition.code && i.version > definition.version);
    const status = newer
      ? 'conflict'
      : !prior
        ? 'missing'
        : prior.name === definition.name &&
            prior.definition === definition.definition &&
            prior.unit === definition.unit &&
            prior.cadence === definition.cadence &&
            prior.aggregation === definition.aggregation &&
            canonicalTarget(prior.target) === canonicalTarget(definition.target) &&
            prior.ownerLabel === definition.ownerLabel
          ? 'present'
          : 'conflict';
    return { definition, status } as const;
  });
}

/** Starter only: officers must enter real dates, readings and source references. */
export function impactTemplateStarterCsv(template: ImpactTemplate): string {
  const header = IMPACT_CSV_HEADER.join(',');
  return [header, ...template.definitions.map((d) => `${d.code},${d.version},,,,`)].join('\r\n') + '\r\n';
}
