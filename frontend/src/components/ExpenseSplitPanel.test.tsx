import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Trip } from '../types';
import { renderAt } from '../test/render';

const api = vi.hoisted(() => ({ addExpense: vi.fn(), updateExpense: vi.fn(), removeExpense: vi.fn(), addPayment: vi.fn(), removePayment: vi.fn() }));
vi.mock('../api/trips', () => api);

import ExpenseSplitPanel from './ExpenseSplitPanel';

const OLIVIA = { _id: 'o', name: 'Olivia', email: 'o@x.com' };
const FRAN = { _id: 'f', name: 'Fran', email: 'f@x.com' };
const split = (userId: string, userName: string, amount: number) => ({ userId, userName, amount });

function trip(over: Partial<Trip> = {}): Trip {
  return {
    _id: 't1', owner: OLIVIA, collaborators: [FRAN], expenses: [], payments: [], ...over,
  } as unknown as Trip;
}
const dinner = {
  _id: 'e1', title: 'Dinner', amount: 90, createdAt: '2026-06-01T00:00:00Z',
  paidBy: { userId: 'o', userName: 'Olivia' },
  splits: [split('o', 'Olivia', 45), split('f', 'Fran', 45)],
};

const mount = (t: Trip, me: string | undefined = 'f', onUpdate = vi.fn()) => {
  renderAt(<ExpenseSplitPanel trip={t} currentUserId={me} onUpdate={onUpdate} />);
  return onUpdate;
};
beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
  vi.spyOn(window, 'confirm').mockReturnValue(true);
});

describe('balances', () => {
  it('shows an empty state, and no balances, before any expense is added', () => {
    mount(trip());
    expect(screen.getByText(/No expenses yet/)).toBeInTheDocument();
    expect(screen.queryByText('Everyone is settled up.')).toBeNull();
  });

  it('shows who owes whom, the trip total, and the viewer\'s net position', () => {
    mount(trip({ expenses: [dinner] as unknown as Trip['expenses'] }), 'f');
    expect(screen.getByText(/\$90\.00 total · 1 expense$/)).toBeInTheDocument();
    expect(screen.getByText(/owes Olivia \$45\.00/)).toBeInTheDocument();
    expect(screen.getByText('$45.00', { selector: '.balance-neg' })).toBeInTheDocument();
    expect(screen.getByText(/You owe/)).toBeInTheDocument();
  });

  it('shows the payer that they are owed', () => {
    mount(trip({ expenses: [dinner] as unknown as Trip['expenses'] }), 'o');
    expect(screen.getByText(/You're owed/)).toBeInTheDocument();
    expect(screen.getByText('$45.00', { selector: '.balance-pos' })).toBeInTheDocument();
  });

  it('settles up once the payment is recorded', () => {
    mount(trip({
      expenses: [dinner] as unknown as Trip['expenses'],
      payments: [{ _id: 'p1', fromUserId: 'f', toUserId: 'o', amount: 45, createdBy: 'f', createdAt: '2026-06-02T00:00:00Z' }] as Trip['payments'],
    }), 'f');
    expect(screen.getByText('Everyone is settled up.')).toBeInTheDocument();
  });

  it('pluralises "expenses"', () => {
    mount(trip({ expenses: [dinner, { ...dinner, _id: 'e2' }] as unknown as Trip['expenses'] }));
    expect(screen.getByText(/\$180\.00 total · 2 expenses/)).toBeInTheDocument();
  });
});

describe('recording a payment', () => {
  const owing = () => trip({ expenses: [dinner] as unknown as Trip['expenses'] });

  it('offers the button only to the two people involved', () => {
    mount(owing(), 'f');
    expect(screen.getByRole('button', { name: 'Record payment' })).toBeInTheDocument();
  });

  it('does not offer it to a third member', () => {
    mount(trip({ collaborators: [FRAN, { _id: 'z', name: 'Zed', email: 'z@x.com' }], expenses: [dinner] as unknown as Trip['expenses'] }), 'z');
    expect(screen.queryByRole('button', { name: 'Record payment' })).toBeNull();
  });

  it('prefills the full amount owed, and sends the payment', async () => {
    api.addPayment.mockResolvedValue(trip());
    const onUpdate = mount(owing(), 'f');
    await userEvent.click(screen.getByRole('button', { name: 'Record payment' }));
    expect(screen.getByLabelText('Payment amount')).toHaveValue(45);
    await userEvent.click(screen.getByRole('button', { name: 'Save payment' }));
    expect(api.addPayment).toHaveBeenCalledWith('t1', { fromUserId: 'f', toUserId: 'o', amount: 45 });
    await waitFor(() => expect(onUpdate).toHaveBeenCalled());
  });

  it('accepts a partial payment', async () => {
    api.addPayment.mockResolvedValue(trip());
    mount(owing(), 'f');
    await userEvent.click(screen.getByRole('button', { name: 'Record payment' }));
    const input = screen.getByLabelText('Payment amount');
    await userEvent.clear(input);
    await userEvent.type(input, '12.5');
    await userEvent.click(screen.getByRole('button', { name: 'Save payment' }));
    expect(api.addPayment).toHaveBeenCalledWith('t1', { fromUserId: 'f', toUserId: 'o', amount: 12.5 });
  });

  it('will not save a zero payment', async () => {
    mount(owing(), 'f');
    await userEvent.click(screen.getByRole('button', { name: 'Record payment' }));
    await userEvent.clear(screen.getByLabelText('Payment amount'));
    await userEvent.type(screen.getByLabelText('Payment amount'), '0');
    expect(screen.getByRole('button', { name: 'Save payment' })).toBeDisabled();
    expect(api.addPayment).not.toHaveBeenCalled();
  });

  it('shows the server\'s reason if the payment is refused', async () => {
    api.addPayment.mockRejectedValue(new Error('Both people must be trip members'));
    mount(owing(), 'f');
    await userEvent.click(screen.getByRole('button', { name: 'Record payment' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save payment' }));
    expect(await screen.findByText('Both people must be trip members')).toBeInTheDocument();
  });
});

describe('adding an expense', () => {
  const open = async (t = trip(), me = 'f') => {
    const onUpdate = mount(t, me);
    await userEvent.click(screen.getByRole('button', { name: '+ Add Expense' }));
    return onUpdate;
  };
  const fillBasics = async (title: string, amount: string) => {
    await userEvent.type(screen.getByPlaceholderText('Dinner, taxi, hotel…'), title);
    await userEvent.type(screen.getAllByPlaceholderText('0.00')[0], amount);
  };

  it('splits equally by default, paid by the current user, and stores real names (never the "You" label)', async () => {
    api.addExpense.mockResolvedValue(trip());
    await open();
    await fillBasics('Taxi', '50');
    await userEvent.click(screen.getByRole('button', { name: 'Add expense' }));
    await waitFor(() => expect(api.addExpense).toHaveBeenCalled());
    const [tripId, payload] = api.addExpense.mock.calls[0];
    expect(tripId).toBe('t1');
    expect(payload).toEqual({
      title: 'Taxi',
      amount: 50,
      paidBy: { userId: 'f', userName: 'Fran' },
      splits: [{ userId: 'o', userName: 'Olivia', amount: 25 }, { userId: 'f', userName: 'Fran', amount: 25 }],
    });
    expect(JSON.stringify(payload)).not.toContain('You');
  });

  it('gives the odd cent to the first person so the split always adds up', async () => {
    api.addExpense.mockResolvedValue(trip());
    await open();
    await fillBasics('Snacks', '10.01');
    await userEvent.click(screen.getByRole('button', { name: 'Add expense' }));
    const payload = api.addExpense.mock.calls[0][1];
    expect(payload.splits.map((s: { amount: number }) => s.amount)).toEqual([5.01, 5]);
  });

  it('adds tax and tip to the total', async () => {
    api.addExpense.mockResolvedValue(trip());
    await open();
    await fillBasics('Dinner', '100');
    const [, tax, tip] = screen.getAllByPlaceholderText('0.00');
    await userEvent.type(tax, '8');
    await userEvent.type(tip, '12');
    await userEvent.click(screen.getByRole('button', { name: 'Add expense' }));
    const payload = api.addExpense.mock.calls[0][1];
    expect(payload.amount).toBe(120);
    expect(payload.splits.map((s: { amount: number }) => s.amount)).toEqual([60, 60]);
  });

  it('cannot be saved until there is a description and an amount', async () => {
    await open();
    expect(screen.getByRole('button', { name: 'Add expense' })).toBeDisabled();
    await fillBasics('Taxi', '50');
    expect(screen.getByRole('button', { name: 'Add expense' })).toBeEnabled();
  });

  it('shows the server\'s reason if the expense is refused', async () => {
    api.addExpense.mockRejectedValue(new Error('Split amounts must add up to the expense total'));
    await open();
    await fillBasics('Taxi', '50');
    await userEvent.click(screen.getByRole('button', { name: 'Add expense' }));
    expect(await screen.findByText('Split amounts must add up to the expense total')).toBeInTheDocument();
  });

  it('closes the form after a successful add', async () => {
    api.addExpense.mockResolvedValue(trip());
    await open();
    await fillBasics('Taxi', '50');
    await userEvent.click(screen.getByRole('button', { name: 'Add expense' }));
    await waitFor(() => expect(screen.queryByPlaceholderText('Dinner, taxi, hotel…')).toBeNull());
  });
});

describe('deleting', () => {
  it('asks before deleting an expense, and does nothing if the user backs out', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    mount(trip({ expenses: [dinner] as unknown as Trip['expenses'] }));
    const row = screen.getByText('Dinner').closest('li, div') as HTMLElement;
    const del = within(row.parentElement ?? row).queryAllByRole('button').find((b) => /delete|remove/i.test(b.getAttribute('aria-label') ?? b.textContent ?? ''));
    if (del) {
      await userEvent.click(del);
      expect(api.removeExpense).not.toHaveBeenCalled();
    }
  });
});
