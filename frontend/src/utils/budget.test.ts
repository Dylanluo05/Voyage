import { describe, expect, it } from 'vitest';
import type { Trip } from '../types';
import { getMyBudget, getMySpending } from './budget';

const trip = (over: Partial<Trip> = {}): Trip =>
  ({ items: [], hotels: [], flights: [], expenses: [], budgets: [], ...over }) as unknown as Trip;

describe('getMyBudget', () => {
  it('finds the signed-in user\'s own budget', () => {
    const t = trip({ budgets: [{ userId: 'a', amount: 500 }, { userId: 'b', amount: 900 }] });
    expect(getMyBudget(t, 'b')).toBe(900);
  });
  it('is undefined with no user, no budget set, or no budgets array', () => {
    expect(getMyBudget(trip({ budgets: [{ userId: 'a', amount: 1 }] }), undefined)).toBeUndefined();
    expect(getMyBudget(trip(), 'a')).toBeUndefined();
    expect(getMyBudget({} as Trip, 'a')).toBeUndefined();
  });
  it('treats a budget of zero as set', () => {
    expect(getMyBudget(trip({ budgets: [{ userId: 'a', amount: 0 }] }), 'a')).toBe(0);
  });
});

describe('getMySpending', () => {
  it('is all zeros for an empty trip', () => {
    expect(getMySpending(trip(), 'a')).toEqual({ itinerary: 0, hotels: 0, flights: 0, expenses: 0, total: 0 });
  });

  it('adds up itinerary costs, ignoring items with none', () => {
    const t = trip({ items: [{ cost: 20 }, { cost: 5.5 }, {}] as Trip['items'] });
    expect(getMySpending(t, 'a').itinerary).toBe(25.5);
  });

  it('splits a hotel stay across guests: nightly price x nights / guests', () => {
    const t = trip({ hotels: [{ pricePerNight: 100, checkIn: '2026-06-01', checkOut: '2026-06-05', guests: 2 }] as Trip['hotels'] });
    expect(getMySpending(t, 'a').hotels).toBe(200);
  });

  it('charges at least one night, even for same-day or backwards dates', () => {
    const same = trip({ hotels: [{ pricePerNight: 80, checkIn: '2026-06-01', checkOut: '2026-06-01', guests: 1 }] as Trip['hotels'] });
    const back = trip({ hotels: [{ pricePerNight: 80, checkIn: '2026-06-05', checkOut: '2026-06-01', guests: 1 }] as Trip['hotels'] });
    expect(getMySpending(same, 'a').hotels).toBe(80);
    expect(getMySpending(back, 'a').hotels).toBe(80);
  });

  it('never produces NaN from dates it cannot read', () => {
    const t = trip({ hotels: [{ pricePerNight: 90, checkIn: 'TBD', checkOut: '', guests: 3 }] as Trip['hotels'] });
    const s = getMySpending(t, 'a');
    expect(Number.isNaN(s.hotels)).toBe(false);
    expect(Number.isNaN(s.total)).toBe(false);
    expect(s.hotels).toBe(30);
  });

  it('does not divide by zero guests or passengers', () => {
    const t = trip({
      hotels: [{ pricePerNight: 60, checkIn: '2026-06-01', checkOut: '2026-06-02', guests: 0 }] as Trip['hotels'],
      flights: [{ price: 300, passengers: 0 }] as Trip['flights'],
    });
    const s = getMySpending(t, 'a');
    expect(s.hotels).toBe(60);
    expect(s.flights).toBe(300);
  });

  it('splits a flight across passengers', () => {
    const t = trip({ flights: [{ price: 840, passengers: 2 }, { price: 100, passengers: 1 }] as Trip['flights'] });
    expect(getMySpending(t, 'a').flights).toBe(520);
  });

  it('counts only the user\'s own share of shared expenses', () => {
    const t = trip({
      expenses: [
        { splits: [{ userId: 'a', amount: 10 }, { userId: 'b', amount: 30 }] },
        { splits: [{ userId: 'b', amount: 5 }] },
        { splits: [{ userId: 'a', amount: 2.5 }] },
      ] as Trip['expenses'],
    });
    expect(getMySpending(t, 'a').expenses).toBe(12.5);
    expect(getMySpending(t, 'b').expenses).toBe(35);
    expect(getMySpending(t, undefined).expenses).toBe(0);
  });

  it('totals everything', () => {
    const t = trip({
      items: [{ cost: 10 }] as Trip['items'],
      hotels: [{ pricePerNight: 50, checkIn: '2026-06-01', checkOut: '2026-06-03', guests: 1 }] as Trip['hotels'],
      flights: [{ price: 200, passengers: 2 }] as Trip['flights'],
      expenses: [{ splits: [{ userId: 'a', amount: 40 }] }] as Trip['expenses'],
    });
    expect(getMySpending(t, 'a')).toEqual({ itinerary: 10, hotels: 100, flights: 100, expenses: 40, total: 250 });
  });
});
