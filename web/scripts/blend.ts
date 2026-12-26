/**
 * Runs Covenant in front of a real Blend v2 pool on the test network, then lets
 * a dishonest pool try to cheat the same guard.
 *
 * Blend's contracts are the official compiled ones, unchanged. The tokens, the
 * prices and the pool are ours.
 */
import { readFileSync } from "node:fs";
import { Address, Asset, Keypair, Operation, StrKey, contract, hash, nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk";
import {
  PASSPHRASE,
  address,
  amount,
  call,
  callRefused,
  classic,
  contractKeys,
  fundFromFaucet,
  read,
  soroban,
  storageKey,
  toHex,
  type Receipt,
} from "../src/network.ts";

type Check = (name: string, pass: boolean, detail?: unknown) => void;

const COLLATERAL = 1_000;
const LOAN = 700;
const units = (tokens: number) => BigInt(Math.round(tokens * 1e7));

/** A compiled contract, and a way to write its arguments in plain JavaScript. */
function compiled(path: string) {
  const wasm = readFileSync(new URL(path, new URL("../../", import.meta.url)));
  const spec = contract.Spec.fromWasm(wasm);
  return {
    wasm,
    hash: toHex(hash(wasm)),
    args: (fn: string, values: object) => spec.funcArgsToScVals(fn, values),
  };
}
type Compiled = ReturnType<typeof compiled>;

const theirs = (name: string) => compiled(`contracts/blend-adapter/blend/${name}.wasm`);
const ours = (name: string) => compiled(`wasm/covenant_${name}.wasm`);

const invoke = (who: Keypair, code: Compiled, id: string, fn: string, values: object): Promise<Receipt> =>
  call(who, id, fn, ...code.args(fn, values));

/** The address a contract will have, so two contracts can be told about each other. */
function futureId(from: Keypair, salt: Uint8Array): string {
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(
    new xdr.HashIdPreimageContractId({
      networkId: hash(new TextEncoder().encode(PASSPHRASE)),
      contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(
        new xdr.ContractIdPreimageFromAddress({
          address: new Address(from.publicKey()).toScAddress(),
          salt,
        }),
      ),
    }),
  );
  return StrKey.encodeContract(hash(preimage.toXdr()));
}

async function deploy(from: Keypair, code: Compiled, values?: object, salt = crypto.getRandomValues(new Uint8Array(32))) {
  await soroban(
    from,
    Operation.createCustomContract({
      address: new Address(from.publicKey()),
      wasmHash: hash(code.wasm),
      salt,
      constructorArgs: values ? code.args("__constructor", values) : [],
    }),
  );
  return futureId(from, salt);
}

export async function playBlend(check: Check) {
  const code = {
    pool: theirs("pool"),
    comet: theirs("comet"),
    emitter: theirs("emitter"),
    backstop: theirs("backstop"),
    factory: theirs("pool_factory"),
    guard: ours("guard"),
    adapter: ours("blend_adapter"),
    account: ours("blend_account"),
    bad: ours("bad_pool"),
    oracle: ours("test_oracle"),
  };
  const [admin, oldKey, company, lender, borrower] = Array.from({ length: 5 }, () => Keypair.random());
  const who = (k: Keypair) => k.publicKey();
  const usd = new Asset("USD", who(admin));
  const blnd = new Asset("BLND", who(admin));
  const fund = new Asset("FUND", who(oldKey));
  const [usdId, blndId, fundId] = [usd, blnd, fund].map((a) => a.contractId(PASSPHRASE));

  // Accounts and tokens. Blend's code is uploaded at the same time.
  await fundFromFaucet(admin);
  const uploads = Promise.all(
    [code.pool, code.comet, code.emitter, code.backstop, code.factory].map(async ({ wasm }) => {
      const uploader = Keypair.random();
      await fundFromFaucet(uploader);
      await soroban(uploader, Operation.uploadContractWasm({ wasm }));
    }),
  );
  const trust = (k: Keypair, asset: Asset) => Operation.changeTrust({ source: who(k), asset });
  const pay = (from: Keypair, to: Keypair, asset: Asset, n: number) =>
    Operation.payment({ source: who(from), destination: who(to), asset, amount: String(n) });
  await classic(
    [admin, oldKey, company, lender, borrower],
    [
      ...[oldKey, company, lender, borrower].map((k) =>
        Operation.createAccount({ destination: who(k), startingBalance: "200" }),
      ),
      Operation.setOptions({ source: who(oldKey), setFlags: 10 as never }), // can freeze and take back
      ...[company, lender, borrower].map((k) => trust(k, usd)),
      trust(borrower, fund),
      pay(admin, company, usd, 2_000),
      pay(admin, lender, usd, 5_000),
      pay(oldKey, borrower, fund, 2 * COLLATERAL),
    ],
  );
  await Promise.all([
    uploads,
    soroban(admin, Operation.createStellarAssetContract({ asset: usd })),
    soroban(oldKey, Operation.createStellarAssetContract({ asset: fund })),
    soroban(lender, Operation.createStellarAssetContract({ asset: blnd })),
  ]);

  // Covenant, on the company's side.
  const covenant = (async () => {
    const guard = await deploy(company, code.guard, { issuer: who(company), token: fundId, notice_secs: 604_800n });
    const handover = await call(oldKey, fundId, "set_admin", address(guard));
    await classic([oldKey], [
      Operation.setOptions({ masterWeight: 0, lowThreshold: 1, medThreshold: 1, highThreshold: 1 }),
    ]);
    return { guard, handover };
  })();
  covenant.catch(() => {}); // awaited below

  // Blend, on its admin's side: the same order as a real deployment.
  const oracle = await deploy(admin, code.oracle, { owner: who(admin) });
  for (const token of [usdId, fundId]) await invoke(admin, code.oracle, oracle, "set_price", { token, price: units(1) });
  const comet = await deploy(admin, code.comet);
  await invoke(admin, code.comet, comet, "init", {
    controller: who(admin),
    tokens: [blndId, usdId],
    weights: [8_000_000n, 2_000_000n],
    balances: [units(1_000), units(25)],
    swap_fee: 30_000n,
  });
  await invoke(admin, code.comet, comet, "join_pool", {
    pool_amount_out: units(199_900),
    max_amounts_in: [units(2_000_000), units(50_000)],
    user: who(admin),
  });
  const emitter = await deploy(admin, code.emitter);
  const [saltB, saltF] = [new Uint8Array(32).fill(1), new Uint8Array(32).fill(2)];
  const [backstop, factory] = [futureId(admin, saltB), futureId(admin, saltF)];
  await invoke(admin, code.emitter, emitter, "initialize", { blnd_token: blndId, backstop, backstop_token: comet });
  await deploy(
    admin,
    code.backstop,
    { backstop_token: comet, emitter, blnd_token: blndId, usdc_token: usdId, pool_factory: factory, drop_list: [] },
    saltB,
  );
  await deploy(
    admin,
    code.factory,
    { pool_init_meta: { backstop, blnd_id: blndId, pool_hash: hash(code.pool.wasm) } },
    saltF,
  );
  const made = await invoke(admin, code.factory, factory, "deploy", {
    admin: who(admin),
    name: "Covenant demo",
    salt: crypto.getRandomValues(new Uint8Array(32)),
    oracle,
    backstop_take_rate: 1_000_000,
    max_positions: 4,
    min_collateral: units(1),
  });
  const pool = scValToNative(made.value!) as string;
  for (const [asset, l_factor] of [[usdId, 9_000_000], [fundId, 0]] as const) {
    const metadata = {
      index: 0,
      decimals: 7,
      c_factor: 9_000_000,
      l_factor, // zero: Blend never lends the fund's tokens out
      util: 7_500_000,
      max_util: 9_500_000,
      r_base: 100_000,
      r_one: 500_000,
      r_two: 5_000_000,
      r_three: 15_000_000,
      reactivity: 20,
      supply_cap: units(100_000_000),
      enabled: true,
    };
    await invoke(admin, code.pool, pool, "queue_set_reserve", { asset, metadata });
    await invoke(admin, code.pool, pool, "set_reserve", { asset });
  }
  await invoke(admin, code.backstop, backstop, "deposit", { from: who(admin), pool_address: pool, amount: units(50_000) });
  await invoke(admin, code.pool, pool, "set_status", { pool_status: 3 });
  await invoke(admin, code.pool, pool, "update_status", {});
  await invoke(lender, code.pool, pool, "submit", {
    from: who(lender),
    spender: who(lender),
    to: who(lender),
    requests: [{ request_type: 0, address: usdId, amount: units(5_000) }],
  });

  // The adapter joins them.
  const { guard, handover } = await covenant;
  const adapter = await deploy(admin, code.adapter, {
    guard,
    blend: pool,
    collateral: fundId,
    cash: usdId,
    account_code: hash(code.account.wasm),
  });
  const approve = await invoke(company, code.guard, guard, "approve_pool", { pool: adapter, max_interest_bps: 20_000 });
  const reads = contractKeys(guard, code.guard.hash);
  const guardRefuses = (fn: string, values: object, more: xdr.LedgerKey[] = []) =>
    callRefused(company, guard, [...reads, ...more], fn, ...code.guard.args(fn, values));
  const balance = async (token: string, id: string) =>
    Number(await read<bigint>(lender, token, "balance", address(id))) / 1e7;

  const loan = await invoke(borrower, code.adapter, adapter, "borrow", {
    borrower: who(borrower),
    collateral: units(COLLATERAL),
    principal: units(LOAN),
  });
  check("The loan's tokens are inside the real Blend pool", (await balance(fundId, pool)) === COLLATERAL);
  const refused = await guardRefuses("seize", { holder: pool, amount: units(COLLATERAL) });
  check("Covenant refuses to empty the Blend pool", refused.reason === "Error(Contract, #1)", refused.reason);
  const before = await balance(usdId, pool);
  const settled = await invoke(company, code.guard, guard, "repay_and_seize", {
    pool: adapter,
    borrower: who(borrower),
    amount: units(COLLATERAL),
    max_repayment: units(LOAN + 1),
  });
  const repaid = (await balance(usdId, pool)) - before;
  check("Blend was repaid in full", repaid >= LOAN && repaid < LOAN + 1, repaid);
  check("The company got the tokens out of Blend", (await balance(fundId, pool)) === 0);

  // The same company approves a pool that turns out to be dishonest.
  const bad = await deploy(admin, code.bad, { guard, collateral: fundId, cash: usdId, lender: who(lender) });
  await Promise.all([
    call(admin, usdId, "transfer", address(who(admin)), address(bad), amount(LOAN)),
    invoke(company, code.guard, guard, "approve_pool", { pool: bad, max_interest_bps: 2_000 }),
  ]);
  const badLoan = await invoke(borrower, code.bad, bad, "borrow", {
    borrower: who(borrower),
    collateral: units(COLLATERAL),
    principal: units(LOAN),
  });
  const settle = (person: Keypair) => {
    const record = nativeToScVal([
      nativeToScVal("Loan", { type: "symbol" }),
      address(bad),
      address(who(person)),
    ]);
    return guardRefuses(
      "repay_and_seize",
      { pool: bad, borrower: who(person), amount: units(COLLATERAL), max_repayment: units(10 * LOAN) },
      [...contractKeys(bad, code.bad.hash), storageKey(guard, record)],
    );
  };
  const lie = (n: number) => invoke(lender, code.bad, bad, "lie", { lie: n });
  await lie(2);
  const inflated = await settle(borrower);
  check("A debt made ten times bigger is refused", inflated.reason === "Error(Contract, #17)", inflated.reason);
  await lie(1);
  const invented = await settle(lender);
  check("A debt that was never taken is refused", invented.reason === "Error(Contract, #16)", invented.reason);
  await lie(3);
  const hidden = await settle(borrower);
  check("A hidden debt is refused", hidden.reason === "Error(Contract, #18)", hidden.reason);
  const swapped = await invoke(lender, code.bad, bad, "change_code", { code: hash(code.account.wasm) });
  check("A pool that swaps its code can't lend", (await read(lender, guard, "can_lend", address(bad))) === false);
  const still = await guardRefuses("seize", { holder: bad, amount: units(COLLATERAL) });
  check("Its loan's tokens stay protected", still.reason === "Error(Contract, #1)", still.reason);

  const B = "On a real Blend v2 pool";
  const E = "A dishonest pool";
  return {
    contracts: { blend: pool, adapter },
    settled: settled.hash,
    amounts: { loan: LOAN, repaid },
    steps: [
      [B, "The company handed its powers to Covenant", handover.hash],
      [B, "It approved the Blend adapter", approve.hash],
      [B, "The borrower put 1,000 tokens in Blend and borrowed $700", loan.hash],
      [B, "The company tried to take the tokens out of Blend", refused.hash!],
      [B, "It repaid Blend and got the tokens", settled.hash],
      [E, "An approved pool lent $700", badLoan.hash],
      [E, "It claimed the debt was ten times bigger", inflated.hash!],
      [E, "It claimed a debt from someone who never borrowed", invented.hash!],
      [E, "It claimed nothing was owed, so the company could take the tokens for free", hidden.hash!],
      [E, "It swapped its own code", swapped.hash],
      [E, "The company tried to take the tokens after the swap", still.hash!],
    ] as [string, string, string][],
    names: {
      [guard]: "Guard",
      [pool]: "Blend pool",
      [adapter]: "Blend adapter",
      [bad]: "Dishonest pool",
      [fundId]: "Fund token",
      [usdId]: "Test dollars",
      [who(company)]: "Company",
      [who(lender)]: "Lender",
      [who(borrower)]: "Borrower",
    },
  };
}
