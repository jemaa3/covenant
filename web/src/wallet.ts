import { showActivity } from "./activity.ts";
import { button, element, explain, explorerLink, link } from "./dom.ts";
import { ensureFunded } from "./network.ts";
import { connectOwnWallet, disconnect, makeTestWallet, onWallet, wallet } from "./session.ts";

const HORIZON = "https://horizon-testnet.stellar.org";

interface Balance {
  asset_type: string;
  asset_code?: string;
  balance: string;
}

export function show(page: HTMLElement) {
  const status = element("p", "", "status");
  status.setAttribute("role", "status");
  const body = element("div");

  const run = async (busy: string, work: () => unknown) => {
    status.className = "status";
    status.textContent = busy;
    body.querySelectorAll("button").forEach((b) => (b.disabled = true));
    try {
      await work();
      status.textContent = "";
    } catch (error) {
      console.warn(error);
      status.textContent = explain(error);
      status.className = "status bad";
    }
    draw();
  };

  function choices() {
    const test = element("article", "", "card");
    test.append(
      element("h2", "Test wallet"),
      element("p", "Ready in one click. Nothing to install, and it works on a phone too."),
      button("Use a test wallet", () =>
        run("Making your wallet and adding test money…", async () => {
          makeTestWallet();
          await ensureFunded(wallet()!.signer);
        }),
      ),
    );
    const own = element("article", "", "card");
    const help = element("p", "", "note");
    help.append("You need the Varial extension (it used to be called Freighter), set to Test Net. ", link("How to install it", "https://docs.varialwallet.com/"));
    own.append(
      element("h2", "Your own wallet"),
      element("p", "You approve every step in your wallet. We never see your key."),
      button("Connect Varial", () => run("Waiting for your wallet…", connectOwnWallet), true),
      help,
    );
    const pair = element("div", "", "cards");
    pair.append(test, own);
    return [pair];
  }

  function details() {
    const w = wallet()!;
    const card = element("article", "", "card wide");
    const address = element("p", w.address, "address");
    const balances = element("ul", "", "plain-list");
    balances.append(element("li", "Checking the balance…"));
    void showBalances(w.address, balances);

    const copy = button("Copy address", () => {
      navigator.clipboard.writeText(w.address).then(
        () => (copy.textContent = "Copied"),
        () => (copy.textContent = "Couldn't copy"),
      );
    }, true);
    const actions = element("div", "", "buttons");
    const lend = link("Take out a loan", "#/lending");
    lend.className = "button";
    actions.append(lend, copy, button(w.kind === "test" ? "Delete this wallet" : "Disconnect", disconnect, true));

    const more = element("p", "", "note");
    more.append(
      w.kind === "test" ? "This wallet lives in this browser only. Never send real money to it. " : "Connected through Varial on the test network. ",
      explorerLink("See it on the explorer", `account/${w.address}`),
    );
    card.append(element("h2", w.kind === "test" ? "Your test wallet" : "Your wallet"), address, balances, actions, more);
    const history = element("ol", "", "log");
    void showActivity(w.address, history);
    return [card, element("h2", "Your transactions", "after-card"), history];
  }

  async function showBalances(address: string, list: HTMLElement) {
    try {
      const res = await fetch(`${HORIZON}/accounts/${address}`);
      if (res.status === 404) {
        list.replaceChildren(
          element("li", "No test money yet."),
          button("Add test money", () => run("Asking the test network for money…", () => ensureFunded(wallet()!.signer)), true),
        );
        return;
      }
      const { balances } = (await res.json()) as { balances: Balance[] };
      const xlm = balances.find((b) => b.asset_type === "native");
      const others = balances.filter((b) => b.asset_code && Number(b.balance) > 0);
      const line = (n: string, name: string) => {
        const li = element("li");
        li.append(element("b", Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 })), ` ${name}`);
        return li;
      };
      list.replaceChildren(
        line(xlm?.balance ?? "0", "test XLM, for network fees"),
        ...others.slice(0, 6).map((b) => line(b.balance, b.asset_code === "USD" ? "test dollars" : `${b.asset_code} test tokens`)),
      );
    } catch {
      list.replaceChildren(element("li", "Couldn't load the balance. Refresh to try again."));
    }
  }

  function draw() {
    body.replaceChildren(...(wallet() ? details() : choices()));
  }

  page.replaceChildren(
    element("h1", "Wallet"),
    element("p", "Everything here runs on Stellar's test network, so no real money is ever used.", "lead"),
    status,
    body,
  );
  onWallet(draw);
  addEventListener("hashchange", () => location.hash === "#/wallet" && draw());
  draw();
}
