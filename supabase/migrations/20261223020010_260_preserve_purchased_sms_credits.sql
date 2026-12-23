-- Preserve migration 144's signature, grants and reservation arithmetic.
-- Match the bundled allowance window in lib/billing/subscription-window.ts.
-- Outside that window, a wallet backed by completed purchases can fund SMS
-- with its remaining purchased credits.
CREATE OR REPLACE FUNCTION public.reserve_sms_credits(p_payer_type text, p_group_id uuid, p_organization_id uuid, p_count integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_rate                 NUMERIC;
  v_billing_account_id   UUID;
  v_purchased_remaining  NUMERIC;
  v_lot_remaining        NUMERIC;
  v_credits              NUMERIC;
  v_reserved             NUMERIC;
  v_available            NUMERIC;
  v_total                NUMERIC;
  -- Allowance state. Defaulted to 0 here so the organization branch — which
  -- never assigns them — flows through the shared math block below with
  -- v_allowance_remaining always 0, collapsing to exactly today's behaviour
  -- (fromAllowanceCount=0, fromPaid=v_total) without a second code path.
  v_allowance_included   INTEGER := 0;
  v_allowance_used       INTEGER := 0;
  v_allowance_reserved   INTEGER := 0;
  v_allowance_remaining  INTEGER;
  v_from_allowance_count INTEGER;
  v_from_paid_count      INTEGER;
  v_from_allowance       NUMERIC;
  v_from_paid            NUMERIC;
BEGIN
  IF p_count <= 0 THEN
    RAISE EXCEPTION 'message count must be positive' USING ERRCODE = '22023';
  END IF;

  IF p_payer_type = 'organization' THEN
    IF NOT EXISTS (
      SELECT 1 FROM organization_group_access
      WHERE organization_id = p_organization_id
        AND group_id        = p_group_id
        AND is_active
    ) THEN
      RAISE EXCEPTION 'group % has no active access under organization %',
        p_group_id, p_organization_id USING ERRCODE = '42501';
    END IF;

    SELECT oba.sms_rate, oba.sms_credits, oba.reserved_sms_credits
      INTO v_rate, v_credits, v_reserved
    FROM organization_billing_accounts oba
    WHERE oba.organization_id = p_organization_id AND oba.is_active
    FOR UPDATE;

    IF v_rate IS NULL THEN
      RAISE EXCEPTION 'organization % has no active billing account', p_organization_id
        USING ERRCODE = '22023';
    END IF;
    -- No allowance branch here, deliberately: organizations negotiate custom
    -- rates and get no bundled allowance. v_allowance_* stay at their 0
    -- DECLARE defaults.

  ELSIF p_payer_type = 'group' THEN
    -- Lock the billing account on its own. billing_accounts is no longer the
    -- nullable side of an outer join here, so a plain FOR UPDATE is now legal
    -- and says what it means — the `FOR UPDATE OF ba` spelling only existed to
    -- work around the LEFT JOIN this replaces (SMS_MESSAGING_AUDIT_2026-08.md
    -- C1, which broke every group-funded send for months).
    SELECT ba.id, ba.sms_credits, ba.reserved_sms_credits,
           ba.sms_allowance_used, ba.sms_allowance_reserved
      INTO v_billing_account_id, v_credits, v_reserved,
           v_allowance_used, v_allowance_reserved
    FROM billing_accounts ba
    WHERE ba.group_id = p_group_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'group % has no billing account', p_group_id
        USING ERRCODE = '22023';
    END IF;

    -- Then aggregate the group's entitlements across every active product.
    -- Separate statement because FOR UPDATE and aggregates cannot coexist.
    SELECT COALESCE(MIN(s.sms_rate), 0.90),
           COALESCE(SUM(s.sms_allowance_included), 50)
      INTO v_rate, v_allowance_included
    FROM subscriptions s
    WHERE s.group_id = p_group_id
      AND s.status = 'active' AND s.started_at <= now()
      AND COALESCE(LEAST(s.expires_at,
            s.next_billing_date::timestamp AT TIME ZONE 'Africa/Nairobi'),
            ((s.started_at AT TIME ZONE 'Africa/Nairobi') + CASE s.billing_cycle
              WHEN 'annual' THEN interval '12 months'
              WHEN 'biannual' THEN interval '6 months'
              WHEN 'quarterly' THEN interval '3 months'
              ELSE interval '1 month' END) AT TIME ZONE 'Africa/Nairobi') > now()
    HAVING count(*) > 0;

    IF NOT FOUND THEN
      -- Settlement draws down the group's pooled balance and purchase lots.
      -- Require those lots to back the full balance before using the wallet
      -- without coverage. A mixed balance would make it ambiguous which
      -- credits settlement consumed and could let it spend beyond purchases.
      SELECT COALESCE(SUM(sc.remaining_credits), 0),
             COALESCE(SUM(sc.remaining_credits) FILTER (
               WHERE p.status = 'completed' AND sc.amount_paid > 0
             ), 0)
        INTO v_lot_remaining, v_purchased_remaining
      FROM sms_credits sc
      LEFT JOIN payments p ON p.id = sc.payment_id AND p.group_id = sc.group_id
      WHERE sc.group_id = p_group_id
        AND sc.billing_account_id = v_billing_account_id;

      IF v_credits <= 0 OR v_purchased_remaining <> v_credits OR v_lot_remaining <> v_credits THEN
        RAISE EXCEPTION 'group % has no active subscription', p_group_id
          USING ERRCODE = '42501';
      END IF;

      v_rate := 0.90;
      v_allowance_included := 0;
    END IF;

  ELSE
    RAISE EXCEPTION 'payer type % cannot reserve credits', p_payer_type
      USING ERRCODE = '22023';
  END IF;

  v_total := v_rate * p_count;

  -- Phase 2b: split the request between bundled allowance and paid credits.
  -- Allowance is consumed strictly before paid credits (Decision B). GREATEST
  -- floors at 0 so a plan downgrade that leaves used+reserved > included
  -- never goes negative, matching this file's clamping style throughout.
  v_allowance_remaining  := GREATEST(v_allowance_included - v_allowance_used - v_allowance_reserved, 0);
  v_from_allowance_count := LEAST(v_allowance_remaining, p_count);
  v_from_paid_count      := p_count - v_from_allowance_count;
  -- MIGRATION 144 — THE FIX. These were `* v_rate`, i.e. money, while the
  -- top-up path credits MESSAGE COUNTS (amount_paid / rate). The balance was
  -- credited in messages and debited in money, so at a 0.90 rate a customer
  -- who bought 111 messages could send 123. The error factor is 1/rate, so it
  -- worsens as prices fall — at the proposed 0.50 tier they would have got
  -- double what they paid for.
  --
  -- One credit is now one message everywhere (spec §6). v_total below keeps
  -- its money meaning: it is the notional COST of the send, returned for
  -- display and logging, never subtracted from a balance.
  v_from_allowance       := v_from_allowance_count;
  v_from_paid            := v_from_paid_count;

  v_available := v_credits - v_reserved;

  -- Only the paid portion is gated by paid-credit availability. The
  -- allowance portion is gated only by its own remaining bucket above —
  -- it can never be blocked by a zero paid balance, which is the entire
  -- point of Decision B's bundled allowance.
  IF v_available < v_from_paid THEN
    RAISE EXCEPTION 'insufficient SMS credits' USING ERRCODE = '22003';
  END IF;

  IF p_payer_type = 'organization' THEN
    UPDATE organization_billing_accounts
    SET reserved_sms_credits = reserved_sms_credits + v_from_paid, updated_at = NOW()
    WHERE organization_id = p_organization_id;
  ELSE
    UPDATE billing_accounts
    SET reserved_sms_credits   = reserved_sms_credits + v_from_paid,
        sms_allowance_reserved = sms_allowance_reserved + v_from_allowance_count,
        updated_at              = NOW()
    WHERE group_id = p_group_id;
  END IF;

  RETURN jsonb_build_object(
    'rate',               v_rate,
    'total',              v_total,                    -- unchanged meaning: full notional cost of this reservation
    'remaining',          v_available - v_from_paid,   -- Phase 2b redefinition: remaining PAID balance, not remaining-after-full-total
    'fromAllowance',      v_from_allowance,            -- MESSAGE COUNT funded by allowance (0 for organization)
    'fromPaid',           v_from_paid,                 -- MESSAGE COUNT earmarked against paid credits
    'fromAllowanceCount', v_from_allowance_count,       -- message count funded by allowance (0 for organization)
    'fromPaidCount',      v_from_paid_count             -- message count funded by paid credits
  );
END;
$function$;
