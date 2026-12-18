import type { User } from '@supabase/supabase-js';
export const demoUrl =
  process.env.DEMO_API_ORIGIN ||
  (process.env.NODE_ENV === 'development' ? 'http://127.0.0.1:3004' : '');
export const demoKey = process.env.DEMO_SESSION_SECRET || '';
export const demoEnabled =
  process.env.NODE_ENV === 'development' ||
  (demoKey.length >= 32 && /^https:\/\/[a-z0-9.-]+\.run\.app$/.test(demoUrl));
export const isDemoToken = (value: string) =>
  /^demo\.[\w-]{43}\.guest$/.test(value) ||
  (process.env.NODE_ENV === 'development' &&
    /^demo\.[\w-]{43}\.local$/.test(value));
export const demoCookie = 'biseo-demo';
export async function demoUser(token?: string): Promise<User | null> {
  if (!demoEnabled || !token || !isDemoToken(token)) return null;
  try {
    const res = await fetch(demoUrl + '/auth/me', {
      cache: 'no-store',
      redirect: 'error',
      headers: { 'x-demo-key': demoKey, authorization: 'Bearer ' + token },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return null;
    const data: unknown = await res.json();
    if (
      !data ||
      typeof data !== 'object' ||
      !('id' in data) ||
      typeof data.id !== 'string' ||
      !/^([a-f0-9]{8}-[a-f0-9-]{27})$/.test(data.id)
    )
      return null;
    return {
      id: data.id,
      app_metadata: { provider: 'local-demo' },
      user_metadata: { full_name: '내 체험 공간' },
      aud: 'authenticated',
      created_at: '',
      role: 'authenticated',
    };
  } catch {
    return null;
  }
}
