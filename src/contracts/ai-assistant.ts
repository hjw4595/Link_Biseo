import {
  isUuid,
  isLinkResponse,
  type ListLinksResponse,
} from '@/contracts/links';
import { safeExternalUrl } from '@/lib/url';

export interface DailyUsage {
  remaining: number;
  limit: number;
  reset: number;
}

export function readUsage(headers: Headers): DailyUsage | undefined {
  const raw = headers.get('X-AI-Daily-Remaining');
  const limit = Number(headers.get('X-AI-Daily-Limit'));
  const reset = Date.parse(headers.get('X-AI-Reset-At') ?? '');
  const remaining = Number(raw);
  if (
    !raw ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    !Number.isInteger(remaining) ||
    remaining < 0 ||
    remaining > limit ||
    !Number.isFinite(reset) ||
    reset <= Date.now()
  )
    return;
  return { remaining, limit, reset };
}

// Assistant cursors are encrypted base64url, unlike the signed /links cursor.
export function isAssistantPage(v: unknown): v is ListLinksResponse {
  return (
    typeof v === 'object' &&
    v !== null &&
    'items' in v &&
    Array.isArray(v.items) &&
    v.items.length <= 20 &&
    v.items.every(
      (item) => isLinkResponse(item) && !!safeExternalUrl(item.url),
    ) &&
    'nextCursor' in v &&
    (v.nextCursor === null ||
      (typeof v.nextCursor === 'string' &&
        /^[\w-]{1,2048}$/.test(v.nextCursor)))
  );
}

type Choice = { id: string; name: string };
export type AssistantResult = ListLinksResponse & {
  recommendation?: { purpose: string; reasons: string[] };
} & (
    | { kind: 'search_links' | 'unsupported'; note: string }
    | {
        kind: 'usage_summary';
        note: string;
        counts: number[];
        usage: { recent7DayUsedLinkCount: number; recent7DayOpenCount: number };
      }
    | { kind: 'suggest_preset'; note: string; name: string }
    | {
        kind: 'review_links';
        note: string;
        summary: {
          totalLinks: number;
          uncategorizedCount: number;
          metadataFailedCount: number;
        };
        choices: Choice[];
        token: string | null;
      }
    | {
        kind: 'classification';
        reasons?: (string | null)[];
        suggestions: (string | null)[];
      }
  );
const record = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const count = (v: unknown) =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
export function isResult(v: unknown): v is AssistantResult {
  if (!record(v) || !isAssistantPage(v)) return false;
  const label = (x: unknown) =>
    typeof x === 'string' && !!x.trim() && x.length <= 120;
  if (v.recommendation !== undefined) {
    const r = v.recommendation;
    if (
      (v.kind !== 'suggest_preset' && v.kind !== 'search_links') ||
      v.nextCursor !== null ||
      v.items.length > 8 ||
      !record(r) ||
      !label(r.purpose) ||
      !Array.isArray(r.reasons) ||
      r.reasons.length !== v.items.length ||
      !r.reasons.every(label) ||
      new Set(v.items.map((item) => item.id)).size !== v.items.length
    )
      return false;
  }
  if (v.kind === 'classification')
    return (
      Array.isArray(v.suggestions) &&
      v.suggestions.length <= 5 &&
      (v.reasons === undefined ||
        (Array.isArray(v.reasons) &&
          v.reasons.length === v.suggestions.length &&
          v.reasons.every((r: unknown) => r === null || label(r)))) &&
      v.suggestions.every((id: unknown) => id === null || isUuid(id))
    );
  if (typeof v.note !== 'string') return false;
  switch (v.kind) {
    case 'search_links':
    case 'unsupported':
      return true;
    case 'suggest_preset':
      return typeof v.name === 'string' && v.items.length <= 8;
    case 'usage_summary':
      return (
        record(v.usage) &&
        count(v.usage.recent7DayUsedLinkCount) &&
        count(v.usage.recent7DayOpenCount) &&
        Array.isArray(v.counts) &&
        v.counts.length === v.items.length &&
        v.counts.every(count)
      );
    case 'review_links':
      return (
        v.items.length <= 5 &&
        record(v.summary) &&
        count(v.summary.totalLinks) &&
        count(v.summary.uncategorizedCount) &&
        count(v.summary.metadataFailedCount) &&
        (v.token === null ||
          (typeof v.token === 'string' && /^[\w-]+\.[\w-]+$/.test(v.token))) &&
        Array.isArray(v.choices) &&
        v.choices.every(
          (c: unknown) =>
            record(c) && isUuid(c.id) && typeof c.name === 'string',
        )
      );
    default:
      return false;
  }
}
