/** The home page's two records: what Stellar wrote down when the company tried, and when it repaid. */
import { byId, dollars, element, explorerLink } from "./dom.ts";
import lastRun from "./last-run.json";

const entry = (hash: string) => lastRun.history.find((e) => e.hash === hash)!;
const refused = entry(lastRun.transactions.refused);
const settled = entry(lastRun.transactions.settled);
const paid = dollars(Number(lastRun.balances.settled.poolCash.toFixed(2)));

function fill(id: string, e: typeof refused, title: string, result: string, text: string) {
  const top = element("div", "", "top");
  top.append(element("h2", title), element("b", result));
  const foot = element("p", "", "ledger");
  foot.append(element("code", `${e.call}()`), explorerLink(`Ledger ${e.ledger.toLocaleString("en-US")}`, `tx/${e.hash}`));
  byId(id).replaceChildren(top, element("p", text), foot);
}

fill("record-refused", refused, "The company takes the tokens", "Refused", "They protect a loan, so nothing moves.");
fill("record-settled", settled, "The company repays, then takes them", "Completed", `The lender gets ${paid} in the same transaction.`);
