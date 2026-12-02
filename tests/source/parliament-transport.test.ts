/** @fileoverview Transport HTTP classification, retries, concurrency and caller cancellation. */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { expect, it, vi } from 'vitest';
import { ParliamentTransport } from '@/services/parliament/transport.js';
import { origin } from './fixtures.js';

const url = new URL('/fixture', origin);
const denyRedirect = () => false;

it('cancels a decoded response stream after it crosses 64 MiB', async () => {
  const chunk = new Uint8Array(1024 * 1024).fill(65);
  let chunks = 0;
  const cancelled = vi.fn();
  const response = new Response(
    new ReadableStream(
      {
        pull(controller) {
          if (chunks++ < 65) controller.enqueue(chunk);
          else controller.close();
        },
        cancel: cancelled,
      },
      { highWaterMark: 0 },
    ),
    { headers: { 'content-type': 'text/html', 'content-length': '100' } },
  );
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(response);
  const result = await new ParliamentTransport(request)
    .read(url, undefined, 0, new AbortController().signal, denyRedirect)
    .then(
      () => null,
      (error: unknown) => error,
    );
  expect(result).toMatchObject({
    code: JsonRpcErrorCode.SerializationError,
    message: 'Parliament returned a response larger than 64 MiB.',
    data: { reason: 'upstream_contract' },
  });
  expect(chunks).toBe(65);
  expect(cancelled).toHaveBeenCalledOnce();
  expect(request).toHaveBeenCalledOnce();
});

it('accepts a decoded response exactly at the ingress limit', async () => {
  const chunk = new Uint8Array(1024 * 1024).fill(65);
  let chunks = 0;
  const response = new Response(
    new ReadableStream({
      pull(controller) {
        if (chunks++ < 64) controller.enqueue(chunk);
        else controller.close();
      },
    }),
  );
  const { text } = await new ParliamentTransport(async () => response).read(
    url,
    undefined,
    0,
    new AbortController().signal,
    denyRedirect,
  );
  expect(text.length).toBe(64 * 1024 * 1024);
  expect(text.at(-1)).toBe('A');
});

it('decodes UTF-8 across chunks, strips a split BOM, and replaces incomplete characters', async () => {
  const response = new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(Uint8Array.of(0xef));
        controller.enqueue(Uint8Array.of(0xbb, 0xbf, 0xc3));
        controller.enqueue(Uint8Array.of(0xb6, 0xe2));
        controller.close();
      },
    }),
    { headers: { 'content-type': 'text/html; charset=iso-8859-1' } },
  );
  await expect(
    new ParliamentTransport(async () => response).read(
      url,
      undefined,
      0,
      new AbortController().signal,
      denyRedirect,
    ),
  ).resolves.toMatchObject({ text: 'ö�' });
});

function timerBackedTimeout(ms: number) {
  const controller = new AbortController();
  setTimeout(() => controller.abort(new DOMException('Timer expired', 'TimeoutError')), ms);
  return controller.signal;
}

it.each([
  ['/fixture', 30_000],
  ['/fixture?showAll=true', 45_000],
] as const)('aborts %s when its request attempt expires', async (path, attemptMs) => {
  vi.useFakeTimers();
  const deadline = vi.spyOn(AbortSignal, 'timeout').mockImplementation(timerBackedTimeout);
  try {
    const started = Promise.withResolvers<AbortSignal>();
    const request = vi.fn<typeof fetch>(async (_input, init) => {
      if (!init?.signal) throw new Error('Missing outbound abort signal');
      const signal = init.signal;
      started.resolve(signal);
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    });
    const transport = new ParliamentTransport(request);
    const caller = new AbortController().signal;
    const result = transport.read(new URL(path, origin), undefined, 0, caller, denyRedirect);
    const rejected = expect(result).rejects.toMatchObject({ code: JsonRpcErrorCode.Timeout });
    const outbound = await started.promise;
    await vi.advanceTimersByTimeAsync(attemptMs - 1);
    expect(outbound.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await rejected;
    expect(outbound.aborted).toBe(true);
    expect(caller.aborted).toBe(false);
    expect(request).toHaveBeenCalledTimes(1);
  } finally {
    deadline.mockRestore();
    vi.useRealTimers();
  }
});

it('shares the total deadline across retries', async () => {
  vi.useFakeTimers();
  const deadline = vi.spyOn(AbortSignal, 'timeout').mockImplementation(timerBackedTimeout);
  try {
    const first = Promise.withResolvers<Response>();
    const retried = Promise.withResolvers<AbortSignal>();
    const request = vi
      .fn<typeof fetch>()
      .mockReturnValueOnce(first.promise)
      .mockImplementationOnce(async (_input, init) => {
        if (!init?.signal) throw new Error('Missing outbound abort signal');
        const signal = init.signal;
        retried.resolve(signal);
        return new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        });
      });
    const transport = new ParliamentTransport(request);
    const result = transport.read(url, undefined, 0, new AbortController().signal, denyRedirect);
    const rejected = expect(result).rejects.toMatchObject({ code: JsonRpcErrorCode.Timeout });
    await vi.advanceTimersByTimeAsync(29_000);
    first.resolve(new Response(null, { status: 503, headers: { 'retry-after': '0' } }));
    // The native node:timers/promises backoff schedules separately from the fake deadline timers.
    await vi.advanceTimersByTimeAsync(1);
    const outbound = await retried.promise;
    await vi.advanceTimersByTimeAsync(10_998);
    expect(outbound.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await rejected;
    expect(request).toHaveBeenCalledTimes(2);
  } finally {
    deadline.mockRestore();
    vi.useRealTimers();
  }
});

it('retries a transient status and rejects a non-transient failure immediately', async () => {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'retry-after': '0' } }))
    .mockResolvedValueOnce(
      new Response('retry worked', { headers: { 'content-type': 'text/html; Charset=UTF-8' } }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  const transport = new ParliamentTransport(request);
  const signal = new AbortController().signal;
  await expect(transport.read(url, undefined, 0, signal, denyRedirect)).resolves.toEqual({
    status: 200,
    mime: 'text/html',
    text: 'retry worked',
  });
  expect(request).toHaveBeenCalledTimes(2);
  await expect(transport.read(url, undefined, 0, signal, denyRedirect)).rejects.toMatchObject({
    code: JsonRpcErrorCode.ServiceUnavailable,
    data: { status: 403 },
  });
  expect(request).toHaveBeenCalledTimes(3);
});

it('retries an interrupted response body and returns the second body in full', async () => {
  const broken = new Response(
    new ReadableStream({
      start(controller) {
        controller.error(new TypeError('Fixture body interrupted'));
      },
    }),
  );
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(broken)
    .mockResolvedValueOnce(new Response('Complete body'));
  const transport = new ParliamentTransport(request);
  const signal = new AbortController().signal;
  await expect(transport.read(url, undefined, 0, signal, denyRedirect)).resolves.toMatchObject({
    text: 'Complete body',
  });
  expect(request).toHaveBeenCalledTimes(2);
});

it('forwards caller cancellation into an in-flight response body read', async () => {
  const started = Promise.withResolvers<void>();
  const request = vi.fn<typeof fetch>(async (_url, init) => {
    const signal = init?.signal;
    if (!signal) throw new Error('Expected a cancellable fetch');
    return new Response(
      new ReadableStream({
        start(controller) {
          signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
          started.resolve();
        },
      }),
    );
  });
  const abort = new AbortController();
  const transport = new ParliamentTransport(request);
  const result = transport.read(url, undefined, 0, abort.signal, denyRedirect);
  await started.promise;
  const reason = new DOMException('Caller cancelled the body read', 'AbortError');
  abort.abort(reason);
  await expect(result).rejects.toBe(reason);
  expect(request).toHaveBeenCalledTimes(1);
});

it('checks caller cancellation before returning a cached success', async () => {
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('Cached response'));
  const transport = new ParliamentTransport(request);
  const abort = new AbortController();
  const reason = new DOMException('Caller cancelled before requesting data', 'AbortError');
  await expect(
    transport.read(url, undefined, 60_000, abort.signal, denyRedirect),
  ).resolves.toMatchObject({ text: 'Cached response' });
  abort.abort(reason);
  await expect(transport.read(url, undefined, 60_000, abort.signal, denyRedirect)).rejects.toBe(
    reason,
  );
  expect(request).toHaveBeenCalledTimes(1);
});

it('limits concurrent reads and removes a cancelled queued caller without losing a slot', async () => {
  const first = Promise.withResolvers<Response>();
  const second = Promise.withResolvers<Response>();
  const started = Promise.withResolvers<void>();
  const request = vi
    .fn<typeof fetch>()
    .mockImplementationOnce(() => first.promise)
    .mockImplementationOnce(() => {
      started.resolve();
      return second.promise;
    })
    .mockResolvedValueOnce(new Response('Fourth call'));
  const transport = new ParliamentTransport(request);
  const signal = new AbortController().signal;
  const abort = new AbortController();
  const read = (number: number, caller = signal) =>
    transport.read(new URL(`/fixture/${number}`, origin), undefined, 0, caller, denyRedirect);
  const one = read(1);
  const two = read(2);
  await started.promise;
  const three = read(3, abort.signal);
  const four = read(4);
  expect(request).toHaveBeenCalledTimes(2);
  const reason = new DOMException('Caller cancelled while queued', 'AbortError');
  abort.abort(reason);
  await expect(three).rejects.toBe(reason);
  first.resolve(new Response('First call'));
  await expect(one).resolves.toMatchObject({ text: 'First call' });
  await expect(four).resolves.toMatchObject({ text: 'Fourth call' });
  second.resolve(new Response('Second call'));
  await expect(two).resolves.toMatchObject({ text: 'Second call' });
  expect(request.mock.calls.map(([input]) => new URL(String(input)).pathname)).toEqual([
    '/fixture/1',
    '/fixture/2',
    '/fixture/4',
  ]);
});
