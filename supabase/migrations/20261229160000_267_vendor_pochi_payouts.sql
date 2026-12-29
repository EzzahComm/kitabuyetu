ALTER TABLE public.vendor_payments
  ADD COLUMN pay_to_pochi boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT vendor_payments_pochi_phone_chk CHECK (NOT pay_to_pochi OR channel = 'b2c');
