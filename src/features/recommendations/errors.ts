import { ApiRequestError } from '@/lib/api/client';
export function recommendationError(error: unknown): string {
  if (error instanceof ApiRequestError) {
    if (error.kind === 'unauthorized')
      return '로그인 상태를 확인한 뒤 다시 시도해 주세요.';
    if (error.status === 429)
      return '추천 요청이 많아요. 잠시 후 다시 시도해 주세요.';
    if (error.status === 409)
      return '추천 기준이나 저장 상태가 변경됐어요. 다시 확인해 주세요.';
    if (error.status === 503)
      return '추천을 준비하지 못했어요. 잠시 후 다시 시도해 주세요.';
  }
  return '추천 요청을 완료하지 못했어요. 다시 시도해 주세요.';
}
