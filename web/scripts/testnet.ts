/**
 * Uploads both contracts to the test network, then plays the whole demo and
 * checks every result. Writes the transaction links to src/last-run.json.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { Keypair, Operation, hash } from "@stellar/stellar-sdk";
import { address, fundFromFaucet, read, soroban, toHex } from "../src/network.ts";

const started = Date.now();
const src = new URL("../src/", import.meta.url);
const load = (name: string) => readFileSync(new URL(`../../wasm/covenant_${name}.wasm`, import.meta.url));
const save = (name: string, data: unknown) => writeFileSync(new URL(name, src), `${JSON.stringify(data, null, 2)}\n`);

const code = { guard: load("guard"), pool: load("pool") };
save("wasm-hashes.json", { guard: toHex(hash(code.guard)), pool: toHex(hash(code.pool)) });

const uploaders = { guard: Keypair.random(), pool: Keypair.random() };
await Promise.all(
  (["guard", "pool"] as const).map(async (name) => {
    await fundFromFaucet(uploaders[name]);
    await soroban(uploaders[name], Operation.uploadContractWasm({ wasm: code[name] }));
  }),
);

// Imported late, because it reads the hashes written above.
const demo = await import("../src/demo.ts");
let failures = 0;
function check(name: string, pass: boolean, detail: unknown = "") {
  if (!pass) failures++;
  console.log(pass ? "PASS" : "FAIL", "|", name, detail);
}

const personal = await import("../src/personal-loan.ts");
const sale = playDefault(); // runs alongside, on its own accounts
const d = await demo.createDemo((i) => console.log(`${((Date.now() - started) / 1000).toFixed(0)}s`, demo.SETUP_STEPS[i]));
check("Covenant holds the token's powers", (await read(d.lender, d.fundId, "admin")) === d.guardId);
check("The pool is protected", (await read(d.lender, d.guardId, "is_protected", address(d.poolId))) === true);

const [plainLoan, loan] = await Promise.all([demo.borrowPlain(d), demo.borrow(d)]);
const borrowed = await demo.balances(d);
let b = borrowed;
check("Both lenders hold 1,000 tokens", b.plainCollateral === 1000 && b.poolCollateral === 1000, b);

const [{ plainSeizure, refused }, oldKey] = await Promise.all([demo.seizeBoth(d), demo.tryOldKey(d)]);
check("Covenant refuses the seizure", refused.reason === "Error(Contract, #1)", refused);
const onLedger = await fetch(`https://horizon-testnet.stellar.org/transactions/${refused.hash}`);
check("The refusal is on the public ledger", onLedger.ok && (await onLedger.json()).successful === false, refused.hash);
check("The locked key is refused", /auth/i.test(oldKey.reason), oldKey.reason);
const seized = await demo.balances(d);
b = seized;
check("Without Covenant the lender lost the tokens", b.plainCollateral === 0, b);
check("With Covenant nothing moved", b.poolCollateral === 1000 && b.debt > 700);

const settled = await demo.repayAndSeize(d);
b = await demo.balances(d);
check("The lender was repaid with interest", b.poolCash > 700 && b.poolCash < 701 && b.debt === 0, b);
check("The company got the tokens", b.poolCollateral === 0);

const defaultSale = await sale;

if (!failures) save("last-run.json", {
  date: new Date().toISOString().slice(0, 10),
  contracts: { guard: d.guardId, pool: d.poolId, token: d.fundId },
  oldKey: d.oldKey.publicKey(),
  transactions: {
    handover: d.setup.handover,
    lock: d.setup.lock,
    plainLoan: plainLoan.hash,
    plainSeizure: plainSeizure.hash,
    loan: loan.hash,
    refused: refused.hash,
    settled: settled.hash,
    defaultSale,
  },
  balances: { borrowed, seized, settled: b },
});
if (!failures) updateReadme();

/** A borrower who never repays, and a buyer who clears the loan. */
async function playDefault(): Promise<string> {
  const p = await personal.openPersonalLoan(Keypair.random(), () => {}, () => {});
  await personal.takeLoan(p, demo.LOAN);
  const due = Date.now() + (personal.TERM_SECS + 8) * 1000;
  const early = await personal.buyerClears(p).then(() => "worked", () => "refused");
  check("A loan can't be sold before it's due", early === "refused");
  await new Promise((r) => setTimeout(r, due - Date.now()));
  const refused = await personal.companySeizes(p);
  check("An overdue loan's tokens are still protected", refused.reason === "Error(Contract, #1)");
  const sold = await personal.buyerClears(p);
  await personal.collectTokens(p);
  const s = await personal.snapshot(p);
  const { you, pool, buyer } = s.holdings;
  check("The buyer repaid the lender", s.debt === 0 && pool.cash > demo.LOAN && pool.tokens === 0, s.holdings);
  check("The buyer got 5% extra, the borrower got the rest", Math.abs(buyer.tokens - pool.cash * 1.05) < 0.001 && Math.abs(you.tokens + buyer.tokens - demo.COLLATERAL) < 0.001);
  return sold.hash;
}

/** Points the README's links at this run. */
function updateReadme() {
  const file = new URL("../../README.md", import.meta.url);
  const line = (name: string, path: string, id = "") =>
    `- [${name}](https://stellar.expert/explorer/testnet/${path})${id && ` \`${id}\``}`;
  const links = [
    line("Covenant guard contract", `contract/${d.guardId}`, d.guardId),
    line("Lending pool contract", `contract/${d.poolId}`, d.poolId),
    line("Issuer hands over its powers", `tx/${d.setup.handover}`),
    line("Issuer locks its old key", `tx/${d.setup.lock}`),
    line("Without Covenant: collateral seized", `tx/${plainSeizure.hash}`),
    line("With Covenant: seizure refused", `tx/${refused.hash}`),
    line("With Covenant: repaid, then seized", `tx/${settled.hash}`),
    line("Borrower never repays: a buyer pays the lender", `tx/${defaultSale}`),
  ].join("\n");
  const text = readFileSync(file, "utf8");
  writeFileSync(file, text.replace(/(<!-- links:start -->)[^]*(<!-- links:end -->)/, `$1\n${links}\n$2`));
}

console.log(failures ? `${failures} FAILED` : "ALL PASSED", `in ${Math.round((Date.now() - started) / 1000)}s`);
process.exitCode = failures ? 1 : 0;
