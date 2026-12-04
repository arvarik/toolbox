// Writes every file in docs/brand and public/ icons + og-image.png from the one
// drawing in kit.ts. Playwright's Chromium renders the PNGs. Run `npm run brand`.
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium, type Page } from "@playwright/test";
import { COLORS, GROUND, TILE, markSvg, tileSvg, type Master } from "./kit.ts";

const OUT = path.join(import.meta.dirname, "../../docs/brand");
const PUBLIC_OUT = path.join(import.meta.dirname, "../../public");

const SVG = {
  "kit-mark.svg": markSvg(COLORS.light, "On a light ground: the primary ink with the amber eye."),
  "kit-mark-dark.svg": markSvg(COLORS.dark, "On a dark ground."),
  "kit-mark-black.svg": markSvg(COLORS.black, "One color, for print or a single ink."),
  "kit-mark-white.svg": markSvg(COLORS.white, "One color, reversed out of a color or a photograph."),
  "kit-app-icon.svg": tileSvg("medium"),
};

await mkdir(OUT, { recursive: true });
await mkdir(PUBLIC_OUT, { recursive: true });
for (const [name, svg] of Object.entries(SVG)) await writeFile(path.join(OUT, name), svg);
await writeFile(path.join(PUBLIC_OUT, "favicon.svg"), tileSvg("small"));

const browser = await chromium.launch();
// Icons render at their true pixels. Sheets render at 2x so their text stays sharp.
const icons = await browser.newPage({ deviceScaleFactor: 1 });
const sheets = await browser.newPage({ deviceScaleFactor: 2 });

async function shoot(
  page: Page,
  html: string,
  width: number,
  height: number,
  filePath?: string,
  omitBackground = true,
): Promise<Buffer> {
  await page.setViewportSize({ width, height });
  await page.setContent(`<!doctype html><meta charset="utf-8"><body style="margin:0">${html}</body>`);
  const png = await page.screenshot({ omitBackground });
  if (filePath) await writeFile(filePath, png);
  return png;
}

const sized = (svg: string, px: number) =>
  svg.replace("<svg ", `<svg width="${px}" height="${px}" style="display:block" `);

await shoot(icons, sized(SVG["kit-mark.svg"], 512), 512, 512, path.join(OUT, "kit-mark.png"));
await shoot(icons, sized(SVG["kit-mark-dark.svg"], 512), 512, 512, path.join(OUT, "kit-mark-dark.png"));
await shoot(icons, sized(SVG["kit-app-icon.svg"], 1024), 1024, 1024, path.join(OUT, "kit-app-icon-1024.png"));

const PUBLIC_ICONS: [string, Master, number, boolean][] = [
  ["icon-16.png", "tiny", 16, false],
  ["icon-32.png", "small", 32, false],
  ["icon-48.png", "medium", 48, false],
  ["icon-96.png", "medium", 96, false],
  ["icon-144.png", "medium", 144, false],
  ["icon-192.png", "medium", 192, false],
  ["icon-512.png", "medium", 512, false],
  ["apple-touch-icon.png", "medium", 180, true],
];
for (const [name, master, px, square] of PUBLIC_ICONS) {
  await shoot(
    icons,
    sized(tileSvg(master, { square }), px),
    px,
    px,
    path.join(PUBLIC_OUT, name),
    !square,
  );
}

const OG_HTML = `
<div style="width:1200px;height:630px;box-sizing:border-box;padding:64px 72px;background:radial-gradient(circle at 86% 24%, rgba(240,164,41,0.12), transparent 46%),linear-gradient(155deg,#191816 0%,#22211e 100%);color:#ebe7e0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',system-ui,sans-serif;display:flex;flex-direction:column;justify-content:space-between;position:relative;overflow:hidden;">
  <div style="position:absolute;inset:24px;border:1px solid #38352f;border-radius:16px;pointer-events:none;"></div>
  <div style="display:flex;align-items:center;justify-content:space-between;gap:48px;position:relative;z-index:1;">
    <div style="max-width:740px;">
      <div style="display:inline-flex;align-items:center;gap:10px;padding:7px 14px;border-radius:999px;background:#292723;border:1px solid #38352f;color:#f0a429;font-size:15px;font-weight:600;letter-spacing:0.06em;text-transform:uppercase;">
        Tools for Thought
      </div>
      <h1 style="margin:24px 0 18px;font-size:74px;line-height:1.04;letter-spacing:-0.03em;font-weight:700;color:#ebe7e0;">Toolbox</h1>
      <p style="margin:0;font-size:27px;line-height:1.42;color:#b5afa4;">Self-hosted AI study platform built around portable learning Kits, FSRS-6 spaced repetition, and prerequisite knowledge graphs.</p>
    </div>
    <div style="width:260px;height:260px;border-radius:36px;background:linear-gradient(135deg,#292723 0%,#191816 100%);border:1px solid #38352f;display:grid;place-items:center;flex-shrink:0;box-shadow:0 24px 48px rgba(0,0,0,0.4);">
      ${sized(SVG["kit-mark-dark.svg"], 196)}
    </div>
  </div>
  <div style="display:flex;align-items:center;justify-content:space-between;position:relative;z-index:1;padding-top:24px;border-top:1px solid #38352f;">
    <div style="display:flex;gap:12px;">
      ${["Portable Kits", "FSRS-6 + FIRe", "Hybrid RAG", "Dual-Mode Canvas", "MCP Server"]
        .map(
          (label) =>
            `<span style="padding:8px 15px;border-radius:999px;background:#292723;border:1px solid #38352f;color:#ebe7e0;font-size:16px;font-weight:500;">${label}</span>`,
        )
        .join("")}
    </div>
    <span style="font-size:17px;color:#a39d92;font-weight:500;">Self-hosted SQLite · Local-first</span>
  </div>
</div>
`;
await shoot(icons, OG_HTML, 1200, 630, path.join(PUBLIC_OUT, "og-image.png"), false);

const TEXT = "font: 15px/1.4 system-ui, sans-serif; color: #4f4a42";
const sheet = (gap: number, items: string[]) =>
  `<div style="display:flex;gap:${gap}px;padding:${gap}px;background:${GROUND.light};${TEXT}">${items.join("")}</div>`;

const variant = (ground: string, svg: string, label: string) =>
  `<div><div style="background:${ground};width:200px;height:200px;display:grid;place-items:center">${sized(svg, 168)}</div><div style="margin-top:14px">${label}</div></div>`;

await shoot(
  sheets,
  sheet(24, [
    variant(GROUND.light, SVG["kit-mark.svg"], "light ground"),
    variant(GROUND.dark, SVG["kit-mark-dark.svg"], "dark ground"),
    variant("#ffffff", SVG["kit-mark-black.svg"], "one color"),
    variant(TILE.from, SVG["kit-mark-white.svg"], "reversed"),
  ]),
  920,
  286,
  path.join(OUT, "kit-mark-variants.png"),
);

// Each master magnified with its pixels kept square, then at its true size.
const SIZES: [Master, number, string][] = [
  ["tiny", 16, "16 px: a tab at 1x"],
  ["small", 32, "32 px: a tab at 2x"],
  ["medium", 64, "64 px: launcher icons"],
  ["large", 0, "the logo, 96 px and up"],
];
const columns: string[] = [];
for (const [master, px, note] of SIZES) {
  let views: [string, string];
  if (px) {
    const src = `data:image/png;base64,${(await shoot(icons, sized(tileSvg(master), px), px, px)).toString("base64")}`;
    const img = (w: number) => `<img src="${src}" width="${w}" height="${w}" style="display:block;image-rendering:pixelated">`;
    views = [img(224), img(px)];
  } else {
    views = [sized(SVG["kit-mark.svg"], 224), sized(SVG["kit-mark.svg"], 64)];
  }
  columns.push(
    `<div><b style="font-size:20px;color:#1e1c19">${master}</b><div>${note}</div><div style="margin:16px 0 24px">${views[0]}</div>${views[1]}</div>`,
  );
}
await shoot(sheets, sheet(32, columns), 1056, 450, path.join(OUT, "kit-optical-sizes.png"));

await browser.close();
