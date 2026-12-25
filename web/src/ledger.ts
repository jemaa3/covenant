/** Reads what a contract is and who controls it, straight from the ledger. */
import { rpc, xdr } from "@stellar/stellar-sdk";

export interface ContractFacts {
  /** The hash of its code, or null for Stellar's built-in token contract. */
  codeHash: string | null;
  /** For a token contract: who may mint, freeze and take back. */
  admin: string | null;
}

interface InstanceJson {
  contract_data: {
    val: {
      contract_instance: {
        executable: "stellar_asset" | { wasm: string };
        storage?: { key: { vec?: { symbol?: string }[] }; val: { address?: string } }[] | null;
      };
    };
  };
}

/** Null when the contract was never deployed. */
export async function contractFacts(servers: string[], id: string): Promise<ContractFacts | null> {
  let problem: unknown;
  for (const url of servers) {
    try {
      const entry = await new rpc.Server(url).getContractData(id, xdr.ScVal.scvLedgerKeyContractInstance());
      const { executable, storage } = (JSON.parse(JSON.stringify(entry.val)) as InstanceJson).contract_data.val.contract_instance;
      const admin = storage?.find((s) => s.key.vec?.[0]?.symbol === "Admin")?.val.address ?? null;
      return { codeHash: typeof executable === "string" ? null : executable.wasm, admin };
    } catch (error) {
      if (/not found/i.test(String((error as Error)?.message ?? JSON.stringify(error)))) return null;
      problem = error;
    }
  }
  throw problem;
}

export interface Account {
  home_domain?: string;
  signers: { weight: number }[];
}
/** No key can sign for the account any more. */
export const isLocked = (a: Account) => a.signers.every((s) => s.weight === 0);

export async function getJson<T>(url: string): Promise<T | null> {
  const res = await fetch(url);
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok) throw new Error(`The network answered ${res.status}.`);
  return (await res.json()) as T;
}
