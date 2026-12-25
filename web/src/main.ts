import "@fontsource-variable/figtree/wght.css";
import "./duel.ts";
import { byId } from "./dom.ts";
import { face, MARK, type Who } from "./faces.ts";
import "./record.ts";
import "./style.css";
import "./vault.ts";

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
  page.innerHTML = html.replace("<!-- diagram -->", svg);
}

/** What the guard says at the top of each page. */
const SAYS: Record<string, string> = {
  lending: "I'll hold the tokens.",
  check: "Let me look into it.",
  wallet: "Only test money here.",
  proof: "Go on, check me.",
  judges: "Be tough on me.",
  docs: "Here's how I work.",
  paper: "The long version.",
  security: "I'm not perfect.",
};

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

/** Puts a page's title and introduction in one panel, with the guard looking on. */
function addHeader(page: HTMLElement, name: string) {
  const title = page.querySelector(":scope > h1");
  if (!title) return;
  const header = document.createElement("header");
  header.className = "page-head";
  const words = document.createElement("div");
  const lead = page.querySelector(":scope > .lead");
  title.before(header);
  words.append(title, ...(lead ? [lead] : []));
  header.append(words);
  const guard = document.createElement("div");
  guard.className = "looking-on";
  guard.setAttribute("aria-hidden", "true");
  guard.innerHTML = `<p class="bubble">${SAYS[name]}</p>${MARK}`;
  header.append(guard);
}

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
    loaded.set(name, PAGES[name].load(page).then(() => addHeader(page, name)));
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

byId("users").querySelectorAll<HTMLElement>("[data-face]").forEach((li) => li.prepend(face(li.dataset.face as Who, "happy")));
