import { afterEach, describe, expect, it, vi } from 'vitest';

import { ollamaModelProvider } from '../../src/core/ollama.js';

const request = {
  model: 'qwen3.5:2b',
  prompt: 'Reply with EIP_OK.',
  maxTokens: 8,
};
const inventory = [
  {
    name: request.model,
    digest: '0689d44085e06d165161a8a9a1731344278cfb5aade63a3c3dbdb48ab54b130a',
  },
];
const completed = {
  model: request.model,
  message: { role: 'assistant', content: 'EIP_OK' },
  done: true,
  done_reason: 'stop',
  prompt_eval_count: 22,
  eval_count: 4,
  load_duration: 10_000_000,
  total_duration: 950_000_000,
};

function mockChat(response: Response) {
  return vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.json({ models: inventory }))
    .mockResolvedValueOnce(response);
}

function streamRecords(...records: unknown[]): Response {
  return new Response(
    records.map((record) => JSON.stringify(record)).join('\n'),
  );
}

afterEach(() => vi.restoreAllMocks());

describe('Ollama generation', () => {
  it('sends only the prompt with bounded settings and returns normalized usage', async () => {
    const fetch = mockChat(Response.json(completed));
    await expect(ollamaModelProvider.generate(request)).resolves.toEqual({
      model: request.model,
      text: 'EIP_OK',
      finishReason: 'stop',
      usage: { promptTokens: 22, outputTokens: 4, loadMs: 10, totalMs: 950 },
    });
    expect(fetch).toHaveBeenNthCalledWith(
      2,
      'http://127.0.0.1:11434/api/chat',
      {
        method: 'POST',
        redirect: 'error',
        signal: expect.any(AbortSignal),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: request.model,
          messages: [{ role: 'user', content: request.prompt }],
          stream: false,
          think: false,
          options: { num_ctx: 2048, num_predict: 8, temperature: 0 },
        }),
      },
    );
  });

  it('decodes UTF-8 and JSON records split across chunks', async () => {
    const bytes = new TextEncoder().encode(
      JSON.stringify({
        ...completed,
        done: false,
        message: { role: 'assistant', content: 'é' },
      }) +
        '\r\n' +
        JSON.stringify(completed),
    );
    const split = bytes.indexOf(0xc3) + 1;
    mockChat(
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(bytes.slice(0, split));
            controller.enqueue(bytes.slice(split));
            controller.close();
          },
        }),
      ),
    );
    const onText = vi.fn().mockResolvedValue(undefined);
    await expect(
      ollamaModelProvider.generate({ ...request, onText }),
    ).resolves.toMatchObject({ text: 'éEIP_OK' });
    expect(onText.mock.calls.map(([text]) => text)).toEqual(['é', 'EIP_OK']);
  });

  it.each([
    ['blank prompt', { prompt: '  ' }, 'nonblank prompt'],
    ['oversized UTF-8 input', { prompt: 'é'.repeat(513) }, '1,024 UTF-8 bytes'],
    ['invalid output cap', { maxTokens: 257 }, '1 to 256'],
    ['unsupported model', { model: 'example:cloud' }, 'verified local'],
  ] as const)(
    'rejects %s before contacting Ollama',
    async (_label, input, message) => {
      const fetch = vi.spyOn(globalThis, 'fetch');
      await expect(
        ollamaModelProvider.generate({ ...request, ...input }),
      ).rejects.toThrow(message);
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it.each([
    { models: [], message: 'missing' },
    {
      models: [{ name: request.model, digest: 'changed' }],
      message: 'digest differs',
    },
  ])(
    'withholds the prompt when the model check reports $message',
    async ({ models, message }) => {
      const fetch = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValue(Response.json({ models }));
      await expect(ollamaModelProvider.generate(request)).rejects.toThrow(
        message,
      );
      expect(fetch).toHaveBeenCalledOnce();
    },
  );

  it.each([
    ['wrong model', { ...completed, model: 'other:1' }, 'invalid chat record'],
    [
      'missing text',
      { ...completed, message: { role: 'assistant', content: '' } },
      'no answer text',
    ],
    [
      'invalid usage',
      { ...completed, eval_count: -1 },
      'invalid completion metrics',
    ],
    [
      'output budget overrun',
      { ...completed, eval_count: 9 },
      'over the configured limit',
    ],
    [
      'invalid finish',
      { ...completed, done_reason: 'load' },
      'invalid completion reason',
    ],
    [
      'embedded server error',
      { error: 'PRIVATE_SERVER_BODY' },
      'reported an error',
    ],
  ] as const)('rejects %s in HTTP 200', async (_label, payload, message) => {
    mockChat(Response.json(payload));
    await expect(ollamaModelProvider.generate(request)).rejects.toThrow(
      message,
    );
  });

  it('returns a reported length stop within the budget', async () => {
    mockChat(Response.json({ ...completed, done_reason: 'length' }));
    await expect(
      ollamaModelProvider.generate({ ...request, maxTokens: 4 }),
    ).resolves.toMatchObject({
      finishReason: 'length',
      usage: { outputTokens: 4 },
    });
  });

  it('rejects a partial stream after forwarding valid text', async () => {
    mockChat(streamRecords({ ...completed, done: false }));
    const onText = vi.fn().mockResolvedValue(undefined);
    await expect(
      ollamaModelProvider.generate({ ...request, onText }),
    ).rejects.toThrow('before completion');
    expect(onText).toHaveBeenCalledOnce();
  });

  it('rejects a second terminal record', async () => {
    mockChat(streamRecords(completed, completed));
    await expect(
      ollamaModelProvider.generate({
        ...request,
        onText: vi.fn().mockResolvedValue(undefined),
      }),
    ).rejects.toThrow('after the completion record');
  });

  it.each([
    {
      response: new Response('{PRIVATE_SERVER_BODY'),
      message: 'malformed response JSON',
    },
    {
      response: new Response(' '.repeat(256 * 1024 + 1)),
      message: 'exceeds 256 KiB',
    },
    {
      response: new Response(new Uint8Array([0xff])),
      message: 'invalid response UTF-8',
    },
    {
      response: new Response('PRIVATE_SERVER_BODY', { status: 503 }),
      message: 'HTTP 503',
    },
  ])(
    'handles $message without printing the body',
    async ({ response, message }) => {
      mockChat(response);
      const error: unknown = await ollamaModelProvider
        .generate(request)
        .catch((cause: unknown) => cause);
      expect(error).toBeInstanceOf(Error);
      expect(String(error)).toContain(message);
      expect(String(error)).not.toContain('PRIVATE_SERVER_BODY');
    },
  );

  it.each([
    [new TypeError('fetch failed'), 'Check that Ollama is running'],
    [new DOMException('deadline', 'TimeoutError'), 'timed out'],
  ] as const)(
    'reports connection failures and deadlines',
    async (error, message) => {
      vi.spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(Response.json({ models: inventory }))
        .mockRejectedValueOnce(error);
      await expect(ollamaModelProvider.generate(request)).rejects.toThrow(
        message,
      );
    },
  );

  it('propagates cancellation during a stalled generation', async () => {
    const controller = new AbortController();
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ models: inventory }))
      .mockImplementationOnce(
        (_url, options) =>
          new Promise((_resolve, reject) => {
            const signal = options?.signal;
            signal?.addEventListener('abort', () => reject(signal.reason), {
              once: true,
            });
            controller.abort();
          }),
      );
    await expect(
      ollamaModelProvider.generate({ ...request, signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
