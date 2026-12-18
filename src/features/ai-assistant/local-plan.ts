// Mirror of biseo_BE local-plan.ts for offline cost estimates. The server always decides usage.
type LocalKind =
  'search_links' | 'suggest_preset' | 'review_links' | 'usage_summary';
export interface LocalPlan {
  kind: LocalKind;
  category: string;
  keyword: string;
  days: number;
  count: number;
  sort: 'default' | 'recent' | 'frequent';
  unused: boolean;
  favorite?: 'true' | 'false';
  uncategorized: boolean;
}

export function normalizeCommand(input: string): string {
  return input
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[.!?]+$/, '')
    .trim()
    .replace(
      /(보여|찾아|알려|만들어|묶어|해)\s*(?:주세요|주셔요|주실래요|줄래요|줘요|줘)$/,
      '$1줘',
    )
    .replace(/(정리|분류|검색|조회|구성|생성|추가)\s*해줘$/, '$1해줘')
    .replace(
      /\s+좀\s+(?=(?:보여|찾아|알려|만들어|정리해|검색해|분류해)줘$)/,
      ' ',
    );
}

// Only consume a complete supported command. Never discard a purpose or an unknown qualifier.
export function localPlan(input: string): LocalPlan | undefined {
  let text = normalizeCommand(input);
  const result: LocalPlan = {
    kind: 'search_links',
    category: '',
    keyword: '',
    days: 0,
    count: 0,
    sort: 'default',
    unused: false,
    uncategorized: false,
  };
  const compact = text.replaceAll(' ', '');
  if (
    /^(?:최근|지난)?(?:7일간?|일주일간?|한주간?)?(?:동안)?(?:내)?(?:링크)?(?:사용|이용)?(?:통계|현황)(?:를|을)?(?:알려줘|보여줘|조회해줘|보기)?$/.test(
      compact,
    )
  ) {
    return { ...result, kind: 'usage_summary' };
  }
  const stale = compact.match(
    /^(?:최근|지난)?(?:(7|14|30)일(?:간|동안|이상)?|일주일(?:간|동안|이상)?)?(?:관리안한|안쓴|안쓰는|안열어본|사용안한|미사용|사용하지않은|열지않은)(?:링크|사이트)?(?:들)?(?:를|을)?(?:정리|정리해줘|찾아줘|보여줘|보기|조회)?$/,
  );
  if (stale)
    return {
      ...result,
      kind: 'review_links',
      unused: true,
      days: Number(stale[1] ?? (compact.includes('일주일') ? 7 : 0)),
    };
  if (
    /^(?:내)?(?:미분류|카테고리가?없는)?링크(?:들)?(?:를|을)?(?:정리|정리해줘|분류해줘)$/.test(
      compact,
    ) ||
    /^(?:미분류정리|정리해줘)$/.test(compact)
  ) {
    return { ...result, kind: 'review_links' };
  }
  const explicitSearch = /(?:찾아\s*줘|검색해\s*줘|검색)$/.test(text);
  const preset =
    /(?:빠른\s*실행(?:\s*묶음)?|프리셋)(?:을|를|으로)?\s*(?:만들어\s*줘|구성해\s*줘|묶어\s*줘|생성해\s*줘|추가해\s*줘|만들기)?$/;
  if (preset.test(text)) {
    result.kind = 'suggest_preset';
    text = text
      .replace(preset, '')
      .trim()
      .replace(/(?:으로|로)$/, '')
      .trim();
    if (!text) return;
  } else {
    text = text
      .replace(
        /(?:을|를)?\s*(?:찾아\s*줘|보여\s*줘|검색해\s*줘|검색|보기|조회해\s*줘|알려\s*줘)$/,
        '',
      )
      .trim();
  }
  const count = text.match(/(\d{1,2})\s*개(?:만)?$/);
  if (count) {
    result.count = Number(count[1]);
    text = text.slice(0, count.index).trim();
    if (!result.count || result.count > 20) return;
  }
  const category = text.match(
    /^([\p{L}\p{N}+#._-]{1,40}(?: [\p{L}\p{N}+#._-]{1,40}){0,2})\s+카테고리(?:에서|에 있는|의|에|만)?\s*/u,
  );
  if (category) {
    result.category = category[1]!;
    if (/위한|목적|추천|즐겨찾기|최근|미분류|저장한|관련/.test(result.category))
      return;
    text = text.slice(category[0].length);
  }
  const saved = text.match(
    /^(?:최근\s*|지난\s*)?(\d{1,3}\s*[일주]|일주일|한\s*달|한\s*주|하루)(?:간|동안| 동안)?\s*(?:저장한|등록한|저장|등록)\s*/,
  );
  if (saved) {
    const unit = saved[1]!.replaceAll(' ', '');
    result.days =
      unit === '한달'
        ? 30
        : unit === '하루'
          ? 1
          : ['일주일', '한주'].includes(unit)
            ? 7
            : parseInt(unit, 10) * (unit.endsWith('주') ? 7 : 1);
    if (result.days < 1 || result.days > 365) return;
    text = text.slice(saved[0].length);
  }
  const favorite = text.match(/^즐겨찾기(?:\s*제외|한|만|에서| 중)?\s*/);
  if (favorite) {
    result.favorite = favorite[0].includes('제외') ? 'false' : 'true';
    text = text.slice(favorite[0].length);
  }
  const order = text.match(
    /^(자주\s*(?:사용하는|쓰는|사용한)|많이\s*(?:사용한|쓰는|쓴)|사용\s*빈도순|최근(?:에)?\s*(?:사용한|열어본|사용순|사용))\s*/,
  );
  if (order) {
    result.sort = order[0].startsWith('최근') ? 'recent' : 'frequent';
    text = text.slice(order[0].length);
  }
  const tail = text.match(/^(.*?)\s*(?:링크|사이트)(?:들)?(?:만)?$/);
  if (tail) text = tail[1]!.trim();
  if (/^(미분류|카테고리가? 없는)$/.test(text) && !category)
    result.uncategorized = true;
  else if (text && text !== '전체' && text !== '모든') {
    const literal =
      text.match(/^["“]([^"“”]{1,100})["”]$/) ??
      text.match(/^([a-zA-Z][\w.+#-]{0,79})(?:\s*관련)?$/) ??
      text.match(/^([가-힣]{2,20})\s*관련$/) ??
      (tail &&
      !/(추천|목적|적합|위한|필요|용$|안녕|날씨|최근|지난|정리|사용|삭제|취소|변경|수정|추가)/.test(
        text,
      )
        ? text.match(/^([가-힣]{2,12})$/)
        : null);
    if (!literal || (!tail && !saved && !category && !explicitSearch)) return;
    result.keyword = literal[1]!;
  }
  if (
    !result.keyword &&
    !tail &&
    !saved &&
    !favorite &&
    !category &&
    !order &&
    !result.uncategorized
  )
    return;
  return result;
}
