/**
 * Client → server payload contract tests.
 *
 * Motivation: three separate UI actions shipped payloads their route schema
 * rejects outright, so the button 400'd on every click for every user and
 * nothing caught it — not tsc, not eslint, not the 361-test suite:
 *
 *   1. welfare "Quick review → Approve" sent `amountApproved: 0` against
 *      `.positive()`                                    (audit M3)
 *   2. accounting "Post journal" sent `{memo, lines}` against a schema
 *      requiring `entryDate` + `description`
 *   3. billing "Pay with M-Pesa" omitted `accountReference`/`description` and
 *      sent free text for the `purpose` enum
 *
 * Each was invisible because the API helper took `body: unknown`. Those three
 * helpers are now typed, which is the real guard; these tests pin the exact
 * payload shapes each screen builds so a future edit to either side fails here
 * rather than in production.
 */
import { CreateJournalSchema, SetPostingTemplateSchema } from '@/lib/validators/accounting.schema';
import { RequestWithdrawalSchema } from '@/lib/validators/campaign-withdrawals.schema';
import { CreateSettlementSchema } from '@/lib/validators/settlements.schema';
import { CreateVendorPaymentSchema } from '@/lib/validators/vendor-payments.schema';
import { B2CSchema, MemberPayoutSchema, StkPushSchema } from '@/lib/validators/mpesa.schema';
import {
  ReviewWelfareRequestSchema,
  RecordWelfarePoolSchema,
  DisburseWelfareSchema,
} from '@/lib/services/welfare.service';
import { ContributionCsvRowSchema } from '@/lib/validators/import.schema';
import {
  ApplyLoanSchema,
  RejectLoanSchema,
  DisburseLoanSchema,
  RecordRepaymentSchema,
} from '@/lib/validators/loan.schema';
import { ChangePasswordSchema } from '@/lib/validators/auth.schema';
import { BulkSmsSchema } from '@/lib/validators/sms.schema';
import { RecordManualPaymentSchema } from '@/lib/validators/billing.schema';
import { PayAllocationSchema, BulkPayAllocationsSchema } from '@/lib/validators/dividends.schema';
import { CreateShareTransactionSchema } from '@/lib/validators/shares.schema';
import { DepositSchema, DisburseSchema, TopUpSmsCreditsSchema } from '@/lib/validators/organization.schema';

describe('callback-only money movement payloads', () => {
  it('rejects organization wallet deposits, organization-to-group disbursements, and SMS-credit top-ups until provider flows exist', () => {
    expect(DepositSchema.safeParse({ amount: 5000, source: 'donor grant' }).success).toBe(false);
    expect(
      DisburseSchema.safeParse({
        groupId: '11111111-1111-4111-8111-111111111111',
        amount: 5000,
        disbursementType: 'grant',
      }).success,
    ).toBe(false);
    expect(TopUpSmsCreditsSchema.safeParse({ amountKes: 5000, reference: 'typed reference' }).success).toBe(false);
  });

  it('rejects cash, bank, cheque and standing-order organization disbursement methods', () => {
    const base = {
      groupId: '11111111-1111-4111-8111-111111111111',
      amount: 1000,
      disbursementType: 'grant',
    };
    for (const paymentMethod of ['cash', 'bank_transfer', 'cheque', 'standing_order']) {
      expect(DisburseSchema.safeParse({ ...base, paymentMethod }).success).toBe(false);
    }
  });

  it.each([
    [99, false],
    [100, true],
    [199, true],
    [200, true],
    [200.5, false],
    [1001, true],
    [250001, true],
  ] as const)('checks the member payout boundary at KES %s', (amount, accepted) => {
    expect(
      MemberPayoutSchema.safeParse({
        memberId: '11111111-1111-4111-8111-111111111111',
        amount,
        purpose: 'other',
        description: 'Member payout',
        paymentMethod: 'mpesa',
      }).success,
    ).toBe(accepted);
  });

  it('rejects a manually supplied member payout reference', () => {
    expect(
      MemberPayoutSchema.safeParse({
        memberId: '11111111-1111-4111-8111-111111111111',
        amount: 1000,
        purpose: 'other',
        description: 'Member payout',
        paymentMethod: 'mpesa',
        paymentReference: 'QAB123XYZ',
      }).success,
    ).toBe(false);
  });

  it('rejects typed receipts for welfare and imported contributions', () => {
    const memberId = '11111111-1111-4111-8111-111111111111';
    expect(
      RecordWelfarePoolSchema.safeParse({
        memberId,
        amount: 500,
        paymentMethod: 'mpesa',
        mpesaReceiptNumber: 'QAB123XYZ',
      }).success,
    ).toBe(false);
    expect(
      DisburseWelfareSchema.safeParse({
        amountDisbursed: 500,
        paymentMethod: 'mpesa',
        mpesaReceiptNumber: 'QAB123XYZ',
      }).success,
    ).toBe(false);
    expect(
      ContributionCsvRowSchema.safeParse({
        member_phone: '0712345678',
        amount: 500,
        contribution_date: '2026-08-04',
        payment_method: 'mpesa',
        mpesa_receipt: 'QAB123XYZ',
      }).success,
    ).toBe(false);
  });

  it.each(['cash', 'bank_transfer'])('rejects offline member payout method %s', (paymentMethod) => {
    expect(
      MemberPayoutSchema.safeParse({
        memberId: '11111111-1111-4111-8111-111111111111',
        amount: 1000,
        purpose: 'other',
        description: 'Member payout',
        paymentMethod,
      }).success,
    ).toBe(false);
  });

  it('rejects manually recorded invoice settlements', () => {
    expect(
      RecordManualPaymentSchema.safeParse({
        amount: 500,
        paymentMethod: 'mpesa',
        paymentDate: '2026-08-04T10:00:00.000Z',
        mpesaReceiptNumber: 'QAB123XYZ',
      }).success,
    ).toBe(false);
  });

  it('rejects individual and bulk manual dividend settlements', () => {
    expect(
      PayAllocationSchema.safeParse({
        paymentMethod: 'mpesa',
        paymentReference: 'QAB123XYZ',
      }).success,
    ).toBe(false);
    expect(
      BulkPayAllocationsSchema.safeParse({
        allocationIds: ['11111111-1111-4111-8111-111111111111'],
        paymentMethod: 'mpesa',
        paymentReference: 'QAB123XYZ',
      }).success,
    ).toBe(false);
  });

  it('rejects manual share purchases and typed payment references', () => {
    const base = {
      memberId: '11111111-1111-4111-8111-111111111111',
      shareClassId: '22222222-2222-4222-8222-222222222222',
      quantity: 1,
    };
    expect(
      CreateShareTransactionSchema.safeParse({
        ...base,
        type: 'purchase',
        paymentMethod: 'mpesa',
        paymentReference: 'QAB123XYZ',
      }).success,
    ).toBe(false);
    expect(
      CreateShareTransactionSchema.safeParse({ ...base, type: 'allocation', paymentReference: 'QAB123XYZ' }).success,
    ).toBe(false);
  });
});

describe('client payload contracts', () => {
  describe('accounting: POST /accounting/journals', () => {
    // Mirrors what (dashboard)/accounting/page.tsx#handleSubmitJournal builds.
    const payload = {
      entryDate: '2026-08-04',
      description: 'Bank charges for July',
      lines: [
        { accountId: '11111111-1111-4111-8111-111111111111', debit: 500, credit: 0, description: null },
        { accountId: '22222222-2222-4222-8222-222222222222', debit: 0, credit: 500, description: null },
      ],
    };

    it('accepts the payload the journal form builds', () => {
      expect(CreateJournalSchema.safeParse(payload).success).toBe(true);
    });

    it('rejects the old {memo, lines} shape that shipped', () => {
      const { entryDate: _d, description: _desc, ...rest } = payload;
      const legacy = { memo: 'Bank charges for July', ...rest };
      expect(CreateJournalSchema.safeParse(legacy).success).toBe(false);
    });

    it('rejects a single-line entry, which the row-remove button could produce', () => {
      expect(CreateJournalSchema.safeParse({ ...payload, lines: [payload.lines[0]] }).success).toBe(false);
    });

    it('rejects an unbalanced entry', () => {
      const lines = [payload.lines[0], { ...payload.lines[1], credit: 499 }];
      expect(CreateJournalSchema.safeParse({ ...payload, lines }).success).toBe(false);
    });
  });

  describe('mpesa: POST /mpesa/stk-push', () => {
    // Mirrors (dashboard)/billing/page.tsx#handleMpesaPay.
    const subscription = {
      phone: '0712345678',
      amount: 300,
      accountReference: 'SUBSCRIPT',
      description: 'Growth plan',
      purpose: 'subscription' as const,
      planType: 'growth' as const,
      product: 'kitabu_yetu' as const,
    };

    it('accepts the billing page subscription payload', () => {
      expect(StkPushSchema.safeParse(subscription).success).toBe(true);
    });

    it('rejects a subscription payment that does not say which plan it buys', () => {
      // Migration 138: the M-Pesa callback activates the plan named here.
      // accountReference is the constant 'SUBSCRIPT' and description is 20
      // chars of free text, so without these the callback cannot know what was
      // bought and the payment strands — which is exactly what used to happen.
      const { planType: _p, product: _pr, ...noPlan } = subscription;
      expect(StkPushSchema.safeParse(noPlan).success).toBe(false);
    });

    it('rejects buying the negotiated enterprise tier through self-serve STK', () => {
      expect(
        StkPushSchema.safeParse({
          ...subscription,
          planType: 'enterprise',
        }).success,
      ).toBe(false);
    });

    it('does not require a plan for non-subscription purposes', () => {
      expect(
        StkPushSchema.safeParse({
          phone: '0712345678',
          amount: 500,
          accountReference: 'SMSTOPUP',
          description: 'SMS credits top-up',
          purpose: 'sms_topup',
        }).success,
      ).toBe(true);
    });

    it('accepts the contribution payload from StkPromptDialog', () => {
      expect(
        StkPushSchema.safeParse({
          phone: '0712345678',
          amount: 100,
          accountReference: 'CONTRIB',
          description: 'Contribution',
          purpose: 'contribution',
        }).success,
      ).toBe(true);
    });

    it('rejects the shape that shipped: no accountReference/description, free-text purpose', () => {
      expect(
        StkPushSchema.safeParse({
          phone: '0712345678',
          amount: 2500,
          purpose: 'Growth plan subscription',
        }).success,
      ).toBe(false);
    });

    it('rejects a description longer than the 20-char M-Pesa limit', () => {
      expect(StkPushSchema.safeParse({ ...subscription, description: 'x'.repeat(21) }).success).toBe(false);
    });
  });

  describe('welfare: POST /welfare/[id] review', () => {
    it('accepts an explicit positive approved amount', () => {
      expect(ReviewWelfareRequestSchema.safeParse({ action: 'approve', amountApproved: 5000 }).success).toBe(true);
    });

    it('accepts approve with the amount omitted (server falls back to amount_requested)', () => {
      expect(ReviewWelfareRequestSchema.safeParse({ action: 'approve' }).success).toBe(true);
    });

    it('rejects amountApproved: 0 — the value the approve button used to send', () => {
      expect(ReviewWelfareRequestSchema.safeParse({ action: 'approve', amountApproved: 0 }).success).toBe(false);
    });
  });

  describe('loans: the loan detail/list page payloads', () => {
    it('accepts an application with loanTermMonths (the form used to send termMonths)', () => {
      expect(
        ApplyLoanSchema.safeParse({
          principalAmount: 50000,
          interestRate: 10,
          loanTermMonths: 12,
          purpose: 'School fees',
        }).success,
      ).toBe(true);
    });

    it('rejects the termMonths spelling that shipped', () => {
      expect(
        ApplyLoanSchema.safeParse({
          principalAmount: 50000,
          interestRate: 10,
          termMonths: 12,
          purpose: 'School fees',
        }).success,
      ).toBe(false);
    });

    it('accepts memberId so an officer can apply on behalf of a member', () => {
      expect(
        ApplyLoanSchema.safeParse({
          memberId: '33333333-3333-4333-8333-333333333333',
          principalAmount: 50000,
          interestRate: 10,
          loanTermMonths: 12,
        }).success,
      ).toBe(true);
    });

    it('rejects a reject with no reason — what the Reject button used to send', () => {
      expect(RejectLoanSchema.safeParse({}).success).toBe(false);
      expect(RejectLoanSchema.safeParse({ reason: 'Insufficient savings history' }).success).toBe(true);
    });

    it('rejects all manual loan disbursement payloads', () => {
      expect(DisburseLoanSchema.safeParse({}).success).toBe(false);
      expect(
        DisburseLoanSchema.safeParse({
          disbursementDate: '2026-08-04',
          paymentMethod: 'cash',
          mpesaReceiptNumber: null,
        }).success,
      ).toBe(false);
    });

    it('rejects manual repayment payloads; provider callbacks own completion', () => {
      expect(
        RecordRepaymentSchema.safeParse({
          installmentNumber: 1,
          amountPaid: 5000,
          paymentDate: '2026-08-04',
          paymentMethod: 'mpesa',
          mpesaReceiptNumber: null,
          penaltyAmount: 0,
        }).success,
      ).toBe(false);
      expect(
        RecordRepaymentSchema.safeParse({
          amount: 5000,
          paymentMethod: 'mpesa',
          reference: 'ABC123',
        }).success,
      ).toBe(false);
    });
  });

  describe('accounting: posting-template overrides', () => {
    const lines = [
      { accountCode: '1001', side: 'debit' as const, amount: 'amount' },
      { accountCode: '3001', side: 'credit' as const, amount: 'amount' },
    ];

    // These are in posting-templates.service.ts's PostingEvent union and in
    // the list the UI renders, but were missing from this enum — so the UI
    // offered them and the request 400'd. campaign_withdrawal is the same
    // drift recurring a third time: added to DEFAULT_TEMPLATES for the
    // Changi$ha withdrawal feature but not to this enum until this test
    // caught it.
    it.each(['loan_disbursement', 'loan_repayment', 'campaign_withdrawal'])('accepts the %s event', (event) => {
      expect(SetPostingTemplateSchema.safeParse({ event, lines }).success).toBe(true);
    });

    it('still rejects an unknown event', () => {
      expect(SetPostingTemplateSchema.safeParse({ event: 'not_an_event', lines }).success).toBe(false);
    });
  });

  describe('auth: change password', () => {
    it('accepts what the settings form now sends', () => {
      expect(
        ChangePasswordSchema.safeParse({
          currentPassword: 'oldpass',
          newPassword: 'NewPass123',
        }).success,
      ).toBe(true);
    });

    it('rejects the shape the settings form used to send to PATCH /members/[id]', () => {
      expect(
        ChangePasswordSchema.safeParse({
          currentPassword: 'oldpass',
          password: 'NewPass123',
        }).success,
      ).toBe(false);
    });

    it('enforces the uppercase + digit rules', () => {
      expect(ChangePasswordSchema.safeParse({ currentPassword: 'x', newPassword: 'alllowercase1' }).success).toBe(
        false,
      );
      expect(ChangePasswordSchema.safeParse({ currentPassword: 'x', newPassword: 'NoDigitsHere' }).success).toBe(false);
    });
  });

  /**
   * The variant of this bug class that Zod could not catch: `ComposeTab` sent
   * `useMembers({ pageSize: 500 })` at a schema with no `pageSize`, so instead
   * of a 400 the key was stripped and the list came back at the default 20.
   * "Send to All Members" reached 20 people and reported success.
   *
   * The fix moves the question to the server, which is why these tests are
   * about the shape of the ASK rather than the size of the answer.
   * See docs/audits/PRODUCT_CONCORDANCE_AUDIT_2026-08.md §3.1.
   */
  describe('sms: POST /sms/bulk', () => {
    const message = 'Meeting on Saturday at 10am.';

    it('accepts a server-resolved audience, which is what the tab now sends', () => {
      expect(BulkSmsSchema.safeParse({ recipientType: 'all_members', message }).success).toBe(true);
      expect(BulkSmsSchema.safeParse({ recipientType: 'active_members', message }).success).toBe(true);
    });

    it('accepts an explicit list, which is what "Custom Phones" sends', () => {
      expect(BulkSmsSchema.safeParse({ phones: ['254712345678'], message }).success).toBe(true);
    });

    it('rejects both at once — the server would have to guess which one wins', () => {
      expect(
        BulkSmsSchema.safeParse({
          phones: ['254712345678'],
          recipientType: 'all_members',
          message,
        }).success,
      ).toBe(false);
    });

    it('rejects neither, which would silently address nobody', () => {
      expect(BulkSmsSchema.safeParse({ message }).success).toBe(false);
    });

    it('rejects an audience it cannot resolve', () => {
      // 'selected'/'custom_phones' are campaign vocabulary: they need a
      // rawRecipients payload this route does not accept.
      expect(BulkSmsSchema.safeParse({ recipientType: 'selected', message }).success).toBe(false);
    });

    it('still rejects a member-count key it does not understand as a recipient source', () => {
      // The original bug's shape. `pageSize` is not a recipient selector, so
      // this must fail the exactly-one rule rather than send to a default page.
      expect(BulkSmsSchema.safeParse({ pageSize: 500, message }).success).toBe(false);
    });
  });
});

describe('KES 100 payout minimum', () => {
  const id = '01772388-9d91-42e3-8d63-efc674231e81';
  const phone = '254712345678';
  it.each([99, 100, 100.5, 199, 200])('checks all payout channels at KES %i', (amount) => {
    const allowed = Number.isInteger(amount) && amount >= 100;
    expect(
      CreateVendorPaymentSchema.safeParse({
        channel: 'b2b',
        payeeName: 'Test',
        payeeShortcode: '123456',
        payeeAccount: 'A',
        amount,
      }).success,
    ).toBe(allowed);
    const meetsMinimum = amount >= 100;
    for (const loanId of [undefined, id]) {
      expect(B2CSchema.safeParse({ phone, occasion: 'Payout', loanId, amount }).success).toBe(allowed);
    }
    expect(CreateSettlementSchema.safeParse({ bankAccountId: id, amount }).success).toBe(meetsMinimum);
    for (const payToPochi of [undefined, true]) {
      expect(
        CreateVendorPaymentSchema.safeParse({
          channel: 'b2c',
          payToPochi,
          payeeName: 'Test',
          payeePhone: phone,
          amount,
        }).success,
      ).toBe(allowed);
    }
    expect(RequestWithdrawalSchema.safeParse({ grossAmount: amount }).success).toBe(meetsMinimum);
  });

  it('rejects Pochi on a PayBill or till request', () => {
    expect(
      CreateVendorPaymentSchema.safeParse({
        channel: 'b2b',
        payToPochi: true,
        payeeName: 'Test',
        payeeShortcode: '123456',
        payeeAccount: 'A',
        amount: 100,
      }).success,
    ).toBe(false);
  });
});
