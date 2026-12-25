/** The home page demo: two identical loans, and a company that wants its tokens back. */
import type { Balances } from "./demo.ts";
import { byId, dollars, element, logLine } from "./dom.ts";
import { face, type Feeling } from "./faces.ts";
import lastRun from "./last-run.json";
import { live, recorded, type Playback } from "./playback.ts";

const COLLATERAL = 1_000;
const LOAN = 700;
const BLOCKS = 10; // each stands for 100 tokens
const RUN_DATE = new Date(`${lastRun.date}T12:00`).toLocaleDateString("en-GB", { dateStyle: "long" });

const mainButton = byId<HTMLButtonElement>("next");
const sideButton = byId<HTMLButtonElement>("side");
const hint = byId("hint");
const progress = byId<HTMLProgressElement>("progress");
const story = byId<HTMLOListElement>("story");

type Lane = "plain" | "covenant";
type Holder = "borrower" | "lender" | "company";
type Mood = "" | "bad" | "good";

// --- Drawing ------------------------------------------------------------------------

interface LaneState {
  /** Who holds the 1,000 tokens. */
  tokens: Holder;
  cash: Record<Holder, string>;
  verdict: string;
  mood: Mood;
}

const PEOPLE: [Holder, string][] = [
  ["borrower", "Borrower"],
  ["lender", "Lender"],
  ["company", "Token company"],
];

function feeling(holder: Holder, { mood, tokens }: LaneState): Feeling {
  if (holder === "lender") return mood === "bad" ? "sad" : mood === "good" ? "happy" : "calm";
  if (holder === "company") return tokens === "company" ? "happy" : mood === "good" ? "sad" : "calm";
  return "calm";
}

function drawLane(lane: Lane, state: LaneState) {
  const rows = PEOPLE.map(([holder, name]) => {
    const row = element("div", "", `holder ${holder}`);
    const has = state.tokens === holder;
    const blocks = element("div", "", "blocks");
    blocks.setAttribute("aria-hidden", "true");
    for (let i = 0; i < BLOCKS; i++) {
      const slot = element("span");
      if (has) {
        const block = element("i");
        // Shared names let the browser animate each block between holders.
        block.style.setProperty("view-transition-name", `${lane}-${i}`);
        slot.append(block);
      }
      blocks.append(slot);
    }
    const holding = element("p", "", "holding");
    holding.append(element("b", state.cash[holder]), ` ${has ? COLLATERAL.toLocaleString("en-US") : "0"} tokens`);
    const who = element("h4", name);
    who.prepend(face(holder, feeling(holder, state)));
    row.append(who, holding, blocks);
    return row;
  });
  const box = document.querySelector(`#${lane} .box`)!;
  box.className = `box ${state.mood}`;
  box.replaceChildren(...rows, element("p", state.verdict, "verdict"));
}

function draw(states: Partial<Record<Lane, LaneState>>) {
  const update = () => (Object.keys(states) as Lane[]).forEach((lane) => drawLane(lane, states[lane]!));
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const opened = document.querySelector(".holder") !== null;
  if (still || !opened || !document.startViewTransition) return update();
  // A skipped animation (a hidden tab, say) still updates the page.
  document.startViewTransition(update).ready.catch(() => {});
}

function tell(lane: Lane | "both", text: string, links: [string, string][] = [], mood: Mood = "") {
  const where = { plain: "Without Covenant", covenant: "With Covenant", both: "Both" }[lane];
  story.append(logLine(where, text, links, mood));
}

/** Turns what the ledger says into who holds the tokens. */
const holderOf = (lenderTokens: number): Holder => (lenderTokens > 0 ? "lender" : "company");

function laneStates(b: Balances, verdicts: Record<Lane, [string, Mood]>): Record<Lane, LaneState> {
  const state = (tokens: number, lenderCash: number, [verdict, mood]: [string, Mood]): LaneState => ({
    tokens: holderOf(tokens),
    cash: { borrower: dollars(LOAN), lender: dollars(lenderCash), company: "" },
    verdict,
    mood,
  });
  return {
    plain: state(b.plainCollateral, b.plainLenderCash, verdicts.plain),
    covenant: state(b.poolCollateral, b.poolCash, verdicts.covenant),
  };
}

const START: LaneState = {
  tokens: "borrower",
  cash: { borrower: "$0", lender: dollars(LOAN), company: "" },
  verdict: "No loan yet.",
  mood: "",
};

// --- The demo, one button at a time ----------------------------------------------------

let playback: Playback;

interface Step {
  button: string;
  hint: string;
  busy: string;
  run: () => Promise<void>;
}

const STEPS: Step[] = [
  {
    button: "Lend $700 in both",
    hint: "Two identical loans. Each borrower gives a lender 1,000 tokens as security for $700.",
    busy: "Making both loans…",
    async run() {
      const { tx, balances } = await playback.borrow();
      draw(laneStates(balances, { plain: ["The tokens protect the loan.", ""], covenant: ["The tokens protect the loan.", ""] }));
      tell("both", "The lender paid out $700 and got 1,000 tokens as security.", [
        ["Loan without", tx.plain],
        ["Loan with", tx.covenant],
      ]);
    },
  },
  {
    button: "Take the tokens back",
    hint: "Both lenders paid out $700 and hold 1,000 tokens. You're the company. Try to take the tokens back.",
    busy: "Trying to take both back…",
    async run() {
      const { tx, balances } = await playback.seize();
      draw(
        laneStates(balances, {
          plain: ["The lender has nothing left.", "bad"],
          covenant: ["Refused. Nothing moved.", "good"],
        }),
      );
      tell("plain", "The company took all 1,000 tokens. The loan is still unpaid.", [["See it", tx.plain]], "bad");
      tell("covenant", "The company tried the same thing. Covenant refused.", [["See the refusal", tx.covenant]], "good");
      sideButton.hidden = false;
      sideButton.textContent = "Try the old key instead";
      sideButton.onclick = tryOldKey;
    },
  },
  {
    button: "Repay the lender, then take them",
    hint: "Covenant said no, because those tokens protect a loan. There's only one way to get them.",
    busy: "Repaying and taking the tokens, in one transaction…",
    async run() {
      const { tx, balances } = await playback.settle();
      const { covenant } = laneStates(balances, { plain: ["", ""], covenant: ["Repaid in full, plus a day's interest.", "good"] });
      covenant.cash.company = `Paid ${dollars(balances.poolCash)}`;
      draw({ covenant });
      tell("covenant", "The company repaid the lender and got the tokens, in one transaction.", [["See it", tx.covenant]], "good");
      sideButton.hidden = true;
    },
  },
];

let at = -1; // -1 is the opening screen

/** Marks which of the three steps is done, and which is next. */
function track() {
  [...byId("track").children].forEach((li, i) => {
    li.className = i < at ? "done" : "";
    if (i === at) li.setAttribute("aria-current", "step");
    else li.removeAttribute("aria-current");
  });
}

function showStep() {
  track();
  const step = STEPS[at];
  mainButton.textContent = step?.button ?? "Start again";
  hint.textContent = step?.hint ?? "One lender lost everything. The other got every dollar back. That's Covenant.";
}

function opening(message = "You're the company that made these tokens. See what happens when you take them back.") {
  at = -1;
  track();
  hint.textContent = message;
  mainButton.textContent = "Play the demo";
  sideButton.textContent = "Run it live";
  sideButton.hidden = false;
  sideButton.onclick = () => begin(live(), "live");
  progress.hidden = true;
  story.replaceChildren();
  byId("mode").textContent = `Replays a real run from ${RUN_DATE}, or runs a new one on Stellar's test network. No wallet needed.`;
  draw({ plain: START, covenant: START });
}

async function attempt(busyText: string, work: () => Promise<void>) {
  mainButton.disabled = sideButton.disabled = true;
  hint.textContent = busyText;
  try {
    await work();
    showStep();
  } catch (error) {
    console.error(error);
    opening("The test network isn't answering properly right now. You can still play the recorded run.");
  } finally {
    mainButton.disabled = sideButton.disabled = false;
  }
}

function begin(source: Playback, mode: "live" | "recorded") {
  playback = source;
  sideButton.hidden = true;
  void attempt("Getting ready…", async () => {
    const setup = await playback.prepare((step, of, label) => {
      progress.hidden = false;
      progress.max = of;
      progress.value = step + 0.5;
      hint.textContent = `Step ${step + 1} of ${of}: ${label}…`;
    });
    progress.hidden = true;
    byId("mode").textContent =
      mode === "live"
        ? "Live on Stellar's test network. These loans were made just for you."
        : `Replaying a real run from ${RUN_DATE}. Every link shows the real transaction.`;
    tell("covenant", "Before any loan, the company gave its powers to Covenant and locked its old key.", [
      ["Handover", setup.handover],
      ["Lock", setup.lock],
    ]);
    at = 0;
    if (mode === "recorded") {
      // Nothing to wait for, so go straight to the part that matters.
      await STEPS[0].run();
      at = 1;
    }
  });
}

function tryOldKey() {
  void attempt("Trying to go around Covenant…", async () => {
    await playback.tryOldKey();
    tell("covenant", "The company tried its old key. The network rejected it, because that key is locked.", [], "good");
    sideButton.hidden = true;
  });
}

mainButton.addEventListener("click", () => {
  if (at === -1) return begin(recorded(), "recorded");
  const step = STEPS[at];
  if (!step) return opening();
  void attempt(step.busy, async () => {
    await step.run();
    at++; // showStep, which runs next, redraws the step markers
  });
});

// Fetch the network code early, once a visitor shows interest in the live run.
sideButton.addEventListener("pointerenter", () => void import("./demo.ts"), { once: true });

opening();
