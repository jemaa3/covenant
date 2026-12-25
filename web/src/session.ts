/** The visitor's wallet: a throwaway test wallet, or their own. Test network only. */
import { Keypair } from "@stellar/stellar-sdk";
import { PASSPHRASE, type Signer } from "./network.ts";

const STORE = "covenant-test-wallet";

export interface Wallet {
  kind: "test" | "own";
  address: string;
  signer: Signer;
}

let current: Wallet | null = null;
const listeners = new Set<() => void>();

function set(wallet: Wallet | null) {
  current = wallet;
  document.querySelector('#nav a[href="#/wallet"]')?.classList.toggle("on", wallet !== null);
  listeners.forEach((f) => f());
}

function store(secret: string | null) {
  try {
    if (secret) localStorage.setItem(STORE, secret);
    else localStorage.removeItem(STORE);
  } catch {
    // Private windows may refuse. The wallet still works until the tab closes.
  }
}

const fromKey = (key: Keypair): Wallet => ({ kind: "test", address: key.publicKey(), signer: key });

export const wallet = () => current;
export const onWallet = (f: () => void) => void listeners.add(f);

/** Makes a test wallet. Its key stays in this browser and controls test money only. */
export function makeTestWallet() {
  const key = Keypair.random();
  store(key.secret());
  set(fromKey(key));
}

export async function connectOwnWallet() {
  const varial = (await import("@stellar/varial-sdk")).default;
  const found = await varial.isConnected();
  if (!found.isConnected) {
    throw new Error("We couldn't find the Varial wallet in this browser. Install it and refresh, or use a test wallet.");
  }
  const access = await varial.requestAccess();
  if (access.error || !access.address) throw new Error(access.error?.message ?? "The wallet didn't share an address.");
  const network = await varial.getNetwork();
  if (network.networkPassphrase !== PASSPHRASE) {
    throw new Error("Your wallet is on another network. Switch it to Test Net, then connect again.");
  }
  const { address } = access;
  set({
    kind: "own",
    address,
    signer: {
      publicKey: () => address,
      async signXdr(xdr) {
        const r = await varial.signTransaction(xdr, { address, networkPassphrase: PASSPHRASE });
        if (r.error || !r.signedTxXdr) throw new Error(r.error?.message ?? "The wallet declined.");
        return r.signedTxXdr;
      },
    },
  });
}

export function disconnect() {
  store(null);
  set(null);
}

// Pick up the test wallet from an earlier visit.
try {
  const saved = localStorage.getItem(STORE);
  if (saved) set(fromKey(Keypair.fromSecret(saved)));
} catch {
  store(null);
}
