import { afterEach, describe, expect, it, vi } from 'vitest';

import { ollamaModelProvider } from '../../src/core/ollama.js';

afterEach(() => vi.restoreAllMocks());

describe('Ollama model provider', () => {
  it('lists sorted, unique names from the loopback API without following redirects', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json({
        models: [{ name: 'z:1' }, { name: 'a:2' }, { name: 'z:1' }],
      }),
    );

    await expect(ollamaModelProvider.listModels()).resolves.toEqual([
      'a:2',
      'z:1',
    ]);
    expect(fetch).toHaveBeenCalledWith('http://127.0.0.1:11434/api/tags', {
      redirect: 'error',
      signal: expect.any(AbortSignal),
    });
  });

  it('returns an empty catalog successfully', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json({ models: [] }),
    );
    await expect(ollamaModelProvider.listModels()).resolves.toEqual([]);
  });

  it.each([
    { payload: {}, message: 'invalid model list' },
    { payload: { models: [{ name: ' ' }] }, message: 'invalid model entry' },
  ])('rejects an $message', async ({ payload, message }) => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json(payload));
    await expect(ollamaModelProvider.listModels()).rejects.toThrow(message);
  });

  it('rejects an oversized response before parsing', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(' '.repeat(256 * 1024 + 1)),
    );
    await expect(ollamaModelProvider.listModels()).rejects.toThrow(
      'exceeds 256 KiB',
    );
  });

  it('rejects invalid UTF-8', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(new Uint8Array([0xff])),
    );
    await expect(ollamaModelProvider.listModels()).rejects.toThrow(
      'invalid UTF-8',
    );
  });

  it('honors cancellation during the request', async () => {
    const controller = new AbortController();
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(
      (_url, options) =>
        new Promise((_resolve, reject) => {
          const signal = options?.signal;
          signal?.addEventListener('abort', () => reject(signal.reason), {
            once: true,
          });
        }),
    );
    const models = ollamaModelProvider.listModels(controller.signal);
    controller.abort();

    await expect(models).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetch).toHaveBeenCalledOnce();
  });
});
