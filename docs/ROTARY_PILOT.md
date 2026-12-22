# Rotary club pilot

## Release scope

This focused release brings the Rotary club tools onto the current production branch. The earlier consolidated release candidate also contains these tables under a different migration version; reconcile that candidate before merging it so the same schema is not applied twice. The club must have a verified group account, meeting access and an agreed hostname before activation.

## Enable in staging

1. Apply migration 255 (`20261222190000_255_club_service.sql`) before deploying the app. Verify that the application uses the restricted tenant connection. Confirm both new tables enforce row-level security.
2. Review existing groups using `rotary-club@1`. This release shares the `workspace_templates` flag and exposes the tools to eligible meeting managers in **all** groups already using that template. Limit the flag to approved group IDs.
3. Use a Bookkeeper workspace with Meetings enabled. Have the chairperson choose the Rotary club template in workspace settings. No additional subscription or new user role is created.
4. Open **Meetings → Committees & volunteers** with `meetings.manage`. Check a regular member and a second group cannot read or change the roster.

## Acceptance checks

- Assign an active member as committee chair. Their account permissions must stay unchanged. Remove and reassign to change the title.
- Compare attendance with the last 90 days of completed club meetings. Present and late count as attended. The denominator counts explicit marks including excused absences. Unmarked meetings are omitted. This is a club summary, not committee-specific attendance or an official Rotary compliance calculation.
- Create a one-place shift using the officer's local time. Assign a volunteer and verify the capacity limit. After the start, record 90 minutes and check the total shows 1h 30m. Zero means absent. Clear and save to undo a mark before removing an assignment.
- Confirm records before archiving. Archived rosters stay read-only. Check the audit log for club actions. The workflow sends no messages and posts no fines or ledger entries.

## Pause access

Deselect the template for that group or remove the group from the flag's allowed list. This also affects template terminology. Refresh the dashboard and verify the API denies access. Keep the tables and audit history for reactivation.
