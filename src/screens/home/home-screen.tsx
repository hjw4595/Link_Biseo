'use client';
import { useRef, useState } from 'react';
import { HomeOrganization } from '@/screens/home/organization/home-organization';
import { LinkDetailSheet } from '@/features/links/components/link-detail';
import { LinkRegistrationLink } from '@/features/links/components/link-registration';
import { AssistantSearch } from '@/features/ai-assistant/assistant-search';
import { Plus, Sparkles, ChevronRight } from 'lucide-react';
import { TopBar } from '@/components/common/top-bar';
import { Button } from '@/components/ui/button';
import { FavoriteLinksSection } from '@/screens/home/favorites/favorite-links-section';
import { useDesktopHome } from '@/features/quick-launch/use-desktop-home';
import { usePresets } from '@/features/quick-launch/query/queries';
import { QuickLaunch } from '@/features/quick-launch/quick-launch';

export function HomeScreen() {
  const [chat, setChat] = useState(false);
  const [detail, setDetail] = useState<string | null>(null);
  const detailTrigger = useRef<HTMLButtonElement | null>(null);
  const detailSection = useRef<HTMLElement | null>(null);
  function showDetail(id: string, opener: HTMLButtonElement) {
    detailTrigger.current = opener;
    detailSection.current = opener.closest<HTMLElement>('section');
    setDetail(id);
  }
  return (
    <>
      <TopBar
        title="홈"
        action={
          <Button asChild variant="ghost" size="icon">
            <LinkRegistrationLink href="/links/new" aria-label="링크 추가">
              <Plus className="size-5" aria-hidden="true" />
            </LinkRegistrationLink>
          </Button>
        }
      />
      <div className="screen-content">
        <h1 id="home-title" tabIndex={-1} className="sr-only">
          링크비서 홈
        </h1>
        {chat ? (
          <AssistantSearch
            closeLabel="홈으로"
            onClose={() => {
              setChat(false);
              requestAnimationFrame(() =>
                document.getElementById('home-chat')?.focus(),
              );
            }}
          />
        ) : (
          <>
            <button
              id="home-chat"
              type="button"
              onClick={() => setChat(true)}
              className="flex w-full items-center gap-3 rounded-xl border border-accent/25 bg-accent-subtle/60 p-4 text-left transition-colors hover:bg-accent-subtle"
            >
              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground">
                <Sparkles className="size-5" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">AI 비서와 대화하기</span>
                <span className="mt-0.5 block text-meta text-muted-foreground">
                  내 링크 검색 · 정리 · 빠른 실행 만들기
                </span>
              </span>
              <ChevronRight aria-hidden className="size-4 text-accent" />
            </button>
            <QuickLaunch />
            <MobilePresets />
            <FavoriteLinksSection onDetail={showDetail} />
            <HomeOrganization onDetail={showDetail} />
          </>
        )}
      </div>
      {detail && (
        <LinkDetailSheet
          id={detail}
          onClose={() => setDetail(null)}
          returnFocus={() => {
            if (
              detailTrigger.current?.isConnected &&
              detailTrigger.current.getClientRects().length
            )
              return detailTrigger.current;
            // Keep focus in the originating section, including the empty favorites list.
            const section = detailSection.current;
            if (section?.isConnected)
              return (
                section.querySelector<HTMLElement>('[data-link-detail]') ??
                section.querySelector<HTMLElement>('[tabindex="-1"]') ??
                section.querySelector<HTMLElement>('h2 button') ??
                document.getElementById('home-title')
              );
            return document.getElementById('home-title');
          }}
        />
      )}
    </>
  );
}

function MobilePresets() {
  const desktop = useDesktopHome();
  const [open, setOpen] = useState(false);
  const list = usePresets(!desktop && open);
  if (desktop) return null;
  return (
    <div className="rounded-xl border px-4 lg:hidden">
      <button
        className="min-h-12 w-full text-left text-sm font-semibold"
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        저장한 빠른 실행 {open ? '접기' : '보기'}
      </button>
      {open && (
        <div className="pb-3 text-sm">
          <p className="text-meta text-muted-foreground">
            묶음 실행과 편집은 PC 홈에서 할 수 있어요.
          </p>
          {list.isError ? (
            <button className="min-h-11" onClick={() => void list.refetch()}>
              목록 다시 불러오기
            </button>
          ) : list.isPending ? (
            '불러오는 중…'
          ) : list.data.items.length ? (
            <ul className="divide-y">
              {list.data.items
                .toSorted((a, b) => a.sortOrder - b.sortOrder)
                .map((item) => (
                  <li className="flex justify-between gap-2 py-3" key={item.id}>
                    <span className="break-all">{item.name}</span>
                    <span className="shrink-0">링크 {item.linkCount}개</span>
                  </li>
                ))}
            </ul>
          ) : (
            '저장된 묶음이 없어요.'
          )}
        </div>
      )}
    </div>
  );
}
