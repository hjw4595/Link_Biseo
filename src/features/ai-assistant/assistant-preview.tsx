'use client';
import { createPortal } from 'react-dom';
import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/features/auth/auth-provider';
import { useRequestScope } from '@/lib/query/provider';
import { usePresetMutation } from '@/features/quick-launch/query/queries';
import { presetQueryKeys } from '@/features/quick-launch/query/keys';
import { categoryQueryKeys } from '@/features/categories/query/keys';
import { linkQueryKeys } from '@/features/links/query/keys';
import {
  markLinkSummariesStale,
  refreshLinkLists,
} from '@/features/links/query/cache';
import type { AssistantResult } from '@/contracts/ai-assistant';
import { applyCategories } from '@/lib/api/ai-assistant';

type Draft = Extract<
  AssistantResult,
  { kind: 'review_links' | 'suggest_preset' }
>;
export function AssistantPreview({
  more,
  footer,
  draft,
  blocked,
  busy,
  lock,
  classify,
  cancel,
  saved,
}: {
  more?: () => void;
  footer: HTMLDivElement | null;
  draft: Draft;
  blocked: boolean;
  busy: boolean;
  lock: (locked: boolean) => void;
  classify: (
    token: string,
  ) => Promise<
    Extract<AssistantResult, { kind: 'classification' }> | undefined
  >;
  cancel: () => void;
  saved: (notice: string) => void;
}) {
  const { user } = useAuth(),
    scope = useRequestScope(),
    cache = useQueryClient(),
    preset = usePresetMutation();
  const review = draft.kind === 'review_links' ? draft : null;
  const [name, setName] = useState(
    draft.kind === 'suggest_preset' ? draft.name : '',
  );
  const [targets, setTargets] = useState<string[]>(draft.items.map(() => ''));
  const [checked, setChecked] = useState<boolean[]>(
    draft.items.map(() => !review),
  );
  const [error, setError] = useState('');
  const [reasons, setReasons] = useState<(string | null)[]>([]);
  const [recommended, setRecommended] = useState(false);
  const sending = useRef(false);
  const selected = draft.items.filter((_, i) => checked[i]);
  const changes = draft.items.flatMap((item, i) =>
    checked[i] && targets[i] ? [{ id: item.id, categoryId: targets[i]! }] : [],
  );
  const invalid = review
    ? !review.token || changes.length !== selected.length
    : !name.trim() || Array.from(name.trim()).length > 100;
  async function recommend() {
    if (!review?.token || busy) return;
    const answer = await classify(review.token);
    if (!answer) return;
    const values = answer.suggestions;
    if (
      values.length !== draft.items.length ||
      values.some((v) => v && !review.choices.some((c) => c.id === v))
    ) {
      setError('추천 결과를 확인할 수 없어요.');
      return;
    }
    setTargets(values.map((v) => v ?? ''));
    setChecked(values.map(() => false));
    setReasons(answer.reasons ?? []);
    setRecommended(true);
    setError('');
  }
  async function save() {
    if (busy || sending.current || !selected.length || invalid) return;
    sending.current = true;
    lock(true);
    setError('');
    try {
      if (review?.token) {
        const ok = await applyCategories(
          user.id,
          review.token,
          changes,
          scope(),
        );
        if (!ok) {
          setError(
            '목록이 변경되거나 만료됐어요. 적용하지 않았습니다. 정리를 다시 요청해 주세요.',
          );
          return;
        }
        saved(changes.length + '개 링크의 카테고리를 변경했어요.');
      } else if (!review) {
        await preset.mutateAsync({
          type: 'save',
          input: { name: name.trim(), linkIds: selected.map((l) => l.id) },
        });
        saved('빠른 실행에 저장했어요.');
      }
    } catch {
      setError(
        '저장 결과를 확인하지 못했어요. 다시 시도하기 전에 목록을 확인해 주세요.',
      );
    } finally {
      if (review && !scope().aborted) {
        markLinkSummariesStale(cache, user.id);
        void refreshLinkLists(cache, user.id);
        for (const key of [
          presetQueryKeys.presets(user.id),
          categoryQueryKeys.categorySummary(user.id),
          ...selected.map((i) => linkQueryKeys.detail(user.id, i.id)),
        ])
          void cache.invalidateQueries({ queryKey: key });
      }
      sending.current = false;
      lock(false);
    }
  }
  return (
    <div className="space-y-3 rounded-xl border p-3">
      <h3 className="font-semibold">
        {review ? '카테고리 변경 미리보기' : '빠른 실행 미리보기'}
      </h3>
      <p className="text-sm text-muted-foreground">
        {review
          ? '변경할 카테고리를 고른 뒤 체크한 링크만 적용합니다.'
          : '선택한 링크 ' +
            selected.length +
            '개를 새 빠른 실행으로 만들어요. 이름과 포함할 링크를 확인하세요.'}
      </p>
      {review ? (
        <div className="space-y-2 text-sm">
          <details>
            <summary className="cursor-pointer text-meta text-muted-foreground">
              정리 기준과 정보 사용 안내
            </summary>
            <p>
              전체 {review.summary.totalLinks}개 · 미분류{' '}
              {review.summary.uncategorizedCount}개 · 정보 수집 실패{' '}
              {review.summary.metadataFailedCount}개
            </p>
            <p className="text-meta text-muted-foreground">
              같은 도메인의 분류 기록을 먼저 활용해요. 판단이 어려운 링크의
              제목·도메인과 카테고리명만 AI에 보내요. 미리보기는 15분간
              유효해요.
            </p>
          </details>
          {review.token ? (
            <>
              {!recommended ? (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={busy || blocked || targets.some(Boolean)}
                  onClick={() => void recommend()}
                >
                  AI 분류 추천 · 최대 1회
                </Button>
              ) : (
                <p role="status">
                  추천을 확인하고 적용할 항목을 체크하세요. 추천이 없는 항목은
                  직접 선택할 수 있어요.
                </p>
              )}
            </>
          ) : (
            <p>
              {draft.items.length
                ? '먼저 카테고리를 만들어 주세요.'
                : '정리할 링크가 없어요.'}
            </p>
          )}
        </div>
      ) : (
        <Input
          aria-label="빠른 실행 이름"
          value={name}
          maxLength={100}
          disabled={busy}
          onChange={(e) => setName(e.target.value)}
        />
      )}
      <ul className="divide-y">
        {draft.items.map((item, i) => (
          <li key={item.id} className="flex flex-wrap items-center gap-3 py-3">
            <label className="flex min-w-0 flex-1 basis-40 items-center gap-3 text-sm">
              <input
                type="checkbox"
                className="size-4 shrink-0 accent-current"
                disabled={busy || (!!review && !targets[i])}
                checked={checked[i]}
                onChange={(e) =>
                  setChecked(
                    checked.map((v, j) => (i === j ? e.target.checked : v)),
                  )
                }
              />
              <span className="min-w-0">
                <span className="block truncate font-medium">{item.title}</span>
                <span className="block truncate text-meta text-muted-foreground">
                  {item.domain}
                  {review
                    ? ' · ' +
                      (item.categoryId
                        ? (review.choices.find((c) => c.id === item.categoryId)
                            ?.name ?? '기존 분류')
                        : '미분류')
                    : ''}
                </span>
                {(draft.recommendation?.reasons[i] || reasons[i]) && (
                  <span className="mt-1 block break-words text-meta text-accent">
                    {draft.recommendation?.reasons[i] ?? reasons[i]}
                  </span>
                )}
              </span>
            </label>
            {review && (
              <select
                aria-label={item.title + ' 변경 카테고리'}
                className="min-h-11 w-full max-w-full rounded-md border bg-background px-2 text-sm sm:w-44"
                disabled={busy}
                value={targets[i]}
                onChange={(e) => {
                  const value = e.target.value;
                  setReasons(
                    reasons.map((reason, j) => (i === j ? null : reason)),
                  );
                  setTargets(targets.map((v, j) => (i === j ? value : v)));
                  setChecked(checked.map((v, j) => (i === j ? !!value : v)));
                }}
              >
                <option value="">변경 안 함</option>
                {review.choices
                  .filter((c) => c.id !== item.categoryId)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </select>
            )}
          </li>
        ))}
      </ul>
      {selected.length > 0 && (
        <div className="space-y-1 rounded-lg bg-surface p-3 text-sm">
          <p className="break-words font-medium">
            {review
              ? '변경 예정 ' + changes.length + '개'
              : '새 빠른 실행 · ' + (name.trim() || '이름을 입력하세요')}
          </p>
          {selected.map((item) => {
            const to = changes.find((c) => c.id === item.id)?.categoryId;
            return (
              <p key={item.id} className="break-words">
                {item.title}
                {review && (
                  <span className="block text-meta text-muted-foreground">
                    {item.categoryId
                      ? (review.choices.find((c) => c.id === item.categoryId)
                          ?.name ?? '기존 분류')
                      : '미분류'}{' '}
                    → {review.choices.find((c) => c.id === to)?.name}
                  </span>
                )}
              </p>
            );
          })}
        </div>
      )}
      {footer &&
        createPortal(
          <div className="space-y-1">
            {!review && (
              <p className="text-meta lg:hidden">
                저장한 묶음은 PC 홈에서 실행할 수 있어요.
              </p>
            )}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <div className="flex flex-wrap items-center justify-end gap-1">
              {review && more && (
                <Button
                  type="button"
                  size="sm"
                  className="mr-auto px-2"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => {
                    if (
                      !(
                        targets.some(Boolean) ||
                        selected.length ||
                        recommended
                      ) ||
                      window.confirm(
                        '현재 묶음의 변경을 적용하지 않고 넘어갈까요? 이미 사용한 AI 횟수는 반환되지 않아요.',
                      )
                    )
                      more();
                  }}
                >
                  건너뛰기 · 무료
                </Button>
              )}
              {!review && (
                <span className="mr-auto text-meta">
                  {selected.length}개 선택
                </span>
              )}
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={cancel}
              >
                취소
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={busy || invalid || !selected.length}
                onClick={() => void save()}
              >
                {review ? selected.length + '개 변경 적용' : '빠른 실행에 저장'}
              </Button>
            </div>
          </div>,
          footer,
        )}
    </div>
  );
}
