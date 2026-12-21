import type { Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { addTripClient, notifyTripUpdate, removeTripClient } from './tripEvents';

const fakeRes = () => ({ write: vi.fn() }) as unknown as Response & { write: ReturnType<typeof vi.fn> };

describe('tripEvents', () => {
  it('sends an "updated" event to every client of that trip only', () => {
    const a = fakeRes();
    const b = fakeRes();
    const other = fakeRes();
    addTripClient('t1', a);
    addTripClient('t1', b);
    addTripClient('t2', other);

    notifyTripUpdate('t1');

    expect(a.write).toHaveBeenCalledWith('event: updated\ndata: {}\n\n');
    expect(b.write).toHaveBeenCalledTimes(1);
    expect(other.write).not.toHaveBeenCalled();
    removeTripClient('t1', a);
    removeTripClient('t1', b);
    removeTripClient('t2', other);
  });

  it('stops sending to a client once it is removed', () => {
    const a = fakeRes();
    addTripClient('t3', a);
    removeTripClient('t3', a);
    notifyTripUpdate('t3');
    expect(a.write).not.toHaveBeenCalled();
  });

  it('is a no-op for a trip with no clients, and removing an unknown client is safe', () => {
    expect(() => notifyTripUpdate('nobody-here')).not.toThrow();
    expect(() => removeTripClient('nobody-here', fakeRes())).not.toThrow();
  });
});
