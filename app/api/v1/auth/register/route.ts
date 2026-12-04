export const dynamic = 'force-dynamic';
import { NextRequest } from 'next/server';
import { ZodError } from 'zod/v3';
import bcrypt from 'bcryptjs';
import { withAdminDb } from '@/lib/db';
import { signAccessToken, signRefreshToken, hashToken, refreshTtlSeconds } from '@/lib/auth/jwt';
import { storeRefreshToken } from '@/lib/redis';
import { RegisterSchema } from '@/lib/validators/auth.schema';
import { normalizePhone } from '@/lib/utils/phone';
import { created, handleError, errorResponse } from '@/lib/utils/response';
import { AppError } from '@/lib/utils/errors';
import { logger } from '@/lib/logger';
import { emitActivity, ActivityEventType } from '@/lib/notifications';
import { applyGroupSignupExtras } from '@/lib/services/group-signup-extras';
import { certificateOutcome, checkCertificate, readSignupBody } from '@/lib/utils/signup-request';
import type { LoginResponse } from '@/types/api.types';
import type { MemberRole, PlatformRole, SubscriptionProduct } from '@/types/enums';

const BCRYPT_ROUNDS = parseInt(process.env.BCRYPT_ROUNDS ?? '10', 10);
const REGISTRATION_FEE = parseInt(process.env.REGISTRATION_FEE_KES ?? '300', 10);

type Stage =
  | 'parse_body'
  | 'validate_input'
  | 'normalize_phone'
  | 'hash_password'
  | 'open_db_transaction'
  | 'call_register_group_rpc'
  | 'sign_tokens'
  | 'persist_refresh_token';

interface RegisterGroupResult {
  success: true;
  group_id: string;
  group_code: string;
  group_name: string;
  group_status: string; // Phase D Part 2 — always 'pending_verification' now
  member_id: string;
  member_code: string;
  person_id: string;
  platform_role: string;
  creator_role: string; // officer position chosen at signup
  group_role: string; // group_members.role derived from creator_role
  // (chairperson→chairperson, secretary→secretary,
  // treasurer→treasurer). All three can onboard
  // members per ROLES.canManageMembers.
}

export async function POST(req: NextRequest): Promise<Response> {
  let stage: Stage = 'parse_body';
  try {
    // JSON, or multipart when the registrant attached a registration certificate.
    const { body, certificateFile } = await readSignupBody(req);

    stage = 'validate_input';
    const input = RegisterSchema.parse(body);

    // An unusable attachment never blocks sign-up: registration data is optional
    // and can be supplied later, so a bad file is dropped and reported back.
    const certificateAttached = Boolean(input.isGovernmentRegistered && certificateFile && certificateFile.size > 0);
    const attached = certificateAttached ? await checkCertificate(certificateFile) : {};

    stage = 'normalize_phone';
    const phone = normalizePhone(input.phone);
    const email = input.email && input.email !== '' ? input.email : null;

    stage = 'hash_password';
    const passwordHash = await bcrypt.hash(input.password, BCRYPT_ROUNDS);

    // ── Single atomic RPC. Everything (group + person + member + officer +
    //    billing + chart of accounts) lives inside register_group(); on any
    //    failure the whole transaction rolls back.
    stage = 'open_db_transaction';
    const rpcPayload = {
      groupName: input.groupName,
      groupType: input.groupType,
      firstName: input.firstName,
      lastName: input.lastName,
      phone,
      email,
      passwordHash,
      creatorRole: input.creatorRole,
      countyId: input.countyId,
      subCountyText: input.subCountyText ?? '',
      wardText: input.wardText ?? '',
      villageEstate: input.villageEstate ?? '',
      primaryObjective: input.primaryObjective ?? '',
      meetingFrequency: input.meetingFrequency ?? '',
      meetingDay: input.meetingDay ?? '',
      meetingTime: input.meetingTime ?? '',
      nationalId: input.nationalId ?? '',
      dateOfBirth: input.dateOfBirth ?? '',
      gender: input.gender ?? '',
      // Migration 140 — decides whether register_group seeds a chart of
      // accounts. Nothing else in the RPC branches on it.
      product: input.product,
    };

    stage = 'call_register_group_rpc';
    const { result, membershipNo, permissions } = await withAdminDb(async (client) => {
      const { rows } = await client.query<{ register_group: RegisterGroupResult }>(
        'SELECT register_group($1::jsonb) AS register_group',
        [JSON.stringify(rpcPayload)],
      );
      const rpc = rows[0].register_group;
      if (input.product === 'kitabu_yetu' && input.workspaceModules) {
        await client.query('UPDATE groups SET workspace_modules = $2 WHERE id = $1', [
          rpc.group_id,
          input.workspaceModules,
        ]);
      }
      // The Membership Number is allocated by the group_members INSERT trigger
      // (migration 056) inside the RPC; the RPC's JSONB result predates it.
      // Permissions are resolved here too (RBAC activation, same lookup as
      // login) — signAccessToken doesn't derive them itself, and omitting
      // them leaves every withPermission check failing with "Missing
      // permission" until the member's next login/refresh.
      const { rows: gm } = await client.query<{ membership_no: string; permissions: string[] }>(
        `SELECT gm.membership_no, COALESCE(r.permissions, '{}') AS permissions
         FROM group_members gm
         LEFT JOIN roles r ON r.id = gm.role_id
         WHERE gm.group_id = $1 AND gm.member_id = $2`,
        [rpc.group_id, rpc.member_id],
      );
      return { result: rpc, membershipNo: gm[0]?.membership_no ?? null, permissions: gm[0]?.permissions ?? [] };
    });

    // Optional contribution plan + registration details (number, certificate):
    // separate non-fatal writes after the RPC's own transaction has committed.
    const extras = await applyGroupSignupExtras(
      {
        product: input.product,
        groupId: result.group_id,
        memberId: result.member_id,
        role: result.group_role,
        monthlyContribution:
          input.workspaceModules && !input.workspaceModules.includes('savings') ? undefined : input.monthlyContribution,
        welfareAmount:
          input.workspaceModules && !input.workspaceModules.includes('welfare') ? undefined : input.welfareAmount,
        isGovernmentRegistered: input.isGovernmentRegistered,
        registrationNumber: input.registrationNumber,
        certificate: attached.certificate,
      },
      'register',
    );

    // Administrator alerts (after the registration transaction committed). Never
    // includes the password or any credential; the phone/email are the
    // registrant's own contact details, needed to follow up.
    const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null;
    await emitActivity({
      type: ActivityEventType.USER_REGISTERED,
      dedupKey: `register:${result.member_id}`,
      actor: {
        userId: result.member_id,
        name: `${input.firstName} ${input.lastName}`.trim(),
        email: email ?? undefined,
        phone,
        role: result.creator_role,
      },
      group: { id: result.group_id, name: result.group_name },
      ipAddress: clientIp,
      userAgent: req.headers.get('user-agent'),
      metadata: {
        product: input.product,
        groupType: input.groupType,
        registrationMethod: 'Web sign-up',
        smsLines: [`Phone: ${phone}`, `Product: ${input.product}`],
      },
    });
    await emitActivity({
      type: ActivityEventType.GROUP_CREATED,
      dedupKey: `group-created:${result.group_id}`,
      group: { id: result.group_id, name: result.group_name },
      actor: { userId: result.member_id, role: result.creator_role },
      transaction: { id: result.group_id, reference: result.group_code, status: result.group_status },
      metadata: { groupType: input.groupType, product: input.product },
    });

    stage = 'sign_tokens';
    // role mirrors what the RPC actually wrote to group_members — derived from
    // creator_role so a treasurer / secretary gets their role-appropriate JWT
    // instead of being elevated to chairperson.
    const accessToken = signAccessToken({
      sub: result.member_id,
      groupId: result.group_id,
      role: result.group_role as MemberRole,
      personId: result.person_id,
      groupStatus: result.group_status,
      permissions,
    });
    // Pin the new group to the refresh token (audit C-1) — registration's
    // session must revalidate THIS membership on refresh, same as login.
    const { token: refreshToken } = signRefreshToken(result.member_id, 'tenant', result.group_id);

    stage = 'persist_refresh_token';
    try {
      const rtHash = hashToken(refreshToken);
      // The refresh_tokens TABLE is the rotation source of truth (§15.3) —
      // without this row the session's first refresh would be rejected.
      // Redis remains the fast revocation cache.
      await withAdminDb((client) =>
        client.query(
          `INSERT INTO refresh_tokens (member_id, token_hash, expires_at, ip_address, lineage_id, membership_id)
           VALUES ($1, $2, NOW() + make_interval(secs => $3::int), $4, gen_random_uuid(),
                   (SELECT gm.id FROM group_members gm
                    WHERE gm.group_id = $5 AND gm.member_id = $1))`,
          [result.member_id, rtHash, refreshTtlSeconds(), req.headers.get('x-forwarded-for') ?? null, result.group_id],
        ),
      );
      await storeRefreshToken(rtHash, result.member_id, refreshTtlSeconds());
    } catch (redisErr) {
      // Non-fatal: user is registered. Access token works for 15 min.
      logger.error('[register] failed to persist refresh token (non-fatal)', redisErr);
    }

    const response: LoginResponse & {
      registrationFee: number;
      groupCode: string;
      memberCode: string;
      membershipNo?: string;
      groupStatus: string;
      signupProduct: SubscriptionProduct;
      /** Present only when a certificate was attached: whether it was saved, and why not. */
      certificateUploaded?: boolean;
      certificateNote?: string;
    } = {
      accessToken,
      refreshToken,
      member: {
        id: result.member_id,
        firstName: input.firstName,
        lastName: input.lastName,
        phone,
        email,
        platformRole: result.platform_role as PlatformRole,
        groupRole: result.group_role as MemberRole,
        groupId: result.group_id,
        groupName: result.group_name,
        groupCode: result.group_code,
        memberCode: result.member_code,
        membershipNo: membershipNo ?? undefined,
        personId: result.person_id,
        officerRole: result.creator_role,
        groupStatus: result.group_status,
      },
      registrationFee: REGISTRATION_FEE,
      groupCode: result.group_code,
      memberCode: result.member_code,
      membershipNo: membershipNo ?? undefined,
      groupStatus: result.group_status,
      // Echoed back so the client knows which portal to send the new group to.
      // It holds no subscription yet (migration 139), so this is the ONLY thing
      // distinguishing a standalone Chama Reminder signup from an unpaid
      // Kitabu Yetu one.
      signupProduct: input.product,
      ...certificateOutcome(certificateAttached, attached.rejected, extras.certificateStored),
    };

    return created(response);
  } catch (err) {
    const e = err as {
      code?: string;
      message?: string;
      detail?: string;
      hint?: string;
      constraint?: string;
      stack?: string;
    };

    logger.error('[register] failed', {
      stage,
      pg_code: e?.code,
      message: e?.message,
      detail: e?.detail,
      hint: e?.hint,
      constraint: e?.constraint,
      stack: e?.stack,
    });

    // Known typed errors → standard envelopes
    if (err instanceof ZodError || err instanceof AppError) return handleError(err);

    // PG unique violation: most likely duplicate phone (members.phone is UNIQUE).
    // Tell the user precisely.
    if (e?.code === '23505') {
      if (e.constraint?.includes('phone')) {
        return errorResponse('Phone number already registered', 'DUPLICATE_PHONE', 409);
      }
      if (e.constraint?.includes('group_code')) {
        return errorResponse('Group code collision — please retry', 'GROUP_CODE_COLLISION', 500);
      }
      return handleError(err);
    }

    // PG FK violation (e.g. invalid county_id)
    if (e?.code === '23503') return handleError(err);

    // RPC-raised invalid-input errors (SQLSTATE 22023)
    if (e?.code === '22023') {
      return errorResponse(e.message ?? 'Invalid input', 'INVALID_INPUT', 400);
    }

    // Unknown failure. The stage + full PG error detail are already in the
    // server-side log above (OPTIMIZATION_CLEANUP_AUDIT.md Medium #22) — the
    // client response stays generic rather than exposing internal pipeline
    // step names.
    return errorResponse('Registration failed. Please try again or contact support.', 'REGISTRATION_FAILED', 500);
  }
}
