import type { AssistantResult } from '@/contracts/ai-assistant';

export type Context = {
  message: string;
  items: AssistantResult['items'];
  name?: string;
};
type Next =
  | { data: AssistantResult; restore?: boolean }
  | { message: string; linkIds?: string[] };
const help = (note: string): Next => ({
  data: { kind: 'unsupported', note, items: [], nextCursor: null },
});
const prefix =
  /^(?:그중에서|그중에?|이중에서|이중에?|그거로|그걸로|이걸로|이거로|얘들로|이것들로|이거들로|이들로|그것들로|그거|이거|이걸|그걸|방금(?:찾은|보여준|추천한)?(?:링크|결과|목록)?|(?:이|그|위|앞|이전|해당|추천해준|추천한|찾은|보여준)(?:링크|결과|목록|사이트)(?:들)?)(?:중에서|중에?|에서|으로|로|만|을|를)?/;
export function followUp(text: string, stack: Context[]): Next | undefined {
  const current = stack.at(-1);
  const q = text
    .replace(/^(?:그럼|그러면|이번엔)\s*/, '')
    .replace(/\s+/g, '')
    .replace(/[.!?]+$/, '');
  const ref = q.match(prefix)?.[0];
  const period = q.match(
    /^(?:그럼|그러면|기간을?|이번엔)?(?:최근|지난)?(\d{1,3}일|일주일|한달|한주)(?:동안|간)?(?:로|은|은요|로바꿔줘|로다시|로해줘|로보여줘|로찾아줘|로늘려줘|로줄여줘|로다시찾아줘)?$/,
  );
  const back =
    /^(?:이전결과|이전목록|이전으로|아까결과)(?:로|다시)?(?:돌아가줘|보여줘)?$/.test(
      q,
    );
  const rest = q.slice(ref?.length ?? 0);
  const implicit =
    /^(?:상위|앞에서|앞에|처음|위에서)?\d+개|^(?:첫|두|세|네|다섯|마지막|\d+)번째|^\d+번|^(?:즐겨찾기만|즐겨찾기제외|미분류만|최근사용순|자주쓰는순|많이쓴순|저장순|최신순|(?:빠른실행|프리셋)(?:으로)?(?:묶어줘|만들어줘))/.test(
      rest,
    );
  if (!ref && !period && !back && !(implicit && current)) return;
  if (!current)
    return help(
      '먼저 링크를 검색하거나 추천받아 주세요. 이 대화에 참조할 결과가 없어요.',
    );
  if (back) {
    const previous = stack.at(-2);
    if (!previous) return help('돌아갈 이전 목록이 없어요.');
    return {
      restore: true,
      data: {
        kind: 'search_links',
        items: previous.items,
        note: '이전 결과를 다시 가져왔어요.',
        nextCursor: null,
      },
    };
  }
  if (period) {
    const range = /(?:\d+\s*[일주]|일주일|한\s*달|한\s*주|하루)/;
    if (range.test(current.message) && !current.message.includes('추천'))
      return { message: current.message.replace(range, period[1]!) };
    if (/미사용|안\s*쓴|사용하지/.test(current.message))
      return { message: period[1] + ' 이상 미사용 링크 정리해줘' };
    if (
      /링크|찾아|검색/.test(current.message) &&
      !/추천|빠른\s*실행/.test(current.message)
    )
      return {
        message: '최근 ' + period[1] + ' 동안 저장한 ' + current.message,
      };
    return help('기간을 바꾸려면 검색어나 미사용 조건을 함께 적어 주세요.');
  }
  if (!current.items.length)
    return help('이전 결과에 링크가 없어요. 다른 조건으로 찾아보세요.');
  let items = [...current.items];
  const preset =
    /(?:빠른실행(?:묶음)?|프리셋)(?:으로|을|를)?(?:만들어줘|구성해줘|추가해줘|묶어줘|생성해줘|해줘|만들기)?$/;
  const make = preset.test(rest);
  const review = /(?:정리|분류)(?:해줘|하기)?$/.test(rest);
  let filter = rest
    .replace(preset, '')
    .replace(/(?:정리|분류)(?:해줘|하기)?$/, '')
    .replace(/(?:다시)?(?:보여줘|찾아줘|골라줘|남겨줘|해줘|추천해줘)$/, '')
    .replace(/(?:으로|로|을|를)$/, '');
  const ordinal = filter.match(
    /^(첫|두|세|네|다섯|여섯|일곱|여덟|마지막|\d+)(?:번째|번)(?:링크|사이트)?(?:만|은|는|을|를)?(빼고|제외하고|빼줘|제외)?$/,
  );
  if (ordinal) {
    const n =
      ordinal[1] === '마지막'
        ? items.length
        : Number(ordinal[1]) ||
          ['', '첫', '두', '세', '네', '다섯', '여섯', '일곱', '여덟'].indexOf(
            ordinal[1]!,
          );
    if (n < 1 || n > items.length)
      return help('이전 목록의 번호를 확인해 주세요.');
    items = items.filter((_, i) => (ordinal[2] ? i !== n - 1 : i === n - 1));
    filter = '';
  }
  const count = filter.match(
    /(?:상위|위에서|앞에서|앞에|처음)?(\d+)개(?:만)?$/,
  );
  if (count) filter = filter.slice(0, count.index);
  filter = filter
    .replace(/(?:링크|사이트)(?:들)?(?:만)?$/, '')
    .replace(/^(?:전부|다|모두|전체)$/, '');
  if (/^(?:즐겨찾기(?:한|만)?|즐겨찾기제외(?:하고)?)$/.test(filter))
    items = items.filter((l) => l.isFavorite !== filter.includes('제외'));
  else if (/^미분류(?:만)?$/.test(filter))
    items = items.filter((l) => !l.categoryId);
  else if (
    /^(?:많이쓴|자주쓰는|많이사용한|자주사용한|사용빈도)(?:순)?$/.test(filter)
  )
    items.sort((a, b) => b.clickCount - a.clickCount);
  else if (/^(최근사용순|최근사용한|최근열어본|저장순|최신순)$/.test(filter)) {
    const key = filter.startsWith('최근') ? 'lastOpenedAt' : 'createdAt';
    items.sort((a, b) => (b[key] ?? '').localeCompare(a[key] ?? ''));
  } else if (filter) {
    if (ref && !review && /추천|골라|빠른실행|프리셋/.test(rest)) {
      if (items.length > 100)
        return help('추천할 목록을 100개 이하로 좁혀 주세요.');
      return { message: rest, linkIds: items.map((l) => l.id) };
    }
    const term = filter.match(
      /^([a-z0-9.+#_-]+|[가-힣]{2,12}관련)(?:관련)?(?:만)?$/i,
    );
    if (!term)
      return help(
        '이전 결과에서 “그중 3개만”, “첫 번째 빼고”, “이걸로 빠른 실행 만들어줘”처럼 요청해 주세요.',
      );
    const word = term[1]!.replace(/관련$/, '').toLowerCase();
    items = items.filter((l) =>
      (l.title + ' ' + l.domain).toLowerCase().includes(word),
    );
  }
  if (count) items = items.slice(0, Number(count[1]));
  if (make) items = items.slice(0, 8);
  if (review && items.length)
    return {
      message: '링크 정리해줘',
      linkIds: items.map((l) => l.id),
    };
  const data = {
    items,
    nextCursor: null,
    note:
      '이전 결과 ' +
      current.items.length +
      '개 중 ' +
      items.length +
      '개를 골랐어요.',
  };
  return {
    data:
      make && items.length
        ? {
            ...data,
            kind: 'suggest_preset',
            name: current.name || '선택한 링크',
          }
        : { ...data, kind: 'search_links' },
  };
}
