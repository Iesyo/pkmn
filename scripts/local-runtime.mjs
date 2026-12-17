// Local daily use should not be connected to Vite's development reload channel.
// Direct Vite/build/preview invocations keep their existing configuration.
export function resolveLocalLaunch(argv) {
  const liveReload = argv.includes("--hmr");
  return {
    liveReload,
    viteArgs: argv.filter((arg) => arg !== "--hmr"),
    viteEnv: { PKMN_LOCAL_HMR: liveReload ? "1" : "0" },
  };
}

/** @param {string | undefined} mode
 * @returns {{ hmr?: false, ws?: false }}
 */
export function localBrowserServerOptions(mode) {
  // Vite 8's client reloads after its development WebSocket reconnects.
  // Disable the channel as well as hot updates, not merely the HMR overlay.
  return mode === "0" ? { hmr: false, ws: false } : {};
}
