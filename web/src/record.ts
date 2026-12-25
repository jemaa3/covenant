/** The home page's two records: what Stellar wrote down when the company tried, and when it repaid. */
import { byId, dollars, element, explorerLink } from "./dom.ts";
import lastRun from "./last-run.json";

const entry = (hash: string) => lastRun.history.find((e) => e.hash === hash)!;
const refused = entry(lastRun.transactions.refused);
const settled = entry(lastRun.transactions.settled);
const paid = dollars(Number(lastRun.balances.settled.poolCash.toFixed(2)));

function fill(id: string, e: typeof refused, title: string, lines: string[]) {
  const list = element("ol");
  list.append(...lines.map((text) => element("li", text)));
  const foot = element("p", `Ledger ${e.ledger.toLocaleString("en-US")}. `, "note");
  foot.append(explorerLink("See it on Stellar", `tx/${e.hash}`));
  byId(id).replaceChildren(element("code", `${e.call}()`), element("h3", title), list, foot);
}

fill("record-refused", refused, "Refused. Nothing moved.", [
  "The company asks for 1,000 tokens.",
  "The guard sees they protect a loan.",
  "The whole transaction fails.",
]);
fill("record-settled", settled, "Repaid, then taken.", [
  `The company pays the pool ${paid}.`,
  "The pool marks the loan as repaid.",
  "The guard takes 1,000 tokens for the company.",
]);
