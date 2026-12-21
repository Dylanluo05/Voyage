import { Request, Response, NextFunction } from 'express';
import Anthropic from '@anthropic-ai/sdk';
import { Types } from 'mongoose';
import { Trip, ItineraryItemData } from '../models/Trip';
import { HttpError } from '../middleware/error';
import { checkAndIncrementQuota } from '../lib/aiQuota';
import { recordAiCost } from '../lib/aiCost';
import { env } from '../config/env';
import { z } from 'zod';

const anthropic = new Anthropic();
const MODEL = 'claude-sonnet-4-6';

async function fetchPexelsPhoto(query: string): Promise<string | undefined> {
  if (!env.pexelsApiKey) return undefined;
  try {
    const res = await fetch(
      `https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&per_page=1&orientation=landscape`,
      { headers: { Authorization: env.pexelsApiKey } }
    );
    if (!res.ok) return undefined;
    const data = await res.json() as { photos: { src: { large: string } }[] };
    return data.photos[0]?.src.large;
  } catch {
    return undefined;
  }
}

/**
 * The model is asked for "HH:mm" but nothing guarantees it. Anything else would be stored as-is and
 * later break the time pickers and the calendar export, so keep only real 24h times (zero-padded).
 */
function cleanTime(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const m = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return undefined;
  return `${m[1].padStart(2, '0')}:${m[2]}`;
}

function ensureValidObjectId(id: string, label = 'id'): void {
  if (!Types.ObjectId.isValid(id)) throw new HttpError(400, `Invalid ${label}`);
}

function accessFilter(req: Request, id: string) {
  const uid = new Types.ObjectId(req.user!.sub);
  return { _id: id, $or: [{ owner: uid }, { collaborators: uid }] };
}

const tools: Anthropic.Tool[] = [
  {
    name: 'add_itinerary_items',
    description: 'Add up to 3 items to the trip itinerary. Use when the user asks for activity suggestions or to add a specific place, restaurant, or activity. Never add more than 3 items per request.',
    input_schema: {
      type: 'object' as const,
      properties: {
        items: {
          type: 'array' as const,
          items: {
            type: 'object' as const,
            properties: {
              title: { type: 'string' as const, description: 'Name of the place or activity' },
              day: { type: 'number' as const, description: 'Day number (1-indexed)' },
              address: { type: 'string' as const, description: 'Full street address of the place' },
              startTime: { type: 'string' as const, description: 'Start time in HH:mm 24h format, e.g. "14:00"' },
              endTime: { type: 'string' as const, description: 'End time in HH:mm 24h format' },
              category: { type: 'string' as const, enum: ['food', 'activity', 'attraction'] },
              notes: { type: 'string' as const, description: 'Tips or notes about this place' },
            },
            required: ['title', 'day'],
          },
        },
      },
      required: ['items'],
    },
  },
  {
    name: 'replace_day',
    description: 'Replace all items for a specific day with a fresh generated plan. Photos are added automatically. Use when the user asks to plan, fill, or regenerate a full day.',
    input_schema: {
      type: 'object' as const,
      properties: {
        day: { type: 'number' as const, description: 'Day number (1-indexed)' },
        items: {
          type: 'array' as const,
          items: {
            type: 'object' as const,
            properties: {
              title: { type: 'string' as const },
              address: { type: 'string' as const, description: 'Full street address of the place' },
              startTime: { type: 'string' as const, description: 'HH:mm 24h format' },
              endTime: { type: 'string' as const, description: 'HH:mm 24h format' },
              category: { type: 'string' as const, enum: ['food', 'activity', 'attraction'] },
              notes: { type: 'string' as const },
            },
            required: ['title'],
          },
        },
      },
      required: ['day', 'items'],
    },
  },
  {
    name: 'add_photos',
    description: 'Add photos to existing itinerary items that do not have one. Use when the user asks to add photos to activities.',
    input_schema: {
      type: 'object' as const,
      properties: {
        titles: {
          type: 'array' as const,
          items: { type: 'string' as const },
          description: 'Exact titles of existing itinerary items to add photos to',
        },
      },
      required: ['titles'],
    },
  },
];

export async function tripChat(req: Request, res: Response, next: NextFunction): Promise<void> {
  if (!req.user) { next(new HttpError(401, 'Unauthenticated')); return; }

  try {
    ensureValidObjectId(req.params.id, 'trip id');
    const trip = await Trip.findOne(accessFilter(req, req.params.id));
    if (!trip) { next(new HttpError(404, 'Trip not found')); return; }

    // Validate first so a malformed request doesn't burn a quota unit.
    const parsed = z.object({
      messages: z.array(z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().min(1).max(4000),
      })).min(1).max(100),
    }).parse(req.body);
    const messages = parsed.messages.slice(-20);
    // The API requires the conversation to open with a user turn.
    while (messages.length > 0 && messages[0].role !== 'user') messages.shift();
    if (messages.length === 0) throw new HttpError(400, 'Conversation must include a user message');

    const { remaining } = await checkAndIncrementQuota(req.user.sub);

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const totalDays = Math.round((trip.endDate.getTime() - trip.startDate.getTime()) / 86400000) + 1;

    const itemsByDay: Record<number, string[]> = {};
    for (const item of trip.items) {
      if (!itemsByDay[item.day]) itemsByDay[item.day] = [];
      const time = item.startTime ? `${item.startTime} ` : '';
      itemsByDay[item.day].push(`${time}${item.title}`);
    }
    const itinerarySummary = Array.from({ length: totalDays }, (_, i) => {
      const d = i + 1;
      return `Day ${d}: ${itemsByDay[d]?.join(', ') || 'nothing planned yet'}`;
    }).join('\n');

    const systemPrompt = `You are a knowledgeable travel assistant built into Voyage, a trip planning app.

Trip: "${trip.title}" — ${trip.destination}
Dates: ${trip.startDate.toDateString()} to ${trip.endDate.toDateString()} (${totalDays} days)
Current itinerary:
${itinerarySummary}

Answer travel questions and help the user plan their trip. When they ask to add places or plan a day, use the tools. When they ask for photos or pictures for activities, use the add_photos tool with the exact item titles. Photos are added automatically when new items are created. Be concise and practical.`;

    // Stream Claude's initial response
    const abort = new AbortController();
    res.on('close', () => { if (!res.writableEnded) abort.abort(); });

    const stream = anthropic.messages.stream({
      model: MODEL,
      max_tokens: 2048,
      system: systemPrompt,
      tools,
      messages: messages.map(m => ({ role: m.role, content: m.content })),
    }, { signal: abort.signal });

    for await (const event of stream) {
      if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
        res.write(`event: text\ndata: ${JSON.stringify({ text: event.delta.text })}\n\n`);
      }
    }

    const finalMessage = await stream.finalMessage();
    await recordAiCost(MODEL, 'chat', finalMessage.usage);
    const toolResults: Anthropic.ToolResultBlockParam[] = [];

    for (const block of finalMessage.content) {
      if (block.type !== 'tool_use') continue;
      const input = block.input as Record<string, unknown>;

      if (block.name === 'add_itinerary_items') {
        type ItemInput = { title: string; day: number; address?: string; startTime?: string; endTime?: string; category?: string; notes?: string };
        const items = (Array.isArray(input.items) ? (input.items as ItemInput[]) : []).slice(0, 3).filter(i => typeof i?.title === 'string');
        const addedTitles: string[] = [];

        for (const item of items) {
          const clampedDay = Math.max(1, Math.min(totalDays, Math.round(Number(item.day)) || 1));
          const maxPos = trip.items.filter(i => i.day === clampedDay).reduce((m, i) => Math.max(m, i.position), -1);
          const imageUrl = await fetchPexelsPhoto(`${item.title} ${trip.destination}`);
          trip.items.push({
            title: item.title,
            day: clampedDay,
            position: maxPos + 1,
            startTime: cleanTime(item.startTime),
            endTime: cleanTime(item.endTime),
            category: item.category as ItineraryItemData['category'],
            notes: item.notes,
            imageUrl,
            location: item.address ? { name: item.title, address: item.address } : undefined,
          } as ItineraryItemData);
          addedTitles.push(item.title);
        }

        await trip.save();
        toolResults.push({ type: 'tool_result', tool_use_id: block.id, content: `Added ${addedTitles.length} item(s).` });
        res.write(`event: tool_result\ndata: ${JSON.stringify({ action: 'add_items', items: addedTitles, day: items[0]?.day })}\n\n`);
      }

      if (block.name === 'replace_day') {
        type DayItem = { title: string; startTime?: string; endTime?: string; category?: string; notes?: string };
        const day = input.day as number;
        const items = (Array.isArray(input.items) ? (input.items as DayItem[]) : []).slice(0, 12).filter(i => typeof i?.title === 'string');
        const clampedDay = Math.max(1, Math.min(totalDays, Math.round(Number(day)) || 1));

        const toRemove = trip.items.filter(i => i.day === clampedDay).map(i => i._id);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        for (const id of toRemove) (trip.items as any).pull(id);
        // Groups on this day only held the items just removed; leaving them would show empty group headers.
        trip.groups = trip.groups.filter(g => g.day !== clampedDay) as typeof trip.groups;

        for (const [idx, item] of items.entries()) {
          const imageUrl = await fetchPexelsPhoto(`${item.title} ${trip.destination}`);
          trip.items.push({
            title: item.title,
            day: clampedDay,
            position: idx,
            startTime: cleanTime(item.startTime),
            endTime: cleanTime(item.endTime),
            category: item.category as ItineraryItemData['category'],
            notes: item.notes,
            imageUrl,
            location: (item as { address?: string }).address ? { name: item.title, address: (item as { address?: string }).address } : undefined,
          } as ItineraryItemData);
        }

        await trip.save();
        toolResults.push({ type: 'tool_result', tool_use_id: block.id, content: `Replaced Day ${clampedDay} with ${items.length} items.` });
        res.write(`event: tool_result\ndata: ${JSON.stringify({ action: 'replace_day', day: clampedDay, count: items.length })}\n\n`);
      }

      if (block.name === 'add_photos') {
        const titles = input.titles as string[];
        let updated = 0;
        for (const title of titles) {
          const item = trip.items.find(i => i.title.toLowerCase() === title.toLowerCase());
          if (!item) continue;
          const imageUrl = await fetchPexelsPhoto(`${title} ${trip.destination}`);
          if (imageUrl) { item.imageUrl = imageUrl; updated++; }
        }
        await trip.save();
        toolResults.push({ type: 'tool_result', tool_use_id: block.id, content: `Added photos to ${updated} item(s).` });
        res.write(`event: tool_result\ndata: ${JSON.stringify({ action: 'add_photos', count: updated })}\n\n`);
      }
    }

    // If tools ran, get Claude's brief follow-up confirmation
    if (toolResults.length > 0) {
      const followUp = await anthropic.messages.create({
        model: MODEL,
        max_tokens: 512,
        system: systemPrompt,
        tools,
        messages: [
          ...messages.map(m => ({ role: m.role, content: m.content })),
          { role: 'assistant', content: finalMessage.content },
          { role: 'user', content: toolResults },
        ],
      });
      await recordAiCost(MODEL, 'chat', followUp.usage);
      const followUpText = followUp.content.find(b => b.type === 'text')?.text ?? '';
      if (followUpText) {
        res.write(`event: text\ndata: ${JSON.stringify({ text: '\n\n' + followUpText })}\n\n`);
      }
    }

    res.write(`event: done\ndata: ${JSON.stringify({ remaining })}\n\n`);
    res.end();
  } catch (err) {
    if (res.headersSent) {
      const msg = err instanceof Anthropic.APIError ? 'AI service temporarily unavailable.' :
                  err instanceof HttpError ? err.message : 'Something went wrong.';
      res.write(`event: error\ndata: ${JSON.stringify({ error: msg })}\n\n`);
      res.end();
    } else {
      next(err);
    }
  }
}
