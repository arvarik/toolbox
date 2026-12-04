/**
 * Frontend performance budget: `npm run build && npm run check:bundle`.
 *
 * Gzips what `dist/index.html` loads on first paint (entry script, module
 * preloads, stylesheets) and every lazy JS chunk, prints the sizes, and exits
 * 1 when the initial JS, the initial CSS, or the largest lazy chunk is over
 * its budget. Raise a budget only on purpose, in the same PR as the growth.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

// About 10% above the 2026-11-09 build: 153.5, 23.6, and 449.8 KiB gzip.
export const BUDGET_KIB = {
  "Initial JS": 170,
  "Initial CSS": 26,
  "Largest lazy JS chunk": 495,
} as const;

export type BundleMetricLabel = keyof typeof BUDGET_KIB;

export interface BundleBudgetRow {
  label: BundleMetricLabel;
  kib: number;
  budget: number;
  files: string;
  over: boolean;
}

/** Measures Initial JS, Initial CSS, and largest lazy JS chunk inside `distDir`. */
export function measureBundleBudgets(distDir: string): {
  rows: BundleBudgetRow[];
  overCount: number;
} {
  const indexHtml = path.join(distDir, "index.html");
  if (!fs.existsSync(indexHtml)) {
    throw new Error(
      `${indexHtml} is missing. Run \`npm run build\` before \`npm run check:bundle\`.`,
    );
  }

  const gzipKib = (rel: string) =>
    zlib.gzipSync(fs.readFileSync(path.join(distDir, rel))).byteLength / 1024;
  const initial = [
    ...fs
      .readFileSync(indexHtml, "utf8")
      .matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)="\/(assets\/[^"?#]+\.(?:js|css))"/g),
  ].map((m) => m[1]);
  const js = initial.filter((f) => f.endsWith(".js"));
  const css = initial.filter((f) => f.endsWith(".css"));
  if (js.length === 0) {
    throw new Error(`No /assets/*.js entry script found in ${indexHtml}.`);
  }

  const sum = (files: string[]) => files.reduce((kib, f) => kib + gzipKib(f), 0);
  const assetsDir = path.join(distDir, "assets");
  const largestLazy = (fs.existsSync(assetsDir) ? fs.readdirSync(assetsDir) : [])
    .map((f) => `assets/${f}`)
    .filter((f) => f.endsWith(".js") && !initial.includes(f))
    .map((f) => ({ f, kib: gzipKib(f) }))
    .reduce((max, chunk) => (chunk.kib > max.kib ? chunk : max), { f: "-", kib: 0 });

  const metrics: Array<[BundleMetricLabel, number, string]> = [
    ["Initial JS", sum(js), js.join(", ")],
    ["Initial CSS", sum(css), css.join(", ")],
    ["Largest lazy JS chunk", largestLazy.kib, largestLazy.f],
  ];

  const rows: BundleBudgetRow[] = metrics.map(([label, kib, files]) => {
    const budget = BUDGET_KIB[label];
    return { label, kib, budget, files, over: kib > budget };
  });
  return {
    rows,
    overCount: rows.filter((row) => row.over).length,
  };
}

function main(): void {
  const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "dist");
  let rows: BundleBudgetRow[];
  let overCount: number;
  try {
    ({ rows, overCount } = measureBundleBudgets(dist));
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }

  for (const { label, kib, budget, files, over } of rows) {
    console.log(
      `${over ? "OVER" : "ok  "} ${label}: ${kib.toFixed(1)} KiB gzip (budget ${budget} KiB) ${files}`,
    );
  }
  if (overCount > 0) {
    console.error(
      `\n${overCount} bundle budget(s) exceeded. Split or trim the growth, or raise the budget on purpose.`,
    );
    process.exit(1);
  }
}

if (
  process.argv[1] &&
  import.meta.url.endsWith(path.basename(process.argv[1]))
) {
  main();
}
