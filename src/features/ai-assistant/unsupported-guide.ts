import { localPlan } from './local-plan';

type Action = { label: string; command: string };
const favorites = { label: '즐겨찾기 보기', command: '즐겨찾기 보여줘' };
const recent = {
  label: '최근 사용한 링크 보기',
  command: '최근 사용한 링크 보여줘',
};
const cleanup = {
  label: '미사용 링크 정리하기',
  command: '7일 동안 안 쓴 링크 정리해줘',
};

function search(keyword: string): Action {
  return {
    label: keyword + ' 링크 찾기',
    command: '“' + keyword + '” 링크 찾아줘',
  };
}

// The API also uses unsupported for specific validation hints. Preserve those.
const general =
  '저장 링크 검색, 빠른 실행 구성, 정리 또는 최근 7일 사용 통계를 요청해 주세요.';

function suggest(
  question: string,
  note: string,
): { message: string; actions: Action[] } {
  if (note && note !== general)
    return { message: note, actions: [recent, favorites] };
  const q = question.replace(/\s+/g, '');
  if (/삭제|지워|제거/.test(q))
    return {
      message:
        '대화창에서 링크를 삭제할 수는 없어요. 정리할 링크를 먼저 확인해 보세요.',
      actions: [
        cleanup,
        { label: '미분류 링크 보기', command: '미분류 링크 보여줘' },
      ],
    };
  if (/날씨|기온|일기예보|미세먼지|비올까/.test(q))
    return {
      message:
        '실시간 날씨를 알려드리긴 어려워요. 저장해 둔 날씨나 미세먼지 관련 링크를 찾아볼까요?',
      actions: [search('날씨'), search('미세먼지')],
    };
  if (/맛집|메뉴|레시피|요리|음식|뭐먹|뭘먹|저녁추천|점심추천/.test(q))
    return {
      message:
        '메뉴를 직접 추천해 드리긴 어려워요. 저장해 둔 맛집이나 레시피 링크를 찾아볼까요?',
      actions: [search('맛집'), search('레시피')],
    };
  if (/코드|코딩|프로그래밍|파이썬|python|자바스크립트|javascript/i.test(q))
    return {
      message:
        '코드를 직접 작성하거나 실행할 수는 없어요. 저장한 개발 자료에서 관련 링크를 찾아볼까요?',
      actions: [
        search(
          /파이썬|python/i.test(q)
            ? 'Python'
            : /자바스크립트|javascript/i.test(q)
              ? 'JavaScript'
              : '코딩',
        ),
        search('개발'),
      ],
    };
  if (/여행|관광|숙소|항공권/.test(q))
    return {
      message:
        '여행 계획을 직접 짜 드리긴 어려워요. 저장해 둔 여행 자료를 함께 찾아볼까요?',
      actions: [search('여행'), search('숙소')],
    };
  return {
    message: /^(안녕|반가워|하이|hello|hi[!.?]*$)/i.test(q)
      ? '안녕하세요! 저장한 링크를 찾고 정리하는 링크비서예요. 어디부터 살펴볼까요?'
      : '그 요청은 제가 처리하기 어려워요. 저장한 링크를 찾거나 정리하는 건 도와드릴 수 있어요.',
    actions: [recent, favorites, cleanup],
  };
}

export function unsupportedGuide(question: string, note: string) {
  const { message, actions } = suggest(question, note);
  return {
    message,
    actions: actions.filter(({ command }) => localPlan(command)),
  };
}
