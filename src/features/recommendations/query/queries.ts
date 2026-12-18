'use client';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/features/auth/auth-provider';
import { createClient } from '@/lib/supabase/client';
import { getRecommendationContext } from '@/lib/api/tool-recommendations';
import { recommendationQueryKeys } from './keys';

export function useRecommendationContext(enabled: boolean) {
  const { user } = useAuth();
  return useQuery({
    queryKey: recommendationQueryKeys.context(user.id),
    queryFn: ({ signal }) =>
      getRecommendationContext(createClient(), user.id, signal),
    enabled,
    staleTime: 0,
    refetchOnMount: 'always',
    retry: false,
  });
}
