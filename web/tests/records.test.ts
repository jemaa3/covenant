/** The recorded run, and everything the site says about it. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import factory from "../src/factory.json" with { type: "json" };
import lastRun from "../src/last-run.json" with { type: "json" };
import { SCENES, transaction } from "../src/scene-data.ts";
import hashes from "../src/wasm-hashes.json" with { type: "json" };

const at = (path: string) => new URL(path, import.meta.url);

test("the recorded code hashes match the compiled contracts", () => {
  for (const [name, saved] of Object.entries(hashes)) {
    const real = createHash("sha256").update(readFileSync(at(`../../wasm/covenant_${name}.wasm`))).digest("hex");
    assert.equal(real, saved, name);
  }
});

/** The hash that one contract keeps of another, as its source says. */
const pinned = (contract: string, constant: string) =>
  new RegExp(`${constant}: \\[u8; 32\\] =\\s*hash\\("([0-9a-f]{64})"`).exec(readFileSync(at(`../../contracts/${contract}/src/lib.rs`), "utf8"))?.[1];

test("each contract only builds the code we publish", () => {
  assert.equal(pinned("factory", "GUARD_CODE"), hashes.guard);
  assert.equal(pinned("guard", "POOL_CODE"), hashes.pool);
  assert.equal(pinned("guard", "ADAPTER_CODE"), hashes.blend_adapter);
  assert.equal(pinned("blend-adapter", "ACCOUNT_CODE"), hashes.blend_account);
});

test("the website builds with the factory from the recorded run", () => {
  assert.equal(factory.id, lastRun.contracts.factory);
});

test("the Blend contracts are the official ones, unchanged", () => {
  const folder = "../../contracts/blend-adapter/blend/";
  const sums = readFileSync(at(`${folder}SHA256SUMS`), "utf8").trim().split("\n");
  assert.equal(sums.length, 5);
  for (const line of sums) {
    const [sum, file] = line.trim().split(/\s+\*?/);
    assert.equal(createHash("sha256").update(readFileSync(at(folder + file))).digest("hex"), sum, file);
  }
});

test("every recorded transaction has a real-looking hash, once", () => {
  const all = lastRun.history.map((e) => e.hash);
  all.forEach((h) => assert.match(h, /^[0-9a-f]{64}$/));
  assert.equal(new Set(all).size, all.length);
});

test("every refusal has a reason, and moved nothing", () => {
  const refused = lastRun.history.filter((e) => !e.ok) as { error?: number; events: unknown[]; what: string }[];
  assert.ok(refused.length > 0);
  refused.forEach((e) => {
    assert.ok(e.error !== undefined, e.what);
    assert.equal(e.events.length, 0, e.what);
  });
});

test("every demo step points at a recorded transaction", () => {
  for (const scene of SCENES) {
    assert.equal(scene.track.length, scene.steps.length, scene.id);
    scene.steps.forEach((step) => transaction(scene, step));
  }
});

test("a step that says it was refused really was, and no other", () => {
  for (const scene of SCENES) {
    for (const step of scene.steps) assert.equal(!transaction(scene, step).ok, /refused/i.test(step.text), step.text);
  }
});

test("no tokens appear or vanish between demo steps", () => {
  const total = (rows: { tokens?: number }[]) => rows.reduce((sum, r) => sum + (r.tokens ?? 0), 0);
  for (const scene of SCENES) {
    for (const step of scene.steps) assert.ok(Math.abs(total(step.rows) - 1_000) < 0.001, step.text);
  }
});
