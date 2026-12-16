import { inSubscriptionWindow } from '@/lib/billing/subscription-window';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { DatabaseError } from 'pg';
import { withDb, withTransaction, type TenantContext } from '@/lib/db';
import { applyMemberMask } from '@/lib/utils/mask';
import { normalizePhone } from '@/lib/utils/phone';
import { NotFoundError, ConflictError, ValidationError } from '@/lib/utils/errors';
import type { Member, GroupMember, PaginatedResult } from '@/types/db.types';
import type {
  CreateMemberInput,
  UpdateMemberInput,
  MemberQueryInput,
  MemberStatus,
  CreateNextOfKinInput,
  UpdateNextOfKinInput,
} from '@/lib/validators/member.schema';
import { billingService } from './billing.service';
import { linkMemberToGroup } from './group-membership';

export const BCRYPT_ROUNDS = parseInt(process.env.BCRYPT_ROUNDS ?? '10', 10);

/**
 * Fire the `member.registered` business event so the SMS trigger engine can
 * send a welcome message, if a rule is configured for it.
 *
 * MUST be called AFTER the creating transaction commits. emitBusinessEvent
 * does its own DB work and may send inline, so calling it inside the
 * transaction would let a messaging failure roll back the member — the exact
 * inversion of what matters here. Best-effort by design, and never throws:
 * a group gaining a member is the real outcome; the SMS is a courtesy on top.
 *
 * Deliberately called from `create()` only, NOT from `linkMemberToGroup`.
 * Both the single-member API and the CSV importer go through that helper, and
 * putting the emit there would blast one SMS per row of a bulk import — a
 * 500-row file would spend 500 credits nobody asked for. Bulk import stays
 * silent; if welcome-on-import is ever wanted it should be an explicit,
 * opt-in choice made at import time.
 */
export async function emitMemberRegisteredEvent(
  memberId: string,
  groupId: string,
  member: { firstName: string; lastName: string; membershipNo: string },
): Promise<void> {
  try {
    const { emitBusinessEvent } = await import('@/lib/sms/trigger-engine');
    const { SMS_EVENTS } = await import('@/lib/sms/events');
    const { withAdminDb } = await import('@/lib/db');

    // The engine's toTemplateVars copies the PAYLOAD and nothing else — it
    // does not inject the group. A {{group_name}} left unsupplied renders as
    // an empty string, i.e. "You have joined  on Kitabu Yetu", so it has to be
    // fetched and passed explicitly. withAdminDb because this runs after the
    // tenant transaction has already closed.
    // `product` lets the trigger rules pick product-appropriate wording: a
    // reminder-only group must not be told it joined "on Kitabu Yetu". Same
    // rule as postLoginPath — reminder-only means no Kitabu Yetu subscription
    // AND (a Chama Reminder one, or none yet but it signed up for Chama Reminder).
    const group = await withAdminDb((db) =>
      db
        .query<{ name: string; reminder_only: boolean }>(
          `SELECT g.name,
                  (NOT EXISTS (SELECT 1 FROM subscriptions s WHERE s.group_id = g.id AND s.status = 'active' AND ${inSubscriptionWindow} AND s.product = 'kitabu_yetu')
                   AND (EXISTS (SELECT 1 FROM subscriptions s WHERE s.group_id = g.id AND s.status = 'active' AND ${inSubscriptionWindow} AND s.product = 'chama_reminder')
                        OR (NOT EXISTS (SELECT 1 FROM subscriptions s WHERE s.group_id = g.id AND s.status = 'active' AND ${inSubscriptionWindow})
                            AND g.signup_product = 'chama_reminder'))) AS reminder_only
           FROM groups g WHERE g.id = $1`,
          [groupId],
        )
        .then((r) => r.rows[0] ?? null),
    );
    const groupName = group?.name ?? null;
    if (!groupName) {
      const { logger } = await import('@/lib/logger');
      logger.warn('[members] skipping welcome — group not found', { groupId, memberId });
      return;
    }

    await emitBusinessEvent({
      eventType: SMS_EVENTS.MEMBER_REGISTERED,
      // The membership is the business row this event is about, and it is
      // what makes the emit idempotent: re-adding the same member to the same
      // group can never send twice for the same rule.
      eventId: memberId,
      groupId,
      payload: {
        memberId,
        first_name: member.firstName,
        last_name: member.lastName,
        group_name: groupName,
        product: group?.reminder_only ? 'chama_reminder' : 'kitabu_yetu',
        // The SHORT per-group number (e.g. NC000078), not the long platform
        // member_code (KY000000300004) — this is the one a member is asked to
        // quote at a meeting, and the long form would push the SMS past one
        // 160-character segment on its own.
        membership_no: member.membershipNo,
      },
    });
  } catch (err) {
    const { logger } = await import('@/lib/logger');
    logger.error('[members] welcome event failed — member was still created', {
      memberId,
      groupId,
      err: String(err),
    });
  }
}

/** A members row with credential material removed — the only shape routes may return. */
export type SafeMember = Omit<Member, 'password_hash'>;

/**
 * Columns on `members` that must never leave this service. The list/detail
 * queries SELECT m.* deliberately (so ordinary profile columns added by a
 * future migration flow through without edits here) — these are the
 * exception, and every one of them has to be named explicitly because
 * nothing else catches an addition to this list.
 *
 * SECURITY FIX 2026-09-14: only `password_hash` was ever stripped before
 * this. reset_otp_hash/reset_otp_expires_at/reset_otp_attempts (migration
 * 104) and session_version (migration 060) rode along unmasked in every
 * GET /members and /members/:id response to ANY authenticated group member
 * — reset_otp_hash is an unsalted SHA-256 of a 6-digit OTP (900,000
 * possibilities), sub-second to offline-brute-force, giving any group
 * member a path to take over a fellow member's account mid password-reset.
 * See __tests__/integration/members-secret-fields.test.ts, which pins this.
 */
const SENSITIVE_MEMBER_FIELDS = [
  'password_hash',
  'reset_otp_hash',
  'reset_otp_expires_at',
  'reset_otp_attempts',
  'session_version',
] as const;

function stripSecrets<
  T extends {
    password_hash?: string | null;
    reset_otp_hash?: string | null;
    reset_otp_expires_at?: Date | string | null;
    reset_otp_attempts?: number | null;
    session_version?: number | null;
  },
>(row: T): Omit<T, (typeof SENSITIVE_MEMBER_FIELDS)[number]> {
  const clean = { ...row } as Record<string, unknown>;
  for (const field of SENSITIVE_MEMBER_FIELDS) delete clean[field];
  return clean as Omit<T, (typeof SENSITIVE_MEMBER_FIELDS)[number]>;
}

// Member statuses that need a reason recorded when a transition lands.
const REASON_REQUIRED_STATUSES = new Set<MemberStatus>(['suspended', 'rejected', 'blacklisted', 'exited']);

export const membersService = {
  async list(
    ctx: TenantContext,
    params: MemberQueryInput,
  ): Promise<
    PaginatedResult<
      SafeMember & { group_role: string; group_status: string; joined_at: Date; membership_no: string | null }
    >
  > {
    return withDb(ctx, async (client) => {
      const { page, limit, search, role, status, includeArchived, countyId, sortBy, sortDir } = params;
      const offset = (page - 1) * limit;

      const conditions: string[] = [];
      const values: unknown[] = [ctx.groupId];
      let idx = 2;

      if (ctx.role === 'member') {
        conditions.push(`m.id = $${idx++}`);
        values.push(ctx.userId);
      }
      if (search) {
        conditions.push(
          `(m.first_name ILIKE $${idx} OR m.last_name ILIKE $${idx} OR m.phone ILIKE $${idx} OR m.middle_name ILIKE $${idx})`,
        );
        values.push(`%${search}%`);
        idx++;
      }
      if (role) {
        conditions.push(`gm.role = $${idx++}`);
        values.push(role);
      }
      if (status) {
        conditions.push(`gm.status = $${idx++}`);
        values.push(status);
      }
      if (countyId) {
        conditions.push(`m.county_id = $${idx++}`);
        values.push(countyId);
      }
      // Hide archived rows by default; explicit toggle to include them. Archive
      // is a soft delete, so the list-view default matches user expectations.
      if (!includeArchived && !status) {
        conditions.push(`gm.status <> 'archived'`);
      }

      const where = conditions.length ? 'AND ' + conditions.join(' AND ') : '';
      const validSortColumns: Record<string, string> = {
        first_name: 'm.first_name',
        last_name: 'm.last_name',
        joined_at: 'gm.joined_at',
        created_at: 'm.created_at',
      };
      const orderCol = validSortColumns[sortBy] ?? 'm.first_name';
      const orderDir = sortDir === 'desc' ? 'DESC' : 'ASC';

      const [countResult, rows] = await Promise.all([
        client.query<{ count: string }>(
          `SELECT COUNT(*) AS count
           FROM group_members gm
           JOIN members m ON m.id = gm.member_id
           WHERE gm.group_id = $1 ${where}`,
          values,
        ),
        client.query<
          Member & { group_role: string; group_status: string; joined_at: Date; membership_no: string | null }
        >(
          `SELECT m.*, gm.role AS group_role, gm.status AS group_status, gm.joined_at,
                  gm.membership_no
           FROM group_members gm
           JOIN members m ON m.id = gm.member_id
           WHERE gm.group_id = $1 ${where}
           ORDER BY ${orderCol} ${orderDir}, m.id
           LIMIT $${idx} OFFSET $${idx + 1}`,
          [...values, limit, offset],
        ),
      ]);
      const total = parseInt(countResult.rows[0].count, 10);

      const data = rows.rows.map((m) => stripSecrets(applyMemberMask(m, ctx.role) as typeof m));

      return { items: data, total, page, pageSize: limit, totalPages: Math.ceil(total / limit) };
    });
  },

  async getById(
    ctx: TenantContext,
    memberId: string,
  ): Promise<
    SafeMember & {
      group_role: string;
      group_status: string;
      joined_at: Date;
      total_contributed: string;
      active_loans_count: number;
    }
  > {
    if (ctx.role === 'member' && memberId !== ctx.userId) {
      throw new NotFoundError('Member', memberId);
    }
    return withDb(ctx, async (client) => {
      // total_contributed/active_loans_count are computed here (correlated
      // subqueries, same shared connection as the member row) rather than
      // reduced client-side over the profile page's own 10-row contributions/
      // loans pages — a lifetime SUM/count over a paginated slice silently
      // understates once a member passes 11 contributions
      // (docs/audits/optimization-2026-09).
      const { rows } = await client.query<
        Member & {
          group_role: string;
          group_status: string;
          joined_at: Date;
          total_contributed: string;
          active_loans_count: string;
        }
      >(
        `SELECT m.*, gm.role AS group_role, gm.status AS group_status, gm.joined_at,
                COALESCE((
                  SELECT SUM(c.amount) FROM contributions c
                  WHERE c.member_id = m.id AND c.group_id = $2 AND c.status = 'completed'
                ), 0) AS total_contributed,
                (
                  SELECT COUNT(*) FROM loans l
                  WHERE l.member_id = m.id AND l.group_id = $2 AND l.status IN ('active', 'disbursed')
                ) AS active_loans_count
         FROM members m
         JOIN group_members gm ON gm.member_id = m.id AND gm.group_id = $2
         WHERE m.id = $1`,
        [memberId, ctx.groupId],
      );
      if (!rows[0]) throw new NotFoundError('Member', memberId);
      const safe = stripSecrets(applyMemberMask(rows[0], ctx.role) as (typeof rows)[0]);
      return { ...safe, active_loans_count: Number(safe.active_loans_count) };
    });
  },

  async create(ctx: TenantContext, data: CreateMemberInput): Promise<SafeMember> {
    const member = await withTransaction(ctx, async (client) => {
      // Enforce member cap before adding
      await billingService.assertMemberCap(ctx, client);

      const phone = normalizePhone(data.phone);

      // Check if member already exists anywhere in the platform
      const existing = await client.query<{ id: string }>('SELECT id FROM members WHERE phone = $1', [phone]);

      let memberId: string;

      if (existing.rows[0]) {
        memberId = existing.rows[0].id;
        const inGroup = await client.query<{ id: string }>(
          'SELECT id FROM group_members WHERE group_id = $1 AND member_id = $2',
          [ctx.groupId, memberId],
        );
        if (inGroup.rows[0]) throw new ConflictError('Member already belongs to this group');
        // Existing platform members may also receive the E1 personal-info
        // updates (middle_name, alt_phone, county, occupation, referred_by).
        // We do this so a re-add picks up the latest details rather than
        // silently keeping stale data from a prior group's record.
        await client.query(
          `UPDATE members SET
             middle_name       = COALESCE($2, middle_name),
             alternative_phone = COALESCE($3, alternative_phone),
             county_id         = COALESCE($4, county_id),
             occupation        = COALESCE($5, occupation),
             referred_by       = COALESCE($6, referred_by)
           WHERE id = $1`,
          [memberId, data.middleName, data.alternativePhone, data.countyId, data.occupation, data.referredBy],
        );
      } else {
        // Create new platform member with a temporary password they must reset
        const passwordHash = await bcrypt.hash(
          ((data as Record<string, unknown>).password as string | undefined) ?? generateTempPassword(),
          BCRYPT_ROUNDS,
        );
        // id is generated here (rather than left to the column's own
        // gen_random_uuid() default) so this INSERT needs no RETURNING: the
        // row isn't yet linked into group_members at this point in the
        // transaction, so under the least-privileged `app_tenant` role (no
        // BYPASSRLS — see docs/adr/001-bypassrls-two-role-split.md) the
        // members_select RLS policy can't see it yet, and Postgres rejects
        // an INSERT...RETURNING whose new row fails the table's SELECT
        // policy. The full row is already re-fetched below via a plain
        // SELECT, once linkMemberToGroup has made it visible.
        memberId = crypto.randomUUID();
        await client.query(
          `INSERT INTO members
             (id, phone, email, password_hash, first_name, middle_name, last_name,
              national_id, date_of_birth, gender, address,
              alternative_phone, county_id, occupation, referred_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
          [
            memberId,
            phone,
            data.email ?? null,
            passwordHash,
            data.firstName,
            data.middleName ?? null,
            data.lastName,
            data.nationalId ?? null,
            data.dateOfBirth ?? null,
            data.gender ?? null,
            data.address ?? null,
            data.alternativePhone ?? null,
            data.countyId ?? null,
            data.occupation ?? null,
            data.referredBy ?? null,
          ],
        );
      }

      // Use the shared helper so person_id + member_code (both NOT NULL
      // on group_members since mig 030) get populated atomically, matching
      // what the register_group RPC does for the first member of a group.
      const link = await linkMemberToGroup(client, {
        memberId,
        groupId: ctx.groupId,
        role: data.role ?? 'member',
        invitedBy: ctx.userId,
        firstName: data.firstName,
        lastName: data.lastName,
        phone,
        nationalId: data.nationalId,
        dateOfBirth: data.dateOfBirth,
        gender: data.gender,
      });

      const { rows } = await client.query<Member>('SELECT * FROM members WHERE id = $1', [memberId]);
      const member = rows[0];

      // Record audit log for member creation
      await client.query(
        `INSERT INTO audit_logs (group_id, actor_id, action, resource_type, resource_id, old_values, new_values)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          ctx.groupId,
          ctx.userId,
          'member.create',
          'member',
          memberId,
          null,
          JSON.stringify({
            first_name: member.first_name,
            last_name: member.last_name,
            phone: member.phone,
            email: member.email,
            national_id: member.national_id,
            status: 'created',
          }),
        ],
      );

      return { member: stripSecrets(member), membershipNo: link.membershipNo };
    });

    // After the commit, never inside it — see emitMemberRegisteredEvent.
    await emitMemberRegisteredEvent(member.member.id, ctx.groupId, {
      firstName: data.firstName,
      lastName: data.lastName,
      membershipNo: member.membershipNo,
    });

    return member.member;
  },

  async update(ctx: TenantContext, memberId: string, data: UpdateMemberInput): Promise<SafeMember> {
    return withTransaction(ctx, async (client) => {
      // Fetch the existing member to capture old values
      const { rows: existing } = await client.query<Member>('SELECT * FROM members WHERE id = $1', [memberId]);
      if (!existing[0]) throw new NotFoundError('Member', memberId);
      const prev = existing[0];

      // Field mapping kept explicit so unknown fields can't be smuggled into
      // the SQL via a dynamic object spread.
      const fieldMap: Record<string, string> = {
        firstName: 'first_name',
        lastName: 'last_name',
        email: 'email',
        nationalId: 'national_id',
        dateOfBirth: 'date_of_birth',
        gender: 'gender',
        address: 'address',
        profilePhotoUrl: 'profile_photo_url',
        // Phase E1
        middleName: 'middle_name',
        alternativePhone: 'alternative_phone',
        countyId: 'county_id',
        occupation: 'occupation',
        referredBy: 'referred_by',
      };

      const sets: string[] = [];
      const values: unknown[] = [];
      let idx = 1;

      for (const [field, column] of Object.entries(fieldMap)) {
        const v = (data as Record<string, unknown>)[field];
        if (v !== undefined) {
          sets.push(`${column} = $${idx++}`);
          values.push(v);
        }
      }

      if (sets.length === 0) throw new ValidationError('No fields to update');

      values.push(memberId);
      const { rows } = await client.query<Member>(
        `UPDATE members SET ${sets.join(', ')} WHERE id = $${idx} RETURNING *`,
        values,
      );
      const updated = rows[0];

      // Record audit log
      await client.query(
        `INSERT INTO audit_logs (group_id, actor_id, action, resource_type, resource_id, old_values, new_values)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          ctx.groupId,
          ctx.userId,
          'member.update',
          'member',
          memberId,
          JSON.stringify({
            first_name: prev.first_name,
            last_name: prev.last_name,
            email: prev.email,
            national_id: prev.national_id,
          }),
          JSON.stringify({
            first_name: updated.first_name,
            last_name: updated.last_name,
            email: updated.email,
            national_id: updated.national_id,
          }),
        ],
      );

      return stripSecrets(updated);
    });
  },

  async updateRole(ctx: TenantContext, memberId: string, role: string): Promise<GroupMember> {
    return withTransaction(ctx, async (client) => {
      // Fetch existing to capture old role
      const { rows: existing } = await client.query<GroupMember>(
        `SELECT * FROM group_members WHERE group_id = $1 AND member_id = $2`,
        [ctx.groupId, memberId],
      );
      if (!existing[0]) throw new NotFoundError('Group membership for member', memberId);
      const prev = existing[0];

      const { rows } = await client.query<GroupMember>(
        `UPDATE group_members SET role = $1
         WHERE group_id = $2 AND member_id = $3
         RETURNING *`,
        [role, ctx.groupId, memberId],
      );
      const updated = rows[0];

      // Record audit log
      await client.query(
        `INSERT INTO audit_logs (group_id, actor_id, action, resource_type, resource_id, old_values, new_values)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          ctx.groupId,
          ctx.userId,
          'member.updateRole',
          'member',
          memberId,
          JSON.stringify({ role: prev.role }),
          JSON.stringify({ role: updated.role }),
        ],
      );

      return updated;
    });
  },

  /**
   * Atomically transition a member's status with optional reason + audit
   * trail. Stamps the correct *_at / *_by / *_reason columns based on the
   * target status so the soft-delete history is preserved.
   *
   * Allowed transitions match the state machine in spec §5:
   *   pending_verification → active | rejected
   *   active               → suspended | archived | blacklisted | exited
   *   inactive             → active | archived
   *   suspended            → active | archived
   *   rejected             → archived
   *   blacklisted          → archived
   *   exited               → archived
   *   archived             → active   (restore)
   */
  async transitionStatus(
    ctx: TenantContext,
    memberId: string,
    target: MemberStatus,
    reason?: string,
  ): Promise<GroupMember> {
    if (REASON_REQUIRED_STATUSES.has(target) && !reason?.trim()) {
      throw new ValidationError(`A reason is required when setting status to '${target}'`);
    }

    return withTransaction(ctx, async (client) => {
      const { rows: current } = await client.query<{ status: MemberStatus }>(
        `SELECT status FROM group_members WHERE group_id = $1 AND member_id = $2`,
        [ctx.groupId, memberId],
      );
      if (!current[0]) throw new NotFoundError('Group membership for member', memberId);

      const validNext: Partial<Record<MemberStatus, Set<MemberStatus>>> = {
        pending_verification: new Set(['active', 'rejected']),
        active: new Set(['suspended', 'inactive', 'archived', 'blacklisted', 'exited']),
        inactive: new Set(['active', 'archived']),
        suspended: new Set(['active', 'archived']),
        rejected: new Set(['archived']),
        blacklisted: new Set(['archived']),
        exited: new Set(['archived']),
        archived: new Set(['active']),
      };

      const allowed = validNext[current[0].status];
      if (!allowed || !allowed.has(target)) {
        throw new ConflictError(`Cannot transition member from '${current[0].status}' to '${target}'`);
      }

      // Build the per-status audit columns. Each terminal status writes its
      // own _at / _by / _reason. Restoring to 'active' clears archived_at
      // so the row no longer reads as soft-deleted.
      const setClauses: string[] = [`status = $1`];
      const values: unknown[] = [target];
      let idx = 2;

      if (target === 'archived') {
        setClauses.push(`archived_at = NOW()`);
        setClauses.push(`archived_by = $${idx++}`);
        values.push(ctx.userId);
      } else if (target === 'blacklisted') {
        setClauses.push(`blacklisted_at = NOW()`);
        setClauses.push(`blacklisted_by = $${idx++}`);
        values.push(ctx.userId);
        setClauses.push(`blacklist_reason = $${idx++}`);
        values.push(reason!);
      } else if (target === 'exited') {
        setClauses.push(`exited_at = NOW()`);
        setClauses.push(`exited_by = $${idx++}`);
        values.push(ctx.userId);
        setClauses.push(`exit_reason = $${idx++}`);
        values.push(reason!);
      } else if (target === 'rejected') {
        setClauses.push(`rejected_at = NOW()`);
        setClauses.push(`reject_reason = $${idx++}`);
        values.push(reason!);
      } else if (target === 'suspended') {
        // group_members has no suspended_at column — store reason on
        // reject_reason for now (Phase A added it as a generic reason field).
        setClauses.push(`reject_reason = $${idx++}`);
        values.push(reason!);
      } else if (target === 'active' && current[0].status === 'archived') {
        // Restoring from archive: clear archive metadata.
        setClauses.push(`archived_at = NULL`, `archived_by = NULL`);
      }

      values.push(ctx.groupId, memberId);
      const { rows } = await client.query<GroupMember>(
        `UPDATE group_members SET ${setClauses.join(', ')}
         WHERE group_id = $${idx++} AND member_id = $${idx++}
         RETURNING *`,
        values,
      );
      const updated = rows[0];

      // Record audit log for status transition
      await client.query(
        `INSERT INTO audit_logs (group_id, actor_id, action, resource_type, resource_id, old_values, new_values)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          ctx.groupId,
          ctx.userId,
          `member.${target}`,
          'member',
          memberId,
          JSON.stringify({ status: current[0].status }),
          JSON.stringify({ status: target, reason: reason ?? null }),
        ],
      );

      return updated;
    });
  },

  /** Convenience: soft-archive a member (status → 'archived'). */
  async archive(ctx: TenantContext, memberId: string): Promise<GroupMember> {
    return this.transitionStatus(ctx, memberId, 'archived');
  },

  /** Convenience: restore a previously archived member (status → 'active'). */
  async restore(ctx: TenantContext, memberId: string): Promise<GroupMember> {
    return this.transitionStatus(ctx, memberId, 'active');
  },

  /**
   * @deprecated kept for the existing DELETE endpoint. Prefer
   * transitionStatus(..., 'archived', reason) for new code so the audit
   * trail is populated.
   */
  async deactivate(ctx: TenantContext, memberId: string): Promise<void> {
    await this.archive(ctx, memberId);
  },

  async changePassword(
    ctx: TenantContext,
    memberId: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<void> {
    return withTransaction(ctx, async (client) => {
      const { rows } = await client.query<{ password_hash: string }>(
        'SELECT password_hash FROM members WHERE id = $1',
        [memberId],
      );
      if (!rows[0]) throw new NotFoundError('Member', memberId);

      const valid = await bcrypt.compare(currentPassword, rows[0].password_hash);
      if (!valid) throw new ValidationError('Current password is incorrect');

      const newHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
      await client.query('UPDATE members SET password_hash = $1 WHERE id = $2', [newHash, memberId]);

      // Record audit log for password change (don't include actual hash values)
      await client.query(
        `INSERT INTO audit_logs (group_id, actor_id, action, resource_type, resource_id, old_values, new_values)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          ctx.groupId,
          ctx.userId,
          'member.changePassword',
          'member',
          memberId,
          null,
          JSON.stringify({ action: 'password_changed' }),
        ],
      );
    });
  },

  // ── Next of Kin ─────────────────────────────────────────────────────────

  async listNextOfKin(ctx: TenantContext, memberId: string) {
    return withDb(ctx, async (client) => {
      const { rows } = await client.query(
        `SELECT id, full_name, relationship, phone, alternative_phone,
                email, address, national_id, priority, notes,
                created_at, updated_at
         FROM   next_of_kin
         WHERE  group_id = $1 AND member_id = $2
         ORDER  BY priority ASC, created_at ASC`,
        [ctx.groupId, memberId],
      );
      return rows;
    });
  },

  async createNextOfKin(ctx: TenantContext, memberId: string, data: CreateNextOfKinInput) {
    return withTransaction(ctx, async (client) => {
      // Make sure the member belongs to this tenant (RLS would block anyway,
      // but a clear 404 is friendlier than an opaque 403).
      const { rows: m } = await client.query<{ id: string }>(
        `SELECT id FROM group_members WHERE group_id = $1 AND member_id = $2`,
        [ctx.groupId, memberId],
      );
      if (!m[0]) throw new NotFoundError('Group membership for member', memberId);

      // The unique partial index on next_of_kin(member_id) WHERE priority=1
      // catches duplicate primaries — surface a clean conflict instead of the
      // raw 23505 to make the UI message readable.
      try {
        const phone = normalizePhone(data.phone);
        const altPhone = data.alternativePhone ? normalizePhone(data.alternativePhone) : null;

        const { rows } = await client.query(
          `INSERT INTO next_of_kin (
             group_id, member_id,
             full_name, relationship, phone, alternative_phone,
             email, address, national_id, priority, notes
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
           RETURNING *`,
          [
            ctx.groupId,
            memberId,
            data.fullName,
            data.relationship,
            phone,
            altPhone,
            data.email || null,
            data.address || null,
            data.nationalId || null,
            data.priority,
            data.notes || null,
          ],
        );
        const kinRecord = rows[0];

        // Record audit log for next-of-kin creation
        await client.query(
          `INSERT INTO audit_logs (group_id, actor_id, action, resource_type, resource_id, old_values, new_values)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            ctx.groupId,
            ctx.userId,
            'nextOfKin.create',
            'next_of_kin',
            kinRecord.id,
            null,
            JSON.stringify({
              full_name: kinRecord.full_name,
              relationship: kinRecord.relationship,
              phone: kinRecord.phone,
              priority: kinRecord.priority,
            }),
          ],
        );

        return kinRecord;
      } catch (e) {
        if (e instanceof DatabaseError && e.code === '23505' && e.constraint === 'uq_nok_one_primary_per_member') {
          throw new ConflictError(
            'This member already has a primary next-of-kin (priority 1). Use a different priority or update the existing primary.',
          );
        }
        throw e;
      }
    });
  },

  async updateNextOfKin(ctx: TenantContext, memberId: string, kinId: string, data: UpdateNextOfKinInput) {
    return withTransaction(ctx, async (client) => {
      // Fetch existing to capture old values
      const { rows: existing } = await client.query(
        `SELECT * FROM next_of_kin WHERE group_id = $1 AND member_id = $2 AND id = $3`,
        [ctx.groupId, memberId, kinId],
      );
      if (!existing[0]) throw new NotFoundError('Next of kin', kinId);
      const prev = existing[0];

      const fieldMap: Record<string, string> = {
        fullName: 'full_name',
        relationship: 'relationship',
        phone: 'phone',
        alternativePhone: 'alternative_phone',
        email: 'email',
        address: 'address',
        nationalId: 'national_id',
        priority: 'priority',
        notes: 'notes',
      };
      const sets: string[] = [];
      const values: unknown[] = [];
      let idx = 1;

      for (const [field, column] of Object.entries(fieldMap)) {
        const v = (data as Record<string, unknown>)[field];
        if (v !== undefined) {
          let value: unknown = v;
          if ((field === 'phone' || field === 'alternativePhone') && typeof v === 'string' && v.length > 0) {
            value = normalizePhone(v);
          }
          if (
            (field === 'email' ||
              field === 'alternativePhone' ||
              field === 'address' ||
              field === 'nationalId' ||
              field === 'notes') &&
            v === ''
          ) {
            value = null;
          }
          sets.push(`${column} = $${idx++}`);
          values.push(value);
        }
      }

      if (sets.length === 0) throw new ValidationError('No fields to update');

      sets.push(`updated_at = NOW()`);
      values.push(ctx.groupId, memberId, kinId);
      const { rows } = await client.query(
        `UPDATE next_of_kin SET ${sets.join(', ')}
         WHERE group_id = $${idx++} AND member_id = $${idx++} AND id = $${idx++}
         RETURNING *`,
        values,
      );
      const updated = rows[0];

      // Record audit log for next-of-kin update
      await client.query(
        `INSERT INTO audit_logs (group_id, actor_id, action, resource_type, resource_id, old_values, new_values)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          ctx.groupId,
          ctx.userId,
          'nextOfKin.update',
          'next_of_kin',
          kinId,
          JSON.stringify({
            full_name: prev.full_name,
            relationship: prev.relationship,
            priority: prev.priority,
          }),
          JSON.stringify({
            full_name: updated.full_name,
            relationship: updated.relationship,
            priority: updated.priority,
          }),
        ],
      );

      return updated;
    });
  },

  async deleteNextOfKin(ctx: TenantContext, memberId: string, kinId: string): Promise<void> {
    return withTransaction(ctx, async (client) => {
      // Fetch existing to capture old values before deletion
      const { rows: existing } = await client.query(
        `SELECT * FROM next_of_kin WHERE group_id = $1 AND member_id = $2 AND id = $3`,
        [ctx.groupId, memberId, kinId],
      );
      if (!existing[0]) throw new NotFoundError('Next of kin', kinId);
      const prev = existing[0];

      const { rowCount } = await client.query(
        `DELETE FROM next_of_kin WHERE group_id = $1 AND member_id = $2 AND id = $3`,
        [ctx.groupId, memberId, kinId],
      );
      if (!rowCount) throw new NotFoundError('Next of kin', kinId);

      // Record audit log for next-of-kin deletion
      await client.query(
        `INSERT INTO audit_logs (group_id, actor_id, action, resource_type, resource_id, old_values, new_values)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          ctx.groupId,
          ctx.userId,
          'nextOfKin.delete',
          'next_of_kin',
          kinId,
          JSON.stringify({
            full_name: prev.full_name,
            relationship: prev.relationship,
            phone: prev.phone,
          }),
          JSON.stringify({ deleted: true }),
        ],
      );
    });
  },
};

export function generateTempPassword(): string {
  return Math.random().toString(36).slice(-10) + 'A1';
}
