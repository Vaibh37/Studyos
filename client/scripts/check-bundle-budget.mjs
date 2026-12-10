// Run after a production build with --manifest. Count each shared JS/CSS
// dependency once, rather than treating every dynamically split page as eager.
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import assert from "node:assert/strict";

const dist = new URL("../dist/", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL(".vite/manifest.json", dist), "utf8"));
const sizes = new Map();
const size = file => {
  if (!sizes.has(file)) sizes.set(file, gzipSync(readFileSync(new URL(file, dist))).length);
  return sizes.get(file);
};
function closure(entries) {
  const visited = new Set(), files = new Set();
  function visit(key) {
    if (visited.has(key)) return;
    visited.add(key);
    const entry = manifest[key];
    assert(entry, "Missing manifest entry: " + key);
    files.add(entry.file);
    for (const css of entry.css || []) files.add(css);
    for (const dependency of entry.imports || []) visit(dependency);
  }
  entries.forEach(visit);
  return { visited, files, gzip: [...files].reduce((total, file) => total + size(file), 0) };
}

const shell = "src/pages/StudyApp.jsx";
const tour = "src/components/WorkspaceOnboarding.jsx";
const base = ["index.html", shell, "src/components/StreakFlame.jsx"];
const budgets = [
  ["Landing", ["index.html", "src/pages/Landing.jsx"], 165],
  ["Dashboard", [...base, "src/pages/Dashboard.jsx"], 200],
  ["Tasks", [...base, "src/pages/Tasks.jsx"], 220],
  ["Flashcards", [...base, "src/pages/Flashcards.jsx"], 203],
  ["Notes", [...base, "src/pages/Notes.jsx"], 210],
  ["Settings", [...base, "src/pages/Settings.jsx"], 240],
  ["Focus / Study Rooms", [...base, "src/pages/StudyRooms.jsx"], 240],
];
for (const [label, entries, maxKiB] of budgets) {
  const result = closure(entries);
  const kib = result.gzip / 1024;
  console.log(label + ": " + kib.toFixed(1) + " KiB gzip / " + maxKiB + " KiB budget");
  assert(kib <= maxKiB, label + " exceeds the cold-route asset budget");
  assert(!result.visited.has("src/services/guestMigration.js"), label + " unnecessarily includes guest upload code");
  assert(!result.visited.has("src/services/japaneseDecks.js"), label + " unnecessarily includes optional Japanese starter cards");
  assert(!result.visited.has(tour), label + " unnecessarily includes onboarding");
  assert(!result.visited.has("src/components/WorkspaceSearch.jsx"), label + " unnecessarily includes workspace search");
  assert(!result.visited.has("src/components/mobile/MobileMoreSheet.jsx"), label + " unnecessarily includes the mobile More sheet");
  assert(!result.visited.has("src/components/RichNoteEditor.jsx"), label + " unnecessarily includes the rich editor");
  assert(!result.visited.has("src/components/OptionalAnalytics.jsx"), label + " unnecessarily includes the optional public analytics controller");
}
assert(manifest["src/components/OptionalAnalytics.jsx"]?.isDynamicEntry, "Public analytics controller must remain a lazy module");
assert(manifest["src/services/guestMigration.js"]?.isDynamicEntry, "Guest uploads must remain a lazy module");
assert(manifest["src/services/japaneseDecks.js"]?.isDynamicEntry, "Starter cards must remain a lazy module");
assert(manifest[tour]?.isDynamicEntry, "Onboarding must remain a lazy module");
const shellCss = manifest[shell].css || [];
const rawCss = shellCss.reduce((total, file) => total + readFileSync(new URL(file, dist)).length, 0);
assert(rawCss < 72 * 1024, "Shared workspace CSS exceeds the 72 KiB budget");
console.log("Shared workspace CSS: " + (rawCss / 1024).toFixed(1) + " KiB raw");
