/** Small helpers for building the page. */
export const EXPLORER = "https://stellar.expert/explorer/testnet";

export const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export const dollars = (n: number) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: n % 1 ? 2 : 0 });

export const short = (id: string) => `${id.slice(0, 6)}…${id.slice(-6)}`;

export function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = "", className = ""): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.textContent = text;
  if (className) e.className = className;
  return e;
}

export function link(text: string, href: string): HTMLAnchorElement {
  const a = element("a", text);
  a.href = href;
  if (!href.startsWith("#")) {
    a.target = "_blank";
    a.rel = "noopener";
  }
  return a;
}

export const explorerLink = (text: string, path: string) => link(text, `${EXPLORER}/${path}`);

export function button(text: string, onClick: () => void, quiet = false): HTMLButtonElement {
  const b = element("button", text, quiet ? "quiet" : "");
  b.type = "button";
  b.addEventListener("click", onClick);
  return b;
}

/** One line of a log: who, what happened, and links to the ledger. */
export function logLine(who: string, text: string, links: [string, string][] = [], mood = ""): HTMLLIElement {
  const item = element("li", "", mood);
  item.append(element("b", who), element("span", text));
  const list = element("span", "", "tx");
  links.forEach(([label, hash]) => list.append(explorerLink(label, `tx/${hash}`)));
  item.append(list);
  return item;
}

/** Whatever went wrong, in words a visitor can use. */
export function explain(error: unknown): string {
  // Some libraries throw plain objects.
  const text = String((error as { message?: string } | null)?.message ?? error);
  if (/declin|reject|denied|cancel/i.test(text)) return "You declined the request in your wallet, so nothing was sent.";
  if (/retry later|queue full|too many/i.test(text)) return "Stellar's test network is very busy. Wait a minute and try again.";
  if (/fetch|network|Failed to load|timeout|never reached/i.test(text)) return "Stellar's test network isn't answering right now. Wait a minute and try again.";
  return text.split("\n")[0].slice(0, 200);
}
