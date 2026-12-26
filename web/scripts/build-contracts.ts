/**
 * Compiles the contracts into wasm/, in the order they depend on each other.
 * Each builder contains the code hash of what it builds, so this writes those
 * hashes into the source on the way. Usage: npm run build:contracts
 * Needs Stellar CLI. Set STELLAR to its path if it isn't on your PATH.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = new URL("../../", import.meta.url);

function compile(name: string): string {
  const args = ["contract", "build", "--package", `covenant-${name}`, "--out-dir", "wasm"];
  execFileSync(process.env.STELLAR ?? "stellar", args, { cwd: fileURLToPath(root), stdio: ["ignore", "ignore", "inherit"] });
  const wasm = readFileSync(new URL(`wasm/covenant_${name.replaceAll("-", "_")}.wasm`, root));
  const hash = createHash("sha256").update(wasm).digest("hex");
  console.log(hash, name);
  return hash;
}

/** Sets a code hash in a contract's source. */
function pin(contract: string, constant: string, hash: string) {
  const file = new URL(`contracts/${contract}/src/lib.rs`, root);
  const source = readFileSync(file, "utf8");
  const line = new RegExp(`(pub const ${constant}: \\[u8; 32\\] =\\s*hash\\(")[^"]*`);
  if (!line.test(source)) throw new Error(`${constant} isn't in ${contract}`);
  const changed = source.replace(line, `$1${hash}`);
  if (changed !== source) writeFileSync(file, changed);
}

pin("guard", "POOL_CODE", compile("pool"));
pin("blend-adapter", "ACCOUNT_CODE", compile("blend-account"));
pin("guard", "ADAPTER_CODE", compile("blend-adapter"));
pin("factory", "GUARD_CODE", compile("guard"));
for (const name of ["factory", "bad-pool", "test-oracle"]) compile(name);
