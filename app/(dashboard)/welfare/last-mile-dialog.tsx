'use client';
import { useWords } from './language';

import { useState, type FormEvent } from 'react';
import { useQuery, useMutation } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import { api } from '@/lib/api/client';
import { getErrorMessage } from '@/lib/utils';
import { LAST_MILE_RELATIONSHIPS, type LastMileNomination, type SaveLastMileNomination } from '@/lib/welfare/last-mile';

const path = '/welfare/last-mile';

export function LastMileDialog({
  groupId,
  memberId,
  onClose,
}: {
  groupId: string;
  memberId: string;
  onClose: () => void;
}) {
  const tr = useWords();
  const queryKey = ['last-mile-nomination', groupId, memberId] as const;
  const { toast } = useToast();
  const nomination = useQuery({
    queryKey,
    queryFn: () => api.get<LastMileNomination | null>(path),
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const save = useMutation({
    mutationFn: (input: SaveLastMileNomination) => api.put<LastMileNomination>(path, input),
    onSuccess: () => {
      toast({ title: tr('Last Mile nomination saved') });
      onClose();
    },
  });

  return (
    <Dialog open onOpenChange={(open) => !open && !save.isPending && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{tr('Last Mile beneficiaries')}</DialogTitle>
          <DialogDescription>
            {tr('Enter relatives by full name and choose one primary nominee to receive the benefit when you die.')}
          </DialogDescription>
        </DialogHeader>
        {nomination.isPending && <p role="status">{tr('Loading nomination…')}</p>}
        {nomination.isError && (
          <div className="space-y-2">
            <p role="alert">{getErrorMessage(nomination.error)}</p>
            <Button variant="outline" onClick={() => nomination.refetch()}>
              {tr('Retry')}
            </Button>
          </div>
        )}
        {nomination.isSuccess && (
          <NominationForm
            key={nomination.data?.revisionId ?? 'new'}
            nomination={nomination.data}
            busy={save.isPending}
            error={save.error}
            onSave={save.mutate}
            onClose={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function NominationForm({
  nomination,
  busy,
  error,
  onSave,
  onClose,
}: {
  nomination: LastMileNomination | null;
  busy: boolean;
  error: Error | null;
  onSave: (input: SaveLastMileNomination) => void;
  onClose: () => void;
}) {
  const tr = useWords();
  const [names, setNames] = useState(() =>
    LAST_MILE_RELATIONSHIPS.map((_, index) => nomination?.nomineeNames[index] ?? ''),
  );
  const [primary, setPrimary] = useState(nomination?.primarySlot ?? 0);
  const [selectionError, setSelectionError] = useState(false);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nomineeNames = names.map((name) => name.trim() || null);
    if (!nomineeNames[primary - 1]) {
      setSelectionError(true);
      return;
    }
    setSelectionError(false);
    onSave({ revisionId: nomination?.revisionId ?? null, nomineeNames, primarySlot: primary });
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <fieldset disabled={busy} className="space-y-3">
        <legend className="mb-2 text-sm font-medium">{tr('Relatives and primary nominee')}</legend>
        {LAST_MILE_RELATIONSHIPS.map((relationship, index) => (
          <div key={tr(relationship)} className="grid grid-cols-[1fr_auto] items-end gap-3">
            <div className="space-y-1">
              <Label htmlFor={`last-mile-name-${index}`}>{relationship}</Label>
              <Input
                id={`last-mile-name-${index}`}
                maxLength={120}
                value={names[index]}
                onChange={(event) => {
                  const name = event.target.value;
                  setNames((previous) => previous.map((value, slot) => (slot === index ? name : value)));
                  if (primary === index + 1 && !name.trim()) setPrimary(0);
                }}
              />
            </div>
            <label className="flex min-h-9 items-center gap-2 text-sm">
              <input
                type="radio"
                name="last-mile-primary"
                aria-label={`Choose ${tr(relationship)} as primary nominee`}
                disabled={!names[index].trim()}
                checked={primary === index + 1}
                onChange={() => {
                  setPrimary(index + 1);
                  setSelectionError(false);
                }}
              />
              {tr('Primary')}
            </label>
          </div>
        ))}
      </fieldset>
      {selectionError && (
        <p role="alert" className="text-sm text-destructive">
          {tr('Choose one primary nominee.')}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {getErrorMessage(error)}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
          {tr('Cancel')}
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? tr('Saving…') : tr('Save nomination')}
        </Button>
      </DialogFooter>
    </form>
  );
}
