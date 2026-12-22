# Group activation and retention | Internal review

The existing clickup_scan job polls committed registrations. No work runs on the registration request. At most five changed groups per scan receive a Customer Success task or an update on their original task. The dedicated growth: key and title keep these separate from the Enterprise enrollment digest. Match the code to the full Kitabu Yetu group UUID without hyphens. The code is pseudonymous. Keep the list private.

## Enable in an isolated preview first

1. Use a preview database with migration 242 and synthetic groups. Verify the existing scheduler and worker. Confirm access to the dedicated private Kitabu Yetu space in workspace 90152560576 and its Customer Success list. Use separate preview credentials. Configure CLICKUP_SPACE_ID, CLICKUP_CUSTOMER_LIST and server-only CLICKUP_API_TOKEN. Verify membership and list sharing manually.
2. Set KY_GROUP_GROWTH_SINCE to a UTC ISO timestamp with Z. Start with a new synthetic registration after that timestamp. This is a lower bound for new tasks. Existing mapped groups remain monitored for changes. Set PLATFORM_CLICKUP_ENABLED and CLICKUP_GROUP_GROWTH to true after checking other flags. With KY_GROUP_REVIEW_HOOK empty only ClickUp is used.
3. Use an isolated copy of Zapier draft revision 2 (docs/zapier/group-review.ts.txt) for preview. Select Webhooks by Zapier Catch Hook, no child key. Publish the preview copy and store the private catch URL in KY_GROUP_REVIEW_HOOK on the server. Only HTTPS hooks.zapier.com/hooks/catch/<account>/<hook>/ is accepted. Never paste the URL into chat or a task. Adding the hook after ClickUp-only operation rechecks mapped tasks. Validate the returned task ID, reference, milestone and send=false against current app records. No inbound webhook has authority to change accounts or contact customers.
4. Confirm exactly one task across two scans, update on verification, suppression on deactivation and no Enterprise digest match. HTTP acceptance alone does not verify the Zapier run. Check run history. Review any reservation without task_id manually before replay. Pending hook failures can repeat, so use the returned key for deduplication before adding downstream side effects. Catch Hook input is untrusted. No automatic messages are configured.
5. Production rollout requires a reviewed cutoff, approved private destination and deployment. A historical cutoff includes existing groups. Start a new cohort first. Turn off CLICKUP_GROUP_GROWTH to stop new scans and disable the Zap separately. Review in-flight jobs and existing tasks. No automatic cleanup.

## Operating rules

Review pending verification on registration and days 1, 3, 7, 14, 30 and 31+. Missed stages collapse to the current stage. Review activation, then days 7 and 30 after activation. These are review points, never proof of product use or payment. Check logs for first meaningful activity and repeat use at least seven days later. Review closed tasks manually if a milestone changes. No automatic reopening. Deactivated, suspended and suspected test groups are excluded or marked for suppression on existing tasks. Name matching is only a heuristic.

For each task verify the actual group, officer, channel consent, opt-outs, cooldown, prior delivery, and applicable language and template approval in Kitabu Yetu. Hold on any ambiguity. No sending is authorized by this workflow. Proposed Kumbusha SMS drafts for review only:

- EN — Kitabu Yetu: Need help finishing group setup? Open Kitabu Yetu and follow the verification steps. Never share your code.
- SW — Kitabu Yetu: Unahitaji msaada wa kusajili kikundi? Fungua Kitabu Yetu na ufuate hatua za uthibitishaji. Usimpe mtu msimbo wako.

Check final sender, opt-out footer and single-segment provider pricing before approval. Staff may use an approved WhatsApp template only after the same review. Keep member contacts in the app.

## Checks

Run node_modules/.bin/jest --runInBand --runTestsByPath __tests__/unit/services/group-growth.test.ts and node_modules/.bin/tsc --noEmit. Mocked integrations are separate from a live provider test. The 22 December 2026 aggregate dry run across historical records returned 1 registration, 4 day-three, 7 stalled, 1 activated, 1 activation timestamp check and 14 thirty-day reviews.
