import { test, expect } from './auth-fixture';
import { initialProduct } from './product-fixture';

const base = 'http://127.0.0.1:54329/ai-assistant/search';
const endpoint = base + '/plan';
const prompt = '최근 7일 동안 저장한 React 링크 찾아줘';
const headers = {
  'Access-Control-Allow-Origin': 'http://localhost:3100',
  'Access-Control-Expose-Headers':
    'X-AI-Daily-Remaining, X-AI-Daily-Limit, X-AI-Reset-At, X-AI-Calls',
  'X-AI-Calls': '0',
  'X-AI-Daily-Remaining': '0',
  'X-AI-Daily-Limit': '5',
  'X-AI-Reset-At': new Date(Date.now() + 3600000).toISOString(),
};

for (const width of [320, 1280])
  test(
    'AI search, pagination and filter preservation ' + width,
    async ({ page }) => {
      await page.setViewportSize({ width, height: 850 });
      const calls: string[] = [];
      const cursor = 'abc'.repeat(210);
      const { links } = initialProduct();
      await page.route(base + '**', async (route) => {
        const req = route.request();
        calls.push(req.url());
        expect(req.method()).toBe('POST');
        expect(req.headers().authorization).toContain('Bearer ');
        if (req.url() === endpoint) {
          expect(req.headers()['idempotency-key']).toMatch(/^[a-f0-9-]{36}$/);
          expect(req.postDataJSON()).toEqual({ message: prompt });
          await route.fulfill({
            headers,
            json: {
              kind: 'search_links',
              note: 'React',
              items: links.slice(0, 1),
              nextCursor: cursor,
            },
          });
        } else {
          expect(req.postDataJSON()).toEqual({ cursor });
          expect(req.headers()['idempotency-key']).toBeUndefined();
          await route.fulfill({
            headers,
            json: { items: links.slice(1, 2), nextCursor: null },
          });
        }
      });
      await page.goto('/links');
      const normal = page.getByRole('searchbox');
      await expect(page.getByTestId('link-item').first()).toBeVisible();
      if (process.env.AI_CAPTURE)
        await page.screenshot({
          path: 'artifacts/ai-search/normal-' + width + '.png',
        });
      await normal.fill('React');
      await page.getByRole('button', { name: 'AI 비서' }).click();
      await expect(page.getByLabel('AI 비서 요청')).toBeFocused();
      if (process.env.AI_CAPTURE)
        await page.screenshot({
          path: 'artifacts/ai-search/entry-' + width + '.png',
        });
      await page.getByRole('button', { name: /최근 7일/ }).click();
      const input = page.getByLabel('AI 비서 요청');
      await expect(input).toBeFocused();
      expect(calls).toHaveLength(0);
      await input.fill(prompt);
      await input.press('Enter');
      await expect(page.getByText(/오늘 0회 남음/)).toBeVisible();
      await expect(input).toHaveValue('');
      await page.getByText('더 보기 · 횟수 차감 없음').click();
      await expect(
        page.getByRole('list', { name: 'AI 검색 결과' }).getByRole('link'),
      ).toHaveCount(2);
      expect(calls).toEqual([endpoint, base + '/page']);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      await page.getByText('일반 검색', { exact: true }).click();
      await expect(normal).toHaveValue('React');
    },
  );

test('assistant disabled, invalid result and over quota', async ({ page }) => {
  let calls = 0;
  await page.route(endpoint, (route) => {
    calls++;
    if (calls === 1)
      return route.fulfill({
        status: 503,
        headers: { 'Access-Control-Allow-Origin': 'http://localhost:3100' },
        json: { code: 'AI_DISABLED' },
      });
    if (calls === 2)
      return route.fulfill({
        json: { items: [{ url: 'javascript:void(0)' }], nextCursor: null },
      });
    return route.fulfill({
      status: 429,
      headers,
      json: { code: 'AI_DAILY_LIMIT_EXCEEDED' },
    });
  });
  await page.goto('/links');
  await page.getByRole('button', { name: 'AI 비서' }).click();
  await page.getByLabel('AI 비서 요청').fill(prompt);
  const send = page.getByRole('button', { name: '요청하기' });
  await send.click();
  await expect(page.getByText(/AI 비서는 현재/)).toBeVisible();
  await send.click();
  await expect(page.getByText(/응답을 확인하지/)).toBeVisible();
  await send.click();
  await expect(page.getByText(/횟수를 모두/)).toBeVisible();
  await expect(send).toBeEnabled();
  expect(calls).toBe(3);
});

test('pending search can be cancelled and late results are ignored', async ({
  page,
}) => {
  let calls = 0;
  let finish = () => {};
  const wait = new Promise<void>((r) => {
    finish = r;
  });
  await page.route(endpoint, async (route) => {
    calls++;
    await wait;
    await route.fulfill({ headers, json: { items: [], nextCursor: null } });
  });
  await page.goto('/links');
  await page.getByRole('button', { name: 'AI 비서' }).click();
  await page.getByLabel('AI 비서 요청').fill(prompt);
  await page.getByText('요청하기').click();
  await expect.poll(() => calls).toBe(1);
  await page.getByText('요청 취소', { exact: true }).click();
  await page.getByText('요청 중단', { exact: true }).click();
  finish();
  await expect(page.getByText(/요청을 취소했어요/)).toBeVisible();
  await expect(page.getByText(/오늘 0회 남음/)).toHaveCount(0);
});

const port = process.env.AI_TEST_LOOPBACK_PORT;
if (port && /^\d{4,5}$/.test(port))
  test('local Nest POST with synthetic identity and WO2 model', async ({
    page,
  }) => {
    test.setTimeout(100000);
    await page.route(base + '**', async (route) => {
      const response = await route.fetch({
        url:
          'http://127.0.0.1:' + port + new URL(route.request().url()).pathname,
        timeout: 70000,
        maxRedirects: 0,
      });
      await route.fulfill({ response });
    });
    await page.goto('/links');
    await page.getByRole('button', { name: 'AI 비서' }).click();
    await page.getByLabel('AI 비서 요청').fill(prompt);
    await page.getByText('요청하기').click();
    const results = page
      .getByRole('list', { name: 'AI 검색 결과' })
      .getByRole('link');
    await expect(results).toHaveCount(20, { timeout: 68000 });
    const usage = page.getByText(/오늘 \d회 남음/);
    await expect(usage).toBeVisible();
    const remaining = await usage.innerText();
    await page.getByText('더 보기 · 횟수 차감 없음').click();
    await expect(results).toHaveCount(21);
    await expect(usage).toHaveText(remaining);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => window.scrollTo(0, 0));
    if (process.env.AI_CAPTURE)
      await page.screenshot({ path: 'artifacts/ai-search/local-results.png' });
  });

test('review only applies checked changes after explicit approval even at zero remaining', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  const { categories, links } = initialProduct(),
    items = links.slice(0, 2).map((l) => ({ ...l, categoryId: null }));
  const [first, second] = categories;
  const link = items[0];
  if (!first || !second || !link) throw new Error('Missing test fixtures');
  const calls: string[] = [];
  await page.route(base + '/**', async (route) => {
    const url = route.request().url();
    calls.push(url);
    if (url === endpoint)
      return route.fulfill({
        headers: { ...headers, 'X-AI-Daily-Remaining': '1' },
        json: {
          kind: 'review_links',
          note: '7일 이상 미사용',
          items,
          nextCursor: null,
          token: 'test.snapshot',
          choices: categories,
          summary: {
            totalLinks: 10,
            uncategorizedCount: 2,
            metadataFailedCount: 0,
          },
        },
      });
    if (url === base + '/classify')
      return route.fulfill({
        headers: { ...headers, 'X-AI-Calls': '1' },
        json: {
          kind: 'classification',
          items: [],
          nextCursor: null,
          suggestions: [first.id, second.id],
        },
      });
    expect(route.request().postDataJSON()).toEqual({
      token: 'test.snapshot',
      changes: [{ id: link.id, categoryId: second.id }],
    });
    expect(route.request().headers()['idempotency-key']).toBeUndefined();
    return route.fulfill({ json: { applied: 1 } });
  });
  await page.goto('/links');
  await page.getByRole('button', { name: 'AI 비서' }).click();
  await page
    .getByLabel('AI 비서 요청')
    .fill('7일 동안 관리 안 한 링크를 정리해 줘');
  await page.getByText('요청하기').click();
  await page.getByText('AI 분류 추천 · 최대 1회').click();
  await expect(page.getByText('0개 변경 적용')).toBeDisabled();
  await expect(page.getByText(/오늘 0회 남음/)).toBeVisible();
  await page.getByLabel(link.title + ' 변경 카테고리').selectOption(second.id);
  expect(calls).toEqual([endpoint, base + '/classify']);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
  await page.getByRole('button', { name: '취소', exact: true }).click();
  await expect(page.getByText(/이미 차감된 AI 1회/)).toBeVisible();
  await page.getByText('계속 보기').click();
  expect(calls).toEqual([endpoint, base + '/classify']);
  await page.getByText('1개 변경 적용').click();
  await expect(
    page.getByText('1개 링크의 카테고리를 변경했어요.'),
  ).toBeVisible();
  expect(calls).toEqual([endpoint, base + '/classify', base + '/apply']);
});

test('usage, unsupported and editable preset preview with explicit save', async ({
  page,
}) => {
  const { links } = initialProduct(),
    items = links.slice(0, 2);
  const link = items[0];
  if (!link) throw new Error('Missing preset fixture');
  let calls = 0,
    writes = 0;
  await page.route(endpoint, (route) =>
    route.fulfill({
      json: {
        items,
        nextCursor: null,
        ...[
          {
            kind: 'usage_summary',
            counts: [2, 3],
            note: '전체 사용 현황',
            usage: { recent7DayUsedLinkCount: 2, recent7DayOpenCount: 5 },
          },
          { kind: 'unsupported', note: '지원하지 않는 요청', items: [] },
          { kind: 'suggest_preset', note: '누적 사용순', name: '개발' },
        ][calls++],
      },
    }),
  );
  await page.route('**/quick-launch-presets', (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    writes++;
    expect(route.request().postDataJSON()).toEqual({
      name: '워크',
      linkIds: items.map((l) => l.id),
    });
    return route.fulfill({
      status: 201,
      json: {
        name: '워크',
        id: link.id,
        sortOrder: 0,
        linkCount: 2,
        createdAt: link.createdAt,
        updatedAt: link.updatedAt,
        links: items.map((link, sortOrder) => ({ link, sortOrder })),
      },
    });
  });
  await page.goto('/links');
  await page.getByRole('button', { name: 'AI 비서' }).click();
  const input = page.getByLabel('AI 비서 요청');
  for (const [message, response] of [
    ['통계', '링크 2개 · 총 5회 열기'],
    ['안녕', '지원하지 않는 요청'],
    ['빠른 실행 만들어줘', '빠른 실행 미리보기'],
  ] as const) {
    await input.fill(message);
    await input.press('Enter');
    await expect(page.getByText(response, { exact: true })).toBeVisible();
  }
  await page.getByLabel('빠른 실행 이름').fill('워크');
  expect(writes).toBe(0);
  await page.getByText('빠른 실행에 저장', { exact: true }).click();
  await expect(page.getByText('빠른 실행에 저장했어요.')).toBeVisible();
  expect(writes).toBe(1);
});

if (port && /^\d{4,5}$/.test(port))
  test('local Nest review preview and confirmed apply', async ({ page }) => {
    test.setTimeout(155000);
    await page.route(base + '/**', async (route) => {
      const response = await route.fetch({
        url:
          'http://127.0.0.1:' + port + new URL(route.request().url()).pathname,
        timeout: 70000,
        maxRedirects: 0,
      });
      await route.fulfill({ response });
    });
    await page.goto('/links');
    await page.getByRole('button', { name: 'AI 비서' }).click();
    const input = page.getByLabel('AI 비서 요청');
    await input.fill('7일 동안 관리 안 한 링크 정리해줘');
    await input.press('Enter');
    await page.getByText('AI 분류 추천 · 최대 1회').click({ timeout: 68000 });
    await expect(page.getByText(/추천을 확인하고/)).toBeVisible({
      timeout: 68000,
    });
    await expect(
      page
        .getByLabel('React Documentation 22 변경 카테고리')
        .locator('option:checked'),
    ).toHaveText('개발');
    await page
      .getByRole('checkbox', { name: /React Documentation 22/ })
      .check();
    await page.getByText('1개 변경 적용').click();
    await expect(
      page.getByText('1개 링크의 카테고리를 변경했어요.'),
    ).toBeVisible();
  });

test('basic actions stay available at zero and cancelling never saves a preset', async ({
  page,
}) => {
  const { links } = initialProduct();
  const sent: string[] = [];
  let saves = 0;
  await page.route('**/quick-launch-presets', (route) => {
    if (route.request().method() === 'POST') saves++;
    return route.fallback();
  });
  await page.route(endpoint, (route) => {
    const message = String(route.request().postDataJSON().message);
    sent.push(message);
    return route.fulfill({
      headers,
      json: {
        items: links.slice(0, 2),
        nextCursor: null,
        note: '누적 사용순',
        ...(message.includes('빠른 실행')
          ? { kind: 'suggest_preset', name: '작업' }
          : { kind: 'search_links' }),
      },
    });
  });
  await page.goto('/links');
  await page.getByRole('button', { name: 'AI 비서' }).click();
  const assistant = page.getByRole('region', { name: 'AI 비서' });
  await assistant
    .getByRole('button', { name: '즐겨찾기', exact: true })
    .click();
  await expect(assistant.getByText('기본 기능 · AI 차감 없음')).toBeVisible();
  await expect(assistant.getByText(/목적과 저장한 링크/)).toBeVisible();
  await assistant
    .getByRole('button', { name: '빠른 실행', exact: true })
    .click();
  await expect(assistant.getByText('새 빠른 실행 · 작업')).toBeVisible();
  await assistant.getByRole('button', { name: '취소', exact: true }).click();
  await expect(page.getByText(/차감된 횟수가 없어요/)).toBeVisible();
  await page.getByText('적용하지 않고 닫기').click();
  await expect(page.getByLabel('빠른 실행 이름')).toHaveCount(0);
  expect(sent).toEqual([
    '즐겨찾기 보여줘',
    '자주 쓰는 링크 5개로 빠른 실행 만들어줘',
  ]);
  expect(saves).toBe(0);
});

test('leaving a charged preview explains the charge and allows staying or discarding without a write', async ({
  page,
}) => {
  const { links } = initialProduct();
  let writes = 0;
  await page.route('**/quick-launch-presets', (route) => {
    if (route.request().method() === 'POST') writes++;
    return route.fallback();
  });
  await page.route(endpoint, (route) =>
    route.fulfill({
      headers: { ...headers, 'X-AI-Calls': '1' },
      json: {
        kind: 'suggest_preset',
        name: 'React',
        note: 'React',
        items: links.slice(0, 2),
        nextCursor: null,
      },
    }),
  );
  await page.goto('/links');
  await page.getByRole('button', { name: 'AI 비서' }).click();
  const input = page.getByLabel('AI 비서 요청');
  await input.fill('면접 준비에 쓸 React 링크로 빠른 실행 만들어줘');
  await input.press('Enter');
  await page.getByLabel('빠른 실행 이름').fill('면접');
  await expect(page.getByText('새 빠른 실행 · 면접')).toBeVisible();
  const close = page.getByRole('button', { name: '일반 검색', exact: true });
  await close.click();
  await expect(page.getByText(/이미 차감된 AI 1회/)).toBeVisible();
  await page.getByText('계속 보기').click();
  await expect(page.getByLabel('빠른 실행 이름')).toHaveValue('면접');
  await close.click();
  await page.getByText('적용하지 않고 닫기').click();
  await expect(page.getByRole('searchbox')).toBeVisible();
  expect(writes).toBe(0);
});

test('personalized suggestion, bounded reasons, no implicit writes', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 830 });
  const items = initialProduct().links.slice(0, 2);
  let calls = 0;
  await page.route(endpoint, (route) => {
    calls++;
    return route.fulfill({
      headers: { ...headers, 'X-AI-Calls': '1', 'X-AI-Daily-Remaining': '3' },
      json: {
        kind: calls === 1 ? 'search_links' : 'suggest_preset',
        items,
        name: '포트폴리오 제작',
        note: '맞춤 추천 결과',
        nextCursor: null,
        recommendation: {
          purpose: '포트폴리오 제작',
          reasons:
            calls === 3
              ? ['불완전']
              : ['디자인 사례 참고 · 즐겨찾기', '서비스 배포 · 누적 4회 열기'],
        },
      },
    });
  });
  await page.goto('/links');
  await page.getByRole('button', { name: 'AI 비서' }).click();
  await page
    .getByText('포트폴리오 제작에 쓸 사이트 추천해줘', { exact: true })
    .click();
  expect(calls).toBe(0);
  const input = page.getByLabel('AI 비서 요청');
  await input.press('Enter');
  await expect(page.getByText('디자인 사례 참고 · 즐겨찾기')).toBeVisible();
  await input.fill('포트폴리오 제작용 빠른 실행 만들어줘');
  await input.press('Enter');
  await expect(page.getByLabel('빠른 실행 이름')).toHaveValue(
    '포트폴리오 제작',
  );
  await expect(page.getByText('서비스 배포 · 누적 4회 열기')).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
  await page.getByRole('button', { name: '취소', exact: true }).click();
  await page.getByText('적용하지 않고 닫기').click();
  await input.fill('포트폴리오 제작용 빠른 실행 만들어줘');
  await input.press('Enter');
  await expect(page.getByText(/응답을 확인하지/)).toBeVisible();
  await expect(page.getByLabel('빠른 실행 이름')).toHaveCount(0);
});

const purposePort = process.env.PURPOSE_TEST_PORT;
if (purposePort && /^\d{4,5}$/.test(purposePort))
  test('local Qwen purpose previews on synthetic saved links', async ({
    page,
  }) => {
    test.setTimeout(145000);
    let writes = 0;
    await page.route('**/quick-launch-presets', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      writes++;
      const response = await route.fetch({
        url: 'http://127.0.0.1:' + purposePort + '/quick-launch-presets',
        maxRedirects: 0,
      });
      return route.fulfill({ response });
    });
    await page.route(endpoint, async (route) => {
      const response = await route.fetch({
        url: 'http://127.0.0.1:' + purposePort + '/ai-assistant/search/plan',
        maxRedirects: 0,
        timeout: 65000,
      });
      await route.fulfill({ response });
    });
    await page.goto('/links');
    await page.getByRole('button', { name: 'AI 비서' }).click();
    const input = page.getByLabel('AI 비서 요청');
    for (const [m, name, left] of [
      ['프론트엔드 개발용 빠른 실행 만들어줘', '프론트엔드 개발', 4],
      ['개발자 취업 면접 준비용 빠른 실행 만들어줘', '면접 준비', 3],
    ] as const) {
      await input.fill(m);
      await input.press('Enter');
      await expect(page.getByLabel('빠른 실행 이름')).toHaveValue(name, {
        timeout: 59000,
      });
      await expect(
        page.getByText('오늘 ' + left + '회 남음 / 5회'),
      ).toBeVisible();
      await expect(page.getByText(/후보 \d+개 중 \d+개 추천/)).toBeVisible();
      await expect(page.getByText('Steam', { exact: true })).toHaveCount(0);
      expect(writes).toBe(0);
      if (left === 3) {
        await page.getByText('빠른 실행에 저장', { exact: true }).click();
        await expect(page.getByText('빠른 실행에 저장했어요.')).toBeVisible();
        break;
      }
      await page.getByRole('button', { name: '취소', exact: true }).click();
      await expect(page.getByText(/이미 차감된 AI 1회/)).toBeVisible();
      await page.getByText('적용하지 않고 닫기').click();
    }
    expect(writes).toBe(1);
  });

test('home chat keeps turns until closed', async ({ page }) => {
  await page.goto('/');
  const open = page.getByRole('button', { name: 'AI 비서와 대화하기' });
  await open.click();
  const log = page.getByRole('log', { name: '대화 기록' });
  await expect(log.getByText(/안녕하세요/)).toBeVisible();
  await page.route(endpoint, (route) =>
    route.fulfill({ status: 503, headers, json: { code: 'AI_DISABLED' } }),
  );
  const input = page.getByLabel('AI 비서 요청');
  for (const q of ['개발 자료 찾아줘', '문서 찾아줘']) {
    await input.fill(q);
    await input.press('Enter');
    await expect(log.getByRole('alert')).toBeVisible();
  }
  await expect(
    log.getByText('개발 자료 찾아줘', { exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: '홈으로' }).click();
  await open.click();
  await expect(log.getByText('개발 자료 찾아줘', { exact: true })).toHaveCount(
    0,
  );
});

test('continue within displayed results, restore, scope recommendation and forget on reset', async ({
  page,
}) => {
  const links = initialProduct().links.slice(0, 3);
  const bodies: unknown[] = [];
  await page.route(endpoint, async (route) => {
    const body = route.request().postDataJSON();
    bodies.push(body);
    await route.fulfill({
      headers,
      json: {
        kind: 'search_links',
        note: '테스트 목록',
        items: body.linkIds ? links.slice(0, 2) : links,
        nextCursor: null,
      },
    });
  });
  await page.goto('/links');
  await page.getByRole('button', { name: 'AI 비서와 대화하기' }).click();
  const input = page.getByLabel('AI 비서 요청');
  const send = async (q: string) => {
    await input.fill(q);
    await input.press('Enter');
  };
  const results = page
    .getByRole('list', { name: 'AI 검색 결과' })
    .getByRole('link');
  await send(prompt);
  await expect(results).toHaveCount(3);
  await send('그중 2개만');
  await expect(results).toHaveCount(2);
  await send('첫 번째 빼고');
  await expect(results).toHaveCount(1);
  await expect(results.first()).toContainText(links[1]!.title);
  await send('이전 결과 보여줘');
  await expect(results).toHaveCount(2);
  await send('이걸로 빠른 실행 만들어줘');
  await expect(page.getByLabel('빠른 실행 이름')).toBeVisible();
  await page.getByRole('button', { name: '취소', exact: true }).click();
  await page.getByText('적용하지 않고 닫기').click();
  expect(bodies).toEqual([{ message: prompt }]);
  await send('그중 면접에 좋은 것 추천해줘');
  await expect(results).toHaveCount(2);
  expect(bodies[1]).toEqual({
    message: '면접에좋은것추천해줘',
    linkIds: links.slice(0, 2).map((l) => l.id),
  });
  await page.getByRole('button', { name: '새 대화' }).click();
  await send('그중 2개만');
  await expect(page.getByText(/참조할 결과가 없어요/)).toBeVisible();
  expect(bodies).toHaveLength(2);
  await send(prompt);
  await expect(results).toHaveCount(3);
  await send('30일로 바꿔줘');
  await expect(results).toHaveCount(3);
  expect(bodies.at(-1)).toEqual({ message: prompt.replace('7일', '30일') });
});

test('unsupported guidance preserves the last charge and opens only a free search at zero quota', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const messages: string[] = [];
  await page.route(endpoint, (route) => {
    messages.push(route.request().postDataJSON().message);
    const first = messages.length === 1;
    return route.fulfill({
      headers: { ...headers, 'X-AI-Calls': first ? '1' : '0' },
      json: {
        kind: first ? 'unsupported' : 'search_links',
        note: first
          ? '저장 링크 검색, 빠른 실행 구성, 정리 또는 최근 7일 사용 통계를 요청해 주세요.'
          : '맛집',
        items: [],
        nextCursor: null,
      },
    });
  });
  await page.goto('/links');
  await page.getByRole('button', { name: 'AI 비서' }).click();
  const input = page.getByLabel('AI 비서 요청');
  await input.fill('저녁 메뉴 추천해줘');
  await input.press('Enter');
  const group = page.getByRole('group', { name: '추천 기본 기능' });
  await expect(group.getByText('레시피 링크 찾기')).toBeVisible();
  await expect(page.getByText('이번 작업 · AI 1회 사용')).toBeVisible();
  await expect(page.getByText('오늘 0회 남음 / 5회')).toBeVisible();
  expect(messages).toEqual(['저녁 메뉴 추천해줘']);
  await group.getByText('맛집 링크 찾기').click();
  await expect(page.getByText('기본 기능 · AI 차감 없음')).toBeVisible();
  await expect(page.getByText('조건에 맞는 링크가 없어요.')).toBeVisible();
  await expect(group).toHaveCount(0);
  await expect(page.getByText('오늘 0회 남음 / 5회')).toBeVisible();
  await expect(page.getByText('AI 1회 사용', { exact: true })).toBeVisible();
  expect(messages).toEqual(['저녁 메뉴 추천해줘', '“맛집” 링크 찾아줘']);
});
