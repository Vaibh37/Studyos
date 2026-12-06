import { offlineShell } from "./scripts/offlineShell.mjs";
import { documentEngineAssets } from "./scripts/documentEngineAssets.mjs";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Serve the same static marketing URLs locally and on Vercel.
const publicFeaturePaths = new Set(["/study-planner","/focus-timer","/study-groups","/notes","/progress","/start","/comeback"]);
export function featurePages() {
  const rewrite = (req, _res, next) => {
    const [pathname, query] = (req.url || "").split(/\?(.*)/s);
    const featurePath = pathname === "/comeback/" ? "/comeback" : pathname;
    if (publicFeaturePaths.has(featurePath)) {
      req.url = "/seo" + featurePath + ".html" + (query ? "?" + query : "");
    }
    next();
  };
  return {
    name: "studyos-public-features",
    configureServer(server) { server.middlewares.use(rewrite); },
    configurePreviewServer(server) { server.middlewares.use(rewrite); },
  };
}

export default defineConfig({
  plugins: [
    react(),
    featurePages(),
    documentEngineAssets(),
    offlineShell(),
  ],

  server: {
    port: 5173,
    strictPort: true,
  },

  preview: {
    port: 4173,
    strictPort: true,
  },
});
