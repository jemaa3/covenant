/** Plays the demo's other scenes, one real transaction at a time. */
import { button, byId, element, link, logLine } from "./dom.ts";
import lastRun from "./last-run.json";
import { SCENES, transaction, type Row, type Scene } from "./scene-data.ts";

const RUN_DATE = new Date(`${lastRun.date}T12:00`).toLocaleDateString("en-GB", { dateStyle: "long" });
const first = byId("scene-first");
const other = byId("scene-other");
const picker = byId("scenes");

function drawRows(box: HTMLElement, rows: Row[], verdict: string, mood = "") {
  const lines = rows.map(({ who, cash = "", tokens }) => {
    const row = element("div", "", "holder");
    const n = tokens?.toLocaleString("en-US", { maximumFractionDigits: 2 });
    row.append(element("h4", who), element("p", cash, "cash"));
    if (n !== undefined) row.append(element("p", `${n} tokens`, tokens ? "tokens has" : "tokens"));
    return row;
  });
  box.className = `box ${mood}`;
  box.replaceChildren(...lines, element("p", verdict, "verdict"));
}

function play(scene: Scene) {
  let at = 0;
  const hint = element("p", "", "hint");
  hint.setAttribute("role", "status");
  const next = button("", step);
  const controls = element("div", "", "controls");
  const buttons = element("div", "", "buttons");
  buttons.append(next);
  controls.append(hint, buttons);

  const track = element("ol", "", "track");
  track.setAttribute("aria-label", "Demo steps");
  track.style.setProperty("--steps", String(scene.track.length));
  track.append(...scene.track.map((name) => element("li", name)));
  const box = element("div");
  const story = element("ol", "", "log");
  story.setAttribute("aria-label", "What happened");
  const note = element("p", `Replays real transactions from ${RUN_DATE}. ${scene.note} `, "note");
  if (scene.link) note.append(link(...scene.link));

  function show() {
    [...track.children].forEach((li, i) => {
      li.className = i < at ? "done" : "";
      if (i === at) li.setAttribute("aria-current", "step");
      else li.removeAttribute("aria-current");
    });
    const step = scene.steps[at];
    next.textContent = step?.button ?? "Start again";
    hint.textContent = step?.hint ?? scene.end;
  }

  function begin() {
    at = 0;
    story.replaceChildren();
    drawRows(box, scene.start.rows, scene.start.verdict);
    show();
  }

  function step() {
    const s = scene.steps[at];
    if (!s) return begin();
    const tx = transaction(scene, s);
    drawRows(box, s.rows, s.verdict, s.mood);
    story.append(logLine(s.who, s.text, [[tx.ok ? "See it" : "See the refusal", tx.hash]], s.mood));
    at++;
    show();
  }

  other.replaceChildren(element("h2", scene.title), element("p", scene.lead, "lead"), controls, track, box, note, story);
  begin();
}

const choices: [name: string, scene: Scene | null][] = [["Take the tokens", null], ...SCENES.map((s): [string, Scene] => [s.name, s])];

function pick(scene: Scene | null) {
  first.hidden = scene !== null;
  other.hidden = scene === null;
  [...picker.children].forEach((b, i) => b.setAttribute("aria-pressed", String(choices[i][1] === scene)));
  if (scene) play(scene);
}

picker.append(
  ...choices.map(([name, scene]) => {
    const b = button(name, () => pick(scene), true);
    b.classList.add("small");
    return b;
  }),
);
pick(null);
