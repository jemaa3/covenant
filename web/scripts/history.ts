/** Turns transaction hashes into a readable history, using only what Stellar recorded. */
import { patient } from "../src/network.ts";

const RPC = "https://soroban-testnet.stellar.org";

export interface Entry {
  group: string;
  what: string;
  hash: string;
  /** False for a transaction that Stellar recorded as failed. */
  ok: boolean;
  /** The contract function, or the classic Stellar operation. */
  call: string;
  /** The contract that was called, if any. */
  contract?: string;
  /** The contract's error number, for a refusal. */
  error?: number;
  ledger: number;
  time: string;
  events: { from: string; name: string; data: string }[];
}

type Json = any;

/** Looks up each transaction. `names` turns addresses into words, such as "Pool". */
export async function history(steps: [group: string, what: string, hash: string][], names: Record<string, string>): Promise<Entry[]> {
  return Promise.all(steps.map(([group, what, hash]) => patient(async () => ({ group, what, ...(await entry(hash, names)) }))));
}

async function entry(hash: string, names: Record<string, string>): Promise<Omit<Entry, "group" | "what">> {
  const res = await fetch(RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getTransaction", params: { hash, xdrFormat: "json" } }),
  });
  if (!res.ok) throw new Error(`fetch answered ${res.status}`);
  const r: Json = (await res.json()).result;
  if (r.status !== "SUCCESS" && r.status !== "FAILED") throw new Error(`Transaction ${hash} is ${r.status}, retry later`);

  const ops: Json[] = r.envelopeJson.tx.tx.operations;
  const invoked = ops[0].body.invoke_host_function?.host_function.invoke_contract;
  const errors: Json[] = (r.diagnosticEventsJson ?? []).flatMap((d: Json) => d.event.body.v0.topics);
  const error = errors.find((t) => t.error?.contract !== undefined)?.error.contract;

  const plain = (v: Json): string => {
    if (v?.address) return names[v.address] ?? `${v.address.slice(0, 4)}…${v.address.slice(-4)}`;
    if (v?.i128 !== undefined) return (Number(v.i128) / 1e7).toLocaleString("en-US", { maximumFractionDigits: 7 });
    if (v?.map) return v.map.map((m: Json) => `${m.key.symbol} ${plain(m.val)}`).join(", ");
    if (v?.string) return v.string.split(":")[0];
    return String(v?.symbol ?? v?.bool ?? v?.u64 ?? "");
  };
  const events = (r.events?.contractEventsJson ?? []).flat().map((e: Json) => {
    const { topics, data } = e.body.v0;
    return {
      from: names[e.contract_id] ?? "Other",
      name: topics[0].symbol as string,
      data: [...topics.slice(1).map(plain), plain(data)].filter(Boolean).join(", "),
    };
  });
  return {
    hash,
    ok: r.status === "SUCCESS",
    call: invoked?.function_name ?? Object.keys(ops[0].body)[0],
    ...(invoked && { contract: invoked.contract_address }),
    ...(error !== undefined && { error }),
    ledger: r.ledger,
    time: new Date(Number(r.createdAt) * 1000).toISOString(),
    events,
  };
}
