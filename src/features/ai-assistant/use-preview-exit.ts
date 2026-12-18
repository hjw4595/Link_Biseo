import { useEffect } from 'react';
import { useNavigationGuard } from '@/components/common/navigation-guard';
export function usePreviewExit(
  active: boolean,
  saving: boolean,
  calls: number | null,
) {
  const guard = useNavigationGuard();
  useEffect(() => {
    if (!active) return;
    const allow = () =>
      !saving &&
      window.confirm(
        '진행 중인 작업을 버리고 이동할까요? 저장하지 않은 변경은 사라져요. ' +
          (calls === 0
            ? 'AI 차감은 없어요.'
            : calls === null
              ? '이미 시작된 AI 호출은 차감될 수 있어요.'
              : '이미 사용한 AI ' + calls + '회는 반환되지 않아요.'),
      );
    const unregister = guard.register(allow);
    const unload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    const nav =
      'navigation' in window && window.navigation instanceof EventTarget
        ? window.navigation
        : null;
    const traverse = (e: Event) => {
      if (
        'navigationType' in e &&
        e.navigationType === 'traverse' &&
        e.cancelable &&
        !allow()
      )
        e.preventDefault();
    };
    let restoring = false;
    const pop = (e: PopStateEvent) => {
      if (nav) return;
      if (restoring) {
        restoring = false;
        return;
      }
      if (!allow()) {
        e.stopImmediatePropagation();
        restoring = true;
        window.history.go(1);
      }
    };
    nav?.addEventListener('navigate', traverse);
    window.addEventListener('beforeunload', unload);
    window.addEventListener('popstate', pop, true);
    return () => {
      unregister();
      nav?.removeEventListener('navigate', traverse);
      window.removeEventListener('beforeunload', unload);
      window.removeEventListener('popstate', pop, true);
    };
  }, [guard, active, saving, calls]);
}
