export type SharedPlayerFields = { name: string; number: string; position: string; photo: string; active?: boolean };
export type MergeResult = { kind: "unchanged" | "to-live" | "to-exercises"; value: SharedPlayerFields } | { kind: "conflict"; live: SharedPlayerFields; exercises: SharedPlayerFields };

/** A three-way comparison prevents one application from silently overwriting
 * edits made in the other since their last confirmed synchronization. */
export function comparePlayerChanges(base: SharedPlayerFields | null, live: SharedPlayerFields, exercises: SharedPlayerFields): MergeResult {
  const same = (a: SharedPlayerFields, b: SharedPlayerFields) => a.name === b.name && a.number === b.number && a.position === b.position && a.photo === b.photo && (a.active ?? true) === (b.active ?? true);
  if (same(live, exercises)) return { kind: "unchanged", value: live };
  if (!base) return { kind: "conflict", live, exercises };
  const liveChanged = !same(live, base);
  const exercisesChanged = !same(exercises, base);
  if (liveChanged && !exercisesChanged) return { kind: "to-exercises", value: live };
  if (exercisesChanged && !liveChanged) return { kind: "to-live", value: exercises };
  return { kind: "conflict", live, exercises };
}
