#!/usr/bin/env node
// Refresh engine/ from a Seam checkout: node scripts/sync-engine.mjs <path-to-seam>/design-engineer
// Copies the runtime only (top-level *.mjs and skill/), never tests, fixtures or eval files.
import { readdirSync, rmSync, mkdirSync, cpSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const src = resolve(process.argv[2] ?? "");
if (!process.argv[2]) { console.error("usage: node scripts/sync-engine.mjs <seam>/design-engineer"); process.exit(1); }
const dst = resolve(dirname(fileURLToPath(import.meta.url)), "../engine");
rmSync(dst, { recursive: true, force: true });
mkdirSync(dst, { recursive: true });
const files = readdirSync(src).filter((f) => f.endsWith(".mjs"));
for (const f of files) cpSync(join(src, f), join(dst, f));
cpSync(join(src, "skill"), join(dst, "skill"), { recursive: true });
console.log(`engine/: ${files.length} scripts + skill/ from ${src}`);
