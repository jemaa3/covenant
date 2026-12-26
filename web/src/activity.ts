/** What a wallet has done, as Stellar recorded it. */
import { scValToNative, xdr } from "@stellar/stellar-sdk";
import { explorerLink, element } from "./dom.ts";
import { getJson } from "./ledger.ts";

const HORIZON = "https://horizon-testnet.stellar.org";

export interface Operation {
  id: string;
  type: string;
  created_at: string;
  transaction_hash: string;
  transaction_successful: boolean;
  source_account?: string;
  parameters?: { type: string; value: string }[];
}

/** What each contract call means, from the borrower's side. */
const CALLS: Record<string, string> = {
  borrow: "Took out a loan",
  repay: "Repaid a loan in full",
  repay_part: "Repaid part of a loan",
  withdraw_collateral: "Got the tokens back",
};
const TYPES: Record<string, string> = {
  create_account: "Opened the account with test money",
  change_trust: "Agreed to hold a test token",
  payment: "Sent or received tokens",
};

/** One operation, in plain words. */
export function describe(op: Operation): string {
  if (op.type !== "invoke_host_function") return TYPES[op.type] ?? op.type.replaceAll("_", " ");
  const name = op.parameters?.find((p) => p.type === "Sym")?.value;
  if (!name) return "Called a contract";
  const fn = String(scValToNative(xdr.ScVal.fromXdr(name, "base64")));
  return CALLS[fn] ?? `Called ${fn}`;
}

/** The wallet's latest operations, newest first. */
export async function showActivity(address: string, list: HTMLElement) {
  list.replaceChildren(element("li", "Asking Stellar…"));
  let ops: Operation[];
  try {
    const url = `${HORIZON}/accounts/${address}/operations?order=desc&limit=12&include_failed=true`;
    ops = (await getJson<{ _embedded: { records: Operation[] } }>(url))?._embedded.records ?? [];
  } catch {
    list.replaceChildren(element("li", "Couldn't load your transactions. Refresh to try again."));
    return;
  }
  if (!ops.length) {
    list.replaceChildren(element("li", "Nothing yet. Take out a loan and it will show up here."));
    return;
  }
  list.replaceChildren(
    ...ops.map((op) => {
      const li = element("li");
      const when = new Date(op.created_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
      li.append(
        element("span", when, "note"),
        element("span", `${describe(op)}${op.transaction_successful ? "" : " (failed)"}`),
        explorerLink("See it", `tx/${op.transaction_hash}`),
      );
      return li;
    }),
  );
}
