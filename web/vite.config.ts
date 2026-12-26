import type { Plugin } from "vite";
import { defineConfig } from "vite";

/** Puts the styles inside the page and fetches the font early, so the first screen needs fewer trips. */
const quickStart: Plugin = {
  name: "quick-start",
  enforce: "post",
  transformIndexHtml: {
    order: "post",
    handler(html, { bundle }) {
      const files = Object.values(bundle ?? {});
      const font = files.find((f) => f.fileName.endsWith(".woff2"));
      let page = html.replace(/<link rel="stylesheet"[^>]*href="\/([^"]+)"[^>]*>/, (tag, name) => {
        const css = files.find((f) => f.fileName === name);
        return css?.type === "asset" ? `<style>${css.source}</style>` : tag;
      });
      if (font) page = page.replace("<title>", `<link rel="preload" href="/${font.fileName}" as="font" type="font/woff2" crossorigin />\n    <title>`);
      return page;
    },
  },
};

export default defineConfig({ plugins: [quickStart] });
