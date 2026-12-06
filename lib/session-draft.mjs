// Per-tab recovery storage. Never publish a draft as a saved team/version.
const PREFIX = "pkmn.session.v1.";
export function readSessionDraft(storage, key, validate) {
  try {
    const raw = storage.getItem(PREFIX + key);
    if (!raw) return null;
    const value = JSON.parse(raw);
    return validate(value) ? value : null;
  } catch { return null; }
}
export function writeSessionDraft(storage, key, value) {
  try {
    storage.setItem(PREFIX + key, JSON.stringify(value));
    return true;
  } catch { return false; }
}
export function browserSessionStorage() {
  try { return typeof window === "undefined" ? null : window.sessionStorage; }
  catch { return null; }
}
