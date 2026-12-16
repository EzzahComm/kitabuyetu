const formatKes = (amount: number) => `KES ${amount.toLocaleString('en-KE')}`;

function serviceRate(amount: number, unit: string, startingAt = false) {
  return {
    amount,
    unit,
    price: `${startingAt ? 'From ' : ''}${formatKes(amount)} ${unit}`,
  };
}

export const ENTERPRISE_SETUP_SERVICES = [
  {
    category: 'website',
    name: 'Website development',
    ...serviceRate(25_000, 'one-time'),
    description:
      'Up to five pages using your supplied content and branding, with a mobile layout, contact form and a link to Kitabu Yetu registration. The site is hosted separately.',
  },
  {
    category: 'setup',
    name: 'SMS sender ID registration',
    ...serviceRate(13_000, 'per sender ID'),
    description:
      'Application preparation, submission and coordination with the SMS provider. Activation requires provider approval. SMS credits are billed separately.',
  },
  {
    category: 'setup',
    name: 'Assisted onboarding',
    ...serviceRate(10_000, 'one-time'),
    description: 'Help setting up your workspace, preparing branded invitation copy and testing the signup links.',
  },
  {
    category: 'website',
    name: 'Managed website hosting and maintenance',
    ...serviceRate(3_000, 'per month', true),
    description: 'Hosting, backups, updates and minor edits within the agreed scope.',
  },
  {
    category: 'website',
    name: 'Domain purchase or renewal',
    amount: null,
    unit: 'Registrar cost',
    price: 'Registrar cost',
    description: 'For new domains and renewals. An existing domain can normally be used for a subdomain.',
  },
  {
    category: 'setup',
    name: 'Custom API integration',
    ...serviceRate(25_000, 'one-time', true),
    description:
      'Scope a connection between Kitabu Yetu and one external system, such as a CRM or programme management platform.',
  },
  {
    category: 'setup',
    name: 'Custom M-Pesa PayBill integration and automation',
    ...serviceRate(25_000, 'one-time per integration'),
    description:
      'Configure your approved PayBill and agree how payment notifications, matching and reconciliation will work. Safaricom charges are separate.',
  },
  {
    category: 'setup',
    name: 'Bank integration and automation',
    ...serviceRate(100_000, 'one-time per integration'),
    description:
      'Implement and test an agreed workflow for one bank connection. Supported actions depend on the bank’s APIs, approvals and credentials. Bank charges are separate.',
  },
] as const;
