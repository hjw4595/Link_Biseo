import { isTimestamp, isUuid } from './links';

export type RecommendationFeedback = 'accepted' | 'rejected' | 'ignored';
export interface RecommendationProgress {
  type: 'progress';
  stage: 'context' | 'search' | 'select' | 'validate';
  roles: string[];
}
export type RecommendationStreamEvent =
  | RecommendationProgress
  | { type: 'result'; result: ToolRecommendationsResponse }
  | { type: 'error'; status: number };
export interface RecommendationSource {
  id: string;
  title: string;
  url: string;
  categoryId: string | null;
}
export interface RecommendationContext {
  catalogOnly?: boolean;
  enabled: boolean;
  contextKey: string | null;
  source: RecommendationSource | null;
}
export interface ToolRecommendation {
  id: string;
  siteId: string;
  title: string;
  url: string;
  role: string;
  reason: string;
}
export interface ToolRecommendationsResponse {
  contextKey: string;
  source: RecommendationSource;
  generatedAt: string;
  cached: boolean;
  items: ToolRecommendation[];
}
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= max;
export function isRecommendationStreamEvent(
  value: unknown,
): value is RecommendationStreamEvent {
  if (!record(value)) return false;
  if (value.type === 'result')
    return isToolRecommendationsResponse(value.result);
  if (value.type === 'error')
    return (
      typeof value.status === 'number' &&
      Number.isInteger(value.status) &&
      value.status >= 400 &&
      value.status <= 599
    );
  return (
    value.type === 'progress' &&
    typeof value.stage === 'string' &&
    ['context', 'search', 'select', 'validate'].includes(String(value.stage)) &&
    Array.isArray(value.roles) &&
    value.roles.length <= 12 &&
    value.roles.every((role: unknown) => text(role, 80))
  );
}
function webUrl(value: unknown): value is string {
  if (!text(value, 2048)) return false;
  try {
    const url = new URL(value);
    return (
      ['http:', 'https:'].includes(url.protocol) &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}
export function isRecommendationSource(
  value: unknown,
): value is RecommendationSource {
  return (
    record(value) &&
    isUuid(value.id) &&
    text(value.title, 2000) &&
    webUrl(value.url) &&
    (value.categoryId === null || isUuid(value.categoryId))
  );
}
export function isRecommendationContext(
  value: unknown,
): value is RecommendationContext {
  return (
    record(value) &&
    typeof value.enabled === 'boolean' &&
    (value.catalogOnly === undefined ||
      typeof value.catalogOnly === 'boolean') &&
    (value.source === null
      ? value.contextKey === null
      : isRecommendationSource(value.source) &&
        typeof value.contextKey === 'string' &&
        /^[a-f0-9]{64}$/.test(value.contextKey))
  );
}
export function isToolRecommendationsResponse(
  value: unknown,
): value is ToolRecommendationsResponse {
  if (
    !record(value) ||
    typeof value.contextKey !== 'string' ||
    !/^[a-f0-9]{64}$/.test(value.contextKey) ||
    !isRecommendationSource(value.source) ||
    !isTimestamp(value.generatedAt) ||
    typeof value.cached !== 'boolean' ||
    !Array.isArray(value.items) ||
    value.items.length > 3
  )
    return false;
  const ids = new Set<string>(),
    sites = new Set<string>();
  return value.items.every((item: unknown) => {
    if (
      !record(item) ||
      !isUuid(item.id) ||
      !isUuid(item.siteId) ||
      !text(item.title, 2000) ||
      !webUrl(item.url) ||
      !text(item.role, 80) ||
      !text(item.reason, 500) ||
      ids.has(item.id) ||
      sites.has(item.siteId)
    )
      return false;
    ids.add(item.id);
    sites.add(item.siteId);
    return true;
  });
}
