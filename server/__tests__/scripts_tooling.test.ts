import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { BUDGET_KIB, measureBundleBudgets } from "../../scripts/check-bundle.ts";
import {
  contrastRatio,
  hexToRgb,
  runContrastAudit,
} from "../../scripts/contrast-audit.mjs";
import { COLORS, GROUND, TILE, markSvg, tileSvg } from "../../scripts/brand/kit.ts";

describe("Build, Contrast, and Brand Tooling", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  function makeSyntheticDist(opts: {
    jsBytes: number;
    cssBytes: number;
    lazyBytes?: number;
  }): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "toolbox-bundle-test-"));
    tempDirs.push(dir);
    const assetsDir = path.join(dir, "assets");
    fs.mkdirSync(assetsDir, { recursive: true });

    // Random incompressible bytes ensure gzip size closely tracks raw KiB.
    fs.writeFileSync(path.join(assetsDir, "index-main.js"), crypto.randomBytes(opts.jsBytes));
    fs.writeFileSync(path.join(assetsDir, "index-main.css"), crypto.randomBytes(opts.cssBytes));
    if (opts.lazyBytes !== undefined) {
      fs.writeFileSync(path.join(assetsDir, "lazy-chunk.js"), crypto.randomBytes(opts.lazyBytes));
    }

    fs.writeFileSync(
      path.join(dir, "index.html"),
      [
        "<!doctype html>",
        '<script type="module" src="/assets/index-main.js"></script>',
        '<link rel="stylesheet" href="/assets/index-main.css">',
      ].join("\n"),
      "utf8",
    );
    return dir;
  }

  it("measureBundleBudgets validates initial JS/CSS + lazy chunks and flags budget overruns", () => {
    expect(() => measureBundleBudgets(path.join(os.tmpdir(), "nonexistent-dist-dir"))).toThrow(
      /index\.html is missing/,
    );

    const okDist = makeSyntheticDist({ jsBytes: 8 * 1024, cssBytes: 4 * 1024, lazyBytes: 12 * 1024 });
    const okResult = measureBundleBudgets(okDist);
    expect(okResult.overCount).toBe(0);
    expect(okResult.rows.every((r) => !r.over)).toBe(true);

    const overDist = makeSyntheticDist({
      jsBytes: (BUDGET_KIB["Initial JS"] + 10) * 1024,
      cssBytes: (BUDGET_KIB["Initial CSS"] + 5) * 1024,
      lazyBytes: (BUDGET_KIB["Largest lazy JS chunk"] + 10) * 1024,
    });
    const overResult = measureBundleBudgets(overDist);
    expect(overResult.overCount).toBe(3);
    expect(overResult.rows.every((r) => r.over)).toBe(true);
  });

  it("runContrastAudit verifies WCAG 2.1 AA compliance with zero violations across src/", () => {
    const report = runContrastAudit();
    expect(report.filesScanned).toBeGreaterThan(0);
    expect(report.scannedPairs).toBeGreaterThan(0);
    expect(report.violations).toEqual([]);
  });

  it("brand palette tokens match DESIGN.md Warm Charcoal/Paper/Amber, meet WCAG 1.4.11 contrast, and stay emoji-free", () => {
    expect(GROUND).toEqual({ light: "#f5f2ea", dark: "#191816" });
    expect(COLORS.light).toEqual({ ink: "#1e1c19", eye: "#944905" });
    expect(COLORS.dark).toEqual({ ink: "#ebe7e0", eye: "#f0a429" });
    expect(TILE).toEqual({ from: "#292723", to: "#191816", ink: "#ebe7e0", eye: "#f0a429" });

    expect(contrastRatio(hexToRgb(COLORS.light.ink), hexToRgb(GROUND.light))).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(hexToRgb(COLORS.light.eye), hexToRgb(GROUND.light))).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(hexToRgb(COLORS.dark.ink), hexToRgb(GROUND.dark))).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(hexToRgb(COLORS.dark.eye), hexToRgb(GROUND.dark))).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(hexToRgb(TILE.ink), hexToRgb(TILE.from))).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(hexToRgb(TILE.ink), hexToRgb(TILE.to))).toBeGreaterThanOrEqual(3);

    const mark = markSvg(COLORS.light, "brand test");
    const tile = tileSvg("medium");
    expect(/\p{Extended_Pictographic}/u.test(mark)).toBe(false);
    expect(/\p{Extended_Pictographic}/u.test(tile)).toBe(false);
  });
});
