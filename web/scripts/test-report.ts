/**
 * Runs every automated test and saves the names and results for the Proof page.
 * Only what the test runners print is saved. Usage: npm run test:report
 */
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";

const root = new URL("../../", import.meta.url);
const run = (cmd: string, args: string[], cwd: URL) => {
  try {
    return execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1e8 });
  } catch (error) {
    // A failing test exits with an error, and its output is still the result.
    return String((error as { stdout?: string }).stdout ?? "");
  }
};

/** Which part of the project a test belongs to, from the start of its name. */
const AREAS: [start: string, area: string][] = [
  ["built_here::", "Dishonest pools"],
  ["liars::", "Dishonest pools"],
  ["attacks::", "Ways around the rule"],
  ["part_payments::", "Part payments"],
  ["random::", "Random actions"],
  ["", "Loans and repayment"],
];

interface Result {
  area: string;
  name: string;
  passed: boolean;
}

function contractTests(pkg: string, area?: string): Result[] {
  const out = run("cargo", ["test", "-p", pkg, "--no-fail-fast"], root);
  return [...out.matchAll(/^test test::(\S+) .*?\.\.\. (ok|FAILED)$/gm)].map(([, name, result]) => ({
    area: area ?? AREAS.find(([start]) => name.startsWith(start))![1],
    name: name.split("::").at(-1)!.replaceAll("_", " "),
    passed: result === "ok",
  }));
}

function websiteTests(): Result[] {
  const out = run(process.execPath, ["--test", "--test-reporter=tap", "tests/*.test.ts"], new URL("web/", root));
  return [...out.matchAll(/^ *(not ok|ok) \d+ - (.+)$/gm)]
    .filter(([, , name]) => !name.endsWith(".test.ts"))
    .map(([, result, name]) => ({ area: "Website", name, passed: result === "ok" }));
}

const results = [...contractTests("covenant-guard"), ...contractTests("covenant-blend-adapter", "Real Blend v2 contracts"), ...contractTests("covenant-blend-account", "Accounts in Blend"), ...contractTests("covenant-factory", "Building Covenant itself"), ...websiteTests()];
const failed = results.filter((r) => !r.passed);
console.log(`${results.length - failed.length} passed, ${failed.length} failed`);
failed.forEach((f) => console.log("FAILED", f.area, "|", f.name));
if (!results.length) throw new Error("No tests ran");

const areas = [...new Set(results.map((r) => r.area))].map((area) => ({
  area,
  tests: results.filter((r) => r.area === area).map(({ name, passed }) => ({ name, passed })),
}));
const report = { date: new Date().toISOString().slice(0, 10), areas };
writeFileSync(new URL("../src/test-results.json", import.meta.url), `${JSON.stringify(report, null, 1)}\n`);
process.exitCode = failed.length ? 1 : 0;
