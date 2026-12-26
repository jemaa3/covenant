/** Checks our claims against the Stellar test network, from the visitor's own browser. */
import { EXPLORER, button, element, link, short } from "./dom.ts";
import lastRun from "./last-run.json";
import { builtBy, contractFacts, getJson, isLocked, type Account } from "./ledger.ts";
import { patient } from "./network.ts";
import tests from "./test-results.json";
import wasm from "./wasm-hashes.json";

const HORIZON = "https://horizon-testnet.stellar.org";
const RPC = ["https://soroban-testnet.stellar.org"];
const { contracts: c, oldKey } = lastRun;

type Entry = (typeof lastRun.history)[number] & { contract?: string; error?: number };
const HISTORY = lastRun.history as Entry[];

/** What the guard's error numbers mean. The full list is in the docs. */
const ERRORS: Record<number, string> = {
  1: "These tokens protect a loan.",
  3: "Covenant hasn't approved this pool.",
  7: "The pool is still open, so its protection can't be removed.",
  21: "Covenant didn't build this pool, so it won't approve it.",
};

/** The official Blend v2 pool code, as published in blend-contract-sdk 2.25.0. */
const BLEND_POOL = "a41fc53d6753b6c04eb15b021c55052366a4c8e0e21bc72700f461264ec1350e";

interface Claim {
  /** Where the page shows the answer. */
  mark: HTMLElement;
  holds: () => Promise<boolean>;
}

const CONTRACTS: { name: string; claim: string; id: string; path?: string; holds: () => Promise<boolean> }[] = [
  {
    name: "Covenant factory",
    claim: "Builds every guard, from the code in our repository",
    id: c.factory,
    holds: async () => (await contractFacts(RPC, c.factory))?.codeHash === wasm.factory,
  },
  {
    name: "Covenant guard",
    claim: "Built by the factory, so nothing was planted in it",
    id: c.guard,
    holds: async () =>
      (await contractFacts(RPC, c.guard))?.codeHash === wasm.guard && (await builtBy(RPC, c.factory, "Guard", c.guard)),
  },
  {
    name: "Lending pool",
    claim: "Built by the guard, from the code in our repository",
    id: c.pool,
    holds: async () =>
      (await contractFacts(RPC, c.pool))?.codeHash === wasm.pool && (await builtBy(RPC, c.guard, "Built", c.pool)),
  },
  {
    name: "Blend pool",
    claim: "Runs Blend's official v2 code, unchanged",
    id: c.blend,
    holds: async () => (await contractFacts(RPC, c.blend))?.codeHash === BLEND_POOL,
  },
  {
    name: "Blend adapter",
    claim: "Built by its guard, from the code in our repository",
    id: c.adapter,
    holds: async () =>
      (await contractFacts(RPC, c.adapter))?.codeHash === wasm.blend_adapter &&
      (await builtBy(RPC, c.blendGuard, "Built", c.adapter)),
  },
  {
    name: "Token",
    claim: "Obeys the guard and nobody else",
    id: c.token,
    holds: async () => (await contractFacts(RPC, c.token))?.admin === c.guard,
  },
  {
    name: "The company's old key",
    claim: "Locked, so nobody can use it",
    id: oldKey,
    path: "account",
    holds: async () => {
      const account = await getJson<Account>(`${HORIZON}/accounts/${oldKey}`);
      return account !== null && isLocked(account);
    },
  },
];

const inLedger = (e: Entry) => async () => {
  const tx = await getJson<{ successful: boolean; ledger: number }>(`${HORIZON}/transactions/${e.hash}`);
  return tx?.successful === e.ok && tx.ledger === e.ledger;
};

const utc = (time: string) =>
  `${new Date(time).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "medium", timeZone: "UTC" })} UTC`;

function fact(list: HTMLElement, name: string, ...value: (string | Node)[]) {
  const row = element("div");
  const dd = element("dd");
  dd.append(...value);
  row.append(element("dt", name), dd);
  list.append(row);
  return dd;
}

function copyButton(text: string, name: string) {
  const b = button("Copy", () => {
    navigator.clipboard.writeText(text).then(
      () => (b.textContent = "Copied"),
      () => (b.textContent = "Select it instead"),
    );
    setTimeout(() => (b.textContent = "Copy"), 2_000);
  }, true);
  b.classList.add("small");
  b.setAttribute("aria-label", `Copy the address: ${name}`);
  return b;
}

/** One transaction. Opens to show what Stellar recorded. */
function row(e: Entry, claims: Claim[]) {
  const box = element("details", "", `record ${e.ok ? "went" : "refused"}`);
  const mark = element("span", "", "mark");
  const top = element("summary");
  top.append(element("b", e.ok ? "Went through" : "Refused"), element("span", e.what), element("code", e.call), mark);
  claims.push({ mark, holds: inLedger(e) });

  const facts = element("dl", "", "facts");
  if (e.error !== undefined) fact(facts, "Reason", `Error ${e.error}. ${ERRORS[e.error] ?? ""}`);
  fact(facts, "Called", element("code", e.call), e.contract ? " on contract " : " (built into Stellar)", ...(e.contract ? [link(short(e.contract), `${EXPLORER}/contract/${e.contract}`)] : []));
  fact(facts, "Ledger", e.ledger.toLocaleString("en-US"));
  fact(facts, "Time", utc(e.time));
  fact(facts, "Transaction", link(e.hash, `${EXPLORER}/tx/${e.hash}`)).className = "address";
  if (e.events.length) {
    const list = element("ol", "", "events");
    e.events.forEach((event) => {
      const li = element("li");
      li.append(element("b", event.from), element("code", event.name), element("span", event.data));
      list.append(li);
    });
    fact(facts, "Events, in order", list).className = "full";
  } else if (!e.ok) fact(facts, "Events", "None, because nothing happened.");
  box.append(top, facts);
  return box;
}

function staged() {
  const list = element("ul", "", "rows");
  const add = (name: string, text: string) => {
    const li = element("li");
    li.append(element("b", name), element("span", text));
    list.append(li);
  };
  add("Real", "The contracts, the transactions, the refusals and Stellar's own clawback. The Blend contracts are the official compiled ones.");
  add("Staged", "The company, lenders, borrowers and buyer are test accounts that we control. The tokens and dollars are worthless.");
  add("Staged", "Prices. Our own pool uses a fixed price. In the Blend pool, a price feed we set by hand says $1.");
  add("Replayed", "The demo shows a saved run, unless you press Run it live. Each step links to its transaction.");
  add("Tests only", "What Covenant would do if a dishonest pool ever got in, and a Blend liquidation. Both run against the real code on a simulated ledger, not on the test network.");
  return list;
}

/** The latest saved test run, grouped by what was tested. */
function testResults() {
  const all = tests.areas.flatMap((a) => a.tests);
  const passed = all.filter((t) => t.passed).length;
  const box = element("div");
  const line = element("p", `${passed} of ${all.length} passed on ${new Date(`${tests.date}T12:00`).toLocaleDateString("en-GB", { dateStyle: "long" })}. They're saved results, so run them yourself to be sure. `);
  line.append(link("They also run on GitHub after every change", "https://github.com/jemaa3/covenant/actions"), ".");
  box.append(line);
  tests.areas.forEach(({ area, tests: list }) => {
    const group = element("details");
    const ok = list.filter((t) => t.passed).length;
    const names = element("ul", "", "tests");
    names.append(...list.map((t) => element("li", t.name, t.passed ? "" : "failed")));
    group.append(element("summary", `${area}: ${ok} of ${list.length} passed`), names);
    box.append(group);
  });
  return box;
}

export function show(page: HTMLElement) {
  const claims: Claim[] = [];
  const summary = element("p", "", "status");
  summary.setAttribute("role", "status");
  const again = button("Check again", () => void run(), true);

  const network = element("dl", "", "facts network");
  fact(network, "Network", "Stellar test network (testnet)");
  const latest = fact(network, "Latest ledger", "Asking…");
  fact(network, "Recorded on", utc(HISTORY[0].time));
  fact(network, "Servers asked", "horizon-testnet.stellar.org and soroban-testnet.stellar.org");

  const contracts = element("ul", "", "contracts");
  CONTRACTS.forEach((it) => {
    const li = element("li");
    const mark = element("span", "", "mark");
    const id = link(it.id, `${EXPLORER}/${it.path ?? "contract"}/${it.id}`);
    id.className = "address";
    li.append(element("h3", it.name), mark, element("p", it.claim), id, copyButton(it.id, it.name));
    contracts.append(li);
    claims.push({ mark, holds: it.holds });
  });

  const groups = new Map<string, HTMLElement>();
  HISTORY.forEach((e) => {
    if (!groups.has(e.group)) {
      const section = element("div", "", "group");
      section.append(element("h3", e.group));
      groups.set(e.group, section);
    }
    groups.get(e.group)!.append(row(e, claims));
  });
  const records = element("div", "", "records");
  records.append(...groups.values());

  const refusals = HISTORY.filter((e) => !e.ok).length;
  const filters = element("div", "", "buttons filters");
  filters.setAttribute("role", "group");
  filters.setAttribute("aria-label", "Which transactions to show");
  const views: [string, string][] = [
    [`All ${HISTORY.length}`, ""],
    [`${HISTORY.length - refusals} went through`, "went"],
    [`${refusals} refused`, "refused"],
  ];
  const pick = (view: string) => {
    records.dataset.show = view;
    [...filters.children].forEach((b, i) => b.setAttribute("aria-pressed", String(views[i][1] === view)));
    groups.forEach((g) => (g.hidden = view !== "" && !g.querySelector(`.${view}`)));
  };
  filters.append(...views.map(([name, view]) => {
    const b = button(name, () => pick(view), true);
    b.classList.add("small");
    return b;
  }));
  pick("");

  async function run() {
    again.disabled = true;
    let done = 0;
    let good = 0;
    let unreachable = 0;
    const total = claims.length;
    const report = () => {
      if (done < total) summary.textContent = `Checking ${done} of ${total}…`;
      else if (good === total) summary.textContent = `All ${total} confirmed by Stellar's test network just now.`;
      else if (unreachable) summary.textContent = `${good} of ${total} confirmed. The network didn't answer for ${unreachable}, so check again in a moment.`;
      else summary.textContent = `${good} of ${total} confirmed. The test network is wiped now and then, which removes old records.`;
    };
    report();
    void patient(() => getJson<{ history_latest_ledger: number }>(HORIZON), () => true).then(
      (r) => (latest.textContent = r ? r.history_latest_ledger.toLocaleString("en-US") : "No answer"),
      () => (latest.textContent = "No answer"),
    );
    await Promise.all(
      claims.map(async ({ mark, holds }) => {
        mark.className = "mark";
        mark.textContent = "Checking";
        try {
          const ok = await patient(holds, () => true);
          if (ok) good++;
          mark.textContent = ok ? "Confirmed" : "Not found";
          mark.classList.add(ok ? "yes" : "no");
        } catch {
          unreachable++;
          mark.textContent = "No answer";
        }
        done++;
        report();
      }),
    );
    again.disabled = false;
  }

  const refusalNote = element("p", "Open any line to see the function, the ledger and the events. A refusal is a real failed transaction: wallets normally stop before sending one, so we sent them anyway to leave a record.", "note");
  const honest = element("p", "", "note");
  honest.append(
    "Your browser checks that each transaction exists, its ledger number and whether it went through. Function names and events were saved when they ran, because Stellar's servers only keep those for about a week. The explorer links show them too.",
  );
  const deeper = element("section");
  deeper.append(
    element("h2", "Repeat it yourself"),
    element("p", "This makes new accounts, deploys Covenant and a real Blend pool, plays every scenario and checks each balance. It needs Node.js 24 and takes about five minutes."),
    Object.assign(element("pre", "", "card"), { tabIndex: 0, textContent: "git clone https://github.com/jemaa3/covenant.git\ncd covenant/web\nnpm install\nnpm run testnet" }),
  );
  const top = element("div", "", "proof-top");
  top.append(summary, again);

  page.replaceChildren(
    element("h1", "Proof"),
    element("p", "Don't take our word for it. Your browser is asking Stellar directly, right now.", "lead"),
    top,
    network,
    element("h2", "Contracts"),
    contracts,
    element("h2", "Every transaction"),
    refusalNote,
    filters,
    records,
    honest,
    element("h2", "Automated tests"),
    testResults(),
    element("h2", "What's real, and what's staged"),
    staged(),
    deeper,
  );
  void run();
}
