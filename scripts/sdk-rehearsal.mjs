import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { appendFile, cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SDK = "@get-bb/plugin-sdk";
const REGISTRY = "https://registry.npmjs.org/";
const tools = dirname(dirname(fileURLToPath(import.meta.url)));

export function releaseVersion(value) {
  if (typeof value !== "string" || !/^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/.test(value) || value.trim() !== value) {
    throw new Error(`Expected an exact numeric release X.Y.Z, not an npm spec: ${JSON.stringify(value)}`);
  }
  return value;
}

export function registryRelease(metadata, version) {
  releaseVersion(version);
  if (metadata?.name !== SDK || metadata.version !== version || metadata.dist?.tarball !== `${REGISTRY}@get-bb/plugin-sdk/-/plugin-sdk-${version}.tgz` || !metadata.dist?.integrity?.startsWith("sha512-")) {
    throw new Error(`Expected ${SDK}@${version} from the public registry with integrity metadata`);
  }
  return metadata;
}

export function firstMismatch(left, right, path = "$") {
  if (Object.is(left, right)) return null;
  if (Array.isArray(left) && Array.isArray(right)) {
    if (left.length !== right.length) return `${path}.length: baseline=${left.length} candidate=${right.length}`;
    for (let index = 0; index < left.length; index++) {
      const mismatch = firstMismatch(left[index], right[index], `${path}[${index}]`);
      if (mismatch) return mismatch;
    }
    return null;
  }
  if (left && right && typeof left === "object" && typeof right === "object" && !Array.isArray(left) && !Array.isArray(right)) {
    for (const key of [...new Set([...Object.keys(left), ...Object.keys(right)])].sort()) {
      if (!Object.hasOwn(left, key) || !Object.hasOwn(right, key)) return `${path}.${key}: ${Object.hasOwn(left, key) ? "candidate" : "baseline"} key missing`;
      const mismatch = firstMismatch(left[key], right[key], `${path}.${key}`);
      if (mismatch) return mismatch;
    }
    return null;
  }
  return `${path}: baseline=${JSON.stringify(left)} candidate=${JSON.stringify(right)}`;
}

const json = async (path) => JSON.parse(await readFile(path, "utf8"));
async function summarize(text) {
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, text + "\n");
}
function run(command, args, cwd, env) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(command, args, { cwd, env, stdio: "inherit", shell: false });
    child.on("error", reject);
    child.on("exit", (code, signal) => code === 0 ? resolveRun() : reject(new Error(`${command} failed: ${signal ?? code}`)));
  });
}

export async function rehearse(sourcePath, baselineManifestPath, candidateInput) {
  const source = resolve(sourcePath);
  const manifest = await json(join(source, "package.json"));
  const baseline = releaseVersion((await json(resolve(baselineManifestPath))).devDependencies?.[SDK]);
  const sourcePin = releaseVersion(manifest.devDependencies?.[SDK]);
  const sourceLock = (await json(join(source, "package-lock.json"))).packages;
  assert.equal(sourceLock[""].devDependencies[SDK], sourcePin, "Source lockfile does not declare the manifest SDK pin");
  assert.equal(sourceLock[`node_modules/${SDK}`]?.version, sourcePin, "Source lockfile resolves a different SDK version");
  const candidate = releaseVersion(candidateInput ?? sourcePin);
  // Fail before installing anything if default-branch code was accidentally selected.
  await readFile(join(source, "extensions/bb/codeburn/server.ts"));
  await readFile(join(source, "extensions/bb/host/entry.ts"));
  console.log(`SDK rehearsal: baseline=${baseline} candidate=${candidate}; same source=${source}`);
  await summarize(`### SDK rehearsal: baseline \`${baseline}\` vs candidate \`${candidate}\`\n`);
  const releases = new Map();
  for (const version of new Set([baseline, candidate])) {
    const response = await fetch(`${REGISTRY}@get-bb%2fplugin-sdk/${version}`, { redirect: "error" });
    if (!response.ok) throw new Error(`Public registry has no ${SDK}@${version}: HTTP ${response.status}`);
    releases.set(version, registryRelease(await response.json(), version));
  }
  const root = await mkdtemp(join(tmpdir(), "burn-sdk-rehearsal-"));
  try {
    const results = {};
    for (const [lane, version] of [["baseline", baseline], ["candidate", candidate]]) {
      const work = join(root, lane);
      await cp(source, work, { recursive: true, filter: (path) => ![".git", "node_modules", ".npmrc", ".env", ".bb"].includes(basename(path)) && !basename(path).startsWith(".env.") });
      await cp(join(tools, "scripts/sdk-rehearsal"), join(work, "test/sdk-rehearsal"), { recursive: true });
      const home = join(root, `${lane}-home`);
      await mkdir(home);
      const userconfig = join(home, "npmrc");
      const globalconfig = join(home, "global-npmrc");
      await writeFile(userconfig, "");
      await writeFile(globalconfig, "");
      const output = join(root, `${lane}.json`);
      // No inherited tokens, credential helpers, npm overrides, session paths or BB state.
      const env = {
        PATH: process.env.PATH,
        HOME: home,
        XDG_CONFIG_HOME: join(home, ".config"),
        TMPDIR: root,
        TZ: "UTC",
        CI: "true",
        npm_config_userconfig: userconfig,
        npm_config_globalconfig: globalconfig,
        npm_config_cache: join(root, "npm-cache"),
        BURN_REHEARSAL_OUTPUT: output,
        BURN_REHEARSAL_SDK: version,
        BURN_REHEARSAL_HOME: home,
      };
      const laneManifest = structuredClone(manifest);
      laneManifest.devDependencies[SDK] = version;
      await writeFile(join(work, "package.json"), `${JSON.stringify(laneManifest, null, 2)}\n`);
      const release = releases.get(version);
      const lock = await json(join(work, "package-lock.json"));
      lock.packages[""].devDependencies[SDK] = version;
      lock.packages[`node_modules/${SDK}`] = {
        version, resolved: release.dist.tarball, integrity: release.dist.integrity, dev: true,
        dependencies: release.dependencies, peerDependencies: release.peerDependencies,
        peerDependenciesMeta: release.peerDependenciesMeta,
      };
      await writeFile(join(work, "package-lock.json"), `${JSON.stringify(lock, null, 2)}\n`);
      console.log(`Installing ${lane}: ${SDK}@${version} (lifecycle scripts disabled)`);
      await run("npm", ["install", "--ignore-scripts", "--no-audit", "--no-fund", `--registry=${REGISTRY}`, `--@get-bb:registry=${REGISTRY}`], work, env);
      const installed = await json(join(work, "node_modules/@get-bb/plugin-sdk/package.json"));
      assert.equal(installed.version, version, `${lane}: resolved SDK does not match exact pin`);
      const resolvedSdk = (await json(join(work, "package-lock.json"))).packages[`node_modules/${SDK}`];
      assert.equal(resolvedSdk.resolved, release.dist.tarball, `${lane}: SDK tarball must come from the public registry`);
      assert.equal(resolvedSdk.integrity, release.dist.integrity, `${lane}: SDK integrity must match the public registry`);
      console.log(`${lane}: requested=${version} resolved=${installed.version}`);
      await run(process.execPath, [join(work, "node_modules/vitest/vitest.mjs"), "run", "test/sdk-rehearsal/rehearsal.test.ts"], work, env);
      results[lane] = await json(output);
      assert.equal(results[lane].sdk, version, `${lane}: fixture resolved a different SDK`);
      console.log(`${lane} accounting: ${JSON.stringify(results[lane].accounting)}`);
      const { cost, calls, tokens } = results[lane].accounting;
      await summarize(`- ${lane} \`${version}\`: ${calls} OMP calls; $${cost.total} ($${cost.input} input, $${cost.cacheWrite} cache write, $${cost.cacheRead} cache read, $${cost.output} output); ${tokens.input}/${tokens.output} input/output tokens. Reload and CodeBurn RPC passed.`);
    }
    const mismatch = firstMismatch(results.baseline.behavior, results.candidate.behavior);
    if (mismatch) throw new Error(`SDK ${baseline} → ${candidate}: first mismatch at ${mismatch}`);
    console.log(`SDK ${baseline} → ${candidate}: identical OMP costs by kind, calls/tokens, reload and CodeBurn RPC outputs`);
    await summarize("The baseline and candidate returned identical fixture results; no SDK pin was changed.");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (process.argv.length < 4 || process.argv.length > 5) {
    console.error("Usage: node scripts/sdk-rehearsal.mjs SOURCE_DIR BASE_PACKAGE_JSON [CANDIDATE_X.Y.Z]");
    process.exitCode = 1;
  } else {
    await rehearse(process.argv[2], process.argv[3], process.argv[4]).catch((error) => {
      console.error(error.stack ?? error);
      process.exitCode = 1;
    });
  }
}
