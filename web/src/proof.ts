/** Checks our claims against the Stellar test network, from the visitor's own browser. */
import { EXPLORER, button, element, link } from "./dom.ts";
import lastRun from "./last-run.json";
import { contractFacts, getJson, isLocked, type Account } from "./ledger.ts";
import wasm from "./wasm-hashes.json";

const HORIZON = "https://horizon-testnet.stellar.org";
const RPC = ["https://soroban-testnet.stellar.org"];
const { contracts: c, transactions: t, oldKey } = lastRun;

interface Claim {
  text: string;
  path: string;
  holds: () => Promise<boolean>;
}

const tx = (text: string, hash: string, successful = true): Claim => ({
  text,
  path: `tx/${hash}`,
  holds: async () => (await getJson<{ successful: boolean }>(`${HORIZON}/transactions/${hash}`))?.successful === successful,
});
const code = (text: string, id: string, hash: string): Claim => ({
  text,
  path: `contract/${id}`,
  holds: async () => (await contractFacts(RPC, id))?.codeHash === hash,
});

const GROUPS: [string, Claim[]][] = [
  [
    "Covenant is in control",
    [
      code("The guard contract runs the code in our repository", c.guard, wasm.guard),
      code("So does the lending pool", c.pool, wasm.pool),
      { text: "The guard holds the token's powers", path: `contract/${c.token}`, holds: async () => (await contractFacts(RPC, c.token))?.admin === c.guard },
      {
        text: "The company's old key is locked",
        path: `account/${oldKey}`,
        holds: async () => {
          const account = await getJson<Account>(`${HORIZON}/accounts/${oldKey}`);
          return account !== null && isLocked(account);
        },
      },
      tx("The company handed over its powers", t.handover),
      tx("Then it locked its key", t.lock),
    ],
  ],
  ["Without Covenant", [tx("The lender got 1,000 tokens as security", t.plainLoan), tx("The company took them all back", t.plainSeizure)]],
  [
    "With Covenant",
    [
      tx("The borrower took out the same loan", t.loan),
      tx("The company tried to take the tokens, and failed", t.refused, false),
      tx("It repaid the lender and got them", t.settled),
      tx("Another borrower never repaid, and a buyer paid the lender", t.defaultSale),
    ],
  ],
];

export function show(page: HTMLElement) {
  const summary = element("p", "", "status");
  summary.setAttribute("role", "status");
  const lists = element("div");
  const again = button("Check again", () => void run(), true);

  async function run() {
    again.disabled = true;
    let done = 0;
    let good = 0;
    let unreachable = 0;
    const total = GROUPS.reduce((n, [, claims]) => n + claims.length, 0);
    const report = () => {
      if (done < total) summary.textContent = `Checking ${done} of ${total}…`;
      else if (good === total) summary.textContent = `All ${total} confirmed by Stellar's test network just now.`;
      else if (unreachable) summary.textContent = `${good} of ${total} confirmed. The network didn't answer for ${unreachable}, so check again in a moment.`;
      else summary.textContent = `${good} of ${total} confirmed. The test network is wiped now and then, which removes old records.`;
    };
    report();
    const waiting: Promise<void>[] = [];
    lists.replaceChildren(
      ...GROUPS.flatMap(([name, claims]) => {
        const list = element("ul", "", "claims");
        claims.forEach((claim) => {
          const li = element("li");
          const mark = element("b", "Checking");
          li.append(mark, element("span", claim.text), link("See it", `${EXPLORER}/${claim.path}`));
          list.append(li);
          waiting.push(
            claim.holds().then(
              (ok) => {
                if (ok) good++;
                mark.textContent = ok ? "Confirmed" : "Not found";
                li.className = ok ? "good" : "bad";
              },
              () => {
                unreachable++;
                mark.textContent = "No answer";
              },
            ).finally(() => {
              done++;
              report();
            }),
          );
        });
        return [element("h2", name), list];
      }),
    );
    await Promise.all(waiting);
    again.disabled = false;
  }

  const code = element("p", "", "note");
  code.append("Want to check deeper? One command replays everything with new accounts: npm run testnet. ", link("Get the code", "https://github.com/jemaa3/covenant"));
  page.replaceChildren(
    element("h1", "Proof"),
    element("p", "Don't take our word for it. Your browser is asking Stellar directly, right now.", "lead"),
    summary,
    lists,
    again,
    code,
  );
  void run();
}
