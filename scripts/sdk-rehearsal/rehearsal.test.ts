import assert from "node:assert/strict";
import { chmod, copyFile, mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { test, vi } from "vitest";

// Run only through the disposable, credential-free runner, never against the caller's HOME.
test.runIf(Boolean(process.env.BURN_REHEARSAL_OUTPUT))("preserves synthetic OMP and CodeBurn behavior through SDK changes and reload", async () => {
  const home = process.env.BURN_REHEARSAL_HOME!;
  assert.ok(home);
  assert.equal(homedir(), home);
  assert.equal(process.env.HOME, home);
  assert.equal(process.env.TZ, "UTC");
  const require = createRequire(import.meta.url);
  const sdkRoot = await realpath(resolve("node_modules/@get-bb/plugin-sdk"));
  const testingEntry = await realpath(require.resolve("@get-bb/plugin-sdk/testing"));
  assert.ok(testingEntry.startsWith(sdkRoot + sep), "testing API must resolve from this lane's installed SDK");
  const sdk = JSON.parse(await readFile(join(sdkRoot, "package.json"), "utf8")).version;
  assert.equal(sdk, process.env.BURN_REHEARSAL_SDK, "actual SDK must equal the requested exact release");

  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-18T16:00:00.000Z"));
  // Intentionally exercise loading after the isolated HOME guard: the discovery-only
  // default branch lacks CodeBurn, and the host entry evaluates home-bound state on load.
  const { createFakePluginHost, makeThreadResponse } = await import("@get-bb/plugin-sdk/testing");
  const { experimental_createHostEntryHarness } = await import("@get-bb/plugin-sdk/testing/host");
  const { createHostEntry } = await import("../../extensions/bb/host/entry.js");
  const { default: plugin } = await import("../../extensions/bb/server.js");
  const { costEvent, identityEvent, listEvents, requestEvent } = await import("../bb/fixtures.js");
  const fixtures = fileURLToPath(new URL("./fixtures/", import.meta.url));
  const sessions = join(home, "omp", "synthetic-project");
  await mkdir(sessions, { recursive: true });
  const sessionId = "01a1d655-af5e-776d-921a-f1c8a816886d";
  await copyFile(join(fixtures, "omp.jsonl"), join(sessions, `2026-10-18T12-00-00-000Z_${sessionId}.jsonl`));
  const cli = join(fixtures, "codeburn.mjs");
  await chmod(cli, 0o700);
  const host = experimental_createHostEntryHarness(createHostEntry({
    dir: join(home, "pi"), ompDir: join(home, "omp"), claudeDir: join(home, "claude"),
    opencodeDb: join(home, "opencode", "fixture.db"), opencodeModels: join(home, "opencode", "models.json"), watchWaitMs: 0,
  }));
  const thread = makeThreadResponse({ id: "thr_aaaaaaaa", providerId: "acp-omp", environmentId: "env_1", status: "idle" });
  const rows = [identityEvent(thread.id, sessionId), requestEvent(thread.id, "Synthetic SDK rehearsal", "fixture/synthetic"), costEvent(thread.id, 3, "USD", sessionId)];
  const hostMethods: string[] = [];
  const { bb, harness } = createFakePluginHost({
    pluginId: "burn",
    settings: { codeburnCliPath: cli },
    sdk: {
      threads: {
        get: async () => thread,
        list: async ({ limit, offset = 0 }: { limit?: number; offset?: number } = {}) =>
          [{ ...thread, environmentHostId: "host_1", visibility: "visible" as const, updatedAt: Date.now(), deletedAt: null }]
            .slice(offset, limit === undefined ? undefined : offset + limit),
        events: { list: listEvents(() => rows) },
        experimental_listDescendants: async ({ threadIds }: { threadIds: readonly string[] }) => ({ threads: threadIds.map((threadId) => ({ threadId, descendantIds: [] })) }),
      },
      environments: { get: async () => ({ id: "env_1", hostId: "host_1" }) },
      hosts: { list: async () => [{ id: "host_1", name: "Synthetic Linux host", status: "connected" }] },
    },
    experimental_callHostRpc: ({ method, input }) => {
      hostMethods.push(method);
      return host.experimental_call(method as "reports", input as never);
    },
  });
  let current = harness;
  try {
    await plugin(bb);
    await current.behavior.callRpc("setBudget", { threadId: thread.id, budget: 10 });
    const capture = async () => {
      const usage = await current.behavior.callRpc("usage", { threadId: thread.id }) as Record<string, any>;
      assert.equal(usage.source, "log");
      assert.equal(usage.report.calls, 2);
      assert.deepEqual(usage.report.tokens, { input: 300, output: 150, cacheRead: 60, cacheWrite: 30, reasoning: 0 });
      assert.deepEqual(usage.report.cost, { input: 1.5, output: 0.75, cacheRead: 0.375, cacheWrite: 0.375, total: 3 });
      assert.deepEqual(usage.budget, { amount: 10, source: "thread" });
      const machine = await current.behavior.callRpc("codeburnStatistics", { hostId: "host_1", period: "7d", table: "daily", page: 0, search: "", refresh: true }) as Record<string, any>;
      assert.equal(machine.schema, "codeburn.export.v3");
      assert.deepEqual(machine.summary, { cost: 17.5, saved: 2, apiCalls: 3, sessions: 2, projects: 1 });
      assert.deepEqual(machine.tokens, { input: 16, output: 18, cacheRead: 20, cacheWrite: 22 });
      assert.equal(machine.totalRows, 2);
      assert.equal(machine.rows[0].cost, 10);
      // File mtimes are wall-clock filesystem metadata, not accounting behavior.
      const { reportedAt: _reportedAt, ...stableUsage } = usage;
      return { usage: stableUsage, machine };
    };
    const beforeReload = await capture();
    const next = await current.lifecycle.reload(plugin);
    current = next.harness;
    const afterReload = await capture();
    assert.deepEqual(afterReload, beforeReload, "reload must preserve all costs, token kinds, call counts, budget and CodeBurn results");
    assert.ok(hostMethods.includes("reports"), "OMP must cross the SDK host RPC boundary");
    assert.equal(hostMethods.filter((method) => method === "codeburnStatistics").length, 2);
    const cliCalls = (await readFile(join(home, "codeburn-calls.jsonl"), "utf8")).trim().split("\n").map((line) => JSON.parse(line));
    assert.equal(cliCalls.length, 2, "CodeBurn RPC must execute the isolated CLI on both sides of reload");
    await writeFile(process.env.BURN_REHEARSAL_OUTPUT!, JSON.stringify({
      sdk,
      accounting: { cost: afterReload.usage.report.cost, calls: afterReload.usage.report.calls, tokens: afterReload.usage.report.tokens, codeburn: afterReload.machine.summary },
      behavior: { beforeReload, afterReload, hostMethods: [...new Set(hostMethods)].sort(), cliCalls },
    }, null, 2) + "\n");
  } finally {
    await current.lifecycle.dispose();
    await host.experimental_dispose();
    vi.useRealTimers();
  }
}, 30_000);
