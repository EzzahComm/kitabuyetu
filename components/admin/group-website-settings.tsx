'use client';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { adminApi } from '@/lib/api/client';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { getErrorMessage } from '@/lib/utils';

type Settings = { slug: string; linkedUrl: string | null; enabled: boolean };
export function GroupWebsiteSettings({ groupId }: { groupId: string }) {
  const path = '/groups/' + groupId + '/website';
  const key = ['admin', 'group-website', groupId];
  const cache = useQueryClient();
  const query = useQuery({ queryKey: key, queryFn: () => adminApi.get<Settings | null>(path), retry: false });
  const write = useMutation({
    mutationFn: (data: Settings) => adminApi.put(path, data),
    onSuccess: async () => {
      await cache.invalidateQueries({ queryKey: key });
    },
  });
  if (query.isError || query.isLoading) return null;
  const data = query.data;
  return (
    <Card className="space-y-3 p-4">
      <h2 className="font-semibold">Website access</h2>
      <p className="text-sm">Enable after confirming the group owns the website or has purchased access.</p>
      <form
        className="flex flex-wrap items-end gap-3"
        key={JSON.stringify(data)}
        onSubmit={(event) => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          write.mutate({
            slug: String(fields.get('slug')).trim(),
            linkedUrl: String(fields.get('linkedUrl')).trim() || null,
            enabled: fields.has('enabled'),
          });
        }}
      >
        <label className="text-sm">
          Hosted site slug
          <Input name="slug" required defaultValue={data?.slug ?? ''} maxLength={80} pattern="[a-z0-9]+(-[a-z0-9]+)*" />
        </label>
        <label className="text-sm">
          Linked website URL
          <Input type="url" name="linkedUrl" defaultValue={data?.linkedUrl ?? ''} />
        </label>
        <label className="flex items-center gap-2 self-center text-sm">
          <input name="enabled" type="checkbox" defaultChecked={data?.enabled ?? true} /> Enabled
        </label>
        <Button type="submit" disabled={write.isPending}>
          Save website access
        </Button>
      </form>
      {write.isError ? (
        <p role="alert">{getErrorMessage(write.error)}</p>
      ) : (
        write.isSuccess && <p role="status">Website access saved.</p>
      )}
    </Card>
  );
}
