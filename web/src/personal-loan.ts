/**
 * A loan for one visitor, on the Stellar test network. Their wallet is the
 * borrower. The company, the lender and the buyer are throwaway test accounts.
 */
import { Asset, Keypair, Operation } from "@stellar/stellar-sdk";
import { COLLATERAL, LOAN, borrow, buyDefaulted, flags, openMarket, repayAndSeize, trySeize, type Market, type Progress } from "./demo.ts";
import { address, amount, call, classic, ensureFunded, fundFromFaucet, read, type Receipt, type Signer } from "./network.ts";

/** Real loans last months. This one is due almost at once, so nobody waits. */
export const TERM_SECS = 45;
/** Pocket money, so the borrower can cover a day's interest. */
const EXTRA_CASH = 5;
const BUYER_CASH = 1_000;

export const OPENING_STEPS = [
  "Checking your wallet",
  "Opening accounts for the company, lender and buyer",
  "Deploying Covenant and the lending pool",
  "Handing the company's powers to Covenant",
  "Locking the company's old key",
] as const;

export interface PersonalLoan extends Market {
  borrower: Signer;
  buyer: Keypair;
}

export interface Holding {
  cash: number;
  tokens: number;
}
export type Who = "you" | "pool" | "company" | "buyer";
export interface Snapshot {
  holdings: Record<Who, Holding>;
  debt: number;
}

/** `approve` runs just before each request the visitor has to approve. */
export async function openPersonalLoan(borrower: Signer, progress: Progress, approve: (what: string) => void): Promise<PersonalLoan> {
  const [bank, oldKey, company, lender, buyer] = Array.from({ length: 5 }, () => Keypair.random());
  const fund = new Asset("FUND", oldKey.publicKey());
  const usd = new Asset("USD", bank.publicKey());

  progress(0);
  const ready = ensureFunded(borrower);
  ready.catch(() => {}); // awaited below
  await fundFromFaucet(bank);

  progress(1);
  // The buyer carries the borrower's tokens, so the visitor's own steps can run
  // while the contracts are being set up.
  const trust = (who: Signer, asset: Asset) => Operation.changeTrust({ source: who.publicKey(), asset });
  const pay = (from: Keypair, to: Signer, asset: Asset, n: number) =>
    Operation.payment({ source: from.publicKey(), destination: to.publicKey(), asset, amount: String(n) });
  await classic(
    [bank, oldKey, company, lender, buyer],
    [
      ...[oldKey, company, lender, buyer].map((k) =>
        Operation.createAccount({ destination: k.publicKey(), startingBalance: "100" }),
      ),
      Operation.setOptions({ source: oldKey.publicKey(), setFlags: flags }),
      ...[lender, company, buyer].map((k) => trust(k, usd)),
      ...[company, buyer].map((k) => trust(k, fund)),
      pay(bank, lender, usd, LOAN),
      pay(bank, company, usd, BUYER_CASH),
      pay(bank, buyer, usd, BUYER_CASH + EXTRA_CASH),
      pay(oldKey, buyer, fund, COLLATERAL),
    ],
  );

  const giveTokens = async () => {
    await ready;
    approve("Approve holding the two test tokens in your wallet.");
    await classic([borrower], [trust(borrower, usd), trust(borrower, fund)]);
    await classic([buyer], [pay(buyer, borrower, fund, COLLATERAL), pay(buyer, borrower, usd, EXTRA_CASH)]);
  };
  const [market] = await Promise.all([
    openMarket({ bank, oldKey, company, lender, fund, usd }, TERM_SECS, progress),
    giveTokens(),
  ]);
  return { ...market, borrower, buyer };
}

export const takeLoan = (d: PersonalLoan, dollars: number) => borrow(d, dollars);

export const repay = (d: PersonalLoan): Promise<Receipt> =>
  call(d.borrower, d.poolId, "repay", address(d.borrower.publicKey()), address(d.borrower.publicKey()));

/** Pays some of the loan. The tokens stay locked until all of it is paid. */
export const repayPart = (d: PersonalLoan, dollars: number): Promise<Receipt> =>
  call(d.borrower, d.poolId, "repay_part", address(d.borrower.publicKey()), address(d.borrower.publicKey()), amount(dollars));

/** Works once nothing is owed. */
export const collectTokens = (d: PersonalLoan): Promise<Receipt> =>
  call(d.borrower, d.poolId, "withdraw_collateral", address(d.borrower.publicKey()));

export const companySeizes = (d: PersonalLoan) => trySeize(d);
export const companyRepaysAndSeizes = (d: PersonalLoan) => repayAndSeize(d);
export const buyerClears = (d: PersonalLoan) => buyDefaulted(d, d.buyer);

export async function snapshot(d: PersonalLoan): Promise<Snapshot> {
  const balance = (token: string, who: string) =>
    read<bigint>(d.lender, token, "balance", address(who)).then((n) => Number(n) / 1e7);
  const people: [Who, string][] = [
    ["you", d.borrower.publicKey()],
    ["pool", d.poolId],
    ["company", d.company.publicKey()],
    ["buyer", d.buyer.publicKey()],
  ];
  const [debt, ...rows] = await Promise.all([
    read<bigint>(d.lender, d.poolId, "debt", address(d.borrower.publicKey())).then((n) => Number(n) / 1e7),
    ...people.map(async ([who, id]) => {
      const [cash, tokens] = await Promise.all([balance(d.usdId, id), balance(d.fundId, id)]);
      return [who, { cash, tokens }] as const;
    }),
  ]);
  return { debt, holdings: Object.fromEntries(rows) as Record<Who, Holding> };
}
