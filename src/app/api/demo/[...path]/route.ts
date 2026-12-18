import { NextRequest, NextResponse } from 'next/server';
import {
  demoEnabled,
  demoKey,
  isDemoToken,
  demoUrl,
  demoCookie,
  demoUser,
} from '@/features/auth/demo-server';
import { getAuthRequestOrigin } from '@/features/auth/request-origin';
type Context = { params: Promise<{ path: string[] }> };
async function handle(req: NextRequest, { params }: Context) {
  const origin = getAuthRequestOrigin(req);
  if (
    !demoEnabled ||
    !origin ||
    (req.method !== 'GET' && req.headers.get('origin') !== origin)
  )
    return new Response(null, { status: 403 });
  const { path } = await params;
  const token = req.cookies.get(demoCookie)?.value;
  if (
    path.length === 1 &&
    path[0] === 'session' &&
    ['POST', 'DELETE'].includes(req.method)
  ) {
    const start = req.method === 'POST';
    const old = req.cookies.get('biseo-device')?.value;
    const device =
      old && /^[a-f0-9-]{36}$/.test(old) ? old : crypto.randomUUID();
    const response = await fetch(demoUrl + '/demo-session', {
      method: req.method,
      headers: {
        'x-biseo-local': '1',
        'x-demo-key': demoKey,
        'x-demo-visitor': device,
        authorization: 'Bearer ' + (token ?? ''),
      },
      redirect: 'error',
      cache: 'no-store',
    }).catch(() => null);
    if (!response?.ok)
      return new Response(null, {
        status: response?.status === 429 ? 429 : 503,
      });
    const data: unknown = start ? await response?.json() : null;
    if (
      start &&
      (!data ||
        typeof data !== 'object' ||
        !('token' in data) ||
        typeof data.token !== 'string' ||
        !isDemoToken(data.token) ||
        !('id' in data) ||
        typeof data.id !== 'string')
    )
      return new Response(null, { status: 502 });
    const out = new NextResponse(null, { status: 204 });
    const opts = {
      path: '/',
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict' as const,
      maxAge: start ? 14400 : 0,
    };
    if (start)
      out.cookies.set('biseo-device', device, {
        ...opts,
        httpOnly: true,
        maxAge: 86400,
      });
    out.cookies.set(
      demoCookie,
      data && typeof data === 'object' && 'token' in data
        ? String(data.token)
        : '',
      { ...opts, httpOnly: true },
    );
    out.cookies.set(
      'biseo-visitor',
      data && typeof data === 'object' && 'id' in data ? String(data.id) : '',
      opts,
    );
    return out;
  }
  if (
    !path.every((k) => /^[a-z0-9_-]+$/i.test(k)) ||
    path[0] === 'demo-session'
  )
    return new Response(null, { status: 400 });
  const user = await demoUser(token);
  if (!user || req.headers.get('x-visitor') !== user.id)
    return new Response(null, { status: 401 });
  const headers = new Headers({
    'x-demo-key': demoKey,
    authorization: 'Bearer ' + token,
  });
  for (const key of ['content-type', 'idempotency-key']) {
    const v = req.headers.get(key);
    if (v) headers.set(key, v);
  }
  const response = await fetch(
    demoUrl + '/' + path.join('/') + req.nextUrl.search,
    {
      method: req.method,
      headers,
      body: req.method === 'GET' ? undefined : await req.arrayBuffer(),
      cache: 'no-store',
      redirect: 'error',
      signal: req.signal,
    },
  );
  const result = new Headers({ 'cache-control': 'private, no-store' });
  response.headers.forEach((v, k) => {
    if (k === 'content-type' || k.startsWith('x-ai-') || k === 'retry-after')
      result.set(k, v);
  });
  return new Response(response.body, {
    status: response.status,
    headers: result,
  });
}
export {
  handle as GET,
  handle as POST,
  handle as PATCH,
  handle as DELETE,
  handle as PUT,
};
