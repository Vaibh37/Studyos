import { loadModuleWithDeadline } from "./deadline.js";

// A public-code-only resource: never cache account state or private data.
// Reuse the exact in-flight import and expose fulfilled modules synchronously.
export function createModuleResource(loader, loadWithDeadline = loadModuleWithDeadline) {
  let flight, loaded;
  function load() {
    if (!flight) {
      flight = loadWithDeadline(loader).then(module => {
        loaded = module;
        return module;
      }).catch(error => {
        flight = undefined;
        throw error;
      });
    }
    return flight;
  }
  return { load, peek: () => loaded, started: () => Boolean(flight) };
}
