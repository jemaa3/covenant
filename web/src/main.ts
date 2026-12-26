import "./duel.ts";
import { byId } from "./dom.ts";
import factory from "./factory.json";
import "./record.ts";
import "./scenes.ts";
import "./style.css";

// --- Light and dark ------------------------------------------------------------------

const root = document.documentElement;
const themeButton = byId<HTMLButtonElement>("theme");
const systemDark = matchMedia("(prefers-color-scheme: dark)");
const isDark = () => (root.dataset.theme ? root.dataset.theme === "dark" : systemDark.matches);
const nameTheme = () => themeButton.setAttribute("aria-label", isDark() ? "Light mode" : "Dark mode");

themeButton.addEventListener("click", () => {
  root.dataset.theme = isDark() ? "light" : "dark";
  try {
    localStorage.setItem("theme", root.dataset.theme);
  } catch {
    // Private windows may refuse. The switch still works for this visit.
  }
  nameTheme();
});
systemDark.addEventListener("change", nameTheme);
nameTheme();

// --- Pages ---------------------------------------------------------------------------

/** Pages written as HTML can hold the architecture diagram, drawn in the current theme's colours. */
async function withDiagram(page: HTMLElement, html: string) {
  const svg = (await import("./pages/architecture.svg?raw")).default;
  page.innerHTML = html.replace("<!-- diagram -->", svg).replaceAll("<!-- factory -->", factory.id);
}

const PAGES: Record<string, { title: string; load: (page: HTMLElement) => Promise<unknown> }> = {
  home: { title: "Covenant: repay the lender first", load: async () => {} },
  lending: { title: "Lending", load: async (p) => (await import("./lending.ts")).show(p) },
  check: { title: "Token check", load: async (p) => (await import("./check.ts")).show(p) },
  wallet: { title: "Wallet", load: async (p) => (await import("./wallet.ts")).show(p) },
  proof: { title: "Proof", load: async (p) => (await import("./proof.ts")).show(p) },
  judges: { title: "Judges", load: async (p) => withDiagram(p, (await import("./pages/judges.html?raw")).default) },
  docs: { title: "Docs", load: async (p) => withDiagram(p, (await import("./pages/docs.html?raw")).default) },
  paper: { title: "White paper", load: async (p) => (p.innerHTML = (await import("./pages/paper.html?raw")).default) },
  security: { title: "Security and limits", load: async (p) => (p.innerHTML = (await import("./pages/security.html?raw")).default) },
};

const menuButton = byId<HTMLButtonElement>("menu");
const nav = byId("nav");
const setMenu = (open: boolean) => {
  nav.classList.toggle("open", open);
  menuButton.setAttribute("aria-expanded", String(open));
};
menuButton.addEventListener("click", () => setMenu(!nav.classList.contains("open")));
addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !nav.classList.contains("open")) return;
  setMenu(false);
  menuButton.focus();
});

const loaded = new Map<string, Promise<unknown>>();

async function go(first = false) {
  const path = location.hash.replace(/^#\/?/, "");
  if (location.hash === "#main") return; // the skip link
  const name = path in PAGES ? path : "home";
  const page = document.querySelector<HTMLElement>(`[data-page="${name}"]`)!;
  document.querySelectorAll<HTMLElement>("[data-page]").forEach((p) => (p.hidden = p !== page));
  document.querySelectorAll<HTMLAnchorElement>("#nav a").forEach((a) => {
    if (a.hash === `#/${name}`) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
  root.classList.remove("deep");
  document.title = name === "home" ? PAGES.home.title : `${PAGES[name].title} | Covenant`;
  setMenu(false);
  if (!first) scrollTo(0, 0);

  if (!loaded.has(name)) {
    if (name !== "home") page.textContent = "Loading…";
    loaded.set(name, PAGES[name].load(page));
  }
  try {
    await loaded.get(name);
  } catch (error) {
    console.error(error);
    loaded.delete(name);
    page.textContent = "This page didn't load. Check your connection and refresh.";
    return;
  }
  if (!first) byId("main").focus({ preventScroll: true });
}
addEventListener("hashchange", () => void go());
void go(true);

// --- Home ----------------------------------------------------------------------------

const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
byId("to-demo").addEventListener("click", () => {
  byId("demo").scrollIntoView({ behavior: calm() ? "auto" : "smooth" });
  // Only from the opening screen, so it never skips a step for someone mid-demo.
  if (byId("next").textContent === "Play the demo") byId("next").click();
  byId("next").focus({ preventScroll: true });
});

// --- Speed ---------------------------------------------------------------------------

const IMPORTS = [
  () => import("./lending.ts"),
  () => import("./check.ts"),
  () => import("./proof.ts"),
  () => import("./wallet.ts"),
  () => import("./pages/judges.html?raw"),
  () => import("./pages/docs.html?raw"),
  () => import("./pages/paper.html?raw"),
  () => import("./pages/security.html?raw"),
];

/** Once the first page is ready, fetches the others in the background so they open at once. */
async function warmUp() {
  byId("diagram").innerHTML = (await import("./pages/architecture.svg?raw")).default;
  if ((navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return;
  for (const load of IMPORTS) await load();
}
const whenIdle = window.requestIdleCallback ?? ((f: () => void) => setTimeout(f, 300));
const startWarmUp = () => whenIdle(() => void warmUp().catch(() => {})); // a page still loads when it's opened
if (document.readyState === "complete") startWarmUp();
else addEventListener("load", startWarmUp, { once: true });
