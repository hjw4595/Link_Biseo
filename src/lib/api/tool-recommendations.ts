import type { SupabaseClient } from '@supabase/supabase-js';
import { authenticatedRequest, ApiRequestError, httpError } from './client';
import { expectEmptyResponse, readJsonResponse } from './response';
import {
  isRecommendationContext,
  type RecommendationFeedback,
  type RecommendationProgress,
  type ToolRecommendationsResponse,
  isRecommendationStreamEvent,
} from '@/contracts/tool-recommendations';

export async function getRecommendationContext(
  client: SupabaseClient,
  userId: string,
  signal: AbortSignal,
) {
  return readJsonResponse(
    await authenticatedRequest(client, userId, '/recommendations/context', {
      signal,
    }),
    isRecommendationContext,
  );
}
export async function requestToolRecommendations(
  client: SupabaseClient,
  userId: string,
  sourceLinkId: string,
  contextKey: string,
  signal: AbortSignal,
  onProgress?: (progress: RecommendationProgress) => void,
) {
  const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(40000)]);
  const response = await authenticatedRequest(
    client,
    userId,
    '/recommendations/stream',
    {
      method: 'POST',
      body: { sourceLinkId, contextKey },
      signal: requestSignal,
      timeoutMs: 40000,
      retryUnauthorized: false,
    },
  );
  if (response.status !== 200) throw httpError(response.status);
  if (
    !response.headers.get('content-type')?.includes('application/x-ndjson') ||
    !response.body
  )
    throw new ApiRequestError('invalid');
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let buffer = '',
    bytes = 0,
    events = 0;
  let result: ToolRecommendationsResponse | undefined;
  let lastStage = -1;
  function consume(line: string) {
    if (!line.trim()) return;
    const event: unknown = JSON.parse(line);
    if (++events > 8 || result || !isRecommendationStreamEvent(event))
      throw new ApiRequestError('invalid');
    if (event.type === 'error') throw httpError(event.status);
    if (event.type === 'result') result = event.result;
    else {
      const stage = ['context', 'search', 'select', 'validate'].indexOf(
        event.stage,
      );
      if (stage <= lastStage) throw new ApiRequestError('invalid');
      lastStage = stage;
      onProgress?.(event);
    }
  }
  try {
    for (;;) {
      const chunk = await reader.read();
      if (requestSignal.aborted)
        throw new ApiRequestError(signal.aborted ? 'aborted' : 'timeout');
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > 65536) throw new ApiRequestError('invalid');
      buffer += decoder.decode(chunk.value, { stream: true });
      let newline: number;
      while ((newline = buffer.indexOf('\n')) !== -1) {
        consume(buffer.slice(0, newline));
        buffer = buffer.slice(newline + 1);
      }
    }
    consume(buffer + decoder.decode());
    if (!result) throw new ApiRequestError('invalid');
  } catch (error: unknown) {
    if (requestSignal.aborted)
      throw new ApiRequestError(signal.aborted ? 'aborted' : 'timeout');
    if (error instanceof ApiRequestError) throw error;
    throw new ApiRequestError(
      error instanceof SyntaxError || error instanceof TypeError
        ? 'invalid'
        : 'network',
    );
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  if (result.source.id !== sourceLinkId || result.contextKey !== contextKey)
    throw new ApiRequestError('invalid');
  return result;
}
export async function sendRecommendationFeedback(
  client: SupabaseClient,
  userId: string,
  id: string,
  feedback: RecommendationFeedback,
  signal: AbortSignal,
) {
  expectEmptyResponse(
    await authenticatedRequest(
      client,
      userId,
      `/recommendations/${encodeURIComponent(id)}/feedback`,
      {
        method: 'POST',
        body: { feedback },
        signal,
      },
    ),
  );
}
