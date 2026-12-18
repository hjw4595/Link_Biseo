'use client';
import { useEffect, useRef, useState } from 'react';
import { Check, LoaderCircle, Sparkles } from 'lucide-react';
import { useAuth } from '@/features/auth/auth-provider';
import { useRequestScope } from '@/lib/query/provider';
import { createClient } from '@/lib/supabase/client';
import type { LinkResponse } from '@/contracts/links';
import { AddLinkForm } from '@/features/links/components/add-link-form';
import { createLinkUrl } from '@/features/links/create-url';
import { LinkFavicon } from '@/features/links/components/link-favicon';
import { LinkRegistrationLink } from '@/features/links/components/link-registration';
import { Button } from '@/components/ui/button';
import { RequestError } from '@/components/common/request-error';
import { ContentSkeleton } from '@/components/common/content-skeleton';
import {
  requestToolRecommendations,
  sendRecommendationFeedback,
} from '@/lib/api/tool-recommendations';
import type {
  RecommendationFeedback,
  RecommendationProgress,
  ToolRecommendation,
  ToolRecommendationsResponse,
} from '@/contracts/tool-recommendations';
import { useRecommendationContext } from '@/features/recommendations/query/queries';
import { recommendationError } from '@/features/recommendations/errors';

const roleNames: Record<string, string> = {
  design: '디자인',
  icons: '아이콘',
  fonts: '폰트',
  accessibility: '접근성',
  components: '컴포넌트',
  testing: '테스트',
  documentation: '문서',
  api: 'API',
  monitoring: '오류 모니터링',
  diagramming: '다이어그램',
  automation: '자동화',
  research: '자료 관리',
};
function progressLabel(progress: RecommendationProgress): string {
  const topics = progress.roles
    .map((role) => roleNames[role])
    .filter(Boolean)
    .join('·');
  switch (progress.stage) {
    case 'context':
      return '추천 기준과 검색 범위 확인';
    case 'search':
      return `${topics ? `${topics} 관련` : '함께 활용할'} 링크 검색`;
    case 'select':
      return `${topics ? `${topics} 관련` : '검색된'} 후보에서 추천 링크 선택`;
    case 'validate':
      return `${topics ? `${topics} 관련` : '추천'} 링크 주소 확인`;
  }
}

export function ToolDiscovery({
  onBusy,
  onResults,
}: {
  onBusy: (busy: boolean) => void;
  onResults: (titles: string[]) => void;
}) {
  const { user } = useAuth();
  const scope = useRequestScope();
  const mounted = useRef(true);
  const pending = useRef(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState<RecommendationProgress[]>([]);
  const [result, setResult] = useState<ToolRecommendationsResponse | null>(
    null,
  );
  const [hidden, setHidden] = useState<string[]>([]);
  const [saved, setSaved] = useState<string[]>([]);
  const [retainResults, setRetainResults] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [registration, setRegistration] = useState<ToolRecommendation | null>(
    null,
  );
  const registrationTrigger = useRef<HTMLButtonElement | null>(null);
  const context = useRecommendationContext(busy === null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    onBusy(busy !== null);
  }, [busy, onBusy]);
  const source = context.data?.source;
  const matching =
    result && source && result.contextKey === context.data?.contextKey;
  const pendingFeedback = saved.some((id) => !hidden.includes(id));
  const visibleItems =
    result?.items.filter(
      (item) =>
        !hidden.includes(item.id) &&
        (matching || retainResults || saved.includes(item.id)),
    ) ?? [];
  const showResults =
    result &&
    (matching || pendingFeedback || retainResults) &&
    (visibleItems.length > 0 || result.items.length === 0);

  async function run() {
    if (
      !source ||
      pending.current ||
      !context.data?.enabled ||
      !context.data.contextKey ||
      pendingFeedback
    )
      return;
    const signal = scope();
    pending.current = true;
    setBusy('generate');
    setProgress([]);
    setError(null);
    setMessage('');
    try {
      const response = await requestToolRecommendations(
        createClient(),
        user.id,
        source.id,
        context.data.contextKey,
        signal,
        (event) => {
          if (!signal.aborted && mounted.current)
            setProgress((previous) => [...previous, event].slice(-4));
        },
      );
      if (!signal.aborted && mounted.current) {
        setResult(response);
        onResults(response.items.map((item) => item.title));
        setHidden([]);
        setSaved([]);
        setRetainResults(false);
        if (response.items.length > 0)
          setMessage(`추천 링크 ${response.items.length}개를 찾았어요.`);
      }
    } catch (reason: unknown) {
      if (!signal.aborted && mounted.current)
        setError(recommendationError(reason));
    } finally {
      pending.current = false;
      if (!signal.aborted && mounted.current) setBusy(null);
    }
  }
  async function feedback(
    item: ToolRecommendation,
    action: RecommendationFeedback,
    registrationSaved = false,
  ) {
    if (pending.current && !registrationSaved) return;
    const linkSaved = registrationSaved || saved.includes(item.id);
    if (action === 'accepted' && !linkSaved) return;
    const signal = scope();
    pending.current = true;
    setBusy(item.id);
    setError(null);
    setMessage('');
    try {
      if (signal.aborted) return;
      await sendRecommendationFeedback(
        createClient(),
        user.id,
        item.id,
        action,
        signal,
      );
      if (!signal.aborted && mounted.current) {
        setHidden((items) => [...items, item.id]);
        if (action === 'accepted') setRetainResults(true);
        setMessage(
          action === 'accepted'
            ? '내 링크에 저장했어요.'
            : '추천에 반영했어요.',
        );
      }
    } catch (reason: unknown) {
      if (!signal.aborted && mounted.current)
        setError(
          linkSaved
            ? '링크는 저장됐지만 추천 기록을 반영하지 못했어요. 저장한 추천 기록을 다시 반영해 주세요.'
            : recommendationError(reason),
        );
    } finally {
      pending.current = false;
      if (!signal.aborted && mounted.current) setBusy(null);
    }
  }
  function closeRegistration() {
    setRegistration(null);
    pending.current = false;
    setBusy(null);
  }
  function registered(item: ToolRecommendation, link: LinkResponse) {
    setRegistration(null);
    setRetainResults(true);
    if (createLinkUrl(link.url)?.href !== createLinkUrl(item.url)?.href) {
      pending.current = false;
      setBusy(null);
      setMessage('변경한 링크를 저장했어요. 원래 추천은 목록에 유지했어요.');
      return;
    }
    setSaved((items) => [...items, item.id]);
    void feedback(item, 'accepted', true);
  }
  return (
    <section
      aria-labelledby="tool-discovery-title"
      className="min-w-0 space-y-3 rounded-xl border bg-background p-3"
    >
      <div className="flex items-center justify-between gap-3">
        <h2
          id="tool-discovery-title"
          className="flex min-w-0 items-center gap-2 text-base font-semibold"
        >
          <Sparkles
            className="size-4 shrink-0 text-accent"
            aria-hidden="true"
          />
          <span>함께 쓰면 좋은 사이트</span>
        </h2>
        {source && context.data?.enabled && (
          <Button
            size="sm"
            type="button"
            onClick={() => {
              void run();
            }}
            disabled={busy !== null || context.isFetching || pendingFeedback}
            loading={busy === 'generate'}
          >
            추천받기
          </Button>
        )}
      </div>
      <p className="text-meta text-muted-foreground">
        아직 저장하지 않은 사이트를 최대 3개까지 찾아드려요.{' '}
        {context.data?.catalogOnly && '기본 기능 · AI 차감 없음'}
      </p>
      {context.isPending ? (
        <ContentSkeleton text="추천 기준을 확인하고 있어요." variant="value" />
      ) : context.isError && !context.data ? (
        <RequestError
          text="추천 기준을 확인하지 못했어요."
          retry={() => {
            void context.refetch();
          }}
        />
      ) : !source ? (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">
            링크를 먼저 저장하면 함께 쓰기 좋은 링크를 추천해 드려요.
          </p>
          <Button asChild size="sm">
            <LinkRegistrationLink href="/links/new">
              추천 기준 링크 등록
            </LinkRegistrationLink>
          </Button>
        </div>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            최근 저장한{' '}
            <span className="font-medium text-foreground [overflow-wrap:anywhere]">
              {source.title}
            </span>{' '}
            기준
          </p>
          {!context.data?.enabled && (
            <p className="text-sm text-muted-foreground">
              링크 추천을 준비 중이에요.
            </p>
          )}
          {context.isError && (
            <RequestError
              text="추천 기준을 갱신하지 못했어요."
              retry={() => {
                void context.refetch();
              }}
            />
          )}
        </>
      )}
      {busy === 'generate' && (
        <div
          role="status"
          aria-atomic="true"
          className="space-y-3 rounded-lg bg-surface p-4 text-sm"
        >
          <p className="font-medium [overflow-wrap:anywhere]">
            {source?.title} 기준으로 추천 링크를 찾고 있어요.
          </p>
          <ol
            aria-label="추천 진행 과정"
            className="space-y-2 text-muted-foreground"
          >
            {progress.length === 0 && (
              <li className="flex items-start gap-2">
                <LoaderCircle
                  className="mt-0.5 size-4 shrink-0 animate-spin motion-reduce:animate-none"
                  aria-hidden="true"
                />
                추천 기준 확인 중
              </li>
            )}
            {progress.map((step, index) => {
              const complete =
                step.stage === 'context' || index < progress.length - 1;
              return (
                <li
                  key={`${step.stage}-${index}`}
                  className="flex items-start gap-2 [overflow-wrap:anywhere]"
                >
                  {complete ? (
                    <Check
                      className="mt-0.5 size-4 shrink-0 text-accent"
                      aria-hidden="true"
                    />
                  ) : (
                    <LoaderCircle
                      className="mt-0.5 size-4 shrink-0 animate-spin motion-reduce:animate-none"
                      aria-hidden="true"
                    />
                  )}
                  <span>
                    {progressLabel(step)} {complete ? '완료' : '중'}
                  </span>
                </li>
              );
            })}
          </ol>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="text-sm text-muted-foreground">
          {message}
        </p>
      )}
      {busy !== 'generate' && showResults && result && (
        <div className="space-y-4">
          {!matching && (
            <p className="text-meta text-muted-foreground">
              이전 추천 · {result.source.title} 기준
            </p>
          )}
          <ul
            className="min-w-0 divide-y divide-border"
            aria-label="추천 링크 목록"
          >
            {visibleItems.map((item) => (
              <li key={item.id} className="min-w-0 space-y-2 px-1 py-3">
                <a
                  href={item.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex min-h-11 min-w-0 items-center gap-2 rounded-sm hover:bg-surface sm:gap-3"
                >
                  <LinkFavicon src={null} />
                  <span className="min-w-0 flex-1">
                    <span
                      className="block truncate text-list font-medium"
                      title={item.title}
                    >
                      {item.title}
                      <span className="sr-only"> (새 탭)</span>
                    </span>
                    <span
                      className="mt-1 block truncate text-meta text-muted-foreground"
                      aria-hidden="true"
                    >
                      {new URL(item.url).hostname} ·{' '}
                      {roleNames[item.role] ?? '보완 도구'}
                    </span>
                  </span>
                </a>
                <p className="pl-10 text-sm text-muted-foreground [overflow-wrap:anywhere] sm:pl-11">
                  {item.reason}
                </p>
                <div className="flex flex-wrap gap-1 pl-10 sm:pl-11">
                  <Button
                    size="sm"
                    type="button"
                    disabled={busy !== null}
                    loading={busy === item.id}
                    onClick={(event) => {
                      if (saved.includes(item.id)) {
                        void feedback(item, 'accepted');
                      } else if (!pending.current) {
                        registrationTrigger.current = event.currentTarget;
                        pending.current = true;
                        setBusy('register');
                        setError(null);
                        setMessage('');
                        setRegistration(item);
                      }
                    }}
                  >
                    {saved.includes(item.id)
                      ? '저장한 추천 기록 반영'
                      : '내 링크에 추가'}
                  </Button>
                  <Button
                    size="sm"
                    type="button"
                    variant="ghost"
                    disabled={busy !== null || saved.includes(item.id)}
                    onClick={() => {
                      void feedback(item, 'rejected');
                    }}
                  >
                    관심 없음
                  </Button>
                  <Button
                    size="sm"
                    type="button"
                    variant="ghost"
                    disabled={busy !== null || saved.includes(item.id)}
                    onClick={() => {
                      void feedback(item, 'ignored');
                    }}
                  >
                    나중에
                  </Button>
                </div>
              </li>
            ))}
          </ul>
          {result.items.length === 0 && (
            <p className="text-sm text-muted-foreground">
              지금은 추천할 링크가 없어요.
            </p>
          )}
        </div>
      )}
      {registration && (
        <AddLinkForm
          key={registration.id}
          initialUrl={registration.url}
          initialTitle={registration.title}
          initialCategoryId={result?.source.categoryId ?? ''}
          recommendationReason={registration.reason}
          returnFocus={registrationTrigger}
          onClose={closeRegistration}
          onRegistered={(_destination, link) => registered(registration, link)}
        />
      )}
    </section>
  );
}
