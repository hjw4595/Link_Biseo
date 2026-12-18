import { cookies } from 'next/headers';
import { demoUser, demoCookie } from './demo-server';
import { cache } from 'react';
import { createClient } from '@/lib/supabase/server';

export const verifiedUser = cache(async () => {
  try {
    const guest = await demoUser((await cookies()).get(demoCookie)?.value);
    if (guest) return { user: guest, error: null };
    const supabase = await createClient();
    const { data, error } = await supabase.auth.getUser();
    return { user: error ? null : data.user, error: error ? 'session' : null };
  } catch {
    return { user: null, error: 'configuration' };
  }
});
