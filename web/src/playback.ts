/**
 * Two ways to play the same demo: live on the test network, or an instant
 * replay of the last run recorded by `npm run testnet`.
 */
import type { Balances, Demo } from "./demo.ts";
import lastRun from "./last-run.json";

export interface Setup {
  handover: string;
  lock: string;
}
export interface Outcome<Hash extends string> {
  tx: Record<Hash, string>;
  balances: Balances;
}

export interface Playback {
  prepare(progress: (step: number, of: number, label: string) => void): Promise<Setup>;
  borrow(): Promise<Outcome<"plain" | "covenant">>;
  seize(): Promise<Outcome<"plain" | "covenant">>;
  tryOldKey(): Promise<void>;
  settle(): Promise<Outcome<"covenant">>;
}

export function live(): Playback {
  let engine: typeof import("./demo.ts");
  let demo: Demo;
  return {
    async prepare(progress) {
      engine = await import("./demo.ts");
      const steps = engine.SETUP_STEPS;
      demo = await engine.createDemo((i) => progress(i, steps.length, steps[i]));
      return demo.setup;
    },
    async borrow() {
      const [plain, covenant] = await Promise.all([engine.borrowPlain(demo), engine.borrow(demo)]);
      return { tx: { plain: plain.hash, covenant: covenant.hash }, balances: await engine.balances(demo) };
    },
    async seize() {
      const { plainSeizure, refused } = await engine.seizeBoth(demo);
      return { tx: { plain: plainSeizure.hash, covenant: refused.hash! }, balances: await engine.balances(demo) };
    },
    async tryOldKey() {
      await engine.tryOldKey(demo);
    },
    async settle() {
      const { hash } = await engine.repayAndSeize(demo);
      return { tx: { covenant: hash }, balances: await engine.balances(demo) };
    },
  };
}

export function recorded(): Playback {
  const { transactions: tx, balances } = lastRun;
  return {
    prepare: async () => ({ handover: tx.handover, lock: tx.lock }),
    borrow: async () => ({ tx: { plain: tx.plainLoan, covenant: tx.loan }, balances: balances.borrowed }),
    seize: async () => ({ tx: { plain: tx.plainSeizure, covenant: tx.refused }, balances: balances.seized }),
    tryOldKey: async () => {},
    settle: async () => ({ tx: { covenant: tx.settled }, balances: balances.settled }),
  };
}
