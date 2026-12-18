'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowUpRight, ArrowUp, Sparkles } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/features/auth/auth-provider';
import { useRequestScope } from '@/lib/query/provider';
import { ExternalLink } from '@/features/links/components/external-link';
import { LinkOpenFeedback } from '@/features/links/components/link-open-feedback';
import { LinkFavicon } from '@/features/links/components/link-favicon';
import { useLinkOpen } from '@/features/links/use-link-open';
import { followUp, type Context } from './conversation';
import { unsupportedGuide } from './unsupported-guide';
import { localPlan, normalizeCommand } from './local-plan';
import { usePreviewExit } from './use-preview-exit';
import { ToolDiscovery } from './tool-discovery';
import { AssistantPreview } from './assistant-preview';
import type { AssistantResult } from '@/contracts/ai-assistant';
import type { DailyUsage } from '@/contracts/ai-assistant';
import { assistantSearch } from '@/lib/api/ai-assistant';
import { ApiRequestError } from '@/lib/api/client';

const shortcuts = [
  ['최근 사용', '최근 사용한 링크 보여줘'],
  ['즐겨찾기', '즐겨찾기 보여줘'],
  ['미사용 정리', '7일 동안 안 쓴 링크 정리해줘'],
  ['사용 통계', '최근 일주일 사용 통계 알려줘'],
  ['빠른 실행', '자주 쓰는 링크 5개로 빠른 실행 만들어줘'],
] as const;

const discoveryPrompt = '함께 쓰면 좋은 사이트 추천해줘';
function wantsDiscovery(text: string) {
  return /^(?:(?:최근|마지막으로|방금)(?:에)?(?:저장|등록|추가)한(?:링크|사이트)(?:와|과|랑|하고|에|기준으로)?)?(?:(?:함께|같이)(?:쓰면좋은|쓰기좋은|사용하면좋은|쓸만한|쓸)|새로운|새|외부|아직저장하지않은|저장하지않은)(?:사이트|링크|도구)(?:를|을)?(?:추천받기|추천해줘|추천|알려줘|찾아줘|보여줘)?$/.test(
    normalizeCommand(text)
      .replace(/\s+/g, '')
      .replace(/[.!?]+$/, ''),
  );
}
const examples = [
  '최근 7일 동안 저장한 React 링크 찾아줘',
  '7일 동안 사용하지 않은 링크 정리해 줘',
  '프론트엔드 개발용 빠른 실행 만들어줘',
  '포트폴리오 제작에 쓸 사이트 추천해줘',
];
type Turn = {
  question: string;
  answer: string;
  titles: string[];
  calls: number | null;
};
function Question({ text }: { text: string }) {
  return (
    <p className="ml-auto w-fit max-w-[88%] whitespace-pre-wrap break-words rounded-2xl rounded-tr-sm bg-primary px-4 py-2.5 text-sm text-primary-foreground">
      {text}
    </p>
  );
}
function Signature() {
  return (
    <div className="flex items-center gap-2 text-sm font-semibold">
      <span className="grid size-7 place-items-center rounded-full bg-accent-subtle text-accent">
        <Sparkles aria-hidden className="size-4" />
      </span>
      링크비서
    </div>
  );
}
export function AssistantSearch({
  onClose,
  closeLabel = '일반 검색',
}: {
  onClose: () => void;
  closeLabel?: string;
}) {
  const { user } = useAuth();
  const scope = useRequestScope();
  const opening = useLinkOpen();
  const cache = useQueryClient();
  const quotaKey = ['assistant-usage', user.id];
  const [usage, setUsage] = useState(() => {
    const last = cache.getQueryData<DailyUsage>(quotaKey);
    return last && last.reset > Date.now() ? last : undefined;
  });
  const [text, setText] = useState('');
  const [result, setResult] = useState<AssistantResult>();
  const [problem, setProblem] = useState('');
  const [discoveryBusy, setDiscoveryBusy] = useState(false);
  const [discovered, setDiscovered] = useState<string[]>();
  const [operation, setPending] = useState<
    'new' | 'more' | 'save' | 'classify'
  >();
  const pending = discoveryBusy ? 'discovery' : operation;

  const [discard, setDiscard] = useState<'exit' | 'preview' | 'request'>();

  const [contexts, setContexts] = useState<Context[]>([]);
  const [history, setHistory] = useState<Turn[]>([]);
  const [question, setQuestion] = useState('');
  const discovery = wantsDiscovery(question);
  const guide =
    result?.kind === 'unsupported'
      ? unsupportedGuide(question, result.note)
      : undefined;
  const [notice, setNotice] = useState('');
  const thread = useRef<HTMLDivElement>(null);
  const latest = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (thread.current && latest.current)
      thread.current.scrollTop = latest.current.offsetTop;
  }, [history, question, notice, result?.kind]);
  function finish(value: string) {
    setNotice(value);
    setProblem('');
    setResult(undefined);
    setText('');
    requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
  }

  const [batch, setBatch] = useState<string | string[]>();
  const [calls, setCalls] = useState<number | null>(0);
  const preview =
    result?.kind === 'review_links' ||
    (result?.kind === 'suggest_preset' && result.items.length > 0);
  const [footer, setFooter] = useState<HTMLDivElement | null>(null);
  usePreviewExit(
    !!preview || pending === 'new',
    pending === 'save',
    pending === 'new' || pending === 'classify' ? null : calls,
  );
  const composer = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const target = preview ? footer : composer.current;
    if (!target) return;
    if (preview) input.current?.blur();
    const viewport = window.visualViewport;
    const reveal = () => {
      if (!preview && document.activeElement !== input.current) return;
      const bottom = (preview ? target : input.current)?.getBoundingClientRect()
        .bottom;
      const visible = viewport
        ? viewport.offsetTop + viewport.height
        : window.innerHeight;
      const inset = window.matchMedia('(min-width: 1024px)').matches ? 12 : 84;
      const delta = (bottom ?? 0) - visible + inset;
      if (delta > 1) window.scrollBy(0, delta);
    };
    const observer = new ResizeObserver(reveal);
    observer.observe(target);
    viewport?.addEventListener('resize', reveal);
    const frame = requestAnimationFrame(reveal);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      viewport?.removeEventListener('resize', reveal);
    };
  }, [preview, footer, result, question]);
  const active = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
    return () => active.current?.abort();
  }, []);
  useEffect(() => {
    if (!usage) return;
    const timer = setTimeout(
      () => {
        setUsage(undefined);
      },
      Math.max(0, usage.reset - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [usage]);

  const message = text.trim();
  const tooLong = Array.from(message).length > 500;
  const estimate =
    message && !tooLong
      ? followUp(normalizeCommand(message), contexts)
      : undefined;
  const free =
    wantsDiscovery(normalizeCommand(message)) ||
    (estimate && 'data' in estimate) ||
    !!localPlan(estimate && 'message' in estimate ? estimate.message : message);
  const blocked = usage?.remaining === 0;
  function cancel() {
    if (pending !== 'more') setCalls(null);
    active.current?.abort();
    active.current = null;
    if (pending === 'new' || pending === 'classify') {
      cache.removeQueries({ queryKey: quotaKey, exact: true });
      setUsage(undefined);
    }
    setProblem(
      pending === 'more'
        ? '추가 조회를 취소했어요.'
        : '요청을 취소했어요. 이미 전송된 요청은 횟수가 차감될 수 있어요.',
    );
    setPending(undefined);
  }
  async function run(cursor?: string, token?: string, quick?: string) {
    const query = quick ?? message;
    if (
      active.current ||
      pending ||
      (!cursor &&
        !token &&
        (preview || !query || Array.from(query).length > 500)) ||
      (token && blocked)
    )
      return;

    if (!cursor && !token) {
      if (question) {
        const answer =
          (discovery
            ? discovered
              ? '함께 쓰면 좋은 사이트 ' + discovered.length + '개를 찾았어요.'
              : '최근 저장한 링크를 기준으로 사이트 추천을 안내했어요.'
            : '') ||
          notice ||
          guide?.message ||
          (result
            ? result.kind === 'usage_summary'
              ? '링크 ' +
                result.usage.recent7DayUsedLinkCount +
                '개 · 총 ' +
                result.usage.recent7DayOpenCount +
                '회 열기'
              : ('note' in result && result.note) ||
                '검색 결과 ' + result.items.length + '개'
            : problem);
        const titles =
          discovered ?? result?.items.map((item) => item.title) ?? [];
        setHistory((old) => [...old, { question, answer, titles, calls }]);
      }
      setNotice('');
      setBatch(undefined);
      setQuestion(query);
      setDiscovered(undefined);
      if (wantsDiscovery(query)) {
        setResult(undefined);
        setContexts([]);
        setText('');
        setProblem('');
        setCalls(null);
        return;
      }
      setText('');
      setCalls(0);
    }

    const next =
      cursor || token || quick
        ? undefined
        : followUp(normalizeCommand(query), contexts);
    if (next && 'data' in next) {
      setProblem('');
      setResult(next.data);
      if (next.restore) setContexts((old) => old.slice(0, -1));
      else if (next.data.kind !== 'unsupported') {
        const last = contexts.at(-1);
        setContexts((old) => [
          ...old,
          {
            message: last?.message ?? query,
            items: next.data.items,
            name: last?.name,
          },
        ]);
      }
      return;
    }
    const resolved = next?.message ?? query;
    const controller = new AbortController();
    active.current = controller;
    const signal = AbortSignal.any([controller.signal, scope()]);
    setPending(cursor ? 'more' : token ? 'classify' : 'new');
    setProblem('');
    if (!cursor && !token) setResult(undefined);
    try {
      const reply = await assistantSearch(
        user.id,
        cursor
          ? { cursor }
          : token
            ? { token, key: crypto.randomUUID() }
            : {
                message: resolved,
                linkIds:
                  resolved === '링크 정리해줘'
                    ? next?.linkIds?.slice(0, 5)
                    : next?.linkIds,
                key: crypto.randomUUID(),
              },
        signal,
      );
      if (signal.aborted) return;
      if (!cursor)
        setCalls((prev) =>
          reply.calls === null || prev === null ? null : prev + reply.calls,
        );
      if (reply.usage) {
        setUsage(reply.usage);
        cache.setQueryData(quotaKey, reply.usage);
      }
      if (!cursor && !reply.usage && reply.calls !== 0) {
        cache.removeQueries({ queryKey: quotaKey, exact: true });
        setUsage(undefined);
      }
      if (!reply.ok) {
        if (!cursor && !token) setText(query);
        setProblem(reply.error);
        return;
      }
      if (reply.data.kind === 'classification') return reply.data;
      if (reply.data.kind === 'review_links')
        setBatch(
          next?.linkIds && next.linkIds.length > 5
            ? next.linkIds.slice(5)
            : (reply.data.nextCursor ?? undefined),
        );
      const items = [
        ...new Map(
          [...(cursor ? (result?.items ?? []) : []), ...reply.data.items].map(
            (item) => [item.id, item],
          ),
        ).values(),
      ];

      if (cursor)
        setContexts((old) =>
          old.map((entry, i) =>
            i === old.length - 1 ? { ...entry, items } : entry,
          ),
        );
      else if (reply.data.kind !== 'unsupported') {
        const entry = {
          message: resolved,
          items,
          name:
            reply.data.recommendation?.purpose ??
            (reply.data.kind === 'suggest_preset'
              ? reply.data.name
              : undefined),
        };
        setContexts((old) => [...old, entry]);
      }
      setResult({
        ...reply.data,
        ...(cursor && result ? result : {}),
        items,
        nextCursor:
          reply.data.nextCursor === cursor ? null : reply.data.nextCursor,
      });
    } catch (error) {
      if (signal.aborted) return;
      if (!cursor && !token) setText(query);
      if (!cursor) setCalls(null);
      if (!cursor) {
        cache.removeQueries({ queryKey: quotaKey, exact: true });
        setUsage(undefined);
      }
      setProblem(
        error instanceof ApiRequestError &&
          (error.status === 401 ||
            error.status === 403 ||
            error.kind === 'unauthorized')
          ? '로그인 상태를 확인해 주세요.'
          : cursor
            ? '결과를 더 불러오지 못했어요.'
            : '응답을 확인하지 못했어요. 다시 검색하면 추가로 1회가 차감될 수 있어요.',
      );
    } finally {
      if (active.current === controller) {
        active.current = null;
        setDiscard(undefined);
        if (!signal.aborted) setPending(undefined);
      }
    }
  }
  async function moreReview() {
    if (!batch || pending || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    const signal = AbortSignal.any([controller.signal, scope()]);
    setPending('more');
    setProblem('');
    try {
      const key = crypto.randomUUID();
      const reply = await assistantSearch(
        user.id,
        typeof batch === 'string'
          ? { reviewCursor: batch, key }
          : { message: '링크 정리해줘', linkIds: batch.slice(0, 5), key },
        signal,
      );
      if (signal.aborted) return;
      if (!reply.ok || reply.data.kind !== 'review_links') throw Error();
      const data = reply.data;
      setBatch(
        typeof batch === 'string'
          ? (data.nextCursor ?? undefined)
          : batch.length > 5
            ? batch.slice(5)
            : undefined,
      );
      setNotice('');
      setResult(data);
      setContexts((old) => [
        ...old.slice(0, -1),
        { message: question, items: data.items },
      ]);
      if (thread.current && latest.current)
        thread.current.scrollTop = latest.current.offsetTop;
    } catch {
      if (!signal.aborted)
        setProblem(
          '다음 묶음을 불러오지 못했어요. 계속 실패하면 정리를 다시 요청해 주세요.',
        );
    } finally {
      if (active.current === controller) {
        active.current = null;
        setPending(undefined);
      }
    }
  }
  return (
    <section
      aria-label="AI 비서"
      className="flex min-w-0 flex-col overflow-hidden rounded-2xl border bg-background"
    >
      <ConfirmDialog
        open={!!discard}
        onOpenChange={(open) => {
          if (!open) setDiscard(undefined);
        }}
        title={
          discard === 'request'
            ? '진행 중인 요청을 취소할까요?'
            : '미리보기를 취소할까요?'
        }
        description={
          discard === 'request'
            ? '이미 AI 호출이 시작됐다면 결과를 적용하지 않아도 1회가 차감됩니다. 기본 기능은 차감되지 않아요.'
            : '미리보기의 변경 사항은 저장하지 않아요. ' +
              (calls === null
                ? '이미 사용한 AI 횟수는 결과를 적용하지 않아도 반환되지 않아요.'
                : calls === 0
                  ? 'AI를 호출하지 않아 차감된 횟수가 없어요.'
                  : '이미 차감된 AI ' +
                    calls +
                    '회는 적용하지 않아도 반환되지 않아요.')
        }
        cancelLabel="계속 보기"
        confirmLabel={
          discard === 'request' ? '요청 중단' : '적용하지 않고 닫기'
        }
        onConfirm={() => {
          if (discard === 'request') cancel();
          else if (discard === 'exit') onClose();
          else {
            setBatch(undefined);
            finish('변경 사항을 적용하지 않았어요.');
          }
          return true;
        }}
      />

      <header className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2">
        <div>
          <h2 className="text-base font-semibold">AI 비서와 대화하기</h2>
          <div className="text-meta">
            AI ·{' '}
            <span aria-live="polite" className="font-medium text-accent">
              {usage
                ? '오늘 ' + usage.remaining + '회 남음 / ' + usage.limit + '회'
                : '하루 5회 · 호출당 1회'}
            </span>
          </div>
        </div>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => (preview ? setDiscard('exit') : onClose())}
          disabled={!!pending}
        >
          <ArrowLeft aria-hidden />
          {closeLabel}
        </Button>
      </header>
      <div
        ref={thread}
        role="log"
        aria-label="대화 기록"
        className={
          'relative space-y-4 overflow-y-auto px-3 py-3 sm:px-5 ' +
          (preview
            ? 'h-[clamp(120px,calc(100dvh-360px),58dvh)]'
            : 'max-h-[min(45dvh,calc(100dvh-360px))] min-h-32')
        }
      >
        <div className="space-y-3">
          <Signature />
          <div className="w-fit rounded-2xl rounded-tl-sm bg-surface px-4 py-3 text-sm leading-relaxed">
            <p className="font-medium">안녕하세요! 링크비서입니다.</p>
            <p>
              저장한 링크를 찾거나 정리하고, 목적에 맞는 빠른 실행을 만들어
              드릴게요.
            </p>
          </div>
          {!question && (
            <div className="grid gap-2 sm:grid-cols-2">
              <h3 className="col-span-full text-meta font-medium text-muted-foreground">
                이렇게 물어보세요
              </h3>
              {examples.map((example) => (
                <button
                  type="button"
                  key={example}
                  className="flex min-h-11 w-full items-center justify-between gap-3 rounded-xl border px-3 text-left text-sm hover:bg-surface"
                  onClick={() => {
                    setText(example);
                    input.current?.focus();
                  }}
                >
                  {example}
                  <ArrowUpRight
                    aria-hidden
                    className="size-4 shrink-0 text-muted-foreground"
                  />
                </button>
              ))}
            </div>
          )}
        </div>
        {history.map((turn, i) => (
          <div key={i} className="space-y-3">
            <Question text={turn.question} />
            <Signature />
            <div className="rounded-xl bg-surface p-3 text-sm">
              <p>{turn.answer}</p>
              {turn.titles.length > 0 && (
                <details className="mt-2">
                  <summary className="cursor-pointer text-accent">
                    이전 결과 {turn.titles.length}개
                  </summary>
                  <ul className="mt-2 space-y-1">
                    {turn.titles.map((title, j) => (
                      <li key={j} className="break-words">
                        {title}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              {turn.calls !== null && (
                <p className="mt-1 text-meta text-muted-foreground">
                  AI {turn.calls}회 사용
                </p>
              )}
            </div>
          </div>
        ))}
        {question && (
          <div ref={latest} className="min-w-0 space-y-3 pt-2">
            <Question text={question} />
            <Signature />
            {discovery && (
              <ToolDiscovery
                key={history.length}
                onBusy={setDiscoveryBusy}
                onResults={setDiscovered}
              />
            )}
            {notice && (
              <p role="status" className="rounded-xl bg-surface p-3 text-sm">
                {notice}
                {notice === '빠른 실행에 저장했어요.' && (
                  <span className="block lg:hidden">
                    모바일 홈에서 목록을 확인하고 PC 홈에서 실행하세요.
                  </span>
                )}
                {batch && (
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={!!pending}
                    onClick={() => void moreReview()}
                  >
                    다음 묶음 보기 · 무료
                  </Button>
                )}
              </p>
            )}
            {(pending === 'new' || pending === 'classify') && (
              <p
                role="status"
                className="py-6 text-center text-sm text-muted-foreground"
              >
                요청을 처리하고 있어요. 첫 응답은 시간이 조금 걸릴 수 있어요.
              </p>
            )}
            {problem && (
              <p role="alert" className="text-sm text-destructive">
                {problem}
              </p>
            )}

            {result && (
              <div className="space-y-1 rounded-lg bg-surface p-3 text-sm">
                <p role="status" className="font-medium">
                  {calls === 0
                    ? '기본 기능 · AI 차감 없음'
                    : calls === null
                      ? 'AI 사용 횟수 확인 불가'
                      : '이번 작업 · AI ' + calls + '회 사용'}
                </p>
                {calls === 0 && !preview && !guide && (
                  <p className="text-meta text-muted-foreground">
                    {result.kind === 'suggest_preset'
                      ? '목적에 맞게 찾으려면 다음 요청에 “면접 준비에 쓸 React 링크로 빠른 실행 만들어줘”처럼 목적과 검색어를 함께 적어 보세요. AI 해석 시 1회 차감돼요.'
                      : result.kind === 'usage_summary'
                        ? '최근 7일간 링크를 연 기록을 집계했어요.'
                        : '“면접 준비에 쓸 React 링크 찾아줘”처럼 목적과 저장한 링크의 키워드를 함께 적어 보세요. AI 해석 시 1회 차감돼요.'}
                  </p>
                )}
              </div>
            )}
            {guide && (
              <div className="space-y-2 rounded-xl border p-3 text-sm">
                <p role="status" className="break-words leading-relaxed">
                  {guide.message}
                </p>
                {guide.actions.length > 0 && (
                  <>
                    <p className="text-meta font-medium text-accent">
                      아래 기능은 AI 횟수를 쓰지 않아요.
                    </p>
                    <div
                      role="group"
                      aria-label="추천 기본 기능"
                      className="flex flex-wrap gap-2"
                    >
                      {guide.actions.map(({ label, command }) => (
                        <Button
                          type="button"
                          key={command}
                          variant="secondary"
                          size="sm"
                          className="min-h-11 max-w-full whitespace-normal"
                          disabled={!!pending}
                          onClick={() =>
                            void run(undefined, undefined, command)
                          }
                        >
                          {label}
                        </Button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}
            {!guide && result && 'note' in result && (
              <p
                role="status"
                className="break-words text-sm text-muted-foreground"
              >
                {result.note}
              </p>
            )}
            {result?.recommendation && (
              <p className="text-meta text-muted-foreground">
                저장한 링크에서 목적과 관련된 후보를 골랐어요. 즐겨찾기와 사용
                기록을 반영한 추천입니다.
              </p>
            )}
            {result?.kind === 'usage_summary' && (
              <div className="rounded-xl border p-4">
                <p className="text-lg font-semibold">
                  링크 {result.usage.recent7DayUsedLinkCount}개 · 총{' '}
                  {result.usage.recent7DayOpenCount}회 열기
                </p>
                <p className="mt-2 text-meta text-muted-foreground">
                  아래는 누적 사용순으로 최대 5개를 표시해요.
                </p>
              </div>
            )}
            {result &&
              (result.kind === 'review_links' ||
                (result.kind === 'suggest_preset' &&
                  result.items.length > 0)) && (
                <AssistantPreview
                  key={result.items[0]?.id}
                  more={batch ? () => void moreReview() : undefined}
                  footer={footer}
                  draft={result}
                  busy={!!pending}
                  blocked={blocked}
                  lock={(v) => setPending(v ? 'save' : undefined)}
                  classify={(token) => run(undefined, token)}
                  saved={finish}
                  cancel={() => setDiscard('preview')}
                />
              )}
            {result &&
              (result.kind === 'search_links' ||
                result.kind === 'usage_summary' ||
                (result.kind === 'suggest_preset' && !result.items.length)) && (
                <div className="space-y-3">
                  <p role="status" className="text-sm font-medium">
                    {result.items.length
                      ? '검색 결과 ' +
                        result.items.length +
                        '개' +
                        (result.nextCursor ? ' 표시 중' : '')
                      : '조건에 맞는 링크가 없어요.'}
                  </p>
                  <ul
                    aria-label="AI 검색 결과"
                    className="divide-y divide-border"
                  >
                    {result.items.map((item, index) => (
                      <li key={item.id}>
                        <ExternalLink
                          link={item}
                          onActivate={opening.activate}
                          busy={
                            opening.state?.pending &&
                            opening.state.link.id === item.id
                          }
                          className="flex min-h-16 items-center gap-3 rounded-md px-2 py-2 hover:bg-surface"
                        >
                          <LinkFavicon src={item.faviconUrl} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-list font-medium">
                              {item.title}
                            </span>
                            <span className="block truncate text-meta text-muted-foreground">
                              {item.domain}
                              {result.kind === 'usage_summary'
                                ? ' · 7일간 ' +
                                  result.counts[index] +
                                  '회 · 누적 ' +
                                  item.clickCount +
                                  '회'
                                : ''}
                            </span>
                            {result.recommendation && (
                              <span className="mt-1 block break-words text-meta text-accent">
                                {result.recommendation.reasons[index]}
                              </span>
                            )}
                          </span>
                          <ArrowUpRight
                            aria-hidden
                            className="size-4 text-muted-foreground"
                          />
                        </ExternalLink>
                        {opening.state?.link.id === item.id && (
                          <LinkOpenFeedback opening={opening} />
                        )}
                      </li>
                    ))}
                  </ul>
                  {result.nextCursor && (
                    <Button
                      type="button"
                      className="w-full"
                      variant="secondary"
                      loading={pending === 'more'}
                      onClick={() => void run(result.nextCursor ?? undefined)}
                    >
                      더 보기 · 횟수 차감 없음
                    </Button>
                  )}
                </div>
              )}
          </div>
        )}
      </div>
      <div ref={setFooter} className="empty:hidden border-t p-2 sm:px-4" />
      {preview && pending === 'classify' && (
        <Button
          type="button"
          variant="secondary"
          onClick={() => setDiscard('request')}
        >
          요청 취소
        </Button>
      )}
      <div
        ref={composer}
        hidden={!!preview}
        className="space-y-2 border-t p-3 sm:px-5"
      >
        {!preview && !pending && (contexts.length > 0 || discovery) && (
          <div className="flex items-center gap-2 text-meta text-muted-foreground">
            <span className="flex-1">
              {discovery ? (
                '외부 사이트는 저장 후 내 링크에서 사용할 수 있어요.'
              ) : (
                <>
                  직전 목록 {contexts.at(-1)?.items.length}개 기준 · “그중
                  3개만”, “이걸로 빠른 실행 만들어줘”
                </>
              )}
            </span>
            <button
              type="button"
              className="shrink-0 rounded-md px-2 py-2 text-accent hover:bg-surface"
              onClick={() => {
                setContexts([]);
                setHistory([]);
                setBatch(undefined);
                setQuestion('');
                setDiscovered(undefined);
                setText('');
                setProblem('');
                setNotice('');
                setResult(undefined);
                input.current?.focus();
              }}
            >
              새 대화
            </button>
          </div>
        )}
        {blocked && (
          <p className="text-sm">
            AI 횟수를 다 썼어요. 기본 기능은 계속 이용할 수 있어요.
          </p>
        )}
        {!preview && (
          <div
            className="flex flex-wrap items-center gap-1.5"
            aria-label="기본 기능"
          >
            {!discovery && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={!!pending}
                className="min-h-9 px-2 text-xs sm:min-h-11 sm:text-sm"
                onClick={() => void run(undefined, undefined, discoveryPrompt)}
              >
                <Sparkles aria-hidden />
                함께 쓰면 좋은 사이트
              </Button>
            )}
            <span className="text-meta text-muted-foreground">무료</span>
            {shortcuts.map(([label, command]) => (
              <Button
                className="min-h-9 px-2 text-xs sm:min-h-11 sm:text-sm"
                key={label}
                type="button"
                variant="secondary"
                size="sm"
                disabled={!!pending}
                onClick={() => void run(undefined, undefined, command)}
              >
                {label}
              </Button>
            ))}
          </div>
        )}
        {!preview &&
          !wantsDiscovery(message) &&
          /빠른\s*실행|프리셋|추천|골라|모아|참고할 만한|쓸 만한|활용할/.test(
            message,
          ) && (
            <p className="text-meta text-muted-foreground">
              목적별 추천 시 AI에 후보의 제목·도메인을 보내요. 후보가 없으면
              AI를 호출하지 않아요.
            </p>
          )}
        {tooLong && (
          <p role="alert" className="text-sm text-destructive">
            500자 이내로 입력해 주세요.
          </p>
        )}
        {!preview && !pending && message && !tooLong && (
          <p aria-live="polite" className="text-meta font-medium text-accent">
            {free ? '예상 · 차감 없음' : '예상 · AI 최대 1회'}
          </p>
        )}
        <form
          className="flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void run();
          }}
        >
          <Input
            ref={input}
            aria-label="AI 비서 요청"
            aria-describedby="ai-help"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="링크비서에게 요청해 보세요"
            autoComplete="off"
            className="min-w-0 flex-1 rounded-xl bg-background"
            readOnly={!!pending}
          />
          {pending === 'new' ? (
            <Button
              key="cancel"
              type="button"
              variant="secondary"
              onClick={() => setDiscard('request')}
            >
              요청 취소
            </Button>
          ) : (
            <Button
              key="send"
              size="icon"
              className="rounded-full"
              type="submit"
              disabled={!message || tooLong || !!preview || !!pending}
            >
              <ArrowUp aria-hidden className="size-5" />
              <span className="sr-only">요청하기</span>
            </Button>
          )}
        </form>

        <details id="ai-help" className="text-meta text-muted-foreground">
          <summary className="cursor-pointer">
            대화 맥락 · AI 사용 및 기록 안내
          </summary>
          <p className="mt-2">
            창을 닫으면 대화 기록이 사라져요. 이 창에서만 이전 목록과 검색
            조건을 기억해요. 이어서 추천할 때는 선택된 링크 범위만 서버로 보내고
            대화 전체를 전송하지 않아요. 기본 기능은 무료이고 AI 호출은
            취소하거나 적용하지 않아도 1회 차감돼요. 한국 시간 자정에
            초기화돼요.
          </p>
          <p>
            목적별 추천에는 요청과 최대 10개 후보의 짧은 제목·도메인을 AI에
            보내요. 저장은 직접 확인한 뒤에만 진행해요.
          </p>
        </details>
      </div>
    </section>
  );
}
