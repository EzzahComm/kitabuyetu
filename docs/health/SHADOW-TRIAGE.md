# System health triage (shadow pilot)

The existing `system_health_check` worker remains the owner and continues its
existing alert, recovery and heartbeat behavior. No new scheduler, database
table, API, notification or AI provider is introduced.

The job returns six redacted probe observations: database, Redis, SMS circuit,
overdue queue, failed jobs and M-Pesa callback backlog. Missing probes are
unknown, not healthy. The deterministic v1 policy classifies a failed database,
overdue queue or callback backlog as critical; other failures as warning.
Missing evidence is also retained alongside a known failure. Recommendations
are static, inspect-only suggestions, not actions. The new policy does not
change existing alert thresholds, heartbeat checks or error-spike alerts.

## Safe defaults and review gates

- Unset `SYSTEM_HEALTH_TRIAGE_SHADOW_UNTIL` (UTC ISO timestamp) means off. An
  invalid, past or more-than-24-hour expiry also means off.
- An existing global `feature_flags` row with key
  `system_health_triage_shadow`, enabled, all scopes and 100% rollout is
  additionally required. A missing or disabled flag is off. No seed is added.
- Only a currently claimed platform health job with empty payload may
  record a run. The job and flag rows are locked while committing the audit.
  No tenant-controlled input, public endpoint, model call or customer data.
- The existing job tick budget reserves 15 seconds before starting the
  additional operation, SQL has a short statement timeout, the first
  three job attempts are eligible, and no extra DB connection is attempted
  on a failing database check. There are no new retry jobs.
- One durable `platform_activity_logs` row per job ID, with
  `notify=false` and `aggregate=false`, regardless of classification.
  The unique dedup index makes replay return the original receipt.
  Shadow records bypass the notification emitter because its outage fallback
  can send real messages. No provider or financial effects are added.
- The super-admin activity list can filter event type `SYSTEM_HEALTH_TRIAGE`.
  The title and severity INFO identify an observation; status/description show
  the actual triage classification and proposed inspection. An unrecorded
  result is not a success. The job log reports disabled, blocked,
  budget_exhausted, database_unavailable, recorded, replayed or unrecorded.

## Pilot and rollback

This change does not enable the feature. After code review, CI and approval for a
disposable staging pilot, the owner may configure both gates for one bounded
window, confirm expected audit volume, actual queue latency and zero additional
notification deliveries, and compare recommendations with existing signals.
The audit table is intentionally append-only, so review volume/retention before
repeated pilots. Enabling live or production behavior is a separate decision.

Pause by disabling the flag; in-flight audit-only transactions settle under the
row lock. Remove the expiry from the environment or let it expire. Existing
health checks/alerts continue. No schema or data rollback is necessary; the
patch may be reverted through the ordinary reviewed release process. Do not
delete prior audit evidence or activate notifications for the new event type.
