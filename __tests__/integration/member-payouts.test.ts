/**
 * Group → member disbursements (migration 218) against a real Postgres.
 *
 *   Chairperson / Secretary initiate → Treasurer approves → Kitabu Yetu signs
 *   off → the system executes and posts the group ledger + member ledger.
 *
 * Covers authorization (server-side, incl. cross-group and bypass attempts),
 * validation, provider-confirmed ledger reconciliation, recovery from a posting
 * failure, idempotency, double/concurrent approval, and
 * that notifications fire only after commit.
 *
 * Daraja's HTTP call and the SMS trigger engine are mocked. Fee computation
 * is set to zero so these tests isolate payout and reservation accounting.
 */
jest.mock('next/server', () => ({ ...jest.requireActual('next/server'), after: jest.fn() }));

jest.mock('@/lib/services/daraja.service', () => ({
  ...jest.requireActual('@/lib/services/daraja.service'),
  initiateB2C: jest.fn(),
  queryAccountBalance: jest.fn(),
  queryTransactionStatus: jest.fn(),
}));
jest.mock('@/lib/sms/trigger-engine', () => ({
  emitBusinessEvent: jest.fn().mockResolvedValue({ evaluated: 0, matched: 0, dispatched: 0, deferred: 0, skipped: 0 }),
}));

jest.mock('@/lib/services/mpesa-charges.service', () => ({
  ...jest.requireActual('@/lib/services/mpesa-charges.service'),
  computeB2CCharge: jest.fn().mockResolvedValue(0),
}));

import { createTestGroup, addGroupOfficer, fundGroupCashAccount } from './helpers/fixtures';
import { rawQuery } from './helpers/db';
import { resetDatabase } from './helpers/cleanup';
import { authHeaders, backofficeHeaders, buildRequest } from './helpers/request';
import { GET as ledger } from '@/app/api/v1/mpesa/balance/route';
import { GET as floatStatus, POST as checkFloat } from '@/app/api/admin/b2c-balance/route';
import { POST as initiateRoute } from '@/app/api/v1/member-payouts/route';
import { GET as detailRoute, POST as actionRoute } from '@/app/api/v1/member-payouts/[id]/route';
import { GET as monitorRoute } from '@/app/api/admin/member-payouts/route';
import { POST as reconcileRoute } from '@/app/api/admin/member-payouts/[id]/reconcile/route';
import { POST as platformApproveRoute } from '@/app/api/admin/member-payouts/[id]/approve/route';
import { POST as platformRejectRoute } from '@/app/api/admin/member-payouts/[id]/reject/route';
import { POST as spineActionRoute } from '@/app/api/v1/mpesa/disbursements/[id]/route';
import { POST as b2cCallbackRoute } from '@/app/api/v1/mpesa/b2c/route';
import { after } from 'next/server';
import {
  dispatchMemberPayoutPilot,
  processPilotEvidence,
  reconcilePilotPayout,
  recordPilotCallback,
  sweepMemberPayoutPilot,
} from '@/lib/services/member-payout-b2c-pilot.service';
import { disbursementsService } from '@/lib/services/disbursements.service';
import { getReconciliation } from '@/lib/services/member-payouts.service';
import { computeMemberFinancialSnapshot } from '@/lib/services/member-balances.service';
import { listMyPassbook } from '@/lib/services/member-passbook.service';
import { initiateB2C as darajaB2C, queryAccountBalance, queryTransactionStatus } from '@/lib/services/daraja.service';
import { emitBusinessEvent } from '@/lib/sms/trigger-engine';
import { withAdminDb } from '@/lib/db';

const PLATFORM_ADMIN = '00000000-0000-4000-8000-000000000001';
const PERMS = ['member_payouts.manage'];

interface Officers {
  groupId: string;
  chairId: string;
  treasurerId: string;
  secretaryId: string;
  memberId: string;
}
interface Actor {
  id: string;
  role: string;
  permissions?: string[];
}
interface ApiBody {
  data?: { id: string; reference: string; status: string };
  error?: string;
}

async function makeGroup(): Promise<Officers> {
  const { groupId, officerId: chairId } = await createTestGroup('chairperson');
  const treasurerId = await addGroupOfficer(groupId, chairId, 'treasurer');
  const secretaryId = await addGroupOfficer(groupId, chairId, 'secretary');
  const memberId = await addGroupOfficer(groupId, chairId, 'member');
  return { groupId, chairId, treasurerId, secretaryId, memberId };
}

const as = (userId: string, groupId: string, role: string, permissions: string[] = PERMS) =>
  authHeaders({ userId, groupId, role, permissions });

async function initiate(g: Officers, by: Actor, body: Record<string, unknown>, key = crypto.randomUUID()) {
  const res = await initiateRoute(
    buildRequest('/api/v1/member-payouts', {
      method: 'POST',
      headers: { ...as(by.id, g.groupId, by.role, by.permissions), 'Idempotency-Key': key },
      body: {
        memberId: g.memberId,
        amount: 10_000,
        purpose: 'other',
        description: 'Member emergency support',
        paymentMethod: 'mpesa',
        ...body,
      },
    }),
  );
  return { status: res.status, json: (await res.json()) as ApiBody };
}

async function act(g: Officers, by: Actor, id: string, body: Record<string, unknown>) {
  const res = await actionRoute(
    buildRequest(`/api/v1/member-payouts/${id}`, { method: 'POST', headers: as(by.id, g.groupId, by.role), body }),
    { params: Promise.resolve({ id }) },
  );
  return { status: res.status, json: (await res.json()) as ApiBody };
}

async function platform(id: string, decision: 'approve' | 'reject', reason?: string) {
  const route = decision === 'approve' ? platformApproveRoute : platformRejectRoute;
  const res = await route(
    buildRequest(`/api/admin/member-payouts/${id}/${decision}`, {
      method: 'POST',
      headers: backofficeHeaders({ userId: PLATFORM_ADMIN, platformRole: 'super_admin' }),
      ...(reason ? { body: { reason } } : {}),
    }),
    { params: Promise.resolve({ id }) },
  );
  if (res.ok && decision === 'approve') {
    // Simulate the route's post-response dispatch in the isolated test process.
    await dispatchMemberPayoutPilot(id);
  }
  return { status: res.status, json: (await res.json()) as ApiBody };
}

function queryAck(id: string) {
  return { conversationId: `conv-${id}`, originatorConversationId: `orig-${id}`, responseCode: '0' };
}

function queryResult(url: string, params: Record<string, unknown>) {
  const id = new URL(url).searchParams.get('attempt')!;
  return {
    Result: {
      ResultCode: 0,
      ConversationID: queryAck(id).conversationId,
      OriginatorConversationID: queryAck(id).originatorConversationId,
      ResultParameters: { ResultParameter: Object.entries(params).map(([Key, Value]) => ({ Key, Value })) },
    },
  };
}

async function receiveQuery(url: string, params: Record<string, unknown>) {
  const path = new URL(url);
  const response = await b2cCallbackRoute(
    buildRequest(path.pathname + path.search, {
      method: 'POST',
      body: queryResult(url, params),
    }),
  );
  expect(response.status).toBe(200);
  await (after as jest.Mock).mock.calls.at(-1)![0]();
}

async function deliverResult(id: string, body: unknown) {
  const evidence = await recordPilotCallback(id, 'result', body);
  if (!evidence) throw new Error('Missing sandbox attempt');
  await processPilotEvidence(evidence);
  return evidence;
}

const cash = async (groupId: string) => {
  const [a] = await rawQuery<{ balance: string; reserved_amount: string }>(
    `SELECT balance, reserved_amount FROM accounts WHERE group_id = $1 AND account_code = '1001'`,
    [groupId],
  );
  return { balance: parseFloat(a.balance), reserved: parseFloat(a.reserved_amount) };
};
const row = async (id: string) =>
  (
    await rawQuery<{ status: string; journal_entry_id: string | null; reference: string }>(
      `SELECT status::text, journal_entry_id, reference FROM disbursement_requests WHERE id = $1`,
      [id],
    )
  )[0];
function mockProviderDispatch(reference: string) {
  (darajaB2C as jest.Mock).mockResolvedValueOnce({
    conversationId: `conv-${reference}`,
    originatorConversationId: `oc-${reference}`,
    responseCode: '0',
    responseDescription: 'Accepted',
  });
}

function providerSuccess(reference: string, amount: number) {
  return {
    Result: {
      ResultType: 0,
      ResultCode: 0,
      ResultDesc: 'Processed',
      OriginatorConversationID: `oc-${reference}`,
      ConversationID: `conv-${reference}`,
      TransactionID: reference,
      ResultParameters: {
        ResultParameter: [
          { Key: 'TransactionReceipt', Value: reference },
          { Key: 'TransactionAmount', Value: amount },
        ],
      },
    },
  };
}

const emitted = (type: string) =>
  (emitBusinessEvent as jest.Mock).mock.calls.filter(([e]) => e.eventType === type).map(([e]) => e.eventId as string);

describe('member disbursements', () => {
  let g: Officers;
  let other: Officers;
  let chair: Actor;
  let treasurer: Actor;
  let secretary: Actor;
  const reconFor = () => getReconciliation({ userId: g.chairId, groupId: g.groupId, role: 'chairperson' });

  beforeAll(async () => {
    await resetDatabase();
    await rawQuery(
      "INSERT INTO members (id, phone, password_hash, first_name, last_name, platform_role) VALUES ($1,'254701000001','test-hash','Pilot','Admin','super_admin')",
      [PLATFORM_ADMIN],
    );
    g = await makeGroup();
    other = await makeGroup();
    process.env.MPESA_MEMBER_PAYOUT_SANDBOX_GROUP_IDS = [g.groupId, other.groupId].join(',');
    process.env.MPESA_B2C_SHORTCODE = '600000';
    process.env.MPESA_CALLBACK_BASE_URL = 'https://sandbox-callback.example';
    process.env.MPESA_CALLBACK_TOKEN = 'test-pilot-callback-secret';
    (queryAccountBalance as jest.Mock).mockImplementation(
      async (shortcode: string, { resultUrl }: { resultUrl: string }) => {
        const id = new URL(resultUrl).searchParams.get('attempt')!;
        const amount = shortcode === '700001' ? 300 : 100_000;
        // Exercise callback persistence even when it beats the HTTP acknowledgement.
        await recordPilotCallback(
          id,
          'balance',
          queryResult(resultUrl, {
            AccountBalance: `Utility Account|KES|${amount}.00|0|0&Charges Paid Account|KES|250.00|0|0`,
          }),
        );
        return queryAck(id);
      },
    );
    (queryTransactionStatus as jest.Mock).mockImplementation(async (_input, { resultUrl }) =>
      queryAck(new URL(resultUrl).searchParams.get('attempt')!),
    );
    chair = { id: g.chairId, role: 'chairperson' };
    treasurer = { id: g.treasurerId, role: 'treasurer' };
    secretary = { id: g.secretaryId, role: 'secretary' };
    await fundGroupCashAccount(g.groupId, 100_000);
    await fundGroupCashAccount(other.groupId, 100_000);

    const [gm] = await rawQuery<{ id: string }>(`SELECT id FROM group_members WHERE group_id = $1 AND member_id = $2`, [
      g.groupId,
      g.memberId,
    ]);
    await rawQuery(
      `INSERT INTO contributions (group_id, member_id, group_membership_id, amount, status, contribution_date)
       VALUES ($1, $2, $3, 50000, 'completed', CURRENT_DATE)`,
      [g.groupId, g.memberId, gm.id],
    );
  });

  afterAll(async () => {
    delete process.env.MPESA_MEMBER_PAYOUT_SANDBOX_GROUP_IDS;
    await resetDatabase();
  });

  beforeEach(() => (emitBusinessEvent as jest.Mock).mockClear());

  // ─── Authorization ──────────────────────────────────────────────────────

  describe('authorization', () => {
    it('chairperson and secretary can initiate; it parks awaiting the treasurer', async () => {
      const a = await initiate(g, chair, { amount: 1_000 });
      const b = await initiate(g, secretary, { amount: 1_000 });
      expect(a.status).toBe(200);
      expect(b.status).toBe(200);
      expect(a.json.data?.status).toBe('pending_approval');
      expect(a.json.data?.reference).toMatch(/^KY-DIS-\d{6}$/);
      expect(emitted('member_payout.requested')).toEqual([a.json.data?.id, b.json.data?.id]);
      await act(g, chair, a.json.data!.id, { action: 'cancel' });
      await act(g, secretary, b.json.data!.id, { action: 'cancel' });
    });

    it('a treasurer cannot initiate, and an ordinary member is refused outright', async () => {
      expect((await initiate(g, treasurer, {})).status).toBe(403);
      expect((await initiate(g, { id: g.memberId, role: 'member', permissions: [] }, {})).status).toBe(403);
    });

    it('only the treasurer approves — not the initiator, the secretary, the generic route or Kitabu Yetu first', async () => {
      const { json } = await initiate(g, chair, { amount: 1_000 });
      const id = json.data!.id;
      expect((await act(g, chair, id, { action: 'approve' })).status).toBe(403);
      expect((await act(g, secretary, id, { action: 'approve' })).status).toBe(403);
      const bypass = await spineActionRoute(
        buildRequest(`/api/v1/mpesa/disbursements/${id}`, {
          method: 'POST',
          headers: as(g.chairId, g.groupId, 'chairperson', ['payouts.manage']),
          body: { action: 'approve' },
        }),
        { params: Promise.resolve({ id }) },
      );
      expect(bypass.status).toBe(403);
      expect((await platform(id, 'approve')).status).toBe(422);
      expect((await row(id)).status).toBe('pending_approval');
      await act(g, chair, id, { action: 'cancel' });
    });

    it('the database refuses a status change that skips the approvals', async () => {
      const { json } = await initiate(g, chair, { amount: 1_000 });
      const id = json.data!.id;
      await expect(
        rawQuery(`UPDATE disbursement_requests SET status = 'completed' WHERE id = $1`, [id]),
      ).rejects.toThrow(/treasurer/);
      await act(g, chair, id, { action: 'cancel' });
    });

    it('isolates group balances and blocks tenant access to shared shortcode funds', async () => {
      const headers = as(g.treasurerId, g.groupId, 'treasurer', ['mpesa.view']);
      const before = (queryAccountBalance as jest.Mock).mock.calls.length;
      const { json } = await initiate(g, chair, { amount: 300, paymentMethod: 'pochi', purpose: 'savings_withdrawal' });
      try {
        const response = await ledger(buildRequest('/api/v1/mpesa/balance?groupId=' + other.groupId, { headers }));
        expect((await response.json()).data).toEqual({
          balance: 100000,
          reserved: 300,
          available: 99700,
          queriedAt: expect.any(String),
        });
        const otherResponse = await ledger(
          buildRequest('/api/v1/mpesa/balance', {
            headers: as(other.treasurerId, other.groupId, 'treasurer', ['mpesa.view']),
          }),
        );
        expect((await otherResponse.json()).data).toMatchObject({ reserved: 0, available: 100000 });
        for (const [method, route] of [
          ['GET', floatStatus],
          ['POST', checkFloat],
        ] as const) {
          expect([401, 403]).toContain(
            (await route(buildRequest('/api/admin/b2c-balance', { method, headers }))).status,
          );
        }
        expect(queryAccountBalance).toHaveBeenCalledTimes(before);
        const over = await initiate(g, chair, { amount: 49900, paymentMethod: 'pochi', purpose: 'savings_withdrawal' });
        expect(over.json.error).toMatch(/withdrawable savings/);
        expect((await initiate(g, chair, { amount: 99800, paymentMethod: 'pochi' })).json.error).toMatch(
          /Insufficient available balance/,
        );
      } finally {
        await act(g, chair, json.data!.id, { action: 'cancel' });
      }
    });

    it('is scoped to the caller’s group', async () => {
      expect((await initiate(g, chair, { memberId: other.memberId })).status).toBe(404);

      const otherChair = { id: other.chairId, role: 'chairperson' };
      const { json } = await initiate(other, otherChair, { amount: 1_000 });
      const id = json.data!.id;
      expect((await act(g, treasurer, id, { action: 'approve' })).status).toBe(404);
      const detail = await detailRoute(
        buildRequest(`/api/v1/member-payouts/${id}`, { headers: as(g.treasurerId, g.groupId, 'treasurer') }),
        { params: Promise.resolve({ id }) },
      );
      expect(detail.status).toBe(404);
      await act(other, otherChair, id, { action: 'cancel' });
    });
  });

  // ─── Validation ─────────────────────────────────────────────────────────

  describe('validation', () => {
    it.each([[0], [-500], [10.5], ['1000']])('rejects amount %p', async (amount) => {
      expect((await initiate(g, chair, { amount })).status).toBe(422);
    });

    it.each(['cash', 'bank_transfer'])('refuses unconfirmed %s disbursements', async (paymentMethod) => {
      const res = await initiate(g, chair, { paymentMethod, paymentReference: 'entered-reference' });
      expect(res.status).toBe(422);
      expect(await cash(g.groupId)).toEqual({ balance: 100_000, reserved: 0 });
    });

    it('requires a purpose', async () => {
      expect((await initiate(g, chair, { description: '' })).status).toBe(422);
    });

    it('rejects more than the group has available', async () => {
      const res = await initiate(g, chair, { amount: 150_000 });
      expect(res.status).toBe(422);
      expect(res.json.error).toMatch(/Insufficient available balance/);
    });

    it('rejects a savings withdrawal above the member’s savings', async () => {
      const res = await initiate(g, chair, { amount: 60_000, purpose: 'savings_withdrawal' });
      expect(res.status).toBe(422);
      expect(res.json.error).toMatch(/withdrawable savings/);
    });

    it('rejects an inactive member', async () => {
      await rawQuery(`UPDATE group_members SET status = 'suspended' WHERE group_id = $1 AND member_id = $2`, [
        g.groupId,
        g.memberId,
      ]);
      try {
        expect((await initiate(g, chair, {})).status).toBe(404);
      } finally {
        await rawQuery(`UPDATE group_members SET status = 'active' WHERE group_id = $1 AND member_id = $2`, [
          g.groupId,
          g.memberId,
        ]);
      }
    });

    it('leaves nothing reserved after the failed attempts', async () => {
      expect(await cash(g.groupId)).toEqual({ balance: 100_000, reserved: 0 });
    });
  });

  describe('workflow and ledger reconciliation', () => {
    it('100,000 − 1,000 provider-confirmed disbursement reconciles the group and member ledgers', async () => {
      const { json } = await initiate(g, chair, { amount: 1_000 });
      const id = json.data!.id;
      expect(await cash(g.groupId)).toEqual({ balance: 100_000, reserved: 1_000 });

      expect((await act(g, treasurer, id, { action: 'approve' })).json.data?.status).toBe('awaiting_platform');
      mockProviderDispatch('FIRSTPAYOUT');
      const done = await platform(id, 'approve');
      expect(done.status).toBe(200);
      expect((await row(id)).status).toBe('dispatched');
      expect((await row(id)).journal_entry_id).toBeNull();
      const [, request] = (darajaB2C as jest.Mock).mock.calls.at(-1)!;
      const callback = new URL(request.resultUrl);
      const requestPath = callback.pathname + callback.search;
      const body = providerSuccess('FIRSTPAYOUT', 1_000);
      const badCallback = new URL(callback);
      badCallback.searchParams.set('token', 'invalid');
      await b2cCallbackRoute(buildRequest(badCallback.toString(), { method: 'POST', body }));
      expect(
        await rawQuery('SELECT 1 FROM member_payout_b2c_evidence WHERE payout_id = $1 AND query_id IS NULL', [id]),
      ).toHaveLength(0);
      const afterCallback = await b2cCallbackRoute(buildRequest(requestPath, { method: 'POST', body }));
      expect(afterCallback.status).toBe(200);
      expect((await row(id)).status).toBe('dispatched');
      const durable = await rawQuery(
        'SELECT 1 FROM member_payout_b2c_evidence WHERE payout_id = $1 AND query_id IS NULL',
        [id],
      );
      expect(durable).toHaveLength(1);
      await (after as jest.Mock).mock.calls.at(-1)![0]();
      expect((await row(id)).status).toBe('completed');

      // Group ledger: one member-attributed journal, DR 4001 / CR 1001, same reference.
      const r = await row(id);
      expect(r.journal_entry_id).not.toBeNull();
      const [je] = await rawQuery<{ reference: string; member_id: string }>(
        `SELECT reference, member_id FROM journal_entries WHERE id = $1`,
        [r.journal_entry_id],
      );
      expect(je).toEqual({ reference: r.reference, member_id: g.memberId });
      const lines = await rawQuery<{ code: string; debit: string; credit: string }>(
        `SELECT a.account_code AS code, jl.debit, jl.credit FROM journal_lines jl JOIN accounts a ON a.id = jl.account_id
         WHERE jl.journal_entry_id = $1 ORDER BY a.account_code`,
        [r.journal_entry_id],
      );
      expect(lines.map((l) => [l.code, parseFloat(l.debit), parseFloat(l.credit)])).toEqual([
        ['1001', 0, 1_000],
        ['4001', 1_000, 0],
      ]);
      expect(await cash(g.groupId)).toEqual({ balance: 99_000, reserved: 0 });

      // Member ledger: on the passbook under the same reference.
      const passbook = await listMyPassbook({ userId: g.memberId, groupId: g.groupId, role: 'member' }, {
        page: 1,
        limit: 20,
      } as Parameters<typeof listMyPassbook>[1]);
      expect(passbook.items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            type: 'member_payout',
            amount: 1_000,
            status: 'success',
            ref: r.reference,
            label: 'Member emergency support',
          }),
        ]),
      );

      const audit = await rawQuery<{ action: string }>(`SELECT action FROM audit_logs WHERE resource_id = $1`, [id]);
      expect(audit.map((a) => a.action)).toEqual(
        expect.arrayContaining([
          'disbursement.initiate',
          'member_payout.treasurer_approve',
          'member_payout.journal_posted',
          'member_payout.platform_approve',
        ]),
      );
      expect(emitted('member_payout.completed')).toEqual([id]);
      expect((await reconFor()).reconciled).toBe(true);
    });

    it('a second (savings) disbursement keeps both ledgers reconciled', async () => {
      const { json } = await initiate(g, secretary, { amount: 900, purpose: 'savings_withdrawal' });
      const id = json.data!.id;
      await act(g, treasurer, id, { action: 'approve' });
      mockProviderDispatch('SAVINGSPAYOUT');
      expect((await platform(id, 'approve')).status).toBe(200);
      await deliverResult(id, providerSuccess('SAVINGSPAYOUT', 900));

      expect(await cash(g.groupId)).toEqual({ balance: 98_100, reserved: 0 });
      const [snap] = await withAdminDb((db) => computeMemberFinancialSnapshot(db, g.groupId, g.memberId));
      expect(snap.savings).toBe(49_100);
      const recon = await reconFor();
      expect(recon.reconciled).toBe(true);
      expect(recon.completed).toEqual({ count: 2, total: 1_900 });
      expect(recon.postedToLedger).toEqual({ count: 2, total: 1_900 });
    });

    it('a ledger failure after provider confirmation is visible and repairable', async () => {
      const { json } = await initiate(g, chair, { amount: 500 });
      const id = json.data!.id;
      await act(g, treasurer, id, { action: 'approve' });

      await rawQuery(`UPDATE accounts SET is_active = false WHERE group_id = $1 AND account_code = '4001'`, [
        g.groupId,
      ]);
      try {
        mockProviderDispatch('RECOVERPAYOUT');
        expect((await platform(id, 'approve')).status).toBe(200);
        await deliverResult(id, providerSuccess('RECOVERPAYOUT', 500));
        expect(await row(id)).toEqual(expect.objectContaining({ status: 'dispatched', journal_entry_id: null }));
        expect((await cash(g.groupId)).reserved).toBe(500);
        expect(emitted('member_payout.completed')).toEqual([]);
      } finally {
        await rawQuery(`UPDATE accounts SET is_active = true WHERE group_id = $1 AND account_code = '4001'`, [
          g.groupId,
        ]);
      }
      await rawQuery('UPDATE member_payout_b2c_evidence SET retry_at = now() WHERE payout_id = $1', [id]);
      await sweepMemberPayoutPilot();
      expect((await row(id)).status).toBe('completed');
      expect((await reconFor()).reconciled).toBe(true);
      expect(await cash(g.groupId)).toEqual({ balance: 97_600, reserved: 0 });
    });
  });

  // ─── Duplicates and concurrency ─────────────────────────────────────────

  describe('duplicates and concurrency', () => {
    it('rejects unlisted groups and amounts below KES 100 before reserving funds', async () => {
      const prior = await cash(g.groupId);
      expect((await initiate(g, chair, { amount: 99 })).status).toBe(422);
      const groups = process.env.MPESA_MEMBER_PAYOUT_SANDBOX_GROUP_IDS!;
      try {
        process.env.MPESA_MEMBER_PAYOUT_SANDBOX_GROUP_IDS = other.groupId;
        expect((await initiate(g, chair, { amount: 500 })).status).toBe(422);
      } finally {
        process.env.MPESA_MEMBER_PAYOUT_SANDBOX_GROUP_IDS = groups;
      }
      expect(await cash(g.groupId)).toEqual(prior);
    });

    it('a retried submission (same Idempotency-Key) returns the same disbursement, reserved once', async () => {
      const key = crypto.randomUUID();
      const first = await initiate(g, chair, { amount: 1001 }, key);
      const retry = await initiate(g, chair, { amount: 1001 }, key);
      expect(retry.json.data?.id).toBe(first.json.data?.id);
      expect((await cash(g.groupId)).reserved).toBe(1001);
      expect(emitted('member_payout.requested')).toEqual([first.json.data?.id, first.json.data?.id]);
      await act(g, chair, first.json.data!.id, { action: 'cancel' });
    });

    it('double and concurrent approvals dispatch exactly once; settlement waits for the provider callback', async () => {
      const { json } = await initiate(g, chair, { amount: 600 });
      const id = json.data!.id;
      expect((await act(g, treasurer, id, { action: 'approve' })).status).toBe(200);
      expect((await act(g, treasurer, id, { action: 'approve' })).status).toBe(422);

      mockProviderDispatch('CONCURRENTPAYOUT');
      const results = await Promise.all([platform(id, 'approve'), platform(id, 'approve')]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 422]);
      expect((await row(id)).status).toBe('dispatched');
      expect((await row(id)).journal_entry_id).toBeNull();
      await deliverResult(id, providerSuccess('CONCURRENTPAYOUT', 600));
      const journals = await rawQuery(`SELECT 1 FROM journal_entries WHERE reference = $1`, [
        (await row(id)).reference,
      ]);
      expect(journals).toHaveLength(1);
      expect((await cash(g.groupId)).reserved).toBe(0);
    });

    it('concurrent requests cannot together exceed the available balance', async () => {
      const prior = await cash(g.groupId);
      await fundGroupCashAccount(g.groupId, 1000);
      try {
        const results = await Promise.all([
          initiate(g, chair, { amount: 600 }),
          initiate(g, secretary, { amount: 600 }),
        ]);
        expect(results.map((r) => r.status).sort()).toEqual([200, 422]);
        expect((await cash(g.groupId)).reserved).toBe(600);
        const winnerIdx = results.findIndex((r) => r.status === 200);
        await act(g, winnerIdx === 0 ? chair : secretary, results[winnerIdx].json.data!.id, { action: 'cancel' });
      } finally {
        await fundGroupCashAccount(g.groupId, prior.balance);
      }
    });
  });

  // ─── Rejection and cancellation ─────────────────────────────────────────

  describe('rejection and cancellation', () => {
    it('treasurer rejection needs a reason, releases the funds, keeps the record and tells the initiator', async () => {
      const { json } = await initiate(g, chair, { amount: 500 });
      const id = json.data!.id;
      expect((await act(g, treasurer, id, { action: 'reject' })).status).toBe(422);
      expect((await act(g, treasurer, id, { action: 'reject', reason: 'Not minuted' })).json.data?.status).toBe(
        'rejected',
      );
      expect((await cash(g.groupId)).reserved).toBe(0);
      expect(emitted('member_payout.rejected')).toEqual([id]);
      expect((await row(id)).status).toBe('rejected');
    });

    it('only the initiator can cancel', async () => {
      const { json } = await initiate(g, chair, { amount: 500 });
      const id = json.data!.id;
      expect((await act(g, secretary, id, { action: 'cancel' })).status).toBe(403);
      expect((await act(g, chair, id, { action: 'cancel' })).json.data?.status).toBe('cancelled');
      expect((await cash(g.groupId)).reserved).toBe(0);
    });

    it('Kitabu Yetu can decline after the treasurer approved', async () => {
      const { json } = await initiate(g, chair, { amount: 500 });
      const id = json.data!.id;
      await act(g, treasurer, id, { action: 'approve' });
      expect((await platform(id, 'reject', 'Supporting minutes missing')).json.data?.status).toBe('rejected');
      expect((await cash(g.groupId)).reserved).toBe(0);
      expect(emitted('member_payout.rejected')).toEqual([id]);
    });
  });

  // ─── M-Pesa ─────────────────────────────────────────────────────────────

  describe('M-Pesa disbursement', () => {
    it('blocks a phone-only instruction that would bypass a pilot group’s approval workflow', async () => {
      await expect(
        disbursementsService.initiateDisbursement(
          { groupId: g.groupId, userId: treasurer.id, role: 'treasurer' },
          { phone: '254712345678', amount: 100, occasion: 'Bypass', idempotencyKey: crypto.randomUUID() },
        ),
      ).rejects.toThrow('member payout approval workflow');
    });

    it('never pays on an unauthenticated, mismatched or stale balance result, and resumes from a fresh one', async () => {
      const { json } = await initiate(g, chair, { amount: 610 });
      const id = json.data!.id;
      await act(g, treasurer, id, { action: 'approve' });
      (queryAccountBalance as jest.Mock).mockImplementationOnce(async (_code, { resultUrl }) =>
        queryAck(new URL(resultUrl).searchParams.get('attempt')!),
      );
      const count = (darajaB2C as jest.Mock).mock.calls.length;
      await platform(id, 'approve');
      expect((await row(id)).status).toBe('approved');
      const [, { resultUrl }] = (queryAccountBalance as jest.Mock).mock.calls.at(-1)!;
      const url = new URL(resultUrl);
      const params = { AccountBalance: 'Utility Account|KES|400.00|0|0' };
      const wrongKind = new URL(resultUrl);
      wrongKind.searchParams.set('type', 'pilot_status');
      await b2cCallbackRoute(
        buildRequest(wrongKind.pathname + wrongKind.search, {
          method: 'POST',
          body: queryResult(resultUrl, params),
        }),
      );
      expect(await rawQuery('SELECT 1 FROM member_payout_b2c_evidence WHERE payout_id = $1', [id])).toHaveLength(0);
      const bad = queryResult(resultUrl, params);
      bad.Result.ConversationID = 'other-query';
      await b2cCallbackRoute(buildRequest(url.pathname + url.search, { method: 'POST', body: bad }));
      await (after as jest.Mock).mock.calls.at(-1)![0]();
      await rawQuery(
        "UPDATE member_payout_b2c_queries SET requested_at = now() - interval '4 minutes' WHERE payout_id = $1",
        [id],
      );
      await receiveQuery(resultUrl, params);
      expect((await row(id)).status).toBe('approved');
      expect((await cash(g.groupId)).reserved).toBe(610);
      expect((darajaB2C as jest.Mock).mock.calls).toHaveLength(count);
      mockProviderDispatch('FRESHBALANCE');
      await dispatchMemberPayoutPilot(id);
      await deliverResult(id, providerSuccess('FRESHBALANCE', 610));
      expect((await row(id)).status).toBe('completed');
      expect((darajaB2C as jest.Mock).mock.calls).toHaveLength(count + 1);
    });

    it('blocks sign-off in production even for a group on the sandbox allowlist', async () => {
      const { json } = await initiate(g, chair, { amount: 500 });
      const id = json.data!.id;
      await act(g, treasurer, id, { action: 'approve' });
      const priorEnv = process.env.MPESA_ENV;
      const calls = (darajaB2C as jest.Mock).mock.calls.length;
      try {
        process.env.MPESA_ENV = 'production';
        expect((await platform(id, 'approve')).status).toBe(422);
        expect((await row(id)).status).toBe('awaiting_platform');
        expect((darajaB2C as jest.Mock).mock.calls).toHaveLength(calls);
      } finally {
        process.env.MPESA_ENV = priorEnv ?? 'sandbox';
        await platform(id, 'reject', 'Sandbox approval guard test');
      }
    });

    it('serializes production payouts against the verified float and posts a live journal', async () => {
      const liveGroup = await makeGroup();
      const liveChair = { id: liveGroup.chairId, role: 'chairperson' };
      const liveTreasurer = { id: liveGroup.treasurerId, role: 'treasurer' };
      await fundGroupCashAccount(liveGroup.groupId, 1_000);
      const settings = {
        VERCEL_ENV: 'production',
        MPESA_ENV: 'production',
        MPESA_MEMBER_PAYOUT_LIVE_ENABLED: 'true',
        MPESA_B2C_SHORTCODE: '700001',
        MPESA_MEMBER_PAYOUT_LIVE_GROUP_IDS: liveGroup.groupId,
        MPESA_MEMBER_PAYOUT_LIVE_RECIPIENT: (
          await rawQuery<{ phone: string }>('SELECT phone FROM members WHERE id=$1', [liveGroup.memberId])
        )[0].phone,
        MPESA_B2C_INITIATOR_NAME: 'fake-production-initiator',
        MPESA_B2C_SECURITY_CREDENTIAL: 'fake-production-credential',
      };
      const original = Object.fromEntries(Object.keys(settings).map((key) => [key, process.env[key]]));
      Object.assign(process.env, settings);
      try {
        process.env.VERCEL_ENV = 'preview';
        expect((await initiate(liveGroup, liveChair, { amount: 200 })).status).toBe(422);
        process.env.VERCEL_ENV = 'production';
        process.env.MPESA_MEMBER_PAYOUT_LIVE_ENABLED = 'false';
        expect((await initiate(liveGroup, liveChair, { amount: 200 })).status).toBe(422);
        expect((await cash(liveGroup.groupId)).reserved).toBe(0);
        process.env.MPESA_MEMBER_PAYOUT_LIVE_ENABLED = 'true';
        expect((await initiate(liveGroup, liveChair, { amount: 99 })).status).toBe(422);
        delete process.env.MPESA_MEMBER_PAYOUT_LIVE_RECIPIENT;
        expect((await initiate(liveGroup, liveChair, { amount: 200 })).status).toBe(422);
        process.env.MPESA_MEMBER_PAYOUT_LIVE_RECIPIENT = '254711000000';
        expect((await initiate(liveGroup, liveChair, { amount: 200 })).status).toBe(422);
        process.env.MPESA_MEMBER_PAYOUT_LIVE_RECIPIENT = settings.MPESA_MEMBER_PAYOUT_LIVE_RECIPIENT;
        expect((await cash(liveGroup.groupId)).reserved).toBe(0);
        const first = (await initiate(liveGroup, liveChair, { amount: 200 })).json.data!.id;
        const second = (await initiate(liveGroup, liveChair, { amount: 200 })).json.data!.id;
        await act(liveGroup, liveTreasurer, first, { action: 'approve' });
        await act(liveGroup, liveTreasurer, second, { action: 'approve' });
        mockProviderDispatch('LIVEPILOT');
        const calls = (darajaB2C as jest.Mock).mock.calls.length;
        expect(
          (await Promise.all([platform(first, 'approve'), platform(second, 'approve')])).map((r) => r.status),
        ).toEqual([200, 200]);
        expect((darajaB2C as jest.Mock).mock.calls).toHaveLength(calls + 1);
        expect((darajaB2C as jest.Mock).mock.calls.at(-1)?.[1]).toEqual(
          expect.objectContaining({ environment: 'production', shortcode: '700001' }),
        );
        const [sent] = await rawQuery<{ id: string }>(
          "SELECT id FROM disbursement_requests WHERE id = ANY($1::uuid[]) AND status = 'dispatched'",
          [[first, second]],
        );
        await deliverResult(sent.id, providerSuccess('LIVEPILOT', 200));
        const [posted] = await rawQuery<{ transaction_test: boolean; journal_test: boolean }>(
          `SELECT tx.is_test AS transaction_test, j.is_test AS journal_test FROM disbursement_requests d
             JOIN journal_entries j ON j.id = d.journal_entry_id
             JOIN mpesa_b2c_transactions b ON b.id = d.b2c_transaction_id
             JOIN mpesa_transactions tx ON tx.id = b.mpesa_transaction_id WHERE d.id = $1`,
          [sent.id],
        );
        expect(posted).toEqual({ transaction_test: false, journal_test: false });

        process.env.MPESA_MEMBER_PAYOUT_LIVE_ENABLED = 'false';
        const blocked = first === sent.id ? second : first;
        await dispatchMemberPayoutPilot(blocked);
        expect((await row(blocked)).status).toBe('approved');
        expect((darajaB2C as jest.Mock).mock.calls).toHaveLength(calls + 1);

        // The production attempt must also remain queued after switching to the sandbox.
        process.env.MPESA_ENV = 'sandbox';
        process.env.VERCEL_ENV = 'preview';
        process.env.MPESA_B2C_SHORTCODE = '700001';
        process.env.MPESA_MEMBER_PAYOUT_SANDBOX_GROUP_IDS = liveGroup.groupId;
        await dispatchMemberPayoutPilot(blocked);
        expect((await row(blocked)).status).toBe('approved');
        expect((darajaB2C as jest.Mock).mock.calls).toHaveLength(calls + 1);
      } finally {
        process.env.MPESA_B2C_SHORTCODE = '600000';
        process.env.MPESA_MEMBER_PAYOUT_SANDBOX_GROUP_IDS = [g.groupId, other.groupId].join(',');
        for (const [key, value] of Object.entries(original)) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
      }
    });

    it.each(['mpesa', 'pochi'])(
      'keeps a %s timeout reserved until an authenticated status check confirms final failure',
      async (paymentMethod) => {
        const { json } = await initiate(g, chair, { amount: 620, paymentMethod });
        const id = json.data!.id;
        await act(g, treasurer, id, { action: 'approve' });
        const receipt = paymentMethod === 'pochi' ? 'NOPOCHI' : 'NOCONFIRMATION';
        mockProviderDispatch(receipt);
        expect((await platform(id, 'approve')).status).toBe(200);
        const evidenceId = await recordPilotCallback(id, 'timeout', { Result: {} });
        await processPilotEvidence(evidenceId!);
        expect((await cash(g.groupId)).reserved).toBe(620);
        const [member] = await rawQuery<{ phone: string }>('SELECT phone FROM disbursement_requests WHERE id = $1', [
          id,
        ]);
        await expect(reconcilePilotPayout(id, PLATFORM_ADMIN)).rejects.toThrow('No provider transaction ID');
        const failure = providerSuccess(receipt, 620);
        failure.Result.ResultCode = 1;
        await deliverResult(id, failure);
        await reconcilePilotPayout(id, PLATFORM_ADMIN);
        expect((await cash(g.groupId)).reserved).toBe(620);
        const [, { resultUrl }] = (queryTransactionStatus as jest.Mock).mock.calls.at(-1)!;
        await receiveQuery(resultUrl, {
          ReceiptNo: receipt,
          Amount: '620.00',
          TransactionStatus: 'Failed',
          DebitPartyName: '600000 - Sender',
          CreditPartyName: member.phone,
        });
        expect(await row(id)).toEqual(expect.objectContaining({ status: 'failed', journal_entry_id: null }));
        expect((await cash(g.groupId)).reserved).toBe(0);
      },
    );

    it('defers a fast callback until the acknowledgement and reserves the fee exactly once', async () => {
      const { computeB2CCharge } = await import('@/lib/services/mpesa-charges.service');
      (computeB2CCharge as jest.Mock).mockResolvedValueOnce(10);
      const { json } = await initiate(g, chair, { amount: 750 });
      const id = json.data!.id;
      const before = (await cash(g.groupId)).balance;
      await act(g, treasurer, id, { action: 'approve' });
      (darajaB2C as jest.Mock).mockImplementationOnce(async () => {
        expect((await cash(g.groupId)).reserved).toBe(760);
        await deliverResult(id, providerSuccess('FASTPAYOUT', 750));
        expect((await row(id)).status).toBe('dispatched');
        return { responseCode: '0', conversationId: 'conv-FASTPAYOUT', originatorConversationId: 'oc-FASTPAYOUT' };
      });
      expect((await platform(id, 'approve')).status).toBe(200);
      expect((await row(id)).status).toBe('completed');
      expect(await cash(g.groupId)).toEqual({ balance: before - 760, reserved: 0 });
    });

    it('parks a lost acknowledgement, never resends, and settles from matching Daraja status evidence', async () => {
      const { json } = await initiate(g, chair, { amount: 750 });
      const id = json.data!.id;
      await act(g, treasurer, id, { action: 'approve' });
      (darajaB2C as jest.Mock).mockRejectedValueOnce(new Error('Socket closed after request'));
      const before = (darajaB2C as jest.Mock).mock.calls.length;
      expect((await platform(id, 'approve')).status).toBe(200);
      await dispatchMemberPayoutPilot(id);
      expect((darajaB2C as jest.Mock).mock.calls).toHaveLength(before + 1);
      expect((await row(id)).status).toBe('timed_out');
      expect((await cash(g.groupId)).reserved).toBe(750);
      const [recipient] = await rawQuery<{ phone: string }>('SELECT phone FROM disbursement_requests WHERE id = $1', [
        id,
      ]);
      const manual = await reconcileRoute(
        buildRequest(`/api/admin/member-payouts/${id}/reconcile`, {
          method: 'POST',
          headers: backofficeHeaders({ userId: PLATFORM_ADMIN, platformRole: 'super_admin' }),
          body: { outcome: 'paid', receipt: 'FAKERECEIPT' },
        }),
        { params: Promise.resolve({ id }) },
      );
      expect(manual.status).toBe(422);
      await deliverResult(id, providerSuccess('LATEPAYMENT', 750));
      expect((await row(id)).status).toBe('timed_out');
      const headers = backofficeHeaders({ userId: PLATFORM_ADMIN, platformRole: 'super_admin' });
      const monitor = () => monitorRoute(buildRequest('/api/admin/member-payouts?view=monitor', { headers }));
      const pending = await (await monitor()).json();
      expect(pending.data).toContainEqual(
        expect.objectContaining({ id, state: 'unknown', environment: 'sandbox', can_query: true }),
      );
      const check = () =>
        reconcileRoute(
          buildRequest(`/api/admin/member-payouts/${id}/reconcile`, {
            method: 'POST',
            headers,
            body: { action: 'query_status' },
          }),
          { params: Promise.resolve({ id }) },
        );
      const previous = (queryTransactionStatus as jest.Mock).mock.calls.length;
      expect((await check()).status).toBe(200);
      expect((await check()).status).toBe(200);
      expect((queryTransactionStatus as jest.Mock).mock.calls).toHaveLength(previous + 1);
      const [input, { resultUrl }] = (queryTransactionStatus as jest.Mock).mock.calls.at(-1)!;
      expect(input).toMatchObject({ transactionId: 'LATEPAYMENT', partyA: '600000' });
      const params = {
        ReceiptNo: 'LATEPAYMENT',
        Amount: '750.00',
        TransactionStatus: 'Completed',
        DebitPartyName: '600000 - Sender',
        CreditPartyName: recipient.phone,
      };
      await receiveQuery(resultUrl, { ...params, CreditPartyName: '254712345678 - Someone else' });
      expect((await row(id)).status).toBe('timed_out');
      await receiveQuery(resultUrl, params);
      await receiveQuery(resultUrl, params);
      expect((await (await monitor()).json()).data).not.toContainEqual(expect.objectContaining({ id }));
      expect((await row(id)).status).toBe('completed');
      expect((await cash(g.groupId)).reserved).toBe(0);
    });

    it.each([
      ['mpesa', 'BusinessPayment', 'RCPTMEMBER1'],
      ['pochi', 'BusinessPayToPochi', 'RCPTMEMBER2'],
    ])('dispatches %s on sign-off and posts both ledgers once', async (paymentMethod, commandId, receipt) => {
      mockProviderDispatch(receipt);
      const { json } = await initiate(g, chair, { amount: 500, paymentMethod });
      const id = json.data!.id;
      await act(g, treasurer, id, { action: 'approve' });
      expect((await platform(id, 'approve')).status).toBe(200);
      expect((await row(id)).status).toBe('dispatched');
      expect(emitted('member_payout.completed')).toEqual([]);

      expect(darajaB2C).toHaveBeenLastCalledWith(expect.objectContaining({ commandId }), expect.anything());
      const success = providerSuccess(receipt, 500);
      await deliverResult(id, providerSuccess(receipt, 100));
      expect(await row(id)).toEqual(expect.objectContaining({ status: 'timed_out', journal_entry_id: null }));
      expect((await cash(g.groupId)).reserved).toBe(500);
      await Promise.all([deliverResult(id, success), deliverResult(id, success)]);
      await deliverResult(id, { Result: { ...success.Result, ResultCode: 1 } });

      const r = await row(id);
      expect(r.status).toBe('completed');
      expect(
        await rawQuery('SELECT command_id FROM mpesa_b2c_transactions WHERE disbursement_request_id = $1', [id]),
      ).toEqual([{ command_id: commandId }]);
      const journals = await rawQuery(`SELECT 1 FROM journal_entries WHERE reference = $1`, [r.reference]);
      expect(journals).toHaveLength(1);
      expect((await cash(g.groupId)).reserved).toBe(0);
      // Emitted once per callback that posted; the replay posts nothing.
      expect(emitted('member_payout.completed')).toEqual([id]);
      expect((await reconFor()).reconciled).toBe(true);
    });
  });
});
