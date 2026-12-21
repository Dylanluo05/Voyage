import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { HttpError, errorHandler } from './error';

function run(err: unknown) {
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn() } as unknown as Response & {
    status: ReturnType<typeof vi.fn>;
    json: ReturnType<typeof vi.fn>;
  };
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  errorHandler(err, {} as Request, res, vi.fn());
  return { status: res.status.mock.calls[0]?.[0], body: res.json.mock.calls[0]?.[0] };
}

describe('errorHandler', () => {
  it('maps HttpError to its status and message', () => {
    expect(run(new HttpError(409, 'Nope'))).toEqual({ status: 409, body: { error: 'Nope' } });
  });

  it('maps ZodError to 400 with flattened details', () => {
    const parsed = z.object({ a: z.string() }).safeParse({});
    const { status, body } = run((parsed as { error: z.ZodError }).error);
    expect(status).toBe(400);
    expect(body.error).toBe('Validation failed');
    expect(body.details.fieldErrors.a).toBeDefined();
  });

  it('maps oversized and malformed bodies to 413 and 400', () => {
    expect(run({ type: 'entity.too.large' }).status).toBe(413);
    expect(run({ type: 'entity.parse.failed' }).status).toBe(400);
  });

  it('maps a malformed ObjectId (Mongoose CastError) to 400, not 500', () => {
    const err = new mongoose.Error.CastError('ObjectId', 'not-an-id', '_id');
    expect(run(err).status).toBe(400);
  });

  it('maps a Mongoose ValidationError to 400, not 500', () => {
    const err = new mongoose.Error.ValidationError();
    expect(run(err).status).toBe(400);
  });

  it('hides internal error messages in production', async () => {
    const { env } = await import('../config/env');
    const prev = env.isProduction;
    (env as { isProduction: boolean }).isProduction = true;
    try {
      const { status, body } = run(new Error('secret db detail'));
      expect(status).toBe(500);
      expect(body).toEqual({ error: 'Internal server error' });
    } finally {
      (env as { isProduction: boolean }).isProduction = prev;
    }
  });

  it('shows the message outside production to help debugging', () => {
    expect(run(new Error('boom')).body).toEqual({ error: 'boom' });
  });
});
