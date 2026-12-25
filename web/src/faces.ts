/** The characters: a borrower, a lender, a token company, a buyer, and the guard from the logo. */
export type Who = "borrower" | "lender" | "company" | "buyer";
export type Feeling = "calm" | "happy" | "sad";

const MOUTHS: Record<Feeling, string> = {
  calm: "M15 27h10",
  happy: "M13 24.5q7 8 14 0",
  sad: "M14 29q6-6 12 0",
};

/** A small round face. It's decoration: the words beside it always say the same thing. */
export function face(who: Who, feeling: Feeling = "calm"): HTMLElement {
  const span = document.createElement("span");
  span.className = `face ${who}`;
  span.setAttribute("aria-hidden", "true");
  span.innerHTML = `<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="20"/><g class="eyes"><circle cx="14" cy="17" r="2.4"/><circle cx="26" cy="17" r="2.4"/></g><path d="${MOUTHS[feeling]}"/></svg>`;
  return span;
}

/** The logo, drawn in the current text colour on the current background. */
export const MARK = `<svg class="mark-logo" width="36" height="32" viewBox="8 9 52 46" aria-hidden="true"><path d="M37 14.5H30a17.5 17.5 0 0 0 0 35h7" fill="none" stroke="currentColor" stroke-width="9" stroke-linecap="round"/><g class="lock"><rect x="29" y="21.5" width="27" height="21" rx="6.5" fill="currentColor" stroke="var(--under, var(--bg))" stroke-width="3.5"/><g class="eyes" fill="var(--under, var(--bg))"><circle cx="38" cy="32" r="2.6"/><circle cx="47" cy="32" r="2.6"/></g></g></svg>`;
