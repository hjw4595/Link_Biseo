import { test, expect } from './auth-fixture';
import { fixtureId } from './product-fixture';
import {
  isRecommendationStreamEvent,
  isToolRecommendationsResponse,
} from '../src/contracts/tool-recommendations';
import { mkdir } from 'node:fs/promises';
import { createServer, type ServerResponse } from 'node:http';

async function openDiscovery(page: import('@playwright/test').Page) {
  await expect(
    page.getByText('함께 쓰면 좋은 사이트', { exact: true }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'AI 비서와 대화하기' }).click();
  await page.getByRole('button', { name: '함께 쓰면 좋은 사이트' }).click();
}
function streamed(result: unknown) {
  return {
    contentType: 'application/x-ndjson',
    body: `${JSON.stringify({ type: 'result', result })}\n`,
  };
}

const api = 'http://127.0.0.1:54329';
const source = {
  id: fixtureId('chatgpt'),
  title: 'ChatGPT',
  url: 'https://chatgpt.com/',
  categoryId: fixtureId('development'),
};
const contextKey = 'a'.repeat(64);
const item = {
  id: fixtureId('tool-recommendation'),
  siteId: fixtureId('lucide'),
  title: 'Lucide',
  url: 'https://lucide.dev/',
  role: 'icons',
  reason: '화면 구현에 필요한 아이콘을 찾아 함께 사용할 수 있어요.',
};
const response = {
  source,
  contextKey,
  cached: false,
  generatedAt: '2026-11-26T00:00:00.000Z',
  items: [item],
};
const headers = { 'Access-Control-Allow-Origin': 'http://localhost:3100' };

for (const outcome of ['cancel', 'save-error', 'changed-url'] as const) {
  test(`recommendation registration ${outcome} preserves the original candidate without accepting it`, async ({
    page,
    context,
  }) => {
    let writes = 0,
      feedback = 0;
    await context.route(`${api}/recommendations/context`, (route) =>
      route.fulfill({ headers, json: { enabled: true, source, contextKey } }),
    );
    await context.route(`${api}/recommendations/stream`, (route) =>
      route.fulfill({ headers, ...streamed(response) }),
    );
    await context.route(`${api}/recommendations/*/feedback`, (route) => {
      feedback++;
      return route.fulfill({ headers, status: 204 });
    });
    if (outcome === 'save-error')
      await context.route(`${api}/links`, (route) =>
        route.request().method() === 'POST'
          ? route.fulfill({ headers, status: 503 })
          : route.fallback(),
      );
    page.on('request', (request) => {
      if (request.url() === `${api}/links` && request.method() === 'POST')
        writes++;
    });
    await page.goto('/');
    await openDiscovery(page);
    const section = page.getByRole('region', {
      name: '함께 쓰면 좋은 사이트',
    });
    await section
      .getByRole('button', { name: '추천받기', exact: true })
      .click();
    const add = section.getByRole('button', {
      name: '내 링크에 추가',
      exact: true,
    });
    await add.click();
    const sheet = page.getByRole('dialog', { name: '링크 등록', exact: true });
    await expect(sheet.getByLabel('URL', { exact: true })).toHaveValue(
      item.url,
    );
    expect(writes).toBe(0);
    expect(feedback).toBe(0);
    if (outcome === 'cancel') {
      await sheet.getByRole('button', { name: '취소', exact: true }).click();
      await expect(sheet).toHaveCount(0);
      await expect(add).toBeFocused();
      await add.click();
      await sheet.getByLabel('제목', { exact: true }).fill('제목만 수정');
      await sheet.getByRole('button', { name: '취소', exact: true }).click();
      await page
        .getByRole('button', { name: '버리고 나가기', exact: true })
        .click();
    } else {
      if (outcome === 'changed-url')
        await sheet
          .getByLabel('URL', { exact: true })
          .fill('https://example.org/edited');
      await sheet
        .getByRole('button', { name: '링크 등록', exact: true })
        .click();
      if (outcome === 'save-error') {
        await expect(sheet.getByRole('alert')).toBeVisible();
        expect(feedback).toBe(0);
        await sheet.getByRole('button', { name: '취소', exact: true }).click();
      } else await expect(section).toContainText('변경한 링크를 저장했어요.');
    }
    await expect(sheet).toHaveCount(0);
    await expect(
      section.getByRole('link', { name: 'Lucide (새 탭)' }),
    ).toBeVisible();
    await expect(add).toBeEnabled();
    expect(writes).toBe(outcome === 'cancel' ? 0 : 1);
    expect(feedback).toBe(0);
    await expect(page).toHaveURL('/');
  });
}

test('real streamed stages reflect server search topics, skip invented steps, and surface mid-stream errors', async ({
  page,
  context,
}) => {
  let output: ServerResponse | undefined;
  const server = createServer((_request, response) => {
    output = response;
    response.writeHead(200, {
      ...headers,
      'Content-Type': 'application/x-ndjson',
    });
    response.write(
      `${JSON.stringify({ type: 'progress', stage: 'context', roles: ['fonts', 'accessibility'] })}\n`,
    );
    response.write(
      `${JSON.stringify({ type: 'progress', stage: 'search', roles: ['fonts', 'accessibility'] })}\n`,
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('Missing test port');
  const figma = { ...source, title: 'Figma', url: 'https://www.figma.com/' };
  await context.route(`${api}/recommendations/context`, (route) =>
    route.fulfill({
      headers,
      json: { enabled: true, source: figma, contextKey },
    }),
  );
  await context.route(`${api}/recommendations/stream`, (route) =>
    route.continue({ url: `http://127.0.0.1:${address.port}/stream` }),
  );
  try {
    await page.goto('/');
    await openDiscovery(page);
    const section = page.getByRole('region', {
      name: '함께 쓰면 좋은 사이트',
    });
    const button = section.getByRole('button', {
      name: '추천받기',
      exact: true,
    });
    await button.click();
    const progress = section.getByRole('list', { name: '추천 진행 과정' });
    await expect(section.getByRole('status')).toContainText(
      'Figma 기준으로 추천 링크를 찾고 있어요.',
    );
    await expect(progress).toContainText('폰트·접근성 관련 링크 검색 중');
    await expect(progress).not.toContainText('아이콘');
    if (!output) throw new Error('Missing stream');
    output.write(
      `${JSON.stringify({ type: 'progress', stage: 'select', roles: ['fonts'] })}\n`,
    );
    await expect(progress).toContainText('폰트·접근성 관련 링크 검색 완료');
    await expect(progress).toContainText(
      '폰트 관련 후보에서 추천 링크 선택 중',
    );
    output.write(
      `${JSON.stringify({ type: 'progress', stage: 'validate', roles: ['fonts'] })}\n`,
    );
    await expect(progress).toContainText('폰트 관련 링크 주소 확인 중');
    await mkdir('artifacts/tool-recommendations', { recursive: true });
    await page.screenshot({
      path: 'artifacts/tool-recommendations/contextual-progress.png',
      fullPage: true,
    });
    const encoded = Buffer.from(
      `${JSON.stringify({ type: 'result', result: { ...response, source: figma } })}\n`,
    );
    for (let index = 0; index < encoded.length; index += 7)
      output.write(encoded.subarray(index, index + 7));
    output.end();
    await expect(
      section.getByRole('link', { name: 'Lucide (새 탭)' }),
    ).toBeVisible();
    await expect(progress).toHaveCount(0);
    await expect(button).toBeEnabled();
    await button.click();
    await expect(progress).toBeVisible();
    output.end(`${JSON.stringify({ type: 'error', status: 503 })}\n`);
    await expect(section.getByRole('alert')).toContainText(
      '추천을 준비하지 못했어요.',
    );
    await expect(progress).toHaveCount(0);
    await expect(button).toBeEnabled();
    for (const invalidEnd of [
      '',
      `${JSON.stringify({ type: 'progress', stage: 'context', roles: [] })}\n`,
    ]) {
      await button.click();
      await expect(progress).toContainText('폰트·접근성 관련 링크 검색 중');
      output.end(invalidEnd);
      await expect(section.getByRole('alert')).toContainText(
        '추천 요청을 완료하지 못했어요.',
      );
      await expect(progress).toHaveCount(0);
      await expect(button).toBeEnabled();
    }
  } finally {
    output?.destroy();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('recommendation contract rejects invented protocol, duplicate results and incomplete context', () => {
  for (const invalid of [
    null,
    { type: 'progress', stage: 'invented', roles: [] },
    { type: 'progress', stage: 'search', roles: Array(13).fill('fonts') },
    { type: 'progress', stage: 'search', roles: [null] },
    { type: 'error', status: 200 },
    { type: 'result', result: {} },
  ])
    expect(isRecommendationStreamEvent(invalid)).toBe(false);
  expect(isToolRecommendationsResponse(response)).toBe(true);
  expect(
    isToolRecommendationsResponse({
      ...response,
      items: [{ ...item, url: 'javascript:alert(1)' }],
    }),
  ).toBe(false);
  expect(
    isToolRecommendationsResponse({ ...response, items: [item, item] }),
  ).toBe(false);
  expect(
    isToolRecommendationsResponse({ ...response, contextKey: 'wrong' }),
  ).toBe(false);
});
for (const width of [390, 1440]) {
  test(`explicit assistant recommendation, category save and accepted feedback at ${width}`, async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const calls: string[] = [];
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await context.route(`${api}/recommendations/context`, (route) =>
      route.fulfill({ headers, json: { enabled: true, source, contextKey } }),
    );
    await context.route(`${api}/recommendations/stream`, async (route) => {
      calls.push('generate');
      expect(route.request().postDataJSON()).toEqual({
        sourceLinkId: source.id,
        contextKey,
      });
      await gate;
      return route.fulfill({ headers, ...streamed(response) });
    });
    await context.route(
      `${api}/recommendations/${item.id}/feedback`,
      (route) => {
        calls.push('feedback');
        expect(route.request().postDataJSON()).toEqual({
          feedback: 'accepted',
        });
        return route.fulfill({ headers, status: 204 });
      },
    );
    await page.goto('/');
    await openDiscovery(page);
    const section = page.getByRole('region', {
      name: '함께 쓰면 좋은 사이트',
    });
    await expect(section).toContainText('최근 저장한 ChatGPT 기준');
    expect(calls).toEqual([]);
    await section
      .getByRole('button', { name: '추천받기', exact: true })
      .click();
    try {
      await expect(section.getByRole('status')).toContainText(
        'ChatGPT 기준으로 추천 링크를 찾고 있어요.',
      );
      const progress = section.getByRole('list', { name: '추천 진행 과정' });
      await expect(progress).toContainText('추천 기준 확인 중');
      await expect(
        section.getByRole('list', { name: '추천 링크 목록' }),
      ).toHaveCount(0);
      await expect(
        section.getByRole('button', { name: '추천받기', exact: true }),
      ).toBeDisabled();
      await mkdir('artifacts/tool-recommendations', { recursive: true });
      await page.screenshot({
        path: `artifacts/tool-recommendations/progress-${width}.png`,
        fullPage: true,
      });
    } finally {
      release();
    }
    await expect(
      section.getByRole('link', { name: 'Lucide (새 탭)' }),
    ).toHaveAttribute('href', item.url);
    await expect(
      section.getByRole('list', { name: '추천 진행 과정' }),
    ).toHaveCount(0);
    await expect(section.getByRole('status')).toHaveText(
      '추천 링크 1개를 찾았어요.',
    );
    await expect(
      section.getByRole('list', { name: '추천 링크 목록' }),
    ).toContainText('lucide.dev');
    await expect(
      section.getByRole('button', { name: /즐겨찾기|상세 보기/ }),
    ).toHaveCount(0);
    await mkdir('artifacts/tool-recommendations', { recursive: true });
    await page.screenshot({
      path: `artifacts/tool-recommendations/home-${width}.png`,
      fullPage: true,
    });
    await section
      .getByRole('button', { name: '내 링크에 추가', exact: true })
      .click();
    const sheet = page.getByRole('dialog', { name: '링크 등록', exact: true });
    await expect(sheet.getByLabel('URL', { exact: true })).toHaveValue(
      item.url,
    );
    await expect(sheet.getByLabel('제목', { exact: true })).toHaveValue(
      item.title,
    );
    await expect(sheet.getByLabel('카테고리', { exact: true })).toHaveValue(
      source.categoryId,
    );
    await expect(
      sheet.getByRole('complementary', { name: '추천받은 링크' }),
    ).toContainText(item.reason);
    expect(calls).toEqual(['generate']);
    await sheet.getByLabel('카테고리', { exact: true }).selectOption('');
    await sheet.getByLabel('제목', { exact: true }).fill('내 아이콘 모음');
    await page.screenshot({
      path: `artifacts/tool-recommendations/registration-${width}.png`,
      animations: 'disabled',
      fullPage: true,
    });
    const write = page.waitForRequest(
      (request) =>
        request.url() === `${api}/links` && request.method() === 'POST',
    );
    await sheet.getByRole('button', { name: '링크 등록', exact: true }).click();
    await expect(section).toContainText('내 링크에 저장했어요.');
    expect((await write).postDataJSON()).toMatchObject({
      url: item.url,
      categoryId: null,
      customTitle: '내 아이콘 모음',
    });
    await expect(sheet).toHaveCount(0);
    await expect(page).toHaveURL('/');
    expect(calls).toEqual(['generate', 'feedback']);
    await expect(section.getByRole('listitem')).toHaveCount(0);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
  });
}
test('rejected and ignored feedback do not save links', async ({
  page,
  context,
}) => {
  let writes = 0;
  const actions: string[] = [];
  const second = {
    ...item,
    id: fixtureId('other-recommendation'),
    siteId: fixtureId('fonts'),
    title: 'Google Fonts',
    url: 'https://fonts.google.com/',
  };
  await context.route(`${api}/recommendations/context`, (route) =>
    route.fulfill({ headers, json: { enabled: true, source, contextKey } }),
  );
  await context.route(`${api}/recommendations/stream`, (route) =>
    route.fulfill({
      headers,
      ...streamed({ ...response, items: [item, second] }),
    }),
  );
  await context.route(`${api}/recommendations/*/feedback`, (route) => {
    actions.push(route.request().postDataJSON().feedback);
    return route.fulfill({ headers, status: 204 });
  });
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url() === `${api}/links`)
      writes++;
  });
  await page.goto('/');
  await openDiscovery(page);
  const section = page.getByRole('region', {
    name: '함께 쓰면 좋은 사이트',
  });
  await section.getByRole('button', { name: '추천받기', exact: true }).click();
  await section
    .getByRole('button', { name: '관심 없음', exact: true })
    .first()
    .click();
  await expect(section.getByRole('listitem')).toHaveCount(1);
  await section.getByRole('button', { name: '나중에', exact: true }).click();
  expect(actions).toEqual(['rejected', 'ignored']);
  expect(writes).toBe(0);
});
test('saving succeeds once even when feedback fails, and retry sends feedback only', async ({
  page,
  context,
}) => {
  let writes = 0,
    feedback = 0;
  await context.route(`${api}/recommendations/context`, (route) =>
    route.fulfill({
      headers,
      json: {
        enabled: true,
        source: writes
          ? {
              ...source,
              id: fixtureId('new-source'),
              title: '새로 저장한 도구',
            }
          : source,
        contextKey: writes ? 'b'.repeat(64) : contextKey,
      },
    }),
  );
  await context.route(`${api}/recommendations/stream`, (route) =>
    route.fulfill({ headers, ...streamed(response) }),
  );
  await context.route(`${api}/recommendations/${item.id}/feedback`, (route) =>
    route.fulfill({ headers, status: ++feedback === 1 ? 503 : 204 }),
  );
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url() === `${api}/links`)
      writes++;
  });
  await page.goto('/');
  await openDiscovery(page);
  const section = page.getByRole('region', {
    name: '함께 쓰면 좋은 사이트',
  });
  await section.getByRole('button', { name: '추천받기', exact: true }).click();
  await section
    .getByRole('button', { name: '내 링크에 추가', exact: true })
    .click();
  await page
    .getByRole('dialog', { name: '링크 등록', exact: true })
    .getByRole('button', { name: '링크 등록', exact: true })
    .click();
  await expect(section.getByRole('alert')).toContainText('링크는 저장됐지만');
  await expect(section).toContainText('새로 저장한 도구');
  await expect(
    section.getByRole('button', { name: '추천받기', exact: true }),
  ).toBeDisabled();
  await section
    .getByRole('button', { name: '저장한 추천 기록 반영', exact: true })
    .click();
  await expect(section).toContainText('내 링크에 저장했어요.');
  expect(writes).toBe(1);
  expect(feedback).toBe(2);
});
test('model errors require another explicit click and never run on reload', async ({
  page,
  context,
}) => {
  let calls = 0;
  await context.route(`${api}/recommendations/context`, (route) =>
    route.fulfill({ headers, json: { enabled: true, source, contextKey } }),
  );
  await context.route(`${api}/recommendations/stream`, (route) => {
    calls++;
    return route.fulfill({ headers, status: 503 });
  });
  await page.goto('/');
  await openDiscovery(page);
  const section = page.getByRole('region', {
    name: '함께 쓰면 좋은 사이트',
  });
  await section.getByRole('button', { name: '추천받기', exact: true }).click();
  await expect(section.getByRole('alert')).toBeVisible();
  expect(calls).toBe(1);
  await page.reload();
  await openDiscovery(page);
  await expect(
    section.getByRole('button', { name: '추천받기', exact: true }),
  ).toBeVisible();
  expect(calls).toBe(1);
});

test('rapid duplicate activation sends one generation request and mismatched source output is rejected', async ({
  page,
  context,
}) => {
  let calls = 0;
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await context.route(`${api}/recommendations/context`, (route) =>
    route.fulfill({ headers, json: { enabled: true, source, contextKey } }),
  );
  await context.route(`${api}/recommendations/stream`, async (route) => {
    calls++;
    await gate;
    return route.fulfill({
      headers,
      ...streamed({
        ...response,
        source: { ...source, id: fixtureId('wrong-source') },
      }),
    });
  });
  await page.goto('/');
  await openDiscovery(page);
  const section = page.getByRole('region', {
    name: '함께 쓰면 좋은 사이트',
  });
  const button = section.getByRole('button', { name: '추천받기', exact: true });
  await button.click();
  await expect(section.getByRole('status')).toContainText(
    'ChatGPT 기준으로 추천 링크를 찾고 있어요.',
  );
  await button.dispatchEvent('click');
  release();
  await expect(section.getByRole('alert')).toBeVisible();
  await expect(
    section.getByRole('list', { name: '추천 진행 과정' }),
  ).toHaveCount(0);
  await expect(button).toBeEnabled();
  expect(calls).toBe(1);
  await expect(
    section.getByRole('link', { name: 'Lucide (새 탭)' }),
  ).toHaveCount(0);
});

test('disabled recommendation generation keeps a clear recent-source label without a model action', async ({
  page,
  context,
}) => {
  await context.route(`${api}/recommendations/context`, (route) =>
    route.fulfill({ headers, json: { enabled: false, source, contextKey } }),
  );
  await page.goto('/');
  await openDiscovery(page);
  const section = page.getByRole('region', {
    name: '함께 쓰면 좋은 사이트',
  });
  await expect(section).toContainText('최근 저장한 ChatGPT 기준');
  await expect(section).toContainText('링크 추천을 준비 중이에요.');
  await expect(
    section.getByRole('button', { name: '추천받기', exact: true }),
  ).toHaveCount(0);
});

test('accepting a tool preserves the remaining results with their original basis', async ({
  page,
  context,
}) => {
  let writes = 0,
    calls = 0;
  const second = {
    ...item,
    id: fixtureId('fonts-recommendation'),
    siteId: fixtureId('fonts'),
    title: 'Google Fonts',
    url: 'https://fonts.google.com/',
  };
  await context.route(`${api}/recommendations/context`, (route) =>
    route.fulfill({
      headers,
      json: {
        enabled: true,
        source: writes
          ? {
              ...source,
              id: fixtureId('newest-source'),
              title: '새로 저장한 도구',
            }
          : source,
        contextKey: writes ? 'b'.repeat(64) : contextKey,
      },
    }),
  );
  await context.route(`${api}/recommendations/stream`, (route) => {
    calls++;
    return route.fulfill({
      headers,
      ...streamed({ ...response, items: [item, second] }),
    });
  });
  await context.route(`${api}/recommendations/*/feedback`, (route) =>
    route.fulfill({ headers, status: 204 }),
  );
  page.on('request', (request) => {
    if (request.url() === `${api}/links` && request.method() === 'POST')
      writes++;
  });
  await page.goto('/');
  await openDiscovery(page);
  const section = page.getByRole('region', {
    name: '함께 쓰면 좋은 사이트',
  });
  await section.getByRole('button', { name: '추천받기', exact: true }).click();
  await section
    .getByRole('button', { name: '내 링크에 추가', exact: true })
    .first()
    .click();
  await page
    .getByRole('dialog', { name: '링크 등록', exact: true })
    .getByRole('button', { name: '링크 등록', exact: true })
    .click();
  await expect(section).toContainText('이전 추천 · ChatGPT 기준');
  await expect(section.getByRole('listitem')).toHaveCount(1);
  await section
    .getByRole('button', { name: '내 링크에 추가', exact: true })
    .click();
  await page
    .getByRole('dialog', { name: '링크 등록', exact: true })
    .getByRole('button', { name: '링크 등록', exact: true })
    .click();
  await expect(section.getByRole('listitem')).toHaveCount(0);
  expect(writes).toBe(2);
  expect(calls).toBe(1);
});

test('my links chat opens discovery from text without a model call', async ({
  page,
}) => {
  let posts = 0;
  page.on('request', (r) => {
    if (r.method() === 'POST' && /ai-assistant|recommendations/.test(r.url()))
      posts++;
  });
  await page.route(api + '/recommendations/context', (r) =>
    r.fulfill({
      headers,
      json: { enabled: true, catalogOnly: true, source, contextKey },
    }),
  );
  await page.goto('/links');
  await page.getByRole('button', { name: 'AI 비서와 대화하기' }).click();
  const input = page.getByLabel('AI 비서 요청');
  await input.fill('최근 저장한 링크와 함께 쓰면 좋은 사이트 추천해줘');
  await input.press('Enter');
  await expect(
    page.getByRole('button', { name: '추천받기', exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/기본 기능 · AI 차감 없음/)).toBeVisible();
  expect(posts).toBe(0);
});
