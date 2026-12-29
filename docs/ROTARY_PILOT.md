# Rotary club pilot

## Release scope

This focused release brings the Rotary club tools onto the current production branch. The earlier consolidated release candidate also contains these tables under a different migration version; reconcile that candidate before merging it so the same schema is not applied twice. The club must have a verified group account, meeting access and an agreed hostname before activation.

## Enable in staging

1. Apply migration 255 (`20261222163510_255_club_service.sql`) before deploying the app. Verify that the application uses the restricted tenant connection. Confirm both new tables enforce row-level security.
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

## Rotary member profiles and annual leadership

Apply migration 263 (`20261228184221_263_rotary_records.sql`) before deploying the records panel. Verify tenant isolation for both new tables. The panel appears at `/meetings/club` for Rotary workspaces with both `meetings.manage` and `members.manage`. Meeting managers without member management access retain their existing directory.

- Select an active member under **Rotary member profiles**. Enter a classification, induction date and numeric Rotary membership number. Fields are optional. Clear a field and save to remove its value. Membership numbers retain leading zeros and must be unique within the club.
- Open **Annual leadership terms** and select a year. Each year runs from 1 July to 30 June in Kenya. Save each office separately. Choose **Vacant** to clear an appointment. Verify the previous year's records remain intact.
- Workspace officers reflect account roles. Annual appointments are independent records and never change access. Existing roles are not imported automatically. Inactive former officers remain visible on saved terms.
- If someone else updates the same record, refresh before trying again. Check the audit log for rotary.profile and rotary.term actions.

## Rotary finances

Apply migration 264 (`20261228184448_264_rotary_finance.sql`) before deploying the updated dues service. It extends migration 238. Verify the restricted tenant role can read campaign donations and manage guest pledges. Enable Savings for the club and use an account with `accounting.manage`. Open **Accounting → Rotary finances → New dues plan**.

- Select **Annual subscriptions** and set the first due date. Advance the yearly cycle before issuing the next year. Fellowship contributions support one-off, monthly, quarterly or annual cycles. Creating a plan never debits a member.
- Use a unique event name for each fine or Happy Dollar collection. Issue each charge individually. A member can receive one invoice per plan and due date. To vary amounts, change future dues before issuing the next invoice. Existing invoices keep their amount. These are dues invoices, so avoid duplicating charges in the separate fines register.
- For project fundraising, select an existing service project and a campaign goal. Issue only agreed member pledges. Progress measures matched member receipts for that plan. The project budget is unchanged.
- For **Happy Dollar**, open the non-member section of the plan and record the guest name and pledge. Use a dedicated approved campaign to accept guest donations. Confirm the donor, purpose and full amount before matching the campaign and receipt. Only a completed donation with a posted, non-test journal can settle a pledge. One donation covers one pledge. Undo a match before voiding a pledge. Neither action refunds money.
- For members, select a statement and allocate available posted M-Pesa contributions across invoices. The provider reconciliation page handles transaction mismatches. Matching links existing entries without posting income again.
- The year selector filters the summary by due date, including Happy Dollar guest pledges. General dues are excluded. Statements and plan lists span all years. Guest pledges never appear in member balances. Confirm a reversed receipt stops counting in the summary and try rejecting duplicate matches in staging.

### Member Happy Dollar records

In Rotary finances, create a one-time Happy Dollar plan for the event and issue an invoice to the consenting member. Open their member statement and use **Collect Happy Dollar** on that invoice. The general savings prompt credits savings and should never be used for Happy Dollar.

A confirmed collection debits Cash and M-Pesa (1001) and credits Other Income (4004). The statement shows each pledge, payment status, date and receipt, plus confirmed totals by Rotary year (July through June) and all time. Keep guest donations separate. If delivery is uncertain, reconcile the original request before trying again.
