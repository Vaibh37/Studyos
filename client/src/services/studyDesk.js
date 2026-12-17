export const DEFAULT_DESK = Object.freeze({ character: "classic", lamp: "angle", activity: "writing", accessory: "books", encouragement: false });
export const DESK_CHOICES = {
  character: [{ value: "classic", label: "Classic" }, { value: "short", label: "Short hair" }, { value: "long", label: "Long hair" }],
  lamp: [{ value: "angle", label: "Architect" }, { value: "round", label: "Round" }, { value: "lantern", label: "Lantern" }],
  activity: [{ value: "writing", label: "Writing" }, { value: "reading", label: "Reading" }, { value: "typing", label: "Typing" }],
  accessory: [{ value: "books", label: "Books" }, { value: "none", label: "Minimal" }, { value: "plant", label: "Plant", unlock: 3 }, { value: "bonsai", label: "Bonsai", unlock: 10 }],
};
export function normalizeDesk(value, progress = 10) {
  const result = { ...DEFAULT_DESK };
  for (const [key, choices] of Object.entries(DESK_CHOICES)) {
    if (choices.some(choice => choice.value === value?.[key] && (!choice.unlock || choice.unlock <= progress))) result[key] = value[key];
  }
  result.encouragement = value?.encouragement === true;
  return result;
}

// A room clock tick or a fresh presence snapshot need not redraw unchanged
// artwork. Encouragement belongs to the participant controls, not the SVG.
export function sameDeskVisualProps(previous, next) {
  if (previous.status !== next.status) return false;
  const a = previous.appearance, b = next.appearance;
  return a === b || (
    a?.character === b?.character && a?.lamp === b?.lamp &&
    a?.activity === b?.activity && a?.accessory === b?.accessory
  );
}
const keyFor = uid => "studyos_desk:" + uid;
export function readDesk(storage, uid) {
  if (!uid) return { ...DEFAULT_DESK };
  try { return normalizeDesk(JSON.parse(storage.getItem(keyFor(uid)))); } catch { return { ...DEFAULT_DESK }; }
}
export function writeDesk(storage, uid, desk) {
  try { if (uid) storage.setItem(keyFor(uid), JSON.stringify(normalizeDesk(desk))); } catch { /* Optional local preference. */ }
}
