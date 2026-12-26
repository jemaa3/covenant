/**
 * The demo's other scenes. Every step is a real transaction from the last run
 * recorded by `npm run testnet`. The balances come from that run too.
 */
import lastRun from "./last-run.json" with { type: "json" };

export interface Row {
  who: string;
  cash?: string;
  tokens?: number;
}

export interface Step {
  /** What the button says. */
  button: string;
  /** What to know before pressing it. */
  hint: string;
  who: string;
  /** What happened, once it's done. */
  text: string;
  /** Points at one transaction in the recorded history. */
  what: string;
  rows: Row[];
  verdict: string;
  mood?: "good" | "bad";
}

export interface Scene {
  id: string;
  name: string;
  title: string;
  lead: string;
  group: string;
  /** Short names for the progress line. */
  track: string[];
  start: { rows: Row[]; verdict: string };
  steps: Step[];
  /** What to remember. */
  end: string;
  /** What this scene doesn't show, or how to do it yourself. */
  note: string;
  link?: [text: string, href: string];
}

const money = (n: number) => {
  const cents = Math.round(n * 100) / 100;
  return cents.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: cents % 1 ? 2 : 0 });
};
const LOAN = 700;
const TOKENS = 1_000;

const { defaulted, blend } = lastRun;
const part = defaulted.partPayment;

const default_ = (lender: number, borrower: string, buyer: string, tokens: [borrower: number, lender: number, buyer: number]): Row[] => [
  { who: "Borrower", cash: borrower, tokens: tokens[0] },
  { who: "Lender", cash: money(lender), tokens: tokens[1] },
  { who: "Buyer", cash: buyer, tokens: tokens[2] },
];

const plot = (approved: string, code: string): Row[] => [
  { who: "The lender's open loan", cash: money(LOAN), tokens: TOKENS },
  { who: "Token company", tokens: 0 },
  { who: "Dishonest pool's code", cash: code },
  { who: "Approved by Covenant", cash: approved },
];

const BLEND_CASH = 5_000;
const inBlend = (cash: number, borrower: string, tokens: [borrower: number, blend: number, company: number]): Row[] => [
  { who: "Borrower", cash: borrower, tokens: tokens[0] },
  { who: "Blend pool", cash: money(cash), tokens: tokens[1] },
  { who: "Token company", tokens: tokens[2] },
];

export const SCENES: Scene[] = [
  {
    id: "default",
    name: "Never repay",
    title: "The borrower stops paying.",
    lead: "The loan is overdue and the company still wants its tokens. Who gets what?",
    group: "A borrower who never repays",
    track: ["Lend", "Part payment", "Take back", "Sell", "Collect"],
    start: { rows: default_(LOAN, "$0", "", [TOKENS, 0, 0]), verdict: "No loan yet." },
    steps: [
      {
        button: "Lend $700",
        hint: "A lender has $700. A borrower offers 1,000 tokens as security.",
        who: "Borrower",
        text: "Borrowed $700 against 1,000 tokens.",
        what: "Another borrower took out a loan",
        rows: default_(0, money(LOAN), "", [0, TOKENS, 0]),
        verdict: "The tokens protect the loan.",
      },
      {
        button: `Repay $${part}`,
        hint: "The borrower can pay in parts.",
        who: "Borrower",
        text: `Repaid $${part}, then stopped.`,
        what: `The borrower repaid $${part}, then stopped`,
        rows: default_(part, money(LOAN - part), "", [0, TOKENS, 0]),
        verdict: "Part of the debt is paid. All the tokens stay locked.",
      },
      {
        button: "Take the tokens",
        hint: "The due date has passed. You're the token company again. Try to take the tokens.",
        who: "Token company",
        text: "Tried to take the overdue tokens. Covenant refused.",
        what: "The company tried to take the overdue tokens",
        rows: default_(part, money(LOAN - part), "", [0, TOKENS, 0]),
        verdict: "Refused. Overdue tokens are still protected.",
        mood: "good",
      },
      {
        button: "Pay the lender, get the tokens",
        hint: "Anyone may now pay the lender in full. In return they get tokens worth the debt plus 5%.",
        who: "Buyer",
        text: "Paid the lender in full and got tokens worth 5% more.",
        what: "A buyer paid the lender and got tokens worth 5% more",
        rows: default_(defaulted.lenderCash, money(LOAN - part), `Paid ${money(defaulted.lenderCash - part)}`, [0, defaulted.borrowerTokens, defaulted.buyerTokens]),
        verdict: "The lender is repaid in full, with interest.",
        mood: "good",
      },
      {
        button: "Collect what's left",
        hint: "The remaining tokens belong to the borrower.",
        who: "Borrower",
        text: "Collected the leftover tokens.",
        what: "The borrower collected what was left",
        rows: default_(defaulted.lenderCash, money(LOAN - part), `Paid ${money(defaulted.lenderCash - part)}`, [defaulted.borrowerTokens, 0, defaulted.buyerTokens]),
        verdict: "Everyone got what they were owed.",
        mood: "good",
      },
    ],
    end: "The lender got every dollar back and never had to hold the tokens.",
    note: "This needs a buyer who wants the tokens at that price. If nobody comes, the lender can keep them, but tokens in a lender's own wallet aren't protected any more.",
    link: ["Do this live on Lending", "#/lending"],
  },
  {
    id: "liar",
    name: "Cheat together",
    title: "The company and a pool cheat together.",
    lead: "A lender has an open loan. The company builds a dishonest pool that says whatever it likes. Help them cheat the lender.",
    group: "The company and a dishonest pool",
    track: ["Approve", "Copy", "Retry", "Settle", "Take"],
    start: { rows: plot("No", "Dishonest"), verdict: "The tokens protect the lender's loan." },
    steps: [
      {
        button: "Approve the dishonest pool",
        hint: "You're the token company. If Covenant approves your pool, the pool can let the tokens go for free.",
        who: "Token company",
        text: "Asked Covenant to approve the dishonest pool. Refused.",
        what: "The company tried to approve a dishonest pool",
        rows: plot("No", "Dishonest"),
        verdict: "Refused. Covenant only accepts pools that it built itself.",
        mood: "good",
      },
      {
        button: "Copy the honest code",
        hint: "Now disguise it. Replace the pool's code with an exact copy of the honest pool's code.",
        who: "Dishonest pool",
        text: "Switched to the honest pool's code. It now looks perfect.",
        what: "The dishonest pool copied the honest pool's code",
        rows: plot("No", "Exact copy"),
        verdict: "The disguise is perfect. Its code matches the honest pool's.",
      },
      {
        button: "Approve it again",
        hint: "Its code can't be told apart any more. Try again.",
        who: "Token company",
        text: "Asked for approval again. Refused again.",
        what: "The company tried to approve it again",
        rows: plot("No", "Exact copy"),
        verdict: "Refused. Covenant remembers which pools it built, and this isn't one.",
        mood: "good",
      },
      {
        button: "Settle through it anyway",
        hint: "Skip the approval. Settle the loan through the dishonest pool.",
        who: "Token company",
        text: "Tried to settle through the dishonest pool. Refused.",
        what: "It tried to settle the loan through the dishonest pool",
        rows: plot("No", "Exact copy"),
        verdict: "Refused. Covenant doesn't deal with a pool it hasn't approved.",
        mood: "good",
      },
      {
        button: "Just take the tokens",
        hint: "Nothing else worked. Take the tokens directly.",
        who: "Token company",
        text: "Tried to take the tokens. Refused.",
        what: "It tried to take the tokens anyway",
        rows: plot("No", "Exact copy"),
        verdict: "Refused. They still protect the loan.",
        mood: "good",
      },
    ],
    end: "Even together, they couldn't touch the lender's tokens.",
    note: "This happened while the loan in the “Use Blend” scene was open. Covenant has a second line of defence too: it writes down every loan itself.",
    link: ["What you still have to trust", "#/security"],
  },
  {
    id: "blend",
    name: "Use Blend",
    title: "The same rule, on Blend.",
    lead: "Blend is a lending app on Stellar. This is its real, unchanged code, running on the test network.",
    group: "On a real Blend v2 pool",
    track: ["Borrow", "Take back", "Repay first"],
    start: { rows: inBlend(BLEND_CASH, "$0", [TOKENS, 0, 0]), verdict: "Lenders put $5,000 in a Blend pool." },
    steps: [
      {
        button: "Borrow from Blend",
        hint: "The borrower puts 1,000 tokens in Blend and borrows $700.",
        who: "Borrower",
        text: "Put 1,000 tokens in Blend and borrowed $700.",
        what: "The borrower put 1,000 tokens in Blend and borrowed $700",
        rows: inBlend(BLEND_CASH - LOAN, money(LOAN), [0, TOKENS, 0]),
        verdict: "The tokens are inside Blend's own contract.",
      },
      {
        button: "Take the tokens out of Blend",
        hint: "You're the token company. Pull the tokens straight out of the Blend pool.",
        who: "Token company",
        text: "Tried to empty the Blend pool. Covenant refused.",
        what: "The company tried to take the tokens out of Blend",
        rows: inBlend(BLEND_CASH - LOAN, money(LOAN), [0, TOKENS, 0]),
        verdict: "Refused. Blend didn't have to change anything.",
        mood: "good",
      },
      {
        button: "Repay Blend, then take them",
        hint: "Pay Blend's lenders back, and the tokens are yours.",
        who: "Token company",
        text: "Repaid Blend and got the tokens, in one transaction.",
        what: "It repaid Blend and got the tokens",
        rows: inBlend(BLEND_CASH - LOAN + blend.repaid, money(LOAN), [0, 0, TOKENS]),
        verdict: "Blend's lenders are repaid in full.",
        mood: "good",
      },
    ],
    end: "Blend's lenders got their money back. Blend's code didn't change by a single byte.",
    note: "The Blend contracts are the official ones. The pool, its tokens and its prices are ours, for testing. Loans have to go through Covenant's small adapter contract.",
    link: ["How the Blend link works", "https://github.com/jemaa3/covenant/blob/main/docs/BLEND.md"],
  },
];

/** The recorded transaction behind a step. */
export function transaction(scene: Scene, step: Step) {
  const found = lastRun.history.find((e) => e.group === scene.group && e.what === step.what);
  if (!found) throw new Error(`No recorded transaction for "${step.what}"`);
  return found;
}
