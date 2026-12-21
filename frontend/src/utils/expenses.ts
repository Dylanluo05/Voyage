import type { Expense, Payment } from '../types';

export interface Debt {
  fromId: string;
  fromName: string;
  toId: string;
  toName: string;
  amount: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Who owes whom. Each expense says every non-payer owes the payer their share; payments already
 * made are subtracted; each pair is netted into a single direction, and anything under a cent is dropped.
 */
export function computeDebts(
  expenses: Expense[],
  payments: Payment[] | undefined,
  nameOf: (userId: string) => string,
): Debt[] {
  // owes[a][b] = amount a owes b (can go negative once payments exceed shares)
  const owes: Record<string, Record<string, number>> = {};
  const add = (a: string, b: string, amt: number) => {
    if (!owes[a]) owes[a] = {};
    owes[a][b] = (owes[a][b] ?? 0) + amt;
  };

  for (const expense of expenses) {
    const payerId = expense.paidBy.userId;
    for (const split of expense.splits) {
      if (split.userId !== payerId) add(split.userId, payerId, split.amount);
    }
  }
  for (const payment of payments ?? []) {
    add(payment.fromUserId, payment.toUserId, -payment.amount);
  }

  const result: Debt[] = [];
  const visited = new Set<string>();
  for (const a of Object.keys(owes)) {
    for (const b of Object.keys(owes[a])) {
      const key = [a, b].sort().join('-');
      if (visited.has(key)) continue;
      visited.add(key);
      const net = round2((owes[a]?.[b] ?? 0) - (owes[b]?.[a] ?? 0));
      if (net >= 0.01) result.push({ fromId: a, fromName: nameOf(a), toId: b, toName: nameOf(b), amount: net });
      else if (net <= -0.01) result.push({ fromId: b, fromName: nameOf(b), toId: a, toName: nameOf(a), amount: -net });
    }
  }
  return result;
}

/**
 * Splits a total equally between the people who are included, to the cent. Leftover cents go one
 * each to the first people, so the shares always add up to the total exactly.
 */
export function splitEvenly<T extends { included: boolean; amount: number }>(total: number, splits: T[]): T[] {
  const included = splits.filter((s) => s.included).length;
  if (included === 0) return splits.map((s) => ({ ...s, amount: 0 }));
  const totalCents = Math.round(total * 100);
  const baseCents = Math.floor(totalCents / included);
  let leftover = totalCents - baseCents * included;
  return splits.map((s) => {
    if (!s.included) return { ...s, amount: 0 };
    const cents = baseCents + (leftover > 0 ? 1 : 0);
    if (leftover > 0) leftover--;
    return { ...s, amount: cents / 100 };
  });
}

/**
 * Custom split: each person enters their own pre-tax subtotal (`base`); tax and tip (`extras`) are
 * spread in proportion to it. Rounding drift lands on the largest share so the amounts add up to the
 * total exactly. Returns each included person's final amount, keyed by user id.
 */
export function allocateCustomShares(
  splits: Array<{ userId: string; base: number; included: boolean }>,
  extras: number,
): Record<string, number> {
  const result: Record<string, number> = {};
  const active = splits.filter((s) => s.included);
  const baseSum = active.reduce((acc, s) => acc + s.base, 0);
  if (baseSum <= 0) return result;

  let allocated = 0;
  for (const s of active) {
    result[s.userId] = round2(s.base + (extras * s.base) / baseSum);
    allocated += result[s.userId];
  }
  const target = round2(baseSum + extras);
  const drift = round2(target - allocated);
  if (drift !== 0) {
    const largest = active.reduce((a, b) => (b.base > a.base ? b : a));
    result[largest.userId] = round2(result[largest.userId] + drift);
  }
  return result;
}
