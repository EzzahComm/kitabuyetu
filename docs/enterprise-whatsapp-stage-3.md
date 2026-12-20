# Enterprise WhatsApp lifecycle

## Preview and controls

Apply migration 240 after 239 in an isolated database. Keep production unchanged. Set WHATSAPP_LIFECYCLE_ENABLED=true for the preferences panel and inbound handlers. Leave WHATSAPP_LIFECYCLE_SENDS=false for preview. The additional send switch protects the existing organisation messaging service even if its shared Meta credentials and template gateway are live.

Only active organisation leads with a verified Kenyan mobile and the existing account WhatsApp preference enabled may subscribe. Use Enterprise → Billing. Billing and onboarding each require explicit consent. A new organisation alone does not authorise contact. A welcome goes to an eligible lead only in the first three trial days. The activation reminder concerns unfinished setup. This flow cannot invite an unregistered administrator by WhatsApp.

Each decision is bound to the membership and a hash of the current number. Phone hashes remain personal data. The history records language, source, time and preferences. STOP, UNSUBSCRIBE and ACHA disable both lifecycle categories across organisations sharing that number. Retain the existing inbound setting for tenant messages. Role, membership, phone, global preference, applicable milestone, template and consent are checked again at dispatch.

## Template review

These are English drafts, not approved Meta templates. Obtain separate approval per language and confirm the actual category with Meta. Use approved static buttons pointing to the authenticated Enterprise dashboard or billing page. Never include session tokens, private balances or payment instructions in a URL. Use the organisation name as body parameter 1. Parameter 2 is shown below. Replace names only in the server-side registry. Example for two independently approved templates:

```json
{ "welcome.en": "ky_welcome_en", "welcome.sw": "ky_welcome_sw" }
```

Set WHATSAPP_LIFECYCLE_TEMPLATES to the full JSON map. Keys use the milestone plus en or sw. Missing entries suppress the message. No fallback to free text. Ensure the approved template language code matches the selected language.

| Key                              | English body draft                                                                                     |
| -------------------------------- | ------------------------------------------------------------------------------------------------------ |
| welcome                          | Welcome to Kitabu Yetu, {{1}}. Open your Enterprise dashboard to start setting up your organisation.   |
| activation                       | Your setup for {{1}} has started. Open your checklist to see the next step.                            |
| setup                            | Need help setting up {{1}}? Review the remaining tasks on your dashboard.                              |
| checkin                          | How is Kitabu Yetu working for {{1}}? Contact support if you need help.                                |
| review                           | Your setup for {{1}} is {{2}}% complete. Review your checklist to plan the next steps.                 |
| summary                          | The setup checklist for {{1}} is {{2}}% complete. Review your Enterprise plan before the trial ends.   |
| expiring                         | The Enterprise trial for {{1}} ends on {{2}}. Review your subscription in Billing.                     |
| invoice                          | An invoice is available for {{1}}. Your current coverage ends on {{2}}. Sign in to review the invoice. |
| renewal_14, renewal_7, renewal_3 | Enterprise coverage for {{1}} ends on {{2}}. Review renewal options in Billing.                        |
| final                            | Coverage for {{1}} ends on {{2}}. Sign in to check your subscription.                                  |
| expired                          | The coverage period for {{1}} ended on {{2}}. Check your current status in Billing.                    |
| overdue                          | Coverage for {{1}} ended on {{2}}. Open Billing to review any outstanding amount.                      |
| receipt                          | Payment for {{1}} has been confirmed for invoice {{2}}. Your receipt is available in Billing.          |

Include an opt-out footer on onboarding and promotional templates. Confirm content, privacy, retention, recipients and costs before any live trial. Approval is operator-managed. The registry does not query Meta for approval status.

## Scheduling and recovery

The existing Nairobi scheduler initiates scans from 08:00 to 19:59. Queued work may finish later. Each job scans up to two pages of 25 preferences, skipping the second page if ten seconds or less remain in the tick. Each preference becomes eligible again after 15 minutes. Monitor backlog for larger deployments. The scan requires the existing configured WhatsApp client, WHATSAPP_LIVE_SENDS, WHATSAPP_TEMPLATE_SENDS_ENABLED and both lifecycle flags. No wallet intent, hold, credit or debit is created.

Trial days 0, 3, 7, 14, 30 and 45 use the stored start. Missing start dates suppress age-based messages. Setup and progress reminders require Stage 2 health snapshots. Completion suppresses incomplete setup tips. Invoice notices require an actual unpaid invoice. Stage 4 will provide advance invoices. Payment confirmations use settled invoices from the last 24 hours since the latest preference change and take priority. Renewals use the paid-through date. No automatic activation or grace-period change occurs here.

Only one non-receipt reminder per membership is queued within 23 hours. Database keys prevent repeats in a cycle. Confirmed rate limits use the existing job backoff, up to five attempts. Check terminal job failures as well as message state. Never retry an ambiguous network response or an interrupted dispatch without provider reconciliation. The existing signed Meta webhook matches business, sender and recipient, then provider ID or the ky: correlation value. Accepted is distinct from delivered.

```sql
SELECT milestone, status, count(*), min(updated_at) AS oldest
FROM enterprise_wa_messages GROUP BY milestone,status;
```

To pause, set WHATSAPP_LIFECYCLE_SENDS=false on schedulers and workers. Keep the feature enabled for opt-outs and callbacks. Drain or review pending jobs before reverting code. Retain consent evidence and message keys. Do not roll back payments, shared WhatsApp configuration or customer wallets.
