import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import supertest from 'supertest';
import { env } from '../config/env';
import { AiCostLog } from '../models/AiCostLog';
import { Trip } from '../models/Trip';
import { User } from '../models/User';
import { clearDb, connectTestDb, disconnectTestDb } from '../test/db';
import { addCollaborator, addItem, app, bearer, createTrip, signup, type TestUser } from '../test/helpers';

const ai = vi.hoisted(() => ({ stream: vi.fn(), create: vi.fn() }));
vi.mock('@anthropic-ai/sdk', () => {
  class APIError extends Error {}
  class Anthropic {
    static APIError = APIError;
    messages = { stream: ai.stream, create: ai.create };
  }
  return { default: Anthropic };
});
vi.mock('../lib/mailer', () => ({
  sendOtpEmail: vi.fn(),
  sendPasswordResetEmail: vi.fn(),
  sendTripInviteEmail: vi.fn(async () => undefined),
  sendReviewRequestEmail: vi.fn(),
}));

const usage = { input_tokens: 100, output_tokens: 50 };
const textDelta = (text: string) => ({ type: 'content_block_delta', delta: { type: 'text_delta', text } });
const toolUse = (name: string, input: unknown, id = 'tu_1') => ({ type: 'tool_use', id, name, input });

/** What `anthropic.messages.stream()` returns: async-iterable events plus a final message. */
function streamOf(events: unknown[], content: unknown[], opts: { failAfter?: Error } = {}) {
  return {
    async *[Symbol.asyncIterator]() {
      for (const e of events) yield e;
      if (opts.failAfter) throw opts.failAfter;
    },
    finalMessage: async () => ({ content, usage }),
  };
}
const followUp = (text = 'Done!') => ({ content: [{ type: 'text', text }], usage });

/** Parses a buffered text/event-stream body into [{ event, data }]. */
function parseSse(body: string) {
  return body
    .split('\n\n')
    .filter((chunk) => chunk.startsWith('event:'))
    .map((chunk) => {
      const [e, d] = chunk.split('\n');
      return { event: e.slice('event: '.length), data: JSON.parse(d.slice('data: '.length)) };
    });
}

const api = () => supertest(app);
let owner: TestUser;
let tripId: string;
const chat = (as: TestUser, body: unknown, id = tripId) => api().post(`/api/trips/${id}/chat`).set(bearer(as)).send(body as object);
const ask = (content = 'hello') => ({ messages: [{ role: 'user', content }] });

beforeAll(connectTestDb);
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearDb();
  ai.stream.mockReset();
  ai.create.mockReset();
  owner = await signup({ name: 'Olivia' });
  tripId = (await createTrip(owner, { startDate: '2026-06-01', endDate: '2026-06-03' }))._id; // 3 days
});
afterEach(() => {
  vi.unstubAllGlobals();
  env.pexelsApiKey = '';
});

describe('request handling', () => {
  it('needs a sign-in and trip access', async () => {
    expect((await api().post(`/api/trips/${tripId}/chat`).send(ask())).status).toBe(401);
    const stranger = await signup();
    expect((await chat(stranger, ask())).status).toBe(404);
    expect((await chat(owner, ask(), 'nope')).status).toBe(400);
    expect(ai.stream).not.toHaveBeenCalled();
  });

  it.each([
    ['no messages', { messages: [] }],
    ['an empty message', { messages: [{ role: 'user', content: '' }] }],
    ['a 4001-character message', { messages: [{ role: 'user', content: 'x'.repeat(4001) }] }],
    ['an unknown role', { messages: [{ role: 'system', content: 'hi' }] }],
    ['more than 100 messages', { messages: Array.from({ length: 101 }, () => ({ role: 'user', content: 'hi' })) }],
    ['no body', {}],
  ])('rejects %s without spending quota or calling the model', async (_l, body) => {
    const res = await chat(owner, body);
    expect(res.status).toBe(400);
    expect((await User.findById(owner.id))?.aiUsage.count).toBe(0);
    expect(ai.stream).not.toHaveBeenCalled();
  });

  it('rejects a conversation that has no user turn once leading assistant turns are dropped', async () => {
    const res = await chat(owner, { messages: [{ role: 'assistant', content: 'hi there' }] });
    expect(res.status).toBe(400);
    expect((await User.findById(owner.id))?.aiUsage.count).toBe(0);
  });

  it('answers 429 as plain JSON, before any stream starts, once the daily limit is spent', async () => {
    await User.updateOne({ _id: owner.id }, { 'aiUsage.count': 5 });
    const res = await chat(owner, ask());
    expect(res.status).toBe(429);
    expect(res.headers['content-type']).toMatch(/json/);
    expect(res.body.error).toMatch(/Daily AI limit/);
    expect(ai.stream).not.toHaveBeenCalled();
  });

  it('sends only the last 20 messages, and always opens with a user turn', async () => {
    ai.stream.mockReturnValue(streamOf([], [{ type: 'text', text: 'ok' }]));
    const messages = Array.from({ length: 30 }, (_, i) => ({ role: i % 2 === 0 ? 'user' : 'assistant', content: `m${i}` }));
    await chat(owner, { messages });
    const sent = ai.stream.mock.calls[0][0].messages as { role: string; content: string }[];
    expect(sent.length).toBeLessThanOrEqual(20);
    expect(sent[0].role).toBe('user');
    expect(sent[sent.length - 1].content).toBe('m29');
    expect(sent.map((m) => m.content)).toContain('m10');
    expect(sent.map((m) => m.content)).not.toContain('m9');
  });

  it('tells the model about the trip and its current itinerary', async () => {
    await addItem(owner, tripId, { title: 'Louvre', startTime: '09:00' });
    ai.stream.mockReturnValue(streamOf([], [{ type: 'text', text: 'ok' }]));
    await chat(owner, ask());
    const system: string = ai.stream.mock.calls[0][0].system;
    expect(system).toContain('Paris Getaway');
    expect(system).toContain('(3 days)');
    expect(system).toContain('Day 1: 09:00 Louvre');
    expect(system).toContain('Day 2: nothing planned yet');
  });
});

describe('streaming a plain answer', () => {
  it('relays text as it arrives and finishes with the remaining quota', async () => {
    ai.stream.mockReturnValue(streamOf([textDelta('Bonjour'), textDelta(' Paris')], [{ type: 'text', text: 'Bonjour Paris' }]));
    const res = await chat(owner, ask());
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/event-stream/);
    const events = parseSse(res.text);
    expect(events).toEqual([
      { event: 'text', data: { text: 'Bonjour' } },
      { event: 'text', data: { text: ' Paris' } },
      { event: 'done', data: { remaining: 4 } },
    ]);
    expect(ai.create).not.toHaveBeenCalled();
  });

  it('records the cost of the call', async () => {
    ai.stream.mockReturnValue(streamOf([], [{ type: 'text', text: 'ok' }]));
    await chat(owner, ask());
    const logs = await AiCostLog.find();
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ feature: 'chat', inputTokens: 100, outputTokens: 50 });
  });

  it('turns a model failure mid-stream into an error event, and ends the response', async () => {
    const { default: Anthropic } = await import('@anthropic-ai/sdk');
    ai.stream.mockReturnValue(streamOf([textDelta('Par')], [], { failAfter: new (Anthropic as unknown as { APIError: new (m: string) => Error }).APIError('overloaded') }));
    const res = await chat(owner, ask());
    const events = parseSse(res.text);
    expect(events.at(-1)).toEqual({ event: 'error', data: { error: 'AI service temporarily unavailable.' } });
  });

  it('turns an unexpected failure into a generic error event without leaking details', async () => {
    ai.stream.mockReturnValue(streamOf([], [], { failAfter: new Error('db password is hunter2') }));
    const res = await chat(owner, ask());
    expect(res.text).not.toContain('hunter2');
    expect(parseSse(res.text).at(-1)).toEqual({ event: 'error', data: { error: 'Something went wrong.' } });
  });
});

describe('tool: add_itinerary_items', () => {
  const runTool = async (input: unknown) => {
    ai.stream.mockReturnValue(streamOf([textDelta('Adding')], [toolUse('add_itinerary_items', input)]));
    ai.create.mockResolvedValue(followUp('Added them.'));
    return chat(owner, ask('add some things'));
  };

  it('adds the items, announces it, and has the model confirm', async () => {
    const res = await runTool({
      items: [
        { title: 'Eiffel Tower', day: 2, address: 'Champ de Mars, Paris', startTime: '10:00', endTime: '12:00', category: 'attraction', notes: 'Book ahead' },
        { title: 'Le Bistro', day: 2, category: 'food' },
      ],
    });
    const events = parseSse(res.text);
    expect(events.find((e) => e.event === 'tool_result')?.data).toEqual({ action: 'add_items', items: ['Eiffel Tower', 'Le Bistro'], day: 2 });
    expect(events.filter((e) => e.event === 'text').map((e) => e.data.text).join('')).toBe('Adding\n\nAdded them.');
    expect(events.at(-1)?.event).toBe('done');

    const trip = await Trip.findById(tripId);
    expect(trip?.items.map((i) => [i.title, i.day, i.position])).toEqual([['Eiffel Tower', 2, 0], ['Le Bistro', 2, 1]]);
    expect(trip?.items[0]).toMatchObject({ startTime: '10:00', category: 'attraction', notes: 'Book ahead' });
    expect(trip?.items[0].location).toMatchObject({ name: 'Eiffel Tower', address: 'Champ de Mars, Paris' });
    expect((await AiCostLog.find()).length).toBe(2);
  });

  it('feeds the tool result back to the model for its confirmation', async () => {
    await runTool({ items: [{ title: 'X', day: 1 }] });
    const sent = ai.create.mock.calls[0][0].messages as { role: string; content: unknown }[];
    expect(sent.at(-2)?.role).toBe('assistant');
    expect(sent.at(-1)).toEqual({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu_1', content: 'Added 1 item(s).' }] });
  });

  it('never adds more than 3 items from one request', async () => {
    await runTool({ items: Array.from({ length: 8 }, (_, i) => ({ title: `Place ${i}`, day: 1 })) });
    expect((await Trip.findById(tripId))?.items).toHaveLength(3);
  });

  it('keeps the day inside the trip, whatever the model sends', async () => {
    await runTool({ items: [{ title: 'Too late', day: 99 }, { title: 'Too early', day: -4 }, { title: 'Not a day', day: 'soon' }] });
    const days = (await Trip.findById(tripId))?.items.map((i) => i.day);
    expect(days).toEqual([3, 1, 1]);
  });

  it('puts new items after the ones already on that day', async () => {
    await addItem(owner, tripId, { title: 'Existing', day: 1 });
    await runTool({ items: [{ title: 'New', day: 1 }] });
    const items = (await Trip.findById(tripId))?.items;
    expect(items?.find((i) => i.title === 'New')?.position).toBe(1);
  });

  it('survives malformed tool input', async () => {
    const res = await runTool({ items: 'not an array' });
    expect(res.status).toBe(200);
    expect((await Trip.findById(tripId))?.items).toHaveLength(0);
    expect(parseSse(res.text).at(-1)?.event).toBe('done');
  });

  it('skips entries that have no title', async () => {
    await runTool({ items: [{ day: 1 }, null, { title: 'Real', day: 1 }] });
    expect((await Trip.findById(tripId))?.items.map((i) => i.title)).toEqual(['Real']);
  });

  it('does not store a time the model gave in the wrong format, since calendar export expects HH:mm', async () => {
    await runTool({ items: [{ title: 'Lunch', day: 1, startTime: '12pm', endTime: '25:99' }, { title: 'Dinner', day: 1, startTime: '19:30', endTime: '21:00' }] });
    const items = (await Trip.findById(tripId))?.items;
    expect(items?.[0].startTime).toBeUndefined();
    expect(items?.[0].endTime).toBeUndefined();
    expect(items?.[1]).toMatchObject({ startTime: '19:30', endTime: '21:00' });
  });
});

describe('tool: replace_day', () => {
  const runTool = async (input: unknown) => {
    ai.stream.mockReturnValue(streamOf([], [toolUse('replace_day', input)]));
    ai.create.mockResolvedValue(followUp());
    return chat(owner, ask('plan day 2'));
  };

  it('swaps that day\'s plan for the new one and leaves other days alone', async () => {
    await addItem(owner, tripId, { title: 'Day1 keep', day: 1 });
    await addItem(owner, tripId, { title: 'Day2 old A', day: 2 });
    await addItem(owner, tripId, { title: 'Day2 old B', day: 2 });
    const res = await runTool({ day: 2, items: [{ title: 'New A' }, { title: 'New B', startTime: '14:00' }] });
    expect(parseSse(res.text).find((e) => e.event === 'tool_result')?.data).toEqual({ action: 'replace_day', day: 2, count: 2 });

    const items = (await Trip.findById(tripId))?.items ?? [];
    expect(items.filter((i) => i.day === 1).map((i) => i.title)).toEqual(['Day1 keep']);
    expect(items.filter((i) => i.day === 2).map((i) => [i.title, i.position])).toEqual([['New A', 0], ['New B', 1]]);
  });

  it('caps a generated day at 12 items', async () => {
    await runTool({ day: 1, items: Array.from({ length: 20 }, (_, i) => ({ title: `Stop ${i}` })) });
    expect((await Trip.findById(tripId))?.items).toHaveLength(12);
  });

  it('removes the day\'s groups along with their items, so no empty group is left behind', async () => {
    const t = await addItem(owner, tripId, { title: 'Grouped', day: 2 });
    await api().post(`/api/trips/${tripId}/groups`).set(bearer(owner)).send({ title: 'Morning', day: 2, itemIds: [t.items[0]._id] });
    await runTool({ day: 2, items: [{ title: 'Fresh' }] });
    const trip = await Trip.findById(tripId);
    expect(trip?.groups).toHaveLength(0);
    expect(trip?.items.map((i) => i.title)).toEqual(['Fresh']);
  });

  it('does not touch groups on other days', async () => {
    const t = await addItem(owner, tripId, { title: 'Grouped', day: 1 });
    await api().post(`/api/trips/${tripId}/groups`).set(bearer(owner)).send({ title: 'Keep me', day: 1, itemIds: [t.items[0]._id] });
    await runTool({ day: 2, items: [{ title: 'Fresh' }] });
    expect((await Trip.findById(tripId))?.groups.map((g) => g.title)).toEqual(['Keep me']);
  });

  it('works for a collaborator, not just the owner', async () => {
    const friend = await signup();
    await addCollaborator(owner, tripId, friend);
    ai.stream.mockReturnValue(streamOf([], [toolUse('replace_day', { day: 1, items: [{ title: 'By friend' }] })]));
    ai.create.mockResolvedValue(followUp());
    expect((await chat(friend, ask())).status).toBe(200);
    expect((await Trip.findById(tripId))?.items[0].title).toBe('By friend');
  });
});

describe('tool: add_photos', () => {
  const runTool = async (titles: unknown) => {
    ai.stream.mockReturnValue(streamOf([], [toolUse('add_photos', { titles })]));
    ai.create.mockResolvedValue(followUp());
    return chat(owner, ask('add photos'));
  };

  it('reports zero updates when no photo service is configured', async () => {
    await addItem(owner, tripId, { title: 'Louvre' });
    const res = await runTool(['Louvre']);
    expect(parseSse(res.text).find((e) => e.event === 'tool_result')?.data).toEqual({ action: 'add_photos', count: 0 });
  });

  it('adds a photo to matching items, ignoring case and unknown titles', async () => {
    env.pexelsApiKey = 'pexels-key';
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ photos: [{ src: { large: 'https://images.pexels.com/p.jpg' } }] }) })));
    await addItem(owner, tripId, { title: 'Louvre Museum' });
    const res = await runTool(['louvre museum', 'Nowhere Special']);
    expect(parseSse(res.text).find((e) => e.event === 'tool_result')?.data).toEqual({ action: 'add_photos', count: 1 });
    expect((await Trip.findById(tripId))?.items[0].imageUrl).toBe('https://images.pexels.com/p.jpg');
  });

  it('does not fail the chat when the photo service errors', async () => {
    env.pexelsApiKey = 'pexels-key';
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network'); }));
    await addItem(owner, tripId, { title: 'Louvre' });
    const res = await runTool(['Louvre']);
    expect(res.status).toBe(200);
    expect(parseSse(res.text).at(-1)?.event).toBe('done');
  });
});
