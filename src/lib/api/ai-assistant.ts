import { isAssistantPage, isResult, readUsage } from '@/contracts/ai-assistant';
import { createClient } from '@/lib/supabase/client';
import { authenticatedRequest, ApiRequestError } from './client';

type Request =
  | { message: string; key: string; linkIds?: string[] }
  | { reviewCursor: string; key: string }
  | { cursor: string }
  | { token: string; key: string };

export async function assistantSearch(
  userId: string,
  request: Request,
  signal: AbortSignal,
) {
  const page = 'cursor' in request;
  const response = await authenticatedRequest(
    createClient(),
    userId,
    page
      ? '/ai-assistant/search/page'
      : 'token' in request
        ? '/ai-assistant/search/classify'
        : '/ai-assistant/search/plan',
    {
      method: 'POST',
      signal,
      timeoutMs: 65000,
      retryUnauthorized: false,
      body: page
        ? { cursor: request.cursor }
        : 'token' in request
          ? { token: request.token }
          : 'reviewCursor' in request
            ? { reviewCursor: request.reviewCursor }
            : { message: request.message, linkIds: request.linkIds },
      idempotencyKey: page ? undefined : request.key,
      returnServerError: true,
    },
  );
  const usage = readUsage(response.headers);
  const raw = response.headers.get('X-AI-Calls');
  const calls = raw === '0' ? 0 : raw === '1' ? 1 : null;
  const body: unknown = await response.json().catch(() => null);
  if (response.status !== 200) {
    const code =
      typeof body === 'object' &&
      body &&
      'code' in body &&
      typeof body.code === 'string'
        ? body.code
        : '';
    return {
      ok: false as const,
      usage,
      calls,
      error: assistantError(response.status, code, page),
    };
  }
  if (page && isAssistantPage(body))
    return {
      ok: true as const,
      usage,
      calls,
      data: { ...body, kind: 'search_links' as const, note: '' },
    };
  if (
    !isResult(body) ||
    (body.kind === 'classification') !== 'token' in request
  )
    throw new ApiRequestError('invalid');
  return { ok: true as const, usage, calls, data: body };
}

function assistantError(status: number, code: string, page: boolean) {
  if (status === 429)
    return '오늘의 AI 호출 횟수를 모두 사용했어요. 기본 검색·정리·통계와 빠른 실행 구성은 계속 이용할 수 있어요.';
  if (status === 400)
    return page
      ? '결과가 만료됐어요. 새 검색을 시작해 주세요.'
      : '요청 내용을 확인해 주세요. 예를 들어 “최근 7일간 저장한 React 링크”처럼요.';
  if (code === 'AI_STALE')
    return '목록이 바뀌었거나 만료됐어요. 정리를 다시 요청해 주세요.';
  if (status === 409)
    return code === 'AI_IN_PROGRESS'
      ? '이미 처리 중인 검색이에요.'
      : '이미 사용한 요청이에요. 새 검색을 시작해 주세요.';
  if (status === 404 || code === 'AI_DISABLED')
    return 'AI 비서는 현재 사용할 수 없어요. 일반 검색을 이용해 주세요.';
  if (status === 504)
    return '검색 시간이 초과됐어요. 요청 횟수가 차감됐을 수 있어요.';
  if (code === 'AI_INVALID_RESPONSE')
    return '검색 조건을 이해하지 못했어요. 기간과 검색어를 더 간단히 적어 주세요.';
  return '지금은 검색할 수 없어요. 잠시 후 다시 시도해 주세요.';
}

export async function applyCategories(
  userId: string,
  token: string,
  changes: { id: string; categoryId: string }[],
  signal: AbortSignal,
) {
  const response = await authenticatedRequest(
    createClient(),
    userId,
    '/ai-assistant/search/apply',
    {
      method: 'POST',
      body: { token, changes },
      signal,
      retryUnauthorized: false,
      returnServerError: true,
    },
  );
  if (response.status === 409) return false;
  const data: unknown = await response.json();
  if (
    !response.ok ||
    !data ||
    typeof data !== 'object' ||
    !('applied' in data) ||
    data.applied !== changes.length
  )
    throw new ApiRequestError('invalid');
  return true;
}
