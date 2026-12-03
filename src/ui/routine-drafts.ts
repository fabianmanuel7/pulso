import type { RoutineItem } from '@/domain/types';
import type { RoutineEditDraft } from './routines-helpers';

export type EditorTarget =
  | { kind: 'new' }
  | { kind: 'routine'; id: string }
  | { kind: 'day'; draft: RoutineEditDraft };

export interface EditorFields {
  name: string;
  focus: string;
  notes: string;
  items: RoutineItem[];
}

export function editorKey(target: EditorTarget): string {
  if (target.kind === 'day') return `day:${target.draft.iso}`;
  if (target.kind === 'routine') return `routine:${target.id}`;
  return 'new';
}

export function makeRoutineDrafts() {
  const open = new Map<string, EditorTarget>();
  const fields = new Map<string, Map<string, EditorFields>>();
  return {
    current(profileId: string): EditorTarget | null {
      return open.get(profileId) ?? null;
    },
    select(profileId: string, target: EditorTarget): void {
      open.set(profileId, target);
    },
    read(profileId: string, target: EditorTarget): EditorFields | undefined {
      return fields.get(profileId)?.get(editorKey(target));
    },
    write(profileId: string, target: EditorTarget, draft: EditorFields): void {
      let profile = fields.get(profileId);
      if (!profile) {
        profile = new Map<string, EditorFields>();
        fields.set(profileId, profile);
      }
      profile.set(editorKey(target), draft);
    },
    close(profileId: string, target: EditorTarget): void {
      const key = editorKey(target);
      const selected = open.get(profileId);
      if (selected && editorKey(selected) === key) open.delete(profileId);
      const profile = fields.get(profileId);
      if (profile?.delete(key) && !profile.size) fields.delete(profileId);
    },
  };
}

/** Blank/new, routine and dated drafts are never written to localStorage. */
export const routineDrafts = makeRoutineDrafts();
