import { describe, expect, it } from 'vitest';
import { sidequestView as view, type Viewer } from './sidequestView';

// The helper is typed for Mongoose documents; plain objects are what it handles at runtime too.
const sidequestView = (q: unknown, viewer?: Viewer | string) => view(q as never, viewer);

const quest = () => ({
  createdBy: { userId: 'creator', userName: 'Creator' },
  completions: [
    { userId: 'u1', userName: 'Ann', photoUrl: 'https://p/1.jpg', isPublic: true },
    { userId: 'u2', userName: 'Bob', photoUrl: 'https://p/2.jpg', isPublic: false },
  ],
  claims: [
    { userId: 'u1', userName: 'Ann', tripId: 'trip-a' },
    { userId: 'u2', userName: 'Bob', tripId: 'trip-b' },
  ],
  reviewRequests: [
    { userId: 'u3', userName: 'Cy', photoUrl: 'https://p/3.jpg', status: 'pending' },
    { userId: 'u4', userName: 'Di', photoUrl: 'https://p/4.jpg', status: 'ai_rejected' },
  ],
});

describe('sidequestView', () => {
  it('hides private completion photos and names from other people but shows public ones', () => {
    const v = sidequestView(quest(), { id: 'someone-else' });
    expect(v.completions[0]).toMatchObject({ photoUrl: 'https://p/1.jpg', userName: 'Ann' });
    expect(v.completions[1]).toMatchObject({ photoUrl: '', userName: 'Someone' });
  });

  it('shows a person their own private completion', () => {
    const v = sidequestView(quest(), { id: 'u2' });
    expect(v.completions[1]).toMatchObject({ photoUrl: 'https://p/2.jpg', userName: 'Bob' });
  });

  it('strips other people\'s trip links from claims but keeps the viewer\'s own', () => {
    const v = sidequestView(quest(), { id: 'u1' });
    expect(v.claims[0].tripId).toBe('trip-a');
    expect('tripId' in v.claims[1]).toBe(false);
  });

  it('shows review requests only to their submitter, the creator and admins', () => {
    expect(sidequestView(quest(), { id: 'stranger' }).reviewRequests).toHaveLength(0);
    expect(sidequestView(quest(), { id: 'u3' }).reviewRequests.map((r: any) => r.userId)).toEqual(['u3']); // eslint-disable-line @typescript-eslint/no-explicit-any
    // The creator and admins only see requests that are waiting on a human.
    expect(sidequestView(quest(), { id: 'creator' }).reviewRequests.map((r: any) => r.userId)).toEqual(['u3']); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(sidequestView(quest(), { id: 'x', isAdmin: true }).reviewRequests.map((r: any) => r.userId)).toEqual(['u3']); // eslint-disable-line @typescript-eslint/no-explicit-any
  });

  it('treats an anonymous viewer as having no private access', () => {
    const v = sidequestView(quest());
    expect(v.completions[1].photoUrl).toBe('');
    expect(v.reviewRequests).toHaveLength(0);
  });

  it('accepts a bare user id as the viewer', () => {
    expect(sidequestView(quest(), 'u2').completions[1].photoUrl).toBe('https://p/2.jpg');
  });

  it('does not mutate its input', () => {
    const q = quest();
    sidequestView(q, { id: 'nobody' });
    expect(q.completions[1].photoUrl).toBe('https://p/2.jpg');
  });
});
