import vinext from "vinext";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { defineConfig, type PluginOption, type UserConfig } from "vite";
import { sites } from "./build/sites-vite-plugin";
import { localBrowserServerOptions } from "./scripts/local-runtime.mjs";

const SITE_CREATOR_PLACEHOLDER_DATABASE_ID =
  "00000000-0000-4000-8000-000000000000";
const D1_BINDING = "DB";

// macOS Seatbelt blocks FSEvents, so Codex previews need polling for HMR.
const isCodexSeatbeltSandbox = process.env.CODEX_SANDBOX === "seatbelt";

const localBindingConfig = {
  main: "./worker/index.ts",
  compatibility_flags: ["nodejs_compat"],
  // The VPS runtime injects the real persistent D1 state. No Sites project
  // metadata is required to keep the local Cloudflare binding available.
  d1_databases: [
    {
      binding: D1_BINDING,
      database_name: "site-creator-d1",
      database_id: SITE_CREATOR_PLACEHOLDER_DATABASE_ID,
    },
  ],
  r2_buckets: [],
};

export default defineConfig(async (): Promise<UserConfig> => {
  // Keep Wrangler and Miniflare state project-local by default. The VPS sets
  // PKMN_PERSIST_PATH so D1 lives outside the Git checkout and runtime swap.
  const persistStatePath = process.env.PKMN_PERSIST_PATH?.trim();
  process.env.WRANGLER_WRITE_LOGS ??= "false";
  process.env.WRANGLER_LOG_PATH ??= ".wrangler/logs";
  process.env.MINIFLARE_REGISTRY_PATH ??= ".wrangler/registry";

  // Wrangler snapshots its log path while the Cloudflare plugin is imported.
  const { cloudflare } = await import("@cloudflare/vite-plugin");

  return {
    server: {
      host: "0.0.0.0",
      allowedHosts: ["terminal.local"],
      ...localBrowserServerOptions(process.env.PKMN_LOCAL_HMR),
      watch: {
        // The Python queue creates and moves temporary files here. Watching
        // them on Windows can throw EBUSY and terminate the Vite server.
        ignored: (path) => /(?:^|[/\\])data[/\\](?:champions-jobs|openvgc-replay-results)(?:[/\\]|$)/i.test(path),
        ...(isCodexSeatbeltSandbox ? { useFsEvents: false, usePolling: true } : {}),
      },
    },
    preview: {
      host: "127.0.0.1",
      port: 3200,
      strictPort: true,
      // The preview server is loopback-only and is intended to sit behind the
      // VPS Cloudflare Tunnel, whose public hostname is configured separately.
      allowedHosts: true,
    },
    plugins: [
      {
        name: "pkmn-bundled-team-validation-snapshot",
        resolveId(id) { if (id === "virtual:pkmn-showdown-snapshot") return "\0" + id; },
        async load(id) {
          if (id !== "\0virtual:pkmn-showdown-snapshot") return;
          const path = fileURLToPath(new URL("./public/data/showdown-dex.json.gz", import.meta.url));
          this.addWatchFile(path);
          return "export default " + JSON.stringify((await readFile(path)).toString("base64")) + ";";
        },
      },
      vinext(),
      sites(),
      cloudflare({
        viteEnvironment: { name: "rsc", childEnvironments: ["ssr"] },
        config: localBindingConfig,
        persistState: persistStatePath ? { path: persistStatePath } : true,
        inspectorPort: false,
      }) as unknown as PluginOption,
    ],
  };
});
