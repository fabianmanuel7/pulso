/** Sole egress rule for free-text notes attached to a logged exercise. */
export function sharedWorkoutNote(entry: {
  coachNoteShared?: boolean;
  personalNote?: string;
  notes?: string;
}): string {
  // Current notes take precedence over the legacy field, even when empty.
  // A missing flag on older records never counts as a user's permission.
  const note = entry.personalNote ?? entry.notes;
  return entry.coachNoteShared === true && typeof note === 'string' ? note.trim() : '';
}
