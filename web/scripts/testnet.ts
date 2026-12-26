/**
 * Uploads the contracts to the test network, then plays the whole demo and
 * checks every result. Writes the transaction links to src/last-run.json.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { Address, Keypair, Operation, hash, nativeToScVal, scValToNative } from "@stellar/stellar-sdk";
import { PASSPHRASE, address, callRefused, contractKeys, fundFromFaucet, read, soroban, toHex } from "../src/network.ts";
import type { Market } from "../src/demo.ts";
import { history } from "./history.ts";

const started = Date.now();
const src = new URL("../src/", import.meta.url);
const load = (name: string) => readFileSync(new URL(`../../wasm/covenant_${name}.wasm`, import.meta.url));
const save = (name: string, data: unknown) => writeFileSync(new URL(name, src), `${JSON.stringify(data, null, 2)}\n`);

const NAMES = ["factory", "guard", "pool", "blend_adapter", "blend_account", "bad_pool", "test_oracle"] as const;
const code = Object.fromEntries(NAMES.map((name) => [name, load(name)])) as Record<(typeof NAMES)[number], Buffer>;
save("wasm-hashes.json", Object.fromEntries(NAMES.map((name) => [name, toHex(hash(code[name]))])));

await Promise.all(
  NAMES.map(async (name) => {
    const uploader = Keypair.random();
    await fundFromFaucet(uploader);
    await soroban(uploader, Operation.uploadContractWasm({ wasm: code[name] }));
  }),
);

// One factory for everyone. It builds every guard, here and on the website.
const founder = Keypair.random();
await fundFromFaucet(founder);
const made = await soroban(
  founder,
  Operation.createCustomContract({
    address: new Address(founder.publicKey()),
    wasmHash: hash(code.factory),
    salt: crypto.getRandomValues(new Uint8Array(32)),
  }),
);
const factory = scValToNative(made.value!) as string;
save("factory.json", { id: factory });

// Imported late, because it reads the files written above.
const demo = await import("../src/demo.ts");
/** What the second borrower repays before giving up, in dollars. */
const PART = 100;
let failures = 0;
function check(name: string, pass: boolean, detail: unknown = "") {
  if (!pass) failures++;
  console.log(pass ? "PASS" : "FAIL", "|", name, detail);
}

const personal = await import("../src/personal-loan.ts");
const { playBlend } = await import("./blend.ts");
// These run alongside, on their own accounts.
const sale = playDefault();
const blend = playBlend(check, factory);
blend.catch(() => {}); // reported when it's awaited below
const d = await demo.createDemo((i) => console.log(`${((Date.now() - started) / 1000).toFixed(0)}s`, demo.SETUP_STEPS[i]));
check("Covenant holds the token's powers", (await read(d.lender, d.fundId, "admin")) === d.guardId);
check("The factory vouches for the guard", (await read(d.lender, factory, "token_of", address(d.guardId))) === d.fundId);
check("The guard built the pool", (await read(d.lender, d.guardId, "is_built_here", address(d.poolId))) === true);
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
// Two quieter ways to get at the collateral: freeze the pool, or end its protection.
const guardRefuses = (fn: string, ...args: Parameters<typeof callRefused>[4][]) =>
  callRefused(d.company, d.guardId, contractKeys(d.guardId, toHex(hash(code.guard))), fn, ...args);
const freeze = await guardRefuses("set_frozen", address(d.poolId), nativeToScVal(true));
check("The pool can't be frozen", freeze.reason === "Error(Contract, #1)", freeze.reason);
const drop = await guardRefuses("remove_pool", address(d.poolId));
check("Protection can't be switched off during a loan", drop.reason === "Error(Contract, #7)", drop.reason);
const seized = await demo.balances(d);
b = seized;
check("Without Covenant the lender lost the tokens", b.plainCollateral === 0, b);
check("With Covenant nothing moved", b.poolCollateral === 1000 && b.debt > 700);

const settled = await demo.repayAndSeize(d);
b = await demo.balances(d);
check("The lender was repaid with interest", b.poolCash > 700 && b.poolCash < 701 && b.debt === 0, b);
check("The company got the tokens", b.poolCollateral === 0);

const defaultSale = await sale;
const real = await blend;

if (!failures) save("last-run.json", {
  date: new Date().toISOString().slice(0, 10),
  contracts: { factory, guard: d.guardId, pool: d.poolId, token: d.fundId, ...real.contracts },
  oldKey: d.oldKey.publicKey(),
  transactions: {
    handover: d.setup.handover,
    lock: d.setup.lock,
    plainLoan: plainLoan.hash,
    plainSeizure: plainSeizure.hash,
    loan: loan.hash,
    refused: refused.hash,
    settled: settled.hash,
    defaultSale: defaultSale.sold,
    blendSettled: real.settled,
  },
  history: await history(
    [
      ["Setting up", "The Covenant factory built the guard", d.setup.guard],
      ["Setting up", "The guard built the lending pool", d.setup.pool],
      ["Setting up", "The company handed its powers to Covenant", d.setup.handover],
      ["Setting up", "The company locked its old key", d.setup.lock],
      ["Without Covenant", "The lender got 1,000 tokens as security", plainLoan.hash],
      ["Without Covenant", "The company took them all back", plainSeizure.hash],
      ["With Covenant", "The borrower took out the same loan", loan.hash],
      ["With Covenant", "The company tried to take the tokens", refused.hash!],
      ["With Covenant", "It tried to freeze the pool", freeze.hash!],
      ["With Covenant", "It tried to end the pool's protection", drop.hash!],
      ["With Covenant", "It repaid the lender and got the tokens", settled.hash],
      ["A borrower who never repays", "Another borrower took out a loan", defaultSale.loan],
      ["A borrower who never repays", `The borrower repaid $${PART}, then stopped`, defaultSale.part],
      ["A borrower who never repays", "The company tried to take the overdue tokens", defaultSale.refused],
      ["A borrower who never repays", "A buyer paid the lender and got tokens worth 5% more", defaultSale.sold],
      ["A borrower who never repays", "The borrower collected what was left", defaultSale.collected],
      ...real.steps,
    ],
    { ...names(d), [d.borrower.publicKey()]: "Borrower", [d.plain.contractId(PASSPHRASE)]: "Ordinary token", ...defaultSale.names, ...real.names },
  ),
  balances: { borrowed, seized, settled: b },
  defaulted: defaultSale.end,
  blend: real.amounts,
});
if (!failures) updateReadme();

/** A borrower who repays a little and then stops, and a buyer who clears the loan. */
async function playDefault() {
  const p = await personal.openPersonalLoan(Keypair.random(), () => {}, () => {});
  const loan = await personal.takeLoan(p, demo.LOAN);
  const part = await personal.repayPart(p, PART);
  const due = Date.now() + (personal.TERM_SECS + 8) * 1000;
  const early = await personal.buyerClears(p).then(() => "worked", () => "refused");
  check("A loan can't be sold before it's due", early === "refused");
  await new Promise((r) => setTimeout(r, due - Date.now()));
  const refused = await personal.companySeizes(p);
  check("An overdue loan's tokens are still protected", refused.reason === "Error(Contract, #1)");
  const sold = await personal.buyerClears(p);
  const collected = await personal.collectTokens(p);
  const s = await personal.snapshot(p);
  const { you, pool, buyer } = s.holdings;
  check("The buyer repaid the lender", s.debt === 0 && pool.cash > demo.LOAN && pool.tokens === 0, s.holdings);
  check("The buyer got 5% extra, the borrower got the rest", Math.abs(buyer.tokens - (pool.cash - PART) * 1.05) < 0.001 && Math.abs(you.tokens + buyer.tokens - demo.COLLATERAL) < 0.001);
  return {
    loan: loan.hash,
    part: part.hash,
    refused: refused.hash!,
    sold: sold.hash,
    collected: collected.hash,
    end: { lenderCash: pool.cash, buyerTokens: buyer.tokens, borrowerTokens: you.tokens, partPayment: PART },
    names: { ...names(p), [p.borrower.publicKey()]: "Borrower", [p.buyer.publicKey()]: "Buyer" },
  };
}

/** Words for the addresses in a market, for the recorded history. */
function names(m: Market): Record<string, string> {
  return {
    [m.guardId]: "Guard",
    [m.poolId]: "Pool",
    [m.fundId]: "Fund token",
    [m.usdId]: "Test dollars",
    [m.company.publicKey()]: "Company",
    [m.lender.publicKey()]: "Lender",
  };
}

/** Points the README's links at this run. */
function updateReadme() {
  const file = new URL("../../README.md", import.meta.url);
  const line = (name: string, path: string, id = "") =>
    `- [${name}](https://stellar.expert/explorer/testnet/${path})${id && ` \`${id}\``}`;
  const links = [
    line("Covenant factory contract", `contract/${factory}`, factory),
    line("Covenant guard contract", `contract/${d.guardId}`, d.guardId),
    line("Lending pool contract", `contract/${d.poolId}`, d.poolId),
    line("Issuer hands over its powers", `tx/${d.setup.handover}`),
    line("Issuer locks its old key", `tx/${d.setup.lock}`),
    line("Without Covenant: collateral seized", `tx/${plainSeizure.hash}`),
    line("With Covenant: seizure refused", `tx/${refused.hash}`),
    line("With Covenant: repaid, then seized", `tx/${settled.hash}`),
    line("Borrower never repays: a buyer pays the lender", `tx/${defaultSale.sold}`),
    line("Real Blend v2 pool: repaid, then seized", `tx/${real.settled}`),
  ].join("\n");
  const text = readFileSync(file, "utf8");
  writeFileSync(file, text.replace(/(<!-- links:start -->)[^]*(<!-- links:end -->)/, `$1\n${links}\n$2`));
}

console.log(failures ? `${failures} FAILED` : "ALL PASSED", `in ${Math.round((Date.now() - started) / 1000)}s`);
process.exitCode = failures ? 1 : 0;
