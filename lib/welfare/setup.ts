export type SetupCounts = {
  members: number;
  reviewers: number;
  approvals: number;
  schemes: number;
  confirmed: boolean;
};
export function pilotChecks(counts: SetupCounts, sw = false) {
  // A reviewer cannot vote on their own claim.
  const reviewers = counts.approvals + 1;
  return [
    {
      key: 'members',
      done: counts.members >= reviewers,
      label: sw
        ? `Wanachama hai · ${counts.members} (angalau ${reviewers} kwa mwombaji na wakaguzi)`
        : `Active members · ${counts.members} (at least ${reviewers} needed for a claimant and reviewers)`,
    },
    {
      key: 'review',
      done: counts.reviewers >= reviewers,
      label: sw
        ? `Wasimamizi wa ustawi · ${counts.reviewers} (lengo ni ${reviewers} ili wasimamizi pia waweze kuomba msaada)`
        : `Welfare managers · ${counts.reviewers} (aim for ${reviewers} so managers can also request support)`,
    },
    {
      key: 'scheme',
      done: counts.schemes > 0,
      label: sw
        ? 'Unda mpango wenye kikomo cha msaada na masharti ya kuidhinisha au endelea na Ustawi wa jumla.'
        : 'Set up a scheme with benefit limits and approval rules, or continue with General welfare.',
    },
    {
      key: 'receipt',
      done: counts.confirmed,
      label: sw
        ? 'Mchango wa kwanza wa M-Pesa umethibitishwa na kurekodiwa.'
        : 'First confirmed M-Pesa contribution recorded',
    },
  ];
}
export type CollectionHealth = { stale: number; failed: number; unmatched: number };
export type CollectionMode = 'sandbox' | 'production' | 'off';
export type PilotSetup = SetupCounts & {
  ledger: boolean;
  notices: boolean;
  health: CollectionHealth;
  mode: CollectionMode;
  payout: { enabled: boolean; minAmount: number };
};
