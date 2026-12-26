/** Reads what a contract is and who controls it, straight from the ledger. */
import { Address, rpc, xdr } from "@stellar/stellar-sdk";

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
async function askServer(url: string, id: string): Promise<ContractFacts | null> {
  try {
    const entry = await new rpc.Server(url).getContractData(id, xdr.ScVal.scvLedgerKeyContractInstance());
    const { executable, storage } = (JSON.parse(JSON.stringify(entry.val)) as InstanceJson).contract_data.val.contract_instance;
    const admin = storage?.find((s) => s.key.vec?.[0]?.symbol === "Admin")?.val.address ?? null;
    return { codeHash: typeof executable === "string" ? null : executable.wasm, admin };
  } catch (error) {
    if (/not found/i.test(String((error as Error)?.message ?? JSON.stringify(error)))) return null;
    throw error;
  }
}

/** Asks every server at once and takes the first answer, so one slow server doesn't hold anyone up. */
export const contractFacts = (servers: string[], id: string): Promise<ContractFacts | null> =>
  Promise.any(servers.map((url) => askServer(url, id)));

/** Whether `builder` remembers building the contract `id`, under the name it uses for that. */
export const builtBy = (servers: string[], builder: string, name: string, id: string): Promise<boolean> => {
  const key = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(name), new Address(id).toScVal()]);
  return Promise.any(
    servers.map((url) =>
      new rpc.Server(url).getContractData(builder, key).then(
        () => true,
        (error) => {
          if (/not found/i.test(String((error as Error)?.message ?? JSON.stringify(error)))) return false;
          throw error;
        },
      ),
    ),
  );
};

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
