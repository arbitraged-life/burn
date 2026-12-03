import assert from "node:assert/strict";
import { test } from "node:test";
import { firstMismatch, releaseVersion, registryRelease } from "./sdk-rehearsal.mjs";

test("accepts only complete numeric npm releases", () => {
  for (const value of ["0.6.132", "1.0.0", "12.34.56"]) assert.equal(releaseVersion(value), value);
  for (const value of ["", "latest", "^0.6.132", "~0.6.132", "v0.6.132", "01.2.3", "1.2", "1.2.3-beta.1", "1.2.3+build", "1.2.3\n", " 1.2.3", "npm:x@1.2.3", "https://registry.npmjs.org/x.tgz", "file:../sdk", "git+https://example.invalid/sdk", "1.2.3 --registry=https://example.invalid", null]) {
    assert.throws(() => releaseVersion(value), /numeric release/);
  }
});

test("requires the exact public registry package and tarball", () => {
  const metadata = { name: "@get-bb/plugin-sdk", version: "0.6.133", dist: { tarball: "https://registry.npmjs.org/@get-bb/plugin-sdk/-/plugin-sdk-0.6.133.tgz", integrity: "sha512-public" } };
  assert.equal(registryRelease(metadata, "0.6.133"), metadata);
  for (const changed of [{ name: "other" }, { version: "0.6.132" }, { dist: { ...metadata.dist, tarball: "https://registry.npmjs.org.evil.invalid/sdk.tgz" } }, { dist: { ...metadata.dist, tarball: "https://example.invalid/sdk.tgz" } }, { dist: { ...metadata.dist, integrity: "" } }]) {
    assert.throws(() => registryRelease({ ...metadata, ...changed }, "0.6.133"), /public registry/);
  }
});

test("reports the first semantic mismatch, including token kinds and missing keys", () => {
  assert.equal(firstMismatch({ z: [1], a: { output: 2 } }, { a: { output: 2 }, z: [1] }), null);
  assert.equal(firstMismatch({ cost: { cacheRead: 0.1 } }, { cost: { cacheRead: 0.2 } }), "$.cost.cacheRead: baseline=0.1 candidate=0.2");
  assert.equal(firstMismatch({ calls: 2 }, { calls: 3 }), "$.calls: baseline=2 candidate=3");
  assert.match(firstMismatch({ calls: 2 }, {}), /\$\.calls.*missing/);
  assert.match(firstMismatch([1], [1, 2]), /length/);
});
