import { api } from '@/lib/api/client';
import type { PaginatedResult } from '@/types/db.types';

// The members endpoint accepts at most 100 rows per request.
export async function activeMemberOptions<T extends { id: string }>() {
  const members = new Map<string, T>();
  let page = 1;
  let totalPages = 1;
  while (page <= totalPages) {
    const result = await api.get<PaginatedResult<T>>(
      `/members?status=active&limit=100&page=${page}`,
    );
    for (const member of result.items) members.set(member.id, member);
    totalPages = result.totalPages;
    page++;
  }
  return { items: Array.from(members.values()) };
}
