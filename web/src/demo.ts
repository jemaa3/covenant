/**
 * The Covenant demo: two identical loans on the Stellar test network.
 *
 * In one, the lender simply holds the borrower's tokens. In the other, the
 * token's issuer powers belong to the Covenant guard. The website and the
 * command-line check (`npm run testnet`) both run this exact code.
 *
 * Every key is random, lives in memory only and controls test money.
 */
import {
  Asset,
  AuthClawbackEnabledFlag,
  AuthRevocableFlag,
  Keypair,
  Operation,
  nativeToScVal,
  scValToNative,
} from "@stellar/stellar-sdk";
import factory from "./factory.json" with { type: "json" };
import wasm from "./wasm-hashes.json" with { type: "json" };
import {
  PASSPHRASE,
  address,
  amount,
  call,
  callRefused,
  classic,
  classicBalance,
  classicRefused,
  contractKeys,
  fundFromFaucet,
  read,
  soroban,
  type Receipt,
  type Refusal,
  type Signer,
} from "./network.ts";

export const COLLATERAL = 1_000;
export const LOAN = 700;
/** The company agrees to pay up to this much, to cover a little interest. */
const MAX_REPAYMENT = LOAN + 1;
/** One loan's worth of cash for each of the lender's two loans. */
const LENDER_CASH = 2 * LOAN;
const COMPANY_CASH = 1_000;
export const NOTICE_SECS = 7 * 86_400;
/** The most yearly interest the company agrees to pay, in basis points: 20%. */
const MAX_INTEREST = nativeToScVal(2_000, { type: "u32" });
const MONTH_SECS = 30 * 86_400;

/** The company can freeze and take back its token. */
export const flags = (AuthRevocableFlag | AuthClawbackEnabledFlag) as typeof AuthRevocableFlag;

/** A token under Covenant, and a pool that lends against it. */
export interface Market {
  company: Keypair;
  lender: Keypair;
  fundId: string;
  usdId: string;
  guardId: string;
  poolId: string;
  setup: { guard: string; pool: string; handover: string; lock: string };
}

export interface Demo extends Market {
  /** The token's original key. Locked during setup. */
  oldKey: Keypair;
  borrower: Keypair;
  /** Same company, ordinary token without Covenant. */
  plain: Asset;
  usd: Asset;
}

export interface Balances {
  /** Dollars the unprotected lender has. */
  plainLenderCash: number;
  /** Collateral the unprotected lender holds. */
  plainCollateral: number;
  poolCash: number;
  poolCollateral: number;
  debt: number;
}

export type Progress = (step: number) => void;

export const SETUP_STEPS = [
  "Opening five test accounts",
  "Issuing the tokens and test dollars",
  "Building Covenant and the lending pool",
  "Handing the company's powers to Covenant",
  "Locking the company's old key",
] as const;

export async function createDemo(progress: Progress = () => {}): Promise<Demo> {
  const [bank, oldKey, company, lender, borrower] = Array.from({ length: 5 }, () => Keypair.random());
  const fund = new Asset("FUND", oldKey.publicKey());
  const plain = new Asset("PLAIN", company.publicKey());
  const usd = new Asset("USD", bank.publicKey());

  progress(0);
  await fundFromFaucet(bank);

  progress(1);
  const pay = (from: Keypair, to: Keypair, asset: Asset, tokens: number) =>
    Operation.payment({
      source: from.publicKey(),
      destination: to.publicKey(),
      asset,
      amount: String(tokens),
    });
  const trust = (who: Keypair, asset: Asset) => Operation.changeTrust({ source: who.publicKey(), asset });
  await classic(
    [bank, oldKey, company, lender, borrower],
    [
      ...[oldKey, company, lender, borrower].map((k) =>
        Operation.createAccount({ destination: k.publicKey(), startingBalance: "100" }),
      ),
      // Must be set before anyone holds the token, or clawback won't apply.
      ...[oldKey, company].map((k) => Operation.setOptions({ source: k.publicKey(), setFlags: flags })),
      trust(lender, usd),
      trust(company, usd),
      trust(borrower, usd),
      trust(lender, plain),
      trust(borrower, plain),
      trust(borrower, fund),
      pay(bank, lender, usd, LENDER_CASH),
      pay(bank, company, usd, COMPANY_CASH),
      pay(company, borrower, plain, COLLATERAL),
      pay(oldKey, borrower, fund, COLLATERAL),
    ],
  );

  const market = await openMarket({ bank, oldKey, company, lender, fund, usd }, MONTH_SECS, progress);
  return { ...market, oldKey, borrower, plain, usd };
}

interface MarketKeys {
  bank: Keypair;
  oldKey: Keypair;
  company: Keypair;
  lender: Keypair;
  fund: Asset;
  usd: Asset;
}

/** Puts the token under Covenant and opens a funded pool. Progress steps 2 to 4. */
export async function openMarket(keys: MarketKeys, termSecs: number, progress: Progress = () => {}): Promise<Market> {
  const { bank, oldKey, company, lender, fund, usd } = keys;
  progress(2);
  const fundId = fund.contractId(PASSPHRASE);
  const usdId = usd.contractId(PASSPHRASE);
  const [, , guard] = await Promise.all([
    soroban(oldKey, Operation.createStellarAssetContract({ asset: fund })),
    soroban(bank, Operation.createStellarAssetContract({ asset: usd })),
    // The factory builds it from fixed code, so a lender can tell that it's genuine.
    call(
      company,
      factory.id,
      "create_guard",
      address(company.publicKey()),
      address(fundId),
      nativeToScVal(NOTICE_SECS, { type: "u64" }),
    ),
  ]);
  const terms = nativeToScVal(
    { price: 10_000_000n, max_ltv_bps: 7_000, interest_bps: 800, term_secs: termSecs },
    {
      type: {
        price: ["symbol", "i128"],
        max_ltv_bps: ["symbol", "u32"],
        interest_bps: ["symbol", "u32"],
        term_secs: ["symbol", "u64"],
      },
    },
  );

  // The powers must move before the old key is locked. The other way round
  // would leave them stuck with a key nobody can use.
  const guardId = created(guard);
  const [pool, handover] = await Promise.all([
    // Covenant builds the pool as well. The company only picks the lender and the terms.
    call(company, guardId, "create_pool", address(lender.publicKey()), address(usdId), terms, MAX_INTEREST),
    call(oldKey, fundId, "set_admin", address(guardId)),
  ]);

  progress(3);
  const poolId = created(pool);
  const [lock] = await Promise.all([
    classic([oldKey], [
      Operation.setOptions({ masterWeight: 0, lowThreshold: 1, medThreshold: 1, highThreshold: 1 }),
    ]).then((r) => (progress(4), r)),
    call(lender, poolId, "fund", amount(LOAN)),
  ]);

  return {
    company,
    lender,
    fundId,
    usdId,
    guardId,
    poolId,
    setup: { guard: guard.hash, pool: pool.hash, handover: handover.hash, lock: lock.hash },
  };
}

/** The address of a contract that a call built. */
export const created = (r: Receipt) => scValToNative(r.value!) as string;

// --- Without Covenant ---------------------------------------------------------

/** Tokens go to the lender and dollars to the borrower, in one transaction. */
export function borrowPlain(d: Demo): Promise<Receipt> {
  return classic(
    [d.lender, d.borrower],
    [
      Operation.payment({
        source: d.borrower.publicKey(),
        destination: d.lender.publicKey(),
        asset: d.plain,
        amount: String(COLLATERAL),
      }),
      Operation.payment({ destination: d.borrower.publicKey(), asset: d.usd, amount: String(LOAN) }),
    ],
  );
}

function seizePlain(d: Demo): Promise<Receipt> {
  return classic([d.company], [
    Operation.clawback({ asset: d.plain, from: d.lender.publicKey(), amount: String(COLLATERAL) }),
  ]);
}

// --- With Covenant --------------------------------------------------------------

type Loan = Market & { borrower: Signer };

export function borrow(d: Loan, dollars = LOAN): Promise<Receipt> {
  return call(d.borrower, d.poolId, "borrow", address(d.borrower.publicKey()), amount(COLLATERAL), amount(dollars));
}

export function trySeize(d: Market): Promise<Refusal> {
  return callRefused(d.company, d.guardId, contractKeys(d.guardId, wasm.guard), "seize", address(d.poolId), amount(COLLATERAL));
}

/**
 * The company tries to seize both collaterals. One after the other, because
 * two transactions from one account at once would share a sequence number and
 * the network would drop one.
 */
export async function seizeBoth(d: Demo): Promise<{ plainSeizure: Receipt; refused: Refusal }> {
  const plainSeizure = await seizePlain(d);
  return { plainSeizure, refused: await trySeize(d) };
}

/** The company goes around Covenant, using the token's original key. */
export function tryOldKey(d: Demo): Promise<Refusal> {
  return classicRefused(d.oldKey, [Operation.setOptions({ masterWeight: 1 })]);
}

export function repayAndSeize(d: Loan): Promise<Receipt> {
  return call(
    d.company,
    d.guardId,
    "repay_and_seize",
    address(d.poolId),
    address(d.borrower.publicKey()),
    amount(COLLATERAL),
    amount(MAX_REPAYMENT),
  );
}

/** A buyer pays off an overdue loan and gets the collateral, plus 5%. */
export function buyDefaulted(d: Loan, buyer: Keypair): Promise<Receipt> {
  return call(buyer, d.poolId, "buy_defaulted", address(buyer.publicKey()), address(d.borrower.publicKey()));
}

// --- Reading ----------------------------------------------------------------------

export async function balances(d: Demo): Promise<Balances> {
  const balance = (token: string, who: string) =>
    read<bigint>(d.lender, token, "balance", address(who)).then((n) => Number(n) / 1e7);
  const [lenderCash, plainCollateral, poolCash, poolCollateral, debt] = await Promise.all([
    balance(d.usdId, d.lender.publicKey()),
    classicBalance(d.lender, d.plain),
    balance(d.usdId, d.poolId),
    balance(d.fundId, d.poolId),
    read<bigint>(d.lender, d.poolId, "debt", address(d.borrower.publicKey())).then((n) => Number(n) / 1e7),
  ]);
  return { plainLenderCash: lenderCash, plainCollateral, poolCash, poolCollateral, debt };
}
