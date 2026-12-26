/** The whole life of one loan, with the visitor's own wallet as the borrower. */
import { button, dollars, element, explain, link, logLine } from "./dom.ts";
import { makeTestWallet, onWallet, wallet } from "./session.ts";
import * as loan from "./personal-loan.ts";

const MAX_LOAN = 700;
/** One part payment. More than a day's interest on the largest loan. */
const PART = 50;
/** The network's clock can run a few seconds behind the visitor's. */
const CLOCK_SLACK = 7;

const NAMES: Record<loan.Who, string> = { you: "You", pool: "Lending pool", company: "Token company", buyer: "Buyer" };

export function show(page: HTMLElement) {
  const status = element("p", "", "status");
  status.setAttribute("role", "status");
  const progress = element("progress");
  progress.hidden = true;
  progress.setAttribute("aria-label", "Setup progress");
  const body = element("div");
  const log = element("ol", "", "log");
  log.setAttribute("aria-label", "What happened");

  let deal: loan.PersonalLoan | null = null;
  let dueAt = 0;
  let overdue = false;
  let open = false;
  let working = false;
  let timer = 0;

  const say = (text: string, bad = false) => {
    status.textContent = text;
    status.className = bad ? "status bad" : "status";
  };
  const own = () => wallet()?.kind === "own";
  const waitFor = (what: string) => (own() ? `${what} Approve it in your wallet.` : what);

  async function act(busy: string, work: () => Promise<string>) {
    if (working) return;
    working = true;
    body.querySelectorAll<HTMLButtonElement>("button, input").forEach((b) => (b.disabled = true));
    say(busy);
    try {
      say(await work());
    } catch (error) {
      console.warn(error);
      say(explain(error), true);
    } finally {
      working = false;
      progress.hidden = true;
    }
    await draw();
  }

  // --- Before the loan ---------------------------------------------------------

  function needWallet() {
    const card = element("article", "", "card wide");
    const actions = element("div", "", "buttons");
    const other = link("Connect your own", "#/wallet");
    other.className = "button quiet";
    actions.append(button("Use a test wallet", makeTestWallet), other);
    card.append(element("h2", "First, pick a wallet"), element("p", "You'll be the borrower. A test wallet takes one click."), actions);
    return card;
  }

  function borrowForm() {
    const card = element("article", "", "card wide");
    const label = element("label", "How much do you want to borrow?");
    label.htmlFor = "amount";
    const range = element("input");
    Object.assign(range, { id: "amount", type: "range", min: "100", max: String(MAX_LOAN), step: "50", value: "500" });
    const big = element("output", "", "amount");
    big.htmlFor.add("amount");
    const go = button("", () => void borrow(Number(range.value)));
    const update = () => {
      big.textContent = dollars(Number(range.value));
      range.style.setProperty("--at", `${((Number(range.value) - 100) / (MAX_LOAN - 100)) * 100}%`);
      go.textContent = `Borrow ${dollars(Number(range.value))}`;
      range.setAttribute("aria-valuetext", dollars(Number(range.value)));
    };
    range.addEventListener("input", update);
    update();
    card.append(
      label,
      big,
      range,
      element("p", "You give 1,000 test tokens as security. Each is worth $1 here, and you can borrow up to 70% of that.", "note"),
      go,
      element("p", own() ? "Your wallet will ask you to approve a few steps. Setup takes a minute or two." : "Setup takes about a minute, because every step is really happening on Stellar.", "note"),
    );
    return card;
  }

  const borrow = (amount: number) =>
    act("Getting ready…", async () => {
      log.replaceChildren();
      const steps = loan.OPENING_STEPS;
      let asked = false; // a request in the visitor's wallet matters more than progress
      deal = await loan.openPersonalLoan(
        wallet()!.signer,
        (i) => {
          progress.hidden = false;
          progress.max = steps.length + 1;
          progress.value = i + 0.5;
          if (!asked) say(`Step ${i + 1} of ${steps.length}: ${steps[i]}…`);
        },
        (what) => {
          if (own()) say(what);
          asked = own();
        },
      );
      log.append(
        logLine("Company", "Gave its powers to Covenant and locked its old key.", [
          ["Handover", deal.setup.handover],
          ["Lock", deal.setup.lock],
        ]),
      );
      say(waitFor("Taking out the loan…"));
      const { hash } = await loan.takeLoan(deal, amount);
      open = true;
      overdue = false;
      dueAt = Date.now() + (loan.TERM_SECS + CLOCK_SLACK) * 1000;
      log.append(logLine("You", `Borrowed ${dollars(amount)} against 1,000 tokens.`, [["See it", hash]]));
      return "You have a loan. What happens next is up to you.";
    });

  // --- During the loan -----------------------------------------------------------

  const repay = () =>
    act(waitFor("Repaying the lender…"), async () => {
      const paid = await loan.repay(deal!);
      open = false;
      log.append(logLine("You", "Repaid the loan with a day's interest.", [["See it", paid.hash]], "good"));
      return collect("You repaid the lender and got all your tokens back.");
    });

  const repaySome = () =>
    act(waitFor(`Repaying ${dollars(PART)}…`), async () => {
      const paid = await loan.repayPart(deal!, PART);
      log.append(logLine("You", `Repaid ${dollars(PART)} of the loan.`, [["See it", paid.hash]], "good"));
      return "Part of the loan is paid. Your tokens stay locked until all of it is.";
    });

  /** Returns what's left to the borrower. The loan is already settled if this fails. */
  async function collect(done: string) {
    say(waitFor("Sending the tokens back to you…"));
    const back = await loan.collectTokens(deal!);
    log.append(logLine("You", "Got your tokens back.", [["See it", back.hash]], "good"));
    return done;
  }

  const grab = () =>
    act("The company is trying to take the tokens…", async () => {
      const { hash } = await loan.companySeizes(deal!);
      log.append(logLine("Company", "Tried to take the tokens without paying. Covenant refused.", hash ? [["See the refusal", hash]] : [], "good"));
      return "Covenant refused. The tokens protect a loan, so nothing moved.";
    });

  const settle = () =>
    act("The company is repaying the lender and taking the tokens…", async () => {
      const { hash } = await loan.companyRepaysAndSeizes(deal!);
      open = false;
      log.append(logLine("Company", "Repaid the lender and took the tokens, in one transaction.", [["See it", hash]], "good"));
      return "The lender was repaid in full, so the company could take the tokens. You keep the money you borrowed.";
    });

  const clear = () =>
    act("The buyer is paying the lender…", async () => {
      const { hash } = await loan.buyerClears(deal!);
      open = false;
      log.append(logLine("Buyer", "Paid the lender in full and got tokens worth the debt plus 5%.", [["See it", hash]], "good"));
      return collect("You never repaid, but the lender still got their money. You kept the leftover tokens.");
    });

  function actionGroup(who: string, text: string, ...buttons: HTMLButtonElement[]) {
    const group = element("div", "", "choice");
    const row = element("div", "", "buttons");
    row.append(...buttons);
    group.append(element("h3", who), element("p", text), row);
    return group;
  }

  function actions(debt: number) {
    const buyer = button("", () => void clear(), true);
    const countdown = () => {
      const left = Math.ceil((dueAt - Date.now()) / 1000);
      overdue = left <= 0;
      buyer.disabled = working || !overdue;
      buyer.textContent = overdue ? "Pay off the overdue loan" : `Available in ${left}s`;
      if (overdue) clearInterval(timer);
    };
    clearInterval(timer);
    timer = window.setInterval(countdown, 500);
    countdown();
    const box = element("div", "", "choices");
    box.append(
      actionGroup("You, the borrower", `You owe ${dollars(Math.ceil(debt * 100) / 100)}. Pay all of it and your tokens come back.`, button("Repay the loan", () => void repay()), ...(debt > PART + 1 ? [button(`Repay ${dollars(PART)}`, () => void repaySome(), true)] : [])),
      actionGroup(
        "The token company",
        "It wants the tokens. Can it just take them?",
        button("Take the tokens", () => void grab(), true),
        button("Repay the lender, then take them", () => void settle(), true),
      ),
      actionGroup("A buyer", "If you never repay, anyone can pay the lender and get tokens worth the debt plus 5%. Loans here are due after 45 seconds, not months.", buyer),
    );
    return box;
  }

  function holdings(s: loan.Snapshot) {
    const list = element("ul", "", "holdings");
    (Object.keys(NAMES) as loan.Who[]).forEach((who) => {
      const { cash, tokens } = s.holdings[who];
      const li = element("li");
      const bar = element("span", "", "track");
      const fill = element("i");
      fill.style.width = `${Math.min(100, tokens / 10)}%`;
      bar.append(fill);
      const n = tokens.toLocaleString("en-US", { maximumFractionDigits: 2 });
      li.append(element("b", NAMES[who]), element("span", dollars(Math.round(cash * 100) / 100)), element("span", `${n} tokens`), bar);
      list.append(li);
    });
    return list;
  }

  async function draw() {
    clearInterval(timer);
    if (!wallet()) return body.replaceChildren(needWallet());
    if (!deal || deal.borrower !== wallet()!.signer) {
      deal = null;
      open = false;
      return body.replaceChildren(borrowForm());
    }
    let state: loan.Snapshot;
    try {
      state = await loan.snapshot(deal);
    } catch (error) {
      console.warn(error);
      return body.replaceChildren(element("p", "Couldn't read the balances."), button("Try again", () => void draw(), true));
    }
    const again = button("Start a new loan", () => {
      deal = null;
      log.replaceChildren();
      say("");
      void draw();
    });
    const end = element("div", "", "buttons");
    // Tokens still in the pool with no loan open: the last step didn't go through.
    if (!open && state.holdings.pool.tokens > 0) {
      end.append(button("Collect my tokens", () => void act("One moment…", () => collect("You got your tokens back."))));
    }
    end.append(again);
    body.replaceChildren(holdings(state), open ? actions(state.debt) : end);
  }

  page.replaceChildren(
    element("h1", "Lending"),
    element("p", "Borrow against tokens the company could normally take back. Then try every ending.", "lead"),
    status,
    progress,
    body,
    log,
  );
  onWallet(() => {
    if (!working) void draw();
  });
  void draw();
}
