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

const claims = (record: string, claimed: string): Row[] => [
  { who: "Debt in Covenant's own record", cash: record },
  { who: "Debt the pool claims", cash: claimed },
  { who: "Dishonest pool", tokens: TOKENS },
  { who: "Token company", tokens: 0 },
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
    name: "Cheat as the pool",
    title: "The lending pool lies.",
    lead: "The company approved a pool that turns out to be dishonest. Try to cheat.",
    group: "A dishonest pool",
    track: ["Lend", "Inflate", "Invent", "Hide", "Swap", "Take"],
    start: { rows: claims("None", "None").map((r) => (r.who === "Dishonest pool" ? { ...r, tokens: 0 } : r)), verdict: "Covenant writes down every loan itself." },
    steps: [
      {
        button: "Make a real loan",
        hint: "The pool starts with one honest loan. The borrower has to sign for it.",
        who: "Dishonest pool",
        text: "Lent $700 against 1,000 tokens. Covenant wrote it down.",
        what: "An approved pool lent $700",
        rows: claims("$700", "$700"),
        verdict: "The two numbers match.",
      },
      {
        button: "Claim ten times the debt",
        hint: "Now cheat the company. Say the borrower owes $7,000 instead of $700.",
        who: "Dishonest pool",
        text: "Claimed $7,000. Covenant refused to pay.",
        what: "It claimed the debt was ten times bigger",
        rows: claims("$700", "$7,000"),
        verdict: "Refused. The debt can't be more than the loan and the agreed interest.",
        mood: "good",
      },
      {
        button: "Invent a loan",
        hint: "Say that someone who never borrowed owes $700.",
        who: "Dishonest pool",
        text: "Claimed a debt that nobody took. Covenant refused.",
        what: "It claimed a debt from someone who never borrowed",
        rows: claims("None", "$700"),
        verdict: "Refused. There's no such loan in Covenant's record.",
        mood: "good",
      },
      {
        button: "Hide the debt",
        hint: "Now cheat the lender. Say nothing is owed, so the company can take the tokens for free.",
        who: "Dishonest pool",
        text: "Claimed that nothing was owed. Covenant refused.",
        what: "It claimed nothing was owed, so the company could take the tokens for free",
        rows: claims("$700", "$0"),
        verdict: "Refused. Covenant knows that $700 is still owed.",
        mood: "good",
      },
      {
        button: "Swap the pool's code",
        hint: "Replace the code that the company reviewed with something else.",
        who: "Dishonest pool",
        text: "Changed its own code. From then on, Covenant didn't let it lend.",
        what: "It swapped its own code",
        rows: claims("$700", "No answer"),
        verdict: "The pool can't open new loans or close old ones.",
        mood: "good",
      },
      {
        button: "Take the tokens anyway",
        hint: "The pool is broken now. Can the company take the tokens?",
        who: "Token company",
        text: "Tried to take the tokens. Covenant still refused.",
        what: "The company tried to take the tokens after the swap",
        rows: claims("$700", "No answer"),
        verdict: "Refused. The loan is still recorded, so the tokens stay protected.",
        mood: "good",
      },
    ],
    end: "Every trick failed. The company was never overcharged, and the tokens never moved.",
    note: "One limit is left: a dishonest pool that works together with the company can close its own loans early. Read a pool's code before you lend through it.",
    link: ["Every limit", "#/security"],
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
