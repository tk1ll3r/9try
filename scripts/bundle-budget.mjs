// What a phone downloads before it can show a screen, read from the build's manifest (dist/.vite/manifest.json).
// Stages: the page's own script, then sign-in, then the signed-in app, then the first screen (the home screen:
// Mode on top, with the feed's code loading after it, since 2026-11-12). Each stage counts
// the files its static imports pull in that the stages before it did not, and their gzip size.
//   node scripts/bundle-budget.mjs            prints the stages
//   node scripts/bundle-budget.mjs --check    also fails when the signed-in boot is over budget
//   node scripts/bundle-budget.mjs --json out.json
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { join } from "node:path";

const dist = "dist";
const manifest = JSON.parse(readFileSync(join(dist, ".vite/manifest.json"), "utf8"));
// A guard against growth, set just above the release of 2026-11-07 (292.5 kB in 103 files; 333.6 kB in 104 before
// plan 3). The goal stays 200 kB: it needs every module's services to load with its first screen.
// 2026-11-20: 310 → 311 kB and 110 → 111 files for pinned posts and the admin's post menu on the home feed
// (the chat and game repositories had already been made lazy to make room for the public channel and Ma sói).
const budget = { signedInGzipKb: 311, signedInFiles: 111 };

const byFile = new Map(Object.entries(manifest).map(([key, chunk]) => [chunk.file, { key, ...chunk }]));
const find = test => Object.entries(manifest).find(([key]) => test(key))?.[1];
const gz = file => gzipSync(readFileSync(join(dist, file))).length;

/** Every file a chunk loads before it runs: itself, its static imports and their CSS. */
function closure(chunk, seen = new Set()) {
  if (!chunk || seen.has(chunk.file)) return seen;
  seen.add(chunk.file);
  for (const css of chunk.css ?? []) seen.add(css);
  for (const key of chunk.imports ?? []) closure(manifest[key], seen);
  return seen;
}

const entry = find(key => key === "index.html");
const stages = [
  ["entry", entry],
  ["auth", find(key => key.endsWith("app/AuthenticatedApp.tsx"))],
  ["signed-in", find(key => key.endsWith("app/SignedInApp.tsx"))],
  ["home", find(key => key.endsWith("home/presentation/HomePage.tsx"))],
];

const loaded = new Set();
const report = [];
for (const [name, chunk] of stages) {
  if (!chunk) { report.push({ name, missing: true }); continue; }
  const files = [...closure(chunk)].filter(file => !loaded.has(file));
  files.forEach(file => loaded.add(file));
  const raw = files.reduce((sum, file) => sum + statSync(join(dist, file)).size, 0);
  const gzip = files.reduce((sum, file) => sum + gz(file), 0);
  report.push({ name, files: files.length, rawKb: +(raw / 1024).toFixed(1), gzipKb: +(gzip / 1024).toFixed(1) });
}
const total = report.filter(stage => !stage.missing).reduce((sum, stage) => ({ files: sum.files + stage.files, gzipKb: +(sum.gzipKb + stage.gzipKb).toFixed(1) }), { files: 0, gzipKb: 0 });

// What the service worker downloads at install: every file it lists in its precache.
const sw = readFileSync(join(dist, "sw.js"), "utf8");
const precached = [...sw.matchAll(/url:"([^"]+)"/g)].map(match => match[1].replace(/^\//, ""));
const precacheKb = +(precached.reduce((sum, file) => { try { return sum + statSync(join(dist, file)).size; } catch { return sum; } }, 0) / 1024).toFixed(1);
const biggest = readdirSync(join(dist, "assets")).map(file => [file, statSync(join(dist, "assets", file)).size]).sort((a, b) => b[1] - a[1]).slice(0, 8)
  .map(([file, size]) => `${file} ${(size / 1024).toFixed(0)} kB`);

for (const stage of report) console.log(stage.missing ? `${stage.name}: not found` : `${stage.name.padEnd(10)} ${String(stage.files).padStart(3)} files  ${String(stage.rawKb).padStart(7)} kB raw  ${String(stage.gzipKb).padStart(6)} kB gzip`);
console.log(`to Home    ${String(total.files).padStart(3)} files  ${String(total.gzipKb).padStart(25)} kB gzip`);
console.log(`precache   ${String(precached.length).padStart(3)} files  ${String(precacheKb).padStart(7)} kB raw`);
console.log(`largest    ${biggest.join(", ")}`);

const json = process.argv.indexOf("--json");
if (json > 0) writeFileSync(process.argv[json + 1], JSON.stringify({ date: new Date().toISOString(), stages: report, toFirstScreen: total, precache: { files: precached.length, rawKb: precacheKb } }, null, 2) + "\n");
if (process.argv.includes("--check")) {
  const adminEntries = Object.entries(manifest).filter(([key, chunk]) => key.startsWith("src/modules/crypto/") && chunk.isDynamicEntry);
  const early = adminEntries.flatMap(([, chunk]) => [chunk.file, ...(chunk.css ?? [])]).filter(file => loaded.has(file) || precached.includes(file));
  if (early.length) {
    console.error(`Admin assets downloaded on boot or install: ${early.join(", ")}`);
    process.exitCode = 1;
  }
}
if (process.argv.includes("--check") && (total.gzipKb > budget.signedInGzipKb || total.files > budget.signedInFiles)) {
  console.error(`Over budget: ${total.gzipKb} kB gzip in ${total.files} files to the first screen (budget ${budget.signedInGzipKb} kB, ${budget.signedInFiles} files).`);
  process.exit(1);
}
