import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { resolveLocalLaunch, localBrowserServerOptions } from "../scripts/local-runtime.mjs";

test("daily launcher disables both HMR updates and the reconnecting browser WebSocket", () => {
  const launch = resolveLocalLaunch(["--host", "0.0.0.0", "--port", "5173"]);
  assert.equal(launch.liveReload, false);
  assert.deepEqual(launch.viteArgs, ["--host", "0.0.0.0", "--port", "5173"]);
  assert.deepEqual(localBrowserServerOptions(launch.viteEnv.PKMN_LOCAL_HMR), { hmr: false, ws: false });
});

test("explicit --hmr restores original development behavior and forwards remaining arguments", () => {
  const launch = resolveLocalLaunch(["--host", "0.0.0.0", "--hmr", "--port", "5173"]);
  assert.equal(launch.liveReload, true);
  assert.deepEqual(launch.viteArgs, ["--host", "0.0.0.0", "--port", "5173"]);
  assert.deepEqual(localBrowserServerOptions(launch.viteEnv.PKMN_LOCAL_HMR), {});
});

test("direct Vite, build and preview configurations are unchanged without local mode", () => {
  assert.deepEqual(localBrowserServerOptions(undefined), {});
  assert.deepEqual(localBrowserServerOptions("1"), {});
});

test("launcher passes selected mode only to Vite and retains the existing watcher configuration", () => {
  const launcher = readFileSync(new URL("../scripts/dev.mjs", import.meta.url), "utf8");
  const config = readFileSync(new URL("../vite.config.ts", import.meta.url), "utf8");
  assert.match(launcher, /resolveLocalLaunch\(process\.argv\.slice\(2\)\)/);
  assert.match(launcher, /\[viteCli, \.\.\.localLaunch\.viteArgs\],\s*\{ \.\.\.localEnvironment, \.\.\.localLaunch\.viteEnv \}/);
  assert.match(config, /\.\.\.localBrowserServerOptions\(process\.env\.PKMN_LOCAL_HMR\)/);
  assert.match(config, /champions-jobs\|openvgc-replay-results/);
  assert.match(launcher, /wranglerCli,[\s\S]*?--persist-to[\s\S]*?persistState/);
  assert.match(launcher, /const championsService = await startChampionsService\(\)/);
});
