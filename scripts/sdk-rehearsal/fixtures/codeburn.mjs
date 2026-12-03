#!/usr/bin/env node
import assert from "node:assert/strict";
import { appendFile, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const args = process.argv.slice(2);
assert.equal(args[0], "export");
assert.equal(args[args.indexOf("--format") + 1], "json");
assert.equal(args[args.indexOf("--from") + 1], "2026-10-11");
assert.equal(args[args.indexOf("--to") + 1], "2026-10-18");
assert.equal(process.env.CODEBURN_CURSOR_SYNC, "0");
assert.equal(process.env.HOME, process.env.BURN_REHEARSAL_HOME);
assert.ok(args.includes("--output"));
await writeFile(args[args.indexOf("--output") + 1], await readFile(new URL("./codeburn-export.json", import.meta.url)));
await appendFile(join(process.env.BURN_REHEARSAL_HOME, "codeburn-calls.jsonl"), JSON.stringify({ command: args.slice(0, -2), cursorSync: process.env.CODEBURN_CURSOR_SYNC }) + "\n");
console.log("Synthetic export written.");
