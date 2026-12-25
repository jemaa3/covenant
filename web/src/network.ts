/** Sending transactions to the Stellar test network. */
import {
  Address,
  Asset,
  Contract,
  Keypair,
  Networks,
  Operation,
  SorobanDataBuilder,
  Transaction,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";

export const PASSPHRASE = Networks.TESTNET;
const server = new rpc.Server("https://soroban-testnet.stellar.org");
const FRIENDBOT = "https://friendbot.stellar.org/";

/** Fees for a transaction we expect to be refused, set by hand (see `callRefused`). */
const REFUSED_CPU = 20_000_000;
const REFUSED_READ_BYTES = 100_000;
const REFUSED_FEE = 5_000_000;

type Op = ReturnType<typeof Operation.payment>;

/** A visitor's own wallet. Its key never reaches this code. */
export interface ExternalWallet {
  publicKey(): string;
  /** Asks the visitor to approve, and returns the signed transaction. */
  signXdr(xdr: string): Promise<string>;
}
export type Signer = Keypair | ExternalWallet;

export interface Receipt {
  hash: string;
  value?: xdr.ScVal;
}

export interface Refusal {
  /** Missing when the network turned the transaction away before a ledger. */
  hash?: string;
  reason: string;
}

/** Opens the account with test money, unless it already exists. */
export async function ensureFunded(key: Signer): Promise<void> {
  const exists = await server.getAccount(key.publicKey()).then(() => true, () => false);
  if (!exists) await fundFromFaucet(key);
}

/** 7-decimal token amount as a contract argument. */
export const amount = (tokens: number) =>
  nativeToScVal(BigInt(Math.round(tokens * 1e7)), { type: "i128" });

export const address = (a: string) => new Address(a).toScVal();

export async function fundFromFaucet(key: Signer): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(`${FRIENDBOT}?addr=${key.publicKey()}`);
    if (res.ok) return;
    if (attempt === 3) throw new Error(`The test network faucet answered ${res.status}. Try again in a minute.`);
    await new Promise((r) => setTimeout(r, 2_000 * attempt));
  }
}

async function build(source: Signer, ops: Op[], sorobanData?: xdr.SorobanTransactionData) {
  const account = await server.getAccount(source.publicKey());
  const fee = sorobanData ? REFUSED_FEE + 100_000 : 100_000;
  const builder = new TransactionBuilder(account, { fee: String(fee), networkPassphrase: PASSPHRASE });
  ops.forEach((op) => builder.addOperation(op));
  if (sorobanData) builder.setSorobanData(sorobanData);
  // A person needs longer than a program to approve.
  return builder.setTimeout(source instanceof Keypair ? 60 : 300).build();
}

async function sign(tx: Transaction, signers: Signer[]): Promise<Transaction> {
  let signed = tx;
  for (const signer of signers) {
    if (signer instanceof Keypair) {
      signed.sign(signer);
      continue;
    }
    const back = TransactionBuilder.fromXdr(await signer.signXdr(signed.toXdr()), PASSPHRASE);
    if (!(back instanceof Transaction) || toHex(back.hash()) !== toHex(tx.hash())) {
      throw new Error("The wallet returned a different transaction, so it wasn't sent.");
    }
    signed = back;
  }
  return signed;
}

async function submit(unsigned: Transaction, signers: Signer[]) {
  const tx = await sign(unsigned, signers);
  const sent = await server.sendTransaction(tx);
  if (sent.status !== "PENDING") {
    return { ok: false as const, reason: `${sent.status} ${JSON.stringify(sent.errorResult ?? "")}` };
  }
  const result = await server.pollTransaction(sent.hash, { attempts: 40 });
  if (result.status === "SUCCESS") {
    return { ok: true as const, hash: sent.hash, value: result.returnValue };
  }
  if (result.status === "NOT_FOUND") {
    // Dropped or still waiting. Never report this as a refusal.
    throw new Error(`Transaction never reached a ledger (${sent.hash})`);
  }
  return { ok: false as const, hash: sent.hash, reason: result.status };
}

async function expectOk(sending: ReturnType<typeof submit>): Promise<Receipt> {
  const r = await sending;
  if (!r.ok) throw new Error(`Transaction failed: ${r.reason}${r.hash ? ` (${r.hash})` : ""}`);
  return { hash: r.hash, value: r.value };
}

/** Classic Stellar operations. The first signer is the source. */
export async function classic(signers: Signer[], ops: Op[]): Promise<Receipt> {
  return expectOk(submit(await build(signers[0], ops), signers));
}

/** Classic operations the network should turn away. Throws if they work. */
export async function classicRefused(signer: Keypair, ops: Op[]): Promise<Refusal> {
  const r = await submit(await build(signer, ops), [signer]);
  if (r.ok) throw new Error(`Expected a refusal, but it worked (${r.hash})`);
  return { hash: r.hash, reason: r.reason };
}

/** One smart-contract operation. */
export async function soroban(signer: Signer, op: Op): Promise<Receipt> {
  const tx = await server.prepareTransaction(await build(signer, [op]));
  return expectOk(submit(tx as Transaction, [signer]));
}

export function call(signer: Signer, contract: string, fn: string, ...args: xdr.ScVal[]) {
  return soroban(signer, Operation.invokeContractFunction({ contract, function: fn, args }));
}

/**
 * A contract call that should be refused, recorded on the ledger.
 *
 * Wallets normally stop at the simulation, so a refusal leaves no trace. Here
 * the resources are filled in by hand and the call is sent anyway, giving
 * anyone a failed transaction to look at.
 */
export async function callRefused(
  signer: Keypair,
  contract: string,
  wasmHash: string,
  fn: string,
  ...args: xdr.ScVal[]
): Promise<Refusal> {
  const invocation = new xdr.InvokeContractArgs({
    contractAddress: new Address(contract).toScAddress(),
    functionName: fn,
    args,
  });
  const auth = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(invocation),
      subInvocations: [],
    }),
  });
  const op = Operation.invokeContractFunction({ contract, function: fn, args, auth: [auth] });

  const simulated = await server.simulateTransaction(await build(signer, [op]));
  if (!rpc.Api.isSimulationError(simulated)) throw new Error(`Expected ${fn} to be refused, but it would work`);
  const reason = /Error\(\w+, #?\w+\)/.exec(simulated.error)?.[0] ?? simulated.error;

  const code = xdr.LedgerKey.contractCode(
    new xdr.LedgerKeyContractCode({ hash: new xdr.Hash(fromHex(wasmHash)) }),
  );
  const resources = new SorobanDataBuilder()
    .setReadOnly([new Contract(contract).getFootprint(), code])
    .setResources(REFUSED_CPU, REFUSED_READ_BYTES, 0)
    .setResourceFee(REFUSED_FEE)
    .build();
  const r = await submit(await build(signer, [op], resources), [signer]);
  if (r.ok) throw new Error(`Expected ${fn} to be refused, but it worked (${r.hash})`);
  return { hash: r.hash, reason };
}

/** Reads a contract without sending a transaction. */
export async function read<T>(anyAccount: Signer, contract: string, fn: string, ...args: xdr.ScVal[]): Promise<T> {
  const op = Operation.invokeContractFunction({ contract, function: fn, args });
  const r = await server.simulateTransaction(await build(anyAccount, [op]));
  if (rpc.Api.isSimulationError(r)) throw new Error(r.error);
  return scValToNative(r.result!.retval) as T;
}

/** Balance of a classic asset, which needs no contract. */
export async function classicBalance(holder: Signer, asset: Asset): Promise<number> {
  const line = await server.getAssetBalance(holder.publicKey(), asset, PASSPHRASE);
  return Number(line.balanceEntry?.amount ?? 0) / 1e7;
}

export const fromHex = (hex: string) => Uint8Array.from(hex.match(/../g)!, (b) => parseInt(b, 16));
export const toHex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
