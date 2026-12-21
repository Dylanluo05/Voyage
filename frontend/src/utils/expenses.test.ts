import { describe, expect, it } from 'vitest';
import type { Expense, Payment } from '../types';
import { allocateCustomShares, computeDebts, splitEvenly } from './expenses';

const names: Record<string, string> = { a: 'Ann', b: 'Bob', c: 'Cy' };
const nameOf = (id: string) => names[id] ?? 'Former member';
const expense = (payer: string, shares: Record<string, number>): Expense => ({
  _id: Math.random().toString(),
  title: 'x',
  amount: Object.values(shares).reduce((a, b) => a + b, 0),
  paidBy: { userId: payer, userName: nameOf(payer) },
  splits: Object.entries(shares).map(([userId, amount]) => ({ userId, userName: nameOf(userId), amount })),
  createdAt: '',
});
const payment = (from: string, to: string, amount: number): Payment => ({ _id: Math.random().toString(), fromUserId: from, toUserId: to, amount, createdBy: from, createdAt: '' });

describe('computeDebts', () => {
  it('has everyone else owe the payer their share, and never the payer owe themselves', () => {
    const debts = computeDebts([expense('a', { a: 30, b: 30, c: 30 })], [], nameOf);
    expect(debts).toEqual([
      { fromId: 'b', fromName: 'Bob', toId: 'a', toName: 'Ann', amount: 30 },
      { fromId: 'c', fromName: 'Cy', toId: 'a', toName: 'Ann', amount: 30 },
    ]);
  });

  it('nets two people who each paid for the other into one direction', () => {
    const debts = computeDebts([expense('a', { a: 0, b: 50 }), expense('b', { a: 20, b: 0 })], [], nameOf);
    expect(debts).toEqual([{ fromId: 'b', fromName: 'Bob', toId: 'a', toName: 'Ann', amount: 30 }]);
  });

  it('subtracts payments already made', () => {
    const debts = computeDebts([expense('a', { b: 50 })], [payment('b', 'a', 20)], nameOf);
    expect(debts).toEqual([{ fromId: 'b', fromName: 'Bob', toId: 'a', toName: 'Ann', amount: 30 }]);
  });

  it('settles to nothing when the payment covers the share', () => {
    expect(computeDebts([expense('a', { b: 50 })], [payment('b', 'a', 50)], nameOf)).toEqual([]);
  });

  it('flips the direction when someone overpays', () => {
    const debts = computeDebts([expense('a', { b: 50 })], [payment('b', 'a', 70)], nameOf);
    expect(debts).toEqual([{ fromId: 'a', fromName: 'Ann', toId: 'b', toName: 'Bob', amount: 20 }]);
  });

  it('ignores a leftover below a cent once two people\'s debts are netted, and rounds to the cent', () => {
    expect(computeDebts([expense('a', { b: 10.004 }), expense('b', { a: 10.003 })], [], nameOf)).toEqual([]);
    expect(computeDebts([expense('a', { b: 10.126 })], [], nameOf)[0].amount).toBe(10.13);
  });

  it('copes with no expenses, no payments, and an undefined payments list', () => {
    expect(computeDebts([], [], nameOf)).toEqual([]);
    expect(computeDebts([], undefined, nameOf)).toEqual([]);
  });

  it('keeps a debt to someone who has since left the trip, under a neutral name', () => {
    expect(computeDebts([expense('gone', { a: 10 })], [], nameOf)[0]).toMatchObject({ toName: 'Former member', fromName: 'Ann' });
  });

  it('conserves money: what is owed always equals what is due, across a messy trip', () => {
    const debts = computeDebts(
      [expense('a', { a: 12.34, b: 12.33, c: 12.33 }), expense('b', { a: 8, b: 8, c: 9.5 }), expense('c', { a: 20, b: 20 })],
      [payment('b', 'a', 5), payment('a', 'c', 3.25)],
      nameOf,
    );
    const net: Record<string, number> = {};
    for (const d of debts) {
      net[d.fromId] = (net[d.fromId] ?? 0) - d.amount;
      net[d.toId] = (net[d.toId] ?? 0) + d.amount;
    }
    expect(Math.abs(Object.values(net).reduce((a, b) => a + b, 0))).toBeLessThan(0.05);
  });
});

describe('splitEvenly', () => {
  const people = (n: number, included = true) => Array.from({ length: n }, (_, i) => ({ id: i, included, amount: 0 }));

  it('splits evenly when the total divides cleanly', () => {
    expect(splitEvenly(90, people(3)).map((p) => p.amount)).toEqual([30, 30, 30]);
  });

  it('gives the leftover cents to the first people so the total is exact', () => {
    expect(splitEvenly(100, people(3)).map((p) => p.amount)).toEqual([33.34, 33.33, 33.33]);
    expect(splitEvenly(0.05, people(3)).map((p) => p.amount)).toEqual([0.02, 0.02, 0.01]);
  });

  it('always adds back up to the total, for awkward amounts and group sizes', () => {
    for (const total of [0.01, 1, 9.99, 33.33, 100.01, 1234.56, 0.1 + 0.2]) {
      for (let n = 1; n <= 9; n++) {
        const sum = splitEvenly(total, people(n)).reduce((a, p) => a + Math.round(p.amount * 100), 0);
        expect(sum).toBe(Math.round(total * 100));
      }
    }
  });

  it('gives nothing to people who are left out, and splits among the rest', () => {
    const splits = [{ included: true, amount: 0 }, { included: false, amount: 5 }, { included: true, amount: 0 }];
    expect(splitEvenly(10, splits).map((p) => p.amount)).toEqual([5, 0, 5]);
  });

  it('zeroes everyone when nobody is included, and keeps other fields', () => {
    expect(splitEvenly(10, [{ included: false, amount: 3, tag: 'x' }])).toEqual([{ included: false, amount: 0, tag: 'x' }]);
  });
});

describe('allocateCustomShares', () => {
  const splits = (bases: number[]) => bases.map((base, i) => ({ userId: `u${i}`, base, included: true }));

  it('spreads tax and tip in proportion to each person\'s own subtotal', () => {
    expect(allocateCustomShares(splits([60, 40]), 10)).toEqual({ u0: 66, u1: 44 });
  });

  it('returns each base unchanged when there is no tax or tip', () => {
    expect(allocateCustomShares(splits([12.5, 7.5]), 0)).toEqual({ u0: 12.5, u1: 7.5 });
  });

  it('puts rounding drift on the largest share so the shares add up to the total exactly', () => {
    const out = allocateCustomShares(splits([10, 10, 10]), 1); // 11/3 = 3.666…, each 13.67 would overshoot
    const sum = Object.values(out).reduce((a, b) => a + Math.round(b * 100), 0);
    expect(sum).toBe(3100);
  });

  it('keeps the total exact across many random inputs', () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 300; i++) {
      const n = 1 + Math.floor(rnd() * 6);
      const bases = Array.from({ length: n }, () => Math.round(rnd() * 10000) / 100);
      const extras = Math.round(rnd() * 3000) / 100;
      const baseSum = bases.reduce((a, b) => a + b, 0);
      if (baseSum <= 0) continue;
      const out = allocateCustomShares(splits(bases), extras);
      const cents = Object.values(out).reduce((a, b) => a + Math.round(b * 100), 0);
      expect(cents).toBe(Math.round((baseSum + extras) * 100));
    }
  });

  it('skips people who are left out', () => {
    const out = allocateCustomShares([{ userId: 'a', base: 10, included: true }, { userId: 'b', base: 90, included: false }], 5);
    expect(out).toEqual({ a: 15 });
  });

  it('returns nothing when no one has entered an amount yet', () => {
    expect(allocateCustomShares(splits([0, 0]), 5)).toEqual({});
    expect(allocateCustomShares([], 0)).toEqual({});
  });
});
