/** Links, page names and small helpers. */
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { describe } from "../src/activity.ts";
import { dollars, explain, short } from "../src/dom.ts";
import { isLocked } from "../src/ledger.ts";
import { fromHex, toHex } from "../src/network.ts";

const at = (path: string) => new URL(path, import.meta.url);
const read = (path: string) => readFileSync(at(path), "utf8");
const main = read("../src/main.ts");
const pages = readdirSync(at("../src/pages/")).filter((f) => f.endsWith(".html"));
const html: [string, string][] = [["index.html", read("../index.html")], ...pages.map((f): [string, string] => [f, read(`../src/pages/${f}`)])];

test("every link to a page leads to a page that exists", () => {
  for (const [file, text] of html) {
    for (const [, name] of text.matchAll(/href="#\/([a-z]*)"/g)) {
      if (name) assert.match(main, new RegExp(`^  ${name}: \\{ title`, "m"), `${file} links to ${name}`);
    }
  }
});

test("every page has a place in the document", () => {
  const index = html[0][1];
  for (const [, name] of main.matchAll(/^  ([a-z]+): \{ title/gm)) assert.ok(index.includes(`data-page="${name}"`), name);
});

test("links to our own files on GitHub point at files that exist", () => {
  const sources: [string, string][] = [...html, ["scene-data.ts", read("../src/scene-data.ts")]];
  for (const [file, text] of sources) {
    for (const [, path] of text.matchAll(/github\.com\/jemaa3\/covenant\/(?:blob|tree)\/main\/([^"#]+)/g)) {
      assert.ok(existsSync(at(`../../${path}`)), `${file} links to ${path}`);
    }
  }
});

test("links that open a new tab do it safely", () => {
  for (const [file, text] of html) {
    for (const [tag] of text.matchAll(/<a [^>]*target="_blank"[^>]*>/g)) assert.match(tag, /rel="noopener"/, `${file}: ${tag}`);
  }
});

test("nothing is left unfinished on a page", () => {
  for (const [file, text] of html) assert.doesNotMatch(text, /lorem|\bTODO\b|coming soon|href="#"/i, file);
});

test("an account counts as locked only when no key has any weight", () => {
  assert.equal(isLocked({ signers: [{ weight: 0 }] }), true);
  assert.equal(isLocked({ signers: [{ weight: 0 }, { weight: 1 }] }), false);
});

test("errors are explained in plain words", () => {
  assert.match(explain(new Error("User declined access")), /nothing was sent/);
  assert.match(explain({ message: "Failed to fetch" }), /isn't answering/);
  assert.match(explain(new Error("TRY AGAIN: retry later")), /very busy/);
  assert.equal(explain(new Error("Something else\nwith details")), "Something else");
});

test("money and addresses are shown in a readable form", () => {
  assert.equal(dollars(700), "$700");
  assert.equal(dollars(700.15), "$700.15");
  assert.equal(short("CABCDEFGHIJKLMNOPQRSTUVWXYZ"), "CABCDE…UVWXYZ");
});

test("hashes survive a round trip through bytes", () => {
  const hash = "00ff10a5".repeat(8);
  assert.equal(toHex(fromHex(hash)), hash);
});

test("a wallet's history is described in plain words", () => {
  const op = (type: string, value?: string) => ({
    id: "1",
    type,
    created_at: "",
    transaction_hash: "",
    transaction_successful: true,
    ...(value && { parameters: [{ type: "Address", value: "" }, { type: "Sym", value }] }),
  });
  // "borrow" as the network stores it: a symbol in XDR.
  assert.equal(describe(op("invoke_host_function", "AAAADwAAAAZib3Jyb3cAAA==")), "Took out a loan");
  assert.equal(describe(op("payment")), "Sent or received tokens");
  assert.equal(describe(op("set_options")), "set options");
});
