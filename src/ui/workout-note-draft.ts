export interface WorkoutNoteDraft {
  text: string;
  share: boolean;
}

/** Consent covers only the effective text selected when the box was checked. */
export function updateWorkoutNoteText(draft: WorkoutNoteDraft, text: string): WorkoutNoteDraft {
  return { text, share: draft.share && text.trim() === draft.text.trim() };
}
