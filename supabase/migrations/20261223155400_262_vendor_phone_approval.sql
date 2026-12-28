-- New phone vendor payouts use the Treasury chairperson confirmation.
-- Keep the UPDATE gate for previously enrolled requests and all B2B requests.
DROP TRIGGER wa_payment_gate ON public.vendor_payments;
CREATE TRIGGER wa_payment_gate_insert BEFORE INSERT ON public.vendor_payments
  FOR EACH ROW WHEN (NEW.channel = 'b2b') EXECUTE FUNCTION private.wa_payment_gate();
CREATE TRIGGER wa_payment_gate BEFORE UPDATE ON public.vendor_payments
  FOR EACH ROW EXECUTE FUNCTION private.wa_payment_gate();
