export function isLiquidPaymentAccount(account: { account_code: string; name: string }): boolean {
  return (
    ['1001', '1002'].includes(account.account_code) ||
    /\b(cash|petty\s*cash|cash\s*on\s*hand|bank|m[\s-]?pesa|mobile\s*money)\b/i.test(account.name)
  );
}
