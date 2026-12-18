// Both SQL fragments expect c = enterprise_coverage. Only server configuration
// chooses the fragment. Legacy coverage has no enrolled policy.
export const lifecycleEnabled = () => process.env.ENTERPRISE_BILLING_LIFECYCLE_ENABLED === 'true';
export function graceEndSql() {
  return lifecycleEnabled()
    ? "greatest(c.trial_ends_at,c.paid_until) + coalesce(c.grace_days,0)*interval '24 hours'"
    : 'greatest(c.trial_ends_at,c.paid_until)';
}
