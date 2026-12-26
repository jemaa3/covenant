/** Token check: can the company behind a Stellar token freeze it or take it back? Read-only. */
import { Asset, Networks, StrKey } from "@stellar/stellar-sdk";
import { button, element, link, short } from "./dom.ts";
import factory from "./factory.json";
import lastRun from "./last-run.json";
import { builtBy, contractFacts, getJson, isLocked, type Account, type ContractFacts } from "./ledger.ts";
import wasm from "./wasm-hashes.json";

interface Network {
  name: string;
  horizon: string;
  rpc: string[];
  passphrase: string;
  explorer: string;
}
const MAIN: Network = {
  name: "Stellar's main network",
  horizon: "https://horizon.stellar.org",
  rpc: ["https://mainnet.sorobanrpc.com", "https://rpc.lightsail.network"],
  passphrase: Networks.PUBLIC,
  explorer: "https://stellar.expert/explorer/public",
};
const TEST: Network = {
  name: "Stellar's test network",
  horizon: "https://horizon-testnet.stellar.org",
  rpc: ["https://soroban-testnet.stellar.org"],
  passphrase: Networks.TESTNET,
  explorer: "https://stellar.expert/explorer/testnet",
};

const EXAMPLES: [string, string, string, Network][] = [
  ["BENJI", "Franklin Templeton", "GBHNGLLIE3KWGKCHIKMHJ5HVZHYIK7WTBE4QF5PLAKL4CJGSEU7HZIW5", MAIN],
  ["WTGX", "WisdomTree", "GDMBNMFJ3TRFLASJ6UGETFME3PJPNKPU24C7KFDBEBPQFG2CI6UC3JG6", MAIN],
  ["CETES", "Etherfuse", "GCRYUGD5NVARGXT56XEZI5CIFCQETYHAPQQTHO2O3IQZTHDH4LATMYWC", MAIN],
  ["USDC", "Circle", "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN", MAIN],
  ["FUND", "Covenant demo", lastRun.oldKey, TEST],
];

interface AssetRecord {
  asset_code: string;
  asset_issuer: string;
  accounts: { authorized: number };
  flags: { auth_required: boolean; auth_revocable: boolean; auth_immutable: boolean; auth_clawback_enabled: boolean };
}
interface AssetPage {
  _embedded: { records: AssetRecord[] };
}

export interface Report {
  record: AssetRecord;
  issuer: Account;
  contract: ContractFacts | null;
  /** The admin is a guard that our factory built. */
  covenant: boolean;
  /** It has Covenant's code, but our factory didn't build it. */
  lookalike: boolean;
  adminIsContract: boolean;
}

async function inspect(code: string, issuerId: string, net: Network): Promise<Report | null> {
  const [assets, issuer, contract] = await Promise.all([
    getJson<AssetPage>(`${net.horizon}/assets?asset_code=${encodeURIComponent(code)}&asset_issuer=${issuerId}`),
    getJson<Account>(`${net.horizon}/accounts/${issuerId}`),
    contractFacts(net.rpc, new Asset(code, issuerId).contractId(net.passphrase)),
  ]);
  const record = assets?._embedded.records[0];
  if (!record || !issuer) return null;
  const adminIsContract = Boolean(contract?.admin?.startsWith("C"));
  const guard = adminIsContract ? await contractFacts(net.rpc, contract!.admin!) : null;
  const sameCode = guard?.codeHash === wasm.guard;
  // The code alone proves nothing: a contract can plant false records and then switch to it.
  const covenant = sameCode && (await builtBy(net.rpc, factory.id, "Guard", contract!.admin!));
  return { record, issuer, contract, adminIsContract, covenant, lookalike: sameCode && !covenant };
}

type Mood = "good" | "bad" | "";

function verdict({ record: { flags }, covenant, lookalike, adminIsContract }: Report): [string, string, Mood] {
  if (flags.auth_clawback_enabled) {
    if (covenant) return ["Protected by Covenant", "The company can take tokens back, but not from a protected lending pool unless it repays the lender first.", "good"];
    if (lookalike) return ["Looks like Covenant, but isn't", "It copies Covenant's code, but our factory didn't build it. False records could be hidden inside, so don't rely on it.", "bad"];
    if (adminIsContract) return ["Depends on another contract", "For tokens in a lending pool, a contract we don't recognise decides when they can be taken back. Read its rules before you lend.", ""];
    return ["The company can take these back", "That includes tokens in a lending pool. Nothing makes it repay the lender first.", "bad"];
  }
  if (flags.auth_revocable) return ["Can be frozen, not taken", "The company can stop these tokens moving, which can trap a lender's security. It can't pull them out of a wallet.", ""];
  return ["The company can't freeze or take these", "Neither power is switched on.", "good"];
}

function rows({ record: { flags }, issuer, contract, covenant, adminIsContract }: Report): [string, string, string][] {
  const keys = issuer.signers.filter((s) => s.weight > 0).length;
  const control = covenant ? "Covenant's guard contract" : adminIsContract ? "Another contract" : contract ? "The company" : "The company (not used in contracts yet)";
  return [
    ["Take tokens back", flags.auth_clawback_enabled ? "On" : "Off", "Pull them out of a wallet or lending pool that holds them"],
    ["Freeze tokens", flags.auth_revocable ? "On" : "Off", "Stop a holder from moving them"],
    ["Approve holders", flags.auth_required ? "On" : "Off", "Decide who may hold the token at all"],
    ["Who controls it in lending pools", control, "The admin of the token's contract"],
    ["The company's original key", isLocked(issuer) ? "Locked" : keys === 1 ? "Active, 1 signer" : `Active, ${keys} signers`, "An active key can act on ordinary wallets"],
    ["Settings can change", flags.auth_immutable ? "No" : isLocked(issuer) ? "No, the key is locked" : "Yes", "Whether the company can switch these powers on or off for new holders"],
  ];
}

export function show(page: HTMLElement) {
  const form = element("form", "", "check-form");
  const label = element("label", "Token code, or CODE:ISSUER");
  label.htmlFor = "token";
  const input = element("input");
  Object.assign(input, { id: "token", type: "text", placeholder: "For example BENJI", autocomplete: "off", spellcheck: false });
  input.setAttribute("autocapitalize", "none");
  const submit = element("button", "Check");
  submit.type = "submit";
  form.append(label, input, submit);

  const examples = element("div", "", "buttons examples");
  examples.setAttribute("role", "group");
  examples.setAttribute("aria-label", "Examples");
  const result = element("div", "", "result");
  result.setAttribute("role", "status");
  let latest = 0; // ignore answers to earlier questions

  async function ask(work: () => Promise<Node[]>) {
    const mine = ++latest;
    result.replaceChildren(element("p", "Asking the network…"));
    let nodes: Node[];
    try {
      nodes = await work();
    } catch (error) {
      console.warn(error);
      nodes = [element("p", "The network isn't answering right now. Wait a moment and try again.", "bad-text")];
    }
    if (mine === latest) result.replaceChildren(...nodes);
  }

  const check = (code: string, issuer: string, net: Network) =>
    ask(async () => {
      const report = await inspect(code, issuer, net);
      if (!report) return [element("p", `We couldn't find ${code} from ${short(issuer)} on ${net.name}.`)];
      return [card(report, issuer, net)];
    });

  function card(report: Report, issuer: string, net: Network) {
    const [title, text, mood] = verdict(report);
    const box = element("article", "", `card wide verdict-card ${mood}`);
    const who = element("p", "", "note");
    who.append(`${report.record.asset_code}, issued by `, link(report.issuer.home_domain ?? short(issuer), `${net.explorer}/asset/${report.record.asset_code}-${issuer}`), `, on ${net.name}. ${report.record.accounts.authorized.toLocaleString("en-US")} ${report.record.accounts.authorized === 1 ? "wallet holds" : "wallets hold"} it.`);
    const list = element("dl", "", "facts");
    rows(report).forEach(([name, value, meaning]) => {
      const row = element("div");
      const term = element("dt", name);
      term.append(element("small", meaning));
      row.append(term, element("dd", value));
      list.append(row);
    });
    box.append(who, element("h2", title), element("p", text), list);
    if (mood === "bad") {
      const next = element("p", "", "note");
      next.append("This is a setting, not an accusation. Regulated funds often keep it for legal reasons. ", link("See what Covenant would change", "#/"));
      box.append(next);
    }
    return box;
  }

  const search = (code: string) =>
    ask(async () => {
      const found = await getJson<AssetPage>(`${MAIN.horizon}/assets?asset_code=${encodeURIComponent(code)}&limit=200`);
      const top = (found?._embedded.records ?? []).sort((a, b) => b.accounts.authorized - a.accounts.authorized).slice(0, 5);
      if (!top.length) return [element("p", `No token called ${code} on Stellar. Codes are case-sensitive, so check the capitals.`)];
      const domains = await Promise.all(top.map((t) => getJson<Account>(`${MAIN.horizon}/accounts/${t.asset_issuer}`).catch(() => null)));
      const list = element("ul", "", "rows pick");
      top.forEach((t, i) => {
        const li = element("li");
        const pick = button(domains[i]?.home_domain ?? short(t.asset_issuer), () => void check(t.asset_code, t.asset_issuer, MAIN), true);
        li.append(pick, element("span", `${t.accounts.authorized.toLocaleString("en-US")} holders. Issuer ${short(t.asset_issuer)}`));
        list.append(li);
      });
      return [element("p", `Which ${code}? Anyone can copy a token's name, and even claim someone else's website. Check that the company's own site lists this issuer.`), list];
    });

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const [code, issuer] = input.value.trim().split(/\s*[:-]\s*/);
    if (!/^[A-Za-z0-9]{1,12}$/.test(code ?? "")) {
      result.replaceChildren(element("p", "Enter a token code of up to 12 letters and numbers.", "bad-text"));
    } else if (issuer === undefined) void search(code);
    else if (!StrKey.isValidEd25519PublicKey(issuer)) {
      result.replaceChildren(element("p", "That issuer address isn't valid. It should start with G and have 56 characters.", "bad-text"));
    } else void check(code, issuer, MAIN);
  });

  examples.append(
    ...EXAMPLES.map(([code, who, issuer, net]) =>
      button(`${code}, ${who}`, () => {
        input.value = "";
        void check(code, issuer, net);
      }, true),
    ),
  );
  page.replaceChildren(
    element("h1", "Token check"),
    element("p", "See whether the company behind a real Stellar token can freeze it or take it back. No wallet needed.", "lead"),
    form,
    examples,
    result,
  );
}
