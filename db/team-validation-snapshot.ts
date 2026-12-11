import { getStoredShowdownSnapshotBytes } from "./showdown-snapshot";
import { validateSnapshot, type ShowdownSnapshot } from "@/lib/showdown-data";

let bundled: Promise<ShowdownSnapshot> | undefined;

async function decode(bytes: Uint8Array) {
  const body = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(body).set(bytes);
  const stream = new Blob([body]).stream().pipeThrough(new DecompressionStream("gzip"));
  return validateSnapshot(JSON.parse(await new Response(stream).text()));
}

export async function loadTeamValidationSnapshot() {
  // Match the browser's source precedence: persisted refresh, then the
  // exact bundled gzip. Never trust a snapshot sent in the request body.
  const stored = await getStoredShowdownSnapshotBytes();
  if (stored) {
    try { return await decode(stored); }
    catch (error) { console.warn("Invalid persisted team validation snapshot", error); }
  }
  if (!bundled) {
    bundled = import("virtual:pkmn-showdown-snapshot")
      .then(({ default: base64 }) => decode(Uint8Array.from(atob(base64), char => char.charCodeAt(0))))
      .catch(error => { bundled = undefined; throw error; });
  }
  return bundled;
}
