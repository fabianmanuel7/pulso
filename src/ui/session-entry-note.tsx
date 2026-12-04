import type { Session, SessionEntry } from '@/domain/types';

type Note = { kind: 'personal' | 'legacy'; text: string };

const noteText = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/** Display-only: do not use this to decide what may be shared with the Coach. */
export function sessionEntryNote(entry: SessionEntry, plan?: Session['plan']): Note | null {
  if (typeof entry.personalNote === 'string') {
    const text = noteText(entry.personalNote);
    return text ? { kind: 'personal', text } : null;
  }

  // In older backups, `notes` could contain the user's text or a routine cue.
  // Skip known cues; only label the remaining historical text as a record.
  const text = noteText(entry.notes);
  if (!text || text === noteText(entry.cue)) return null;
  if (Array.isArray(plan) && plan.some((item) => item?.exId === entry.exId && noteText(item.notes) === text)) {
    return null;
  }
  return { kind: 'legacy', text };
}

export function SessionEntryNote({ entry, plan }: { entry: SessionEntry; plan?: Session['plan'] }) {
  const note = sessionEntryNote(entry, plan);
  if (!note) return null;
  return (
    <p class="pg2-entry-note">
      <strong>{note.kind === 'personal' ? 'Nota personal:' : 'Nota del registro antiguo:'}</strong>{' '}
      {note.text}
    </p>
  );
}
