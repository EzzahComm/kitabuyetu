# Enterprise onboarding and customer health

## Preview setup

Use a disposable preview database with migrations through 239. Set CUSTOMER_HEALTH_ENABLED=true on the preview server and worker only. Keep all PLATFORM_* delivery flags disabled until their provider adapters are provisioned. Opening the dashboard does not write a snapshot, send a message or modify billing.

- An active coordinator sees outstanding steps on /enterprise. The card hides once all applicable steps are complete.
- Platform support and administrators see progress, score and suggested intervention on /admin/organizations/[id]. The score is separate from portfolio lending risk. It never affects entitlements.
- Newly created and existing active organisations with active Enterprise plans are assessed using the same read-only source queries. No imported history or trial changes are required.

## Scoring version 1

The checklist checks for organisation contact details, an active coordinator lead, an additional coordinator when permitted, and an active group link. NGOs, foundations, governments and banks also have an active funding programme step when the plan permits. A faith-based organisation sees ministry wording. Staff administration remains with the platform administrator. The score does not verify that the customer has signed in.

Progress is the percentage of applicable steps complete. Setup contributes up to 70 points. The newest active group grant, active funding programme update or organisation audit action by a current staff member contributes 30 points under seven days, five points from seven to under fourteen days and zero otherwise. No activity means zero recency points. This is a proxy for use and may include staff-assisted work.

Accounts younger than three days are New. Afterwards the bands start at 80 Healthy, 60 Engaged, 40 Needs attention, 20 At risk and 0 Critical. An account below 60 or inactive for seven days qualifies for a follow-up after the initial three days. With no activity, inactivity runs from organisation creation. Review these assumptions against pilot feedback.

## Operations

The existing scheduler queues a deduplicated customer_health_refresh job on ticks from 08:00 through 23:59 Africa/Nairobi. Each job checks up to two pages of 20 due records, releasing row locks between pages and skipping the second page when ten seconds or less remain in the tick. Late or missed records remain eligible on the next run. The platform-only table stores the latest assessment and first completion time. A band or inactivity change, including the first assessment, raises customer.health_changed. First completion raises onboarding.completed. Continuing risk raises customer.followup at most once every seven days. Follow-up time records eligibility, not proof of delivery. Disabled destinations get no backlog.

For pilot verification, obtain separate approval for read-only production access. Match each pilot by verified organisation UUID and check the following against signed agreements. Never infer a start date for legacy coverage or apply a trial reset.

```sql
SELECT organization_id, trial_policy, trial_started_at, trial_ends_at, paid_until
FROM enterprise_coverage WHERE organization_id = ANY($1::uuid[]);
```

For rollback disable CUSTOMER_HEALTH_ENABLED, pause affected workers, preserve receipts and snapshots and reconcile queued platform deliveries. Revert the application commit after draining new job types. Leave the additive schema intact. No production changes are required for local tests.
