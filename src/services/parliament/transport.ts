/** @fileoverview Bounded, cancellable reads from Parliament with short-lived response caching. */
import { setTimeout as delay } from 'node:timers/promises';
import {
  McpError,
  rateLimited,
  serializationError,
  serviceUnavailable,
  timeout,
} from '@cyanheads/mcp-ts-core/errors';

const MAX_RESPONSE_BYTES = 64 * 1024 * 1024;
const MAX_CACHE_BYTES = 32 * 1024 * 1024;
const MAX_CACHE_ENTRIES = 256;

export interface SourceResponse {
  mime: string;
  status: number;
  text: string;
}
type Waiter = { resume(): void };
type CachedResponse = {
  until: number;
  response: SourceResponse;
  bytes: number;
  redirects: string[];
};

/** Fetch exposes decompressed bytes. Count those bytes before passing each chunk to the decoder. */
async function readText(body: ReadableStream<Uint8Array> | null, signal: AbortSignal) {
  if (!body) return '';
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const chunks: string[] = [];
  let bytes = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw serializationError('Parliament returned a response larger than 64 MiB.', {
          reason: 'upstream_contract',
        });
      }
      chunks.push(decoder.decode(value, { stream: true }));
    }
  } finally {
    reader.releaseLock();
  }
  chunks.push(decoder.decode());
  return chunks.join('');
}

function checkRedirect(next: URL, redirect: (next: URL) => boolean) {
  if (!redirect(next))
    throw serviceUnavailable('Parliament redirected the request outside its permitted record.');
}

/** All consumers of the default source share its two request slots. */
export class ParliamentTransport {
  readonly #fetch: typeof fetch;
  readonly #waiting = new Set<Waiter>();
  readonly #cache = new Map<string, CachedResponse>();
  #bytes = 0;
  #active = 0;

  constructor(request: typeof fetch) {
    this.#fetch = request;
  }

  async #acquire(signal: AbortSignal) {
    signal.throwIfAborted();
    if (this.#active < 2) {
      this.#active++;
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const waiter = {
        resume: () => {
          signal.removeEventListener('abort', abort);
          resolve();
        },
      };
      const abort = () => {
        this.#waiting.delete(waiter);
        reject(signal.reason);
      };
      this.#waiting.add(waiter);
      signal.addEventListener('abort', abort, { once: true });
    });
  }

  #release() {
    const first = this.#waiting.values().next();
    if (first.done) {
      this.#active--;
      return;
    }
    this.#waiting.delete(first.value);
    first.value.resume();
  }

  #forget(key: string) {
    const entry = this.#cache.get(key);
    if (entry) {
      this.#bytes -= entry.bytes;
      this.#cache.delete(key);
    }
  }

  async read(
    url: URL,
    body: string | undefined,
    ttlMs: number,
    caller: AbortSignal,
    redirect: (next: URL) => boolean,
    document = false,
  ): Promise<SourceResponse> {
    caller.throwIfAborted();
    const key = JSON.stringify([url.href, body]);
    const cached = this.#cache.get(key);
    if (cached && cached.until > Date.now()) {
      for (const next of cached.redirects) checkRedirect(new URL(next), redirect);
      return cached.response;
    }
    this.#forget(key);
    const attemptMs = url.searchParams.has('showAll') ? 45_000 : 30_000;
    const deadline = AbortSignal.timeout(attemptMs + 10_000);
    const signal = AbortSignal.any([caller, deadline]);
    try {
      for (let attempt = 0; ; attempt++) {
        let waitMs = 200;
        const attemptSignal = AbortSignal.any([signal, AbortSignal.timeout(attemptMs)]);
        await this.#acquire(attemptSignal);
        try {
          let destination = url;
          const redirects: string[] = [];
          for (let hops = 0; ; hops++) {
            const response = await this.#fetch(destination, {
              method: body === undefined ? 'GET' : 'POST',
              ...(body !== undefined ? { body } : {}),
              headers: {
                'User-Agent':
                  'austria-parliament-mcp-server (+https://github.com/cyanheads/austria-parliament-mcp-server)',
                'Accept-Language': 'de-AT,de;q=0.9',
                'Content-Type': 'application/json',
              },
              signal: attemptSignal,
              redirect: 'manual',
            });
            if ([301, 302, 303, 307, 308].includes(response.status)) {
              const location = response.headers.get('location');
              const next = location ? URL.parse(location, destination) : null;
              await response.body?.cancel();
              if (!next || hops >= 3)
                throw serviceUnavailable(
                  'Parliament redirected the request outside its permitted record.',
                );
              checkRedirect(next, redirect);
              redirects.push(next.href);
              destination = next;
              continue;
            }
            if (!response.ok && response.status !== 404) {
              const retryAfter = response.headers.get('retry-after');
              await response.body?.cancel();
              if (retryAfter) {
                const ms = /^\d+$/.test(retryAfter)
                  ? Number(retryAfter) * 1000
                  : Date.parse(retryAfter) - Date.now();
                if (Number.isFinite(ms)) waitMs = Math.min(5000, Math.max(0, ms));
              }
              const failure = response.status === 429 ? rateLimited : serviceUnavailable;
              const err = failure(
                `Parliament could not serve this request (HTTP ${response.status}).`,
                { status: response.status },
              );
              if (attempt || ![408, 429, 500, 502, 503, 504].includes(response.status)) throw err;
              break;
            }
            const mime =
              response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? '';
            const pdf = mime === 'application/pdf';
            if (
              response.ok &&
              document &&
              !pdf &&
              mime !== 'text/html' &&
              mime !== 'application/xhtml+xml'
            ) {
              await response.body?.cancel();
              throw serializationError('Parliament returned an unexpected document format.', {
                reason: 'upstream_contract',
              });
            }
            const text = response.ok && !pdf ? await readText(response.body, attemptSignal) : '';
            if (!response.ok || pdf) await response.body?.cancel();
            attemptSignal.throwIfAborted();
            const result = { status: response.status, mime, text };
            const bytes =
              Buffer.byteLength(text) +
              Buffer.byteLength(key) +
              redirects.reduce((size, next) => size + Buffer.byteLength(next), 0);
            if (response.ok && bytes <= MAX_CACHE_BYTES) {
              this.#forget(key);
              this.#cache.set(key, {
                response: result,
                until: Date.now() + ttlMs,
                bytes,
                redirects,
              });
              this.#bytes += bytes;
              while (this.#cache.size > MAX_CACHE_ENTRIES || this.#bytes > MAX_CACHE_BYTES) {
                const oldest = this.#cache.keys().next();
                if (oldest.done) break;
                this.#forget(oldest.value);
              }
            }
            return result;
          }
        } catch (error) {
          caller.throwIfAborted();
          if (error instanceof McpError) throw error;
          if (attemptSignal.aborted)
            throw timeout('Parliament did not finish the request in time.', undefined, {
              cause: error,
            });
          if (!(error instanceof TypeError)) throw error;
          if (attempt)
            throw serviceUnavailable('The connection to Parliament failed.', undefined, {
              cause: error,
            });
        } finally {
          this.#release();
        }
        await delay(waitMs, undefined, { signal });
      }
    } catch (error) {
      caller.throwIfAborted();
      if (deadline.aborted || (error instanceof Error && error.name === 'TimeoutError'))
        throw timeout('Parliament did not finish the request in time.', undefined, {
          cause: error,
        });
      throw error;
    }
  }
}
