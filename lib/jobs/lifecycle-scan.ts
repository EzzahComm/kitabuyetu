import { tickBudgetExhausted } from './deadline';

type Scan = () => Promise<{ message: string; checked?: number }>;

// Keep row locks short. Only open a second transaction for a full first page,
// and reserve time for the processor to persist the result.
export async function scanDuePages(scan: Scan, pageSize: number) {
  const first = await scan();
  if (first.checked !== pageSize || tickBudgetExhausted(10000)) return first;
  const second = await scan();
  return { ...first, checked: pageSize + (second.checked ?? 0) };
}
