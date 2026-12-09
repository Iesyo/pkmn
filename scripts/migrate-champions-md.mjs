/**
 * Windows/Linux local M-D migration. Downloads only pinned upstream sources.
 * Requires desarrollo, unchanged catalog/release artifacts, and a stopped app.
 * The current M-C snapshot/vendor remain installed until both candidates pass.
 */
import { spawnSync, execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { MD_SHOWDOWN_REVISION } from "../lib/champions-md-manifest.mjs";
import { auditChampionsMdCatalog } from "./audit-champions-md.mjs";
import { writePokemonTypeIndex } from "./write-pokemon-type-index.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const node = process.execPath;
const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 18)) throw new Error("M-D requires Node 22.18+ (Showdown upstream).");
const git = (...args) => execFileSync("git",["-C",root,...args],{encoding:"utf8"}).trim();
if (git("branch","--show-current") !== "desarrollo") throw new Error("Use the desarrollo branch.");

const releasePath = resolve(root,"lib/champions-release.json");
const release = JSON.parse(await readFile(releasePath,"utf8"));
if (release.regulation === "M-D") throw new Error("M-D already activated. Run the engine gate to verify it.");
const snapshotPath = resolve(root,"public/data/showdown-dex.json.gz");
const candidatePath = resolve(root,".cache/showdown-dex-m-d.json.gz");
const vendor = resolve(root,"vendor/smogon-calc");
const backupPaths = ["public/data/showdown-dex.json.gz","lib/pokemon-type-index.json","lib/champions-release.json"];
// Only these artifacts are overwritten by activation. Preserve unrelated local changes.
if (git("status","--porcelain","--untracked-files=no","--",...backupPaths)) {
  throw new Error("Local changes in the catalog/release artifacts must be preserved before migration.");
}
const staging = await mkdtemp(resolve(tmpdir(),"pkmn-md-"));
const show = resolve(staging,"showdown");
let installing = false;
const backup = resolve(root,".cache","md-backup-" + Date.now());
const started = Date.now();
let step = 0;
function progress(label) { console.log("\n[M-D " + (++step) + " /8] " + label + " | " + Math.round((Date.now()-started)/1000) + " s elapsed"); }
function run(command,args,cwd=root,shell=false) {
  const result=spawnSync(command,args,{cwd,stdio:"inherit",shell});
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(command+" exited "+result.status);
}
function npm(args,cwd) { run("npm",args,cwd,process.platform === "win32"); }
async function checkout(path,url,revision) {
  await mkdir(path,{recursive:true});
  run("git",["init"],path);
  run("git",["remote","add","origin",url],path);
  run("git",["fetch","--depth=1","origin",revision],path);
  run("git",["checkout","--detach","FETCH_HEAD"],path);
  const head=execFileSync("git",["-C",path,"rev-parse","HEAD"],{encoding:"utf8"}).trim();
  if (head!==revision) throw new Error("Incorrect upstream revision: "+head);
}
async function restore() {
  for (const relative of backupPaths) {
    const target=resolve(root,relative);
    await rm(target,{recursive:true,force:true});
    await cp(resolve(backup,relative),target,{recursive:true,force:true});
  }
}
try {
  progress("Type-check application before generating or replacing any catalog artifacts");
  await access(resolve(root,"node_modules/typescript/bin/tsc"));
  run(node,[resolve(root,"node_modules/typescript/bin/tsc"),"--noEmit"]);
  progress("Checkout pinned Showdown");
  await checkout(show,"https://github.com/smogon/pokemon-showdown.git",MD_SHOWDOWN_REVISION);
  progress("Install and compile Showdown");
  npm(["ci","--ignore-scripts","--no-audit","--no-fund"],show);
  npm(["run","build"],show);
  progress("Generate candidate snapshot and run isolated audit tests");
  run(node,["scripts/update-showdown-data-from-checkout.mjs",show,"--md-candidate"]);
  run(node,["--test","tests/champions-md-audit.test.mjs"]);
  run(node,["scripts/audit-champions-md.mjs",candidatePath]);
  progress("Verify the committed M-D damage engine (no upstream rebuild)");
  run(node,["--test","tests/champions-md-engine.test.mjs"]);
  progress("Validate committed Node and browser engine against the new snapshot");
  run(node,["scripts/check-champions-md-engine.mjs",candidatePath,resolve(vendor,"dist/index.js")]);
  run(node,["scripts/check-champions-md-engine.mjs",candidatePath,resolve(vendor,"dist/browser-entry.mjs")]);
  const snapshot=JSON.parse(gunzipSync(await readFile(candidatePath)).toString("utf8"));
  if (!auditChampionsMdCatalog(snapshot).catalogReady) throw new Error("Incomplete snapshot");
  const megaAbilities={};
  for(const id of snapshot.formats.champions) {
    const species=snapshot.species[id];
    if (!/-Mega(?:-|$)/.test(species.name)) continue;
    const abilities=Object.values(species.championsOverride?.abilities ?? {});
    if (abilities.length) megaAbilities[species.name]=[...new Set(abilities)];
  }
  progress("Back up active artifacts and activate validated M-D release");
  for (const relative of backupPaths) {
    const target=resolve(backup,relative);
    await mkdir(dirname(target),{recursive:true});
    await cp(resolve(root,relative),target,{recursive:true});
  }
  // No application process should be reading these files during replacement.
  installing=true;
  // The committed runtime already covers M-D and includes Champions-specific
  // mechanics. Do not overwrite it with an unvalidated upstream build.
  await cp(candidatePath,snapshotPath);
  await writePokemonTypeIndex(snapshot);
  await writeFile(releasePath,JSON.stringify({regulation:"M-D",megaAbilities,vgcPastesMdGid:"",showdownRevision:MD_SHOWDOWN_REVISION,calcRevision:"111407c919c2c886688db704ae97376e768b72e4",calcOverlay:"md2"},null,2)+"\n");
  progress("Validate installed release and type-check application");
  run(node,["scripts/audit-champions-md.mjs",snapshotPath]);
  run(node,["scripts/check-champions-md-engine.mjs",snapshotPath,resolve(vendor,"dist/index.js")]);
  // npm's local file dependency is normally a symlink/junction. Refuse a
  // stale detached copy rather than silently testing a different engine.
  const installed=resolve(root,"node_modules/@smogon/calc");
  const link=await realpath(installed).catch(()=>null);
  if (!link || link !== await realpath(vendor)) {
    throw new Error("Run npm install in the project first so @smogon/calc links to vendor/smogon-calc, then retry.");
  }
  run(node,["scripts/check-champions-md-engine.mjs",snapshotPath,resolve(installed,"dist/index.js")]);
  await access(resolve(root,"node_modules/typescript/bin/tsc"));
  run(node,[resolve(root,"node_modules/typescript/bin/tsc"),"--noEmit"]);
  installing=false;
  console.log("\nM-D ACTIVE locally. Candidate gates and TypeScript passed.");
  console.log("Backup of M-C: "+backup);
  console.log("Run npm run dev for local/LAN testing. Generated artifacts are local changes; do not promote main before smoke testing.");
} catch(error) {
  if (installing) {
    console.error("Activation failed; restoring M-C artifacts.");
    await restore();
  }
  console.error("M-D migration failed:",error.message);
  console.error("Diagnostic staging retained at "+staging);
  process.exitCode=1;
}
if (!process.exitCode) await rm(staging,{recursive:true,force:true});
