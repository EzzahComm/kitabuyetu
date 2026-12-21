'use client';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { isTenantUser, useAuth } from '@/lib/auth/context';
import { api } from '@/lib/api/client';
import type { GroupWebsite } from '@/lib/group-website';

export function WebsiteManagerLink() {
  const { user, accessToken } = useAuth();
  const id = isTenantUser(user) ? user.groupId : undefined;
  const state = useQuery({
    queryKey: ['group-website', id],
    enabled: !!id && !!accessToken,
    queryFn: () => api.get<GroupWebsite>('/website'),
    retry: false,
    staleTime: 30000,
  });
  if (!id || state.isError || state.data?.organizationId !== id) return null;
  return (
    <Link className="text-sm underline" href="/website-manager">
      Website manager
    </Link>
  );
}
