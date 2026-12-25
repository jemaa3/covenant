/**
 * The opening game: try to grab the tokens while the guard is watching.
 * It's a cartoon of the rule and sends nothing to Stellar. The demo below it is the real thing.
 */
import { byId } from "./dom.ts";

type State = "idle" | "blocked" | "paid" | "stolen";

const scene = byId("vault");
const words = byId("vault-says");
const grab = byId<HTMLButtonElement>("vault-grab");
const pay = byId<HTMLButtonElement>("vault-pay");
const power = byId<HTMLInputElement>("vault-power");
const score = byId("vault-score");

const REFUSALS = ["Nope. Pay the lender first.", "Still nope.", "I can do this all day.", "Have you tried paying?", "These protect a loan!"];
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const eyes = scene.querySelector<SVGGElement>(".guard .eyes")!;
let tries = 0;
let resting = 0;

function show(state: State, says: string, result: string) {
  clearTimeout(resting);
  scene.dataset.state = state;
  words.textContent = says;
  score.textContent = result;
  const over = state === "paid" || state === "stolen";
  grab.textContent = over ? "Play again" : "Grab the tokens";
  pay.hidden = over || !power.checked;
}

function reset() {
  scene.dataset.power = power.checked ? "on" : "off";
  eyes.style.transform = "";
  tries = 0;
  if (power.checked) show("idle", "Go on. Try to take them.", "The tokens protect a $700 loan.");
  else show("idle", "Zzz…", "Covenant is off. Nobody is watching the tokens.");
}

grab.addEventListener("click", () => {
  const state = scene.dataset.state as State;
  if (state === "paid" || state === "stolen") return reset();
  if (!power.checked) return show("stolen", "Zzz…", "You took everything. The lender is still owed $700.");
  // Restart the animation when someone clicks again quickly.
  scene.dataset.state = "idle";
  void scene.offsetWidth;
  const says = REFUSALS[tries++ % REFUSALS.length];
  show("blocked", says, `Tries: ${tries}. Tokens taken: 0.`);
  resting = window.setTimeout(() => (scene.dataset.state = "idle"), 1300);
});
pay.addEventListener("click", () => show("paid", "Paid? They're yours!", "The lender got $700 back, so you got the tokens."));
power.addEventListener("change", reset);

// The guard watches the pointer.
addEventListener(
  "pointermove",
  (e) => {
    if (calm.matches || e.pointerType === "touch" || !power.checked) return;
    const box = eyes.getBoundingClientRect();
    if (box.bottom < 0) return;
    const x = e.clientX - (box.x + box.width / 2);
    const y = e.clientY - (box.y + box.height / 2);
    const far = Math.max(1, Math.hypot(x, y));
    const reach = Math.min(9, far / 12);
    eyes.style.transform = `translate(${(x / far) * reach}px, ${(y / far) * reach}px)`;
  },
  { passive: true },
);

reset();
