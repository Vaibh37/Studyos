import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { androidCloudConfig } from "./scripts/android-cloud-config.mjs";

// Serve the same static marketing URLs locally and on Vercel.
const publicFeaturePaths = new Set(["/study-planner","/focus-timer","/study-groups","/notes","/progress","/start"]);
function featurePages() {
  const rewrite = (req, _res, next) => {
    const [pathname, query] = (req.url || "").split(/\?(.*)/s);
    if (publicFeaturePaths.has(pathname)) {
      req.url = "/seo" + pathname + ".html" + (query ? "?" + query : "");
    }
    next();
  };
  return {
    name: "studyos-public-features",
    configureServer(server) { server.middlewares.use(rewrite); },
    configurePreviewServer(server) { server.middlewares.use(rewrite); },
  };
}

const androidAliases = [
  [/^(?:\.\/|\.\.\/)firebase(?:\.js)?$/, "./src/firebase.android.js"],
  [/^(?:\.\.\/services\/|\.\/)webAuthSdk(?:\.js)?$/, "./src/services/webAuthSdk.android.js"],
  [/^(?:\.\.\/services\/|\.\/services\/|\.\/)appCheck(?:\.js)?$/, "./src/services/appCheck.android.js"],
  [/^\.\.\/components\/WorkspaceOnboarding(?:\.jsx)?$/, "./src/components/AndroidWorkspaceOnboarding.jsx"],
  [/^\.\.\/components\/Sidebar(?:\.jsx)?$/, "./src/components/Sidebar.android.jsx"],
].map(([find, path]) => ({ find, replacement: fileURLToPath(new URL(path, import.meta.url)) }));

function nativeBundleGuard() {
  return {
    name: "studyos-native-bundle-guard",
    generateBundle(_, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== "chunk") continue;
        for (const id of Object.keys(chunk.modules)) {
          if (/\/node_modules\/(?:@firebase\/|firebase\/)/.test(id)) {
            this.error("Android must use native Firebase, not its web SDK: " + id);
          }
        }
      }
    },
  };
}

export default defineConfig(({ mode }) => {
  if (mode === "android") androidCloudConfig();
  return {
    plugins: [
      react(),
      featurePages(),
      ...(mode === "android" ? [nativeBundleGuard()] : []),
    ],

    resolve: { alias: mode === "android" ? androidAliases : [] },

    server: {
      port: 5173,
      strictPort: true,
    },

    preview: {
      port: 4173,
      strictPort: true,
    },
  };
});
