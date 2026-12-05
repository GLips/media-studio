import { Button, Group, Popover, Stack } from '@mantine/core';
import { BookmarkPlus } from 'lucide-react';
import { useState } from 'react';
import { REVIEW_ID_BYTES, reviewIdOfBytes } from '#lib/output/review/models/review-threads.ts';
import type { TuningTake, TuningValues } from '#lib/platform/tuning/models/tuning.ts';
import { TextInput } from '#web/shared/ui/text-input.tsx';

/** Freeze what was showing when the naming field opened, even if the candidate changes before Return. */
export function TuningCompareKeep({ values, nextName, keep, disabled }: {
  values: TuningValues; nextName: string; keep: (take: TuningTake) => Promise<boolean>; disabled: boolean;
}) {
  const [draft, setDraft] = useState<TuningTake | null>(null);
  async function submit() {
    if (draft && !disabled && draft.label.trim() && await keep({ ...draft, label: draft.label.trim() })) setDraft(null);
  }
  return <Popover opened={draft !== null} onDismiss={() => setDraft(null)} trapFocus returnFocus position="bottom-end" withinPortal>
    <Popover.Target><Button disabled={disabled} leftSection={<BookmarkPlus size={14}/>} onClick={() => setDraft({ key: reviewIdOfBytes(crypto.getRandomValues(new Uint8Array(REVIEW_ID_BYTES))), label: nextName, values })}>Keep Current</Button></Popover.Target>
    <Popover.Dropdown>{draft && <form onSubmit={event => { event.preventDefault(); void submit(); }}><Stack gap="gap"><TextInput data-autofocus label="Take name" size="xs" value={draft.label} onFocus={event => event.currentTarget.select()} onChange={event => setDraft({ ...draft, label: event.currentTarget.value })}/>
      <Group justify="flex-end" gap="tight"><Button onClick={() => setDraft(null)}>Cancel</Button><Button type="submit" disabled={disabled || !draft.label.trim()}>Keep</Button></Group>
    </Stack></form>}</Popover.Dropdown>
  </Popover>;
}
