// @vitest-environment node
import fs from "node:fs";
import { builtinModules } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const WORKFLOWS_DIR = path.join(ROOT, ".github", "workflows");

// ponytail: line-oriented workflow scanner over stdlib fs; switch to a full YAML parser only if anchors/multiline keys are introduced
function stripComments(raw: string): string {
  return raw
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith("#"))
    .join("\n");
}

function readWorkflows(): Array<{ file: string; raw: string; body: string }> {
  const files = fs
    .readdirSync(WORKFLOWS_DIR)
    .filter((f) => f.endsWith(".yml") || f.endsWith(".yaml"))
    .sort();
  return files.map((file) => {
    const raw = fs.readFileSync(path.join(WORKFLOWS_DIR, file), "utf8");
    return { file, raw, body: stripComments(raw) };
  });
}

function extractStepBlocks(
  body: string,
  usesPattern: RegExp,
): Array<{ line: number; block: string }> {
  const lines = body.split("\n");
  const blocks: Array<{ line: number; block: string }> = [];
  for (let i = 0; i < lines.length; i++) {
    const lineText = lines[i] ?? "";
    if (!lineText.trimStart().startsWith("- ")) continue;

    const stepIndent = (lineText.match(/^(\s*)/)?.[1] ?? "").length;
    let block = `${lineText}\n`;
    for (let j = i + 1; j < lines.length; j++) {
      const nextLine = lines[j] ?? "";
      if (!nextLine.trim()) continue;
      const indent = (nextLine.match(/^(\s*)/)?.[1] ?? "").length;
      const isSiblingStep = indent <= stepIndent && nextLine.trimStart().startsWith("- ");
      const isParentKey = indent < stepIndent;
      if (isSiblingStep || isParentKey) break;
      block += `${nextLine}\n`;
    }

    if (usesPattern.test(block)) {
      blocks.push({ line: i + 1, block });
    }
  }
  return blocks;
}

describe("GitHub Actions supply-chain & container config invariants", () => {
  const workflows = readWorkflows();

  it("includes CI, CodeQL, and OpenSSF Scorecard workflows (with container publish folded into CI)", () => {
    expect(workflows.map((w) => w.file)).toEqual([
      "ci.yml",
      "codeql.yml",
      "scorecard.yml",
    ]);
  });

  it("pins every uses: action reference to an immutable 40-hex commit SHA", () => {
    const shaPinned = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)+@[0-9a-f]{40}$/;

    for (const { file, body } of workflows) {
      const usesLines = [...body.matchAll(/^[\s-]*uses:\s*(.+)$/gm)];
      expect(usesLines.length, `${file} should contain uses: steps`).toBeGreaterThan(0);

      for (const match of usesLines) {
        const ref = match[1]?.split("#")[0]?.trim() ?? "";
        expect(ref, `${file} has unpinned action "${ref}"`).toMatch(shaPinned);
      }
    }
  });

  it("enforces least-privilege top-level permissions and forbids pull_request_target", () => {
    for (const { file, body } of workflows) {
      expect(body, `${file} must never use pull_request_target`).not.toMatch(
        /\bpull_request_target\b/,
      );

      const topPerms =
        /^permissions:\s*read-all\s*$/m.test(body) ||
        /^permissions:\n {2}contents:\s*read\s*$/m.test(body);
      expect(
        topPerms,
        `${file} must declare top-level permissions: contents: read or read-all`,
      ).toBe(true);
    }

    const scorecard = workflows.find((w) => w.file === "scorecard.yml");
    expect(scorecard?.body).toMatch(/^permissions:\s*read-all\s*$/m);
    expect(scorecard?.body).not.toMatch(/^(?:env|defaults):/m);
  });

  it("sets persist-credentials: false on every actions/checkout step", () => {
    for (const { file, body } of workflows) {
      for (const { line, block } of extractStepBlocks(body, /uses:\s*actions\/checkout@/)) {
        expect(
          block,
          `${file}:${line} actions/checkout must set persist-credentials: false`,
        ).toMatch(/\bpersist-credentials:\s*false\b/);
      }
    }
  });

  it("tag-guards all caches and Buildx cache-to exports in tag-triggered CI with zero zizmor ignores", () => {
    for (const { file, raw } of workflows) {
      expect(raw, `${file} must not suppress zizmor findings`).not.toMatch(/zizmor:\s*ignore/i);
    }

    const ci = workflows.find((w) => w.file === "ci.yml")?.body ?? "";
    for (const name of [
      "Lint · Typecheck · Audit · Test · Build · E2E",
      "Docker Build & Runtime Smoke",
      "Workflow Security Lint (zizmor · actionlint)",
    ]) {
      expect(ci).toContain(`name: ${name}`);
    }

    const cacheSteps = extractStepBlocks(ci, /uses:\s*actions\/cache@/);
    expect(cacheSteps).toHaveLength(4);
    for (const { line, block } of cacheSteps) {
      expect(
        block,
        `ci.yml:${line} actions/cache must skip tag refs via if:`,
      ).toMatch(/\bif:\s*\$\{\{\s*!startsWith\(github\.ref,\s*'refs\/tags\/'\)\s*\}\}/);
      expect(
        block,
        `ci.yml:${line} actions/cache must set lookup-only on tag refs`,
      ).toMatch(/\blookup-only:\s*\$\{\{\s*startsWith\(github\.ref,\s*'refs\/tags\/'\)\s*\}\}/);
    }

    const buildPushSteps = extractStepBlocks(ci, /uses:\s*docker\/build-push-action@/);
    expect(buildPushSteps).toHaveLength(2);
    for (const { line, block } of buildPushSteps) {
      expect(
        block,
        `ci.yml:${line} docker/build-push-action cache-to must be guarded against tag refs`,
      ).toMatch(/\bcache-to:\s*\$\{\{\s*!startsWith\(github\.ref,\s*'refs\/tags\/'\)/);
    }

    expect(ci).toContain("npm ci --prefer-offline");
    expect(ci).toContain("npx playwright install chromium");
    expect(ci).toContain("npx playwright install-deps chromium");
    expect(ci).toContain("ldd");
    expect(ci).toContain("~/.cache/ms-playwright");
    expect(ci).toContain("~/.cache/grype/db");
  });

  it("aligns .nvmrc Node major with package.json engines.node and the digest-pinned Dockerfile base", () => {
    const nvmrc = fs.readFileSync(path.join(ROOT, ".nvmrc"), "utf8").trim();
    const nvmrcMajor = Number.parseInt(nvmrc, 10);
    expect(Number.isInteger(nvmrcMajor) && nvmrcMajor >= 24).toBe(true);

    const pkg = JSON.parse(
      fs.readFileSync(path.join(ROOT, "package.json"), "utf8"),
    ) as { engines?: { node?: string } };
    const minEngineMatch = pkg.engines?.node?.match(/^>=(\d+)/);
    expect(minEngineMatch, "package.json engines.node must specify >=major").not.toBeNull();
    expect(nvmrcMajor).toBeGreaterThanOrEqual(Number(minEngineMatch?.[1]));

    const dockerfile = fs.readFileSync(path.join(ROOT, "Dockerfile"), "utf8");
    const fromRefs = [...dockerfile.matchAll(/^FROM\s+(\S+)/gm)].map((m) => m[1] ?? "");
    expect(fromRefs.length).toBeGreaterThan(0);
    for (const ref of fromRefs) {
      expect(ref, "Dockerfile FROM must be node:<.nvmrc major>-<variant>@sha256:<digest>").toMatch(
        new RegExp(`^node:${nvmrcMajor}-[a-z-]+@sha256:[0-9a-f]{64}$`),
      );
    }
  });

  it("verifies PR-only container smoke, CI-gated multi-arch publish, tag ancestry check, and exact vX.X.X release titling", () => {
    const ci = workflows.find((w) => w.file === "ci.yml")?.body ?? "";
    const codeql = workflows.find((w) => w.file === "codeql.yml")?.body ?? "";
    const smoke = fs.readFileSync(path.join(ROOT, ".github", "scripts", "smoke-image.sh"), "utf8");
    expect(smoke).toContain("/api/health");
    expect(smoke).toContain("/api/auth/status");
    expect(ci).toContain("bash .github/scripts/smoke-image.sh toolbox:smoke");
    expect(ci).toContain("if: github.event_name == 'pull_request'");
    expect(ci).toContain('tags: ["v*.*.*"]');
    expect(ci).toContain("needs: [quality, workflow-lint]");
    expect(ci).toContain("git merge-base --is-ancestor HEAD origin/main");
    expect(codeql).toMatch(/pull_request:\s*\n\s*branches:\s*\["main"\]/);

    // Each pushed arch is probed in build-image, before merge-image tags the index.
    const probe = ci.indexOf('bash .github/scripts/smoke-image.sh "$IMAGE"');
    expect(probe).toBeGreaterThan(0);
    expect(probe).toBeLessThan(ci.indexOf("merge-image:"));
    expect(ci).toContain("platform: linux/amd64");
    expect(ci).toContain("platform: linux/arm64");
    expect(ci).toContain('--title "$TAG"');
  });

  it("gates PRs on npm registry signatures, bundle and load budgets, and fixed high/critical image CVEs", () => {
    const ci = workflows.find((w) => w.file === "ci.yml")?.body ?? "";
    for (const cmd of ["npm audit signatures", "npm run check:bundle", "npm run test:load"]) {
      expect(ci).toContain(cmd);
    }
    for (const gate of ["fail-build: true", "only-fixed: true", "severity-cutoff: high"]) {
      expect(ci).toContain(gate);
    }
    // The PR gate adds to the post-publish SARIF scan; it does not replace it.
    expect(ci).toContain("output-format: sarif");
  });

  it("lints workflows with pinned zizmor and actionlint", () => {
    const ci = workflows.find((w) => w.file === "ci.yml")?.body ?? "";
    expect(ci).toMatch(/uses: zizmorcore\/zizmor-action@/);
    expect(ci).toMatch(/rhysd\/actionlint:[\w.]+@sha256:[0-9a-f]{64}/);
  });

  it("keeps production dependencies exact: every server/shared/CLI external import is in dependencies and pure-client packages stay in devDependencies", () => {
    const pkg = JSON.parse(
      fs.readFileSync(path.join(ROOT, "package.json"), "utf8"),
    ) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const prodDeps = new Set(Object.keys(pkg.dependencies ?? {}));

    const runtimeFiles: string[] = [
      path.join(ROOT, "scripts", "reset-password.ts"),
      path.join(ROOT, "scripts", "fetch-models.ts"),
    ];
    for (const dir of ["server", "shared"]) {
      const walk = (d: string) => {
        for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
          if (entry.name === "__tests__") continue;
          const full = path.join(d, entry.name);
          if (entry.isDirectory()) walk(full);
          else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts")) {
            runtimeFiles.push(full);
          }
        }
      };
      walk(path.join(ROOT, dir));
    }

    const builtins = new Set(builtinModules);
    const importedPackages = new Set<string>();
    const specRe =
      /(?:^\s*import\s+(?:type\s+)?(?:\{[\s\S]*?\}|[^"'\n]+?)\s+from\s+|^\s*import\s+|\bimport\s*\(\s*)["'](@[a-z0-9._-]+\/[a-z0-9._-]+|[a-z0-9][a-z0-9._-]*)(?:\/[^"']*)?["']/gm;
    for (const file of runtimeFiles) {
      const content = fs
        .readFileSync(file, "utf8")
        .replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
      for (const m of content.matchAll(specRe)) {
        const pkgName = m[1] ?? "";
        if (pkgName && !builtins.has(pkgName)) importedPackages.add(pkgName);
      }
    }

    for (const mod of importedPackages) {
      expect(
        prodDeps.has(mod),
        `Server runtime imports "${mod}" which is missing from package.json dependencies`,
      ).toBe(true);
    }
    for (const dep of prodDeps) {
      expect(
        importedPackages.has(dep),
        `package.json dependencies contains "${dep}" which is never imported by server/shared/CLI at runtime (move to devDependencies)`,
      ).toBe(true);
    }

    const pagesTs = fs.readFileSync(
      path.join(ROOT, "server", "platform", "research", "pages.ts"),
      "utf8",
    );
    expect(pagesTs).toContain('from "cheerio/slim"');
  });
});
