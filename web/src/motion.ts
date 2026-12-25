/**
 * The opening animation. A company pulls its tokens upwards again and again.
 * Tokens inside the outline are held in place. The others are gone.
 */
const SIZE = 30;
const GAP = 12;
const CYCLE = 7_000; // ms

const ease = (k: number) => {
  const x = Math.min(1, Math.max(0, k));
  return x * x * (3 - 2 * x);
};
/** A repeatable random number for each block. */
const noise = (n: number) => {
  const x = Math.sin(n * 127.1) * 43758.5453;
  return x - Math.floor(x);
};

export function startMotion(canvas: HTMLCanvasElement) {
  const g = canvas.getContext("2d")!;
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  let width = 0;
  let height = 0;
  let frame = 0;
  let visible = false;

  function draw(time: number) {
    const t = (time % CYCLE) / CYCLE;
    const step = SIZE + GAP;
    const cols = Math.floor((width + GAP) / step);
    const rows = Math.ceil(height / step) + 1;
    const left = (width - (cols * step - GAP)) / 2;
    // The protected group: a block of columns and rows near the middle.
    const held = { x: Math.floor(cols * 0.3), w: Math.max(3, Math.floor(cols * 0.42)), y: Math.max(1, Math.floor(rows * 0.3)), h: Math.max(2, Math.floor(rows * 0.38)) };
    const tug = ease((t - 0.3) / 0.1) * (1 - ease((t - 0.44) / 0.08));

    g.clearRect(0, 0, width, height);
    for (let c = 0; c < cols; c++) {
      for (let r = 0; r < rows; r++) {
        const n = noise(c * 31 + r * 7 + 1);
        const x = left + c * step;
        const inside = c >= held.x && c < held.x + held.w && r >= held.y && r < held.y + held.h;
        let y = r * step + Math.sin(time / 1100 + c * 0.7 + r) * 2.5;
        let alpha = inside ? 0.95 : 0.14 + n * 0.26;
        g.fillStyle = "#fff";
        if (inside) {
          y -= tug * 9;
        } else {
          const gone = ease((t - 0.3 - n * 0.12) / 0.26);
          const back = ease((t - 0.74 - n * 0.14) / 0.12);
          if (gone > 0 && back === 0) {
            y -= gone * gone * (height + SIZE * 3);
            g.fillStyle = "#ffb0a6";
            alpha = Math.min(0.9, alpha + gone * 0.7);
          } else if (gone > 0) {
            y += (1 - back) * 24;
            alpha *= back;
          }
        }
        g.globalAlpha = alpha;
        g.beginPath();
        g.roundRect(x, y, SIZE, SIZE, 5);
        g.fill();
      }
    }
    g.globalAlpha = 0.55 + tug * 0.45;
    g.strokeStyle = "#fff";
    g.lineWidth = 2 + tug * 2;
    g.beginPath();
    g.roundRect(left + held.x * step - 14, held.y * step - 20, held.w * step - GAP + 28, held.h * step - GAP + 36, 14);
    g.stroke();
    g.globalAlpha = 1;
  }

  function loop(time: number) {
    draw(time);
    frame = requestAnimationFrame(loop);
  }

  /** Runs only while someone can see it. */
  function update() {
    cancelAnimationFrame(frame);
    if (still.matches) draw(0);
    else if (visible && !document.hidden) frame = requestAnimationFrame(loop);
  }

  new ResizeObserver(() => {
    const scale = Math.min(devicePixelRatio, 2);
    ({ width, height } = canvas.getBoundingClientRect());
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    g.setTransform(scale, 0, 0, scale, 0, 0);
    if (width) draw(still.matches ? 0 : performance.now());
  }).observe(canvas);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    update();
  }).observe(canvas);
  document.addEventListener("visibilitychange", update);
  still.addEventListener("change", update);
}
