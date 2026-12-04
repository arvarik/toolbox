/**
 * PR 1–4 & v2 Notebook / Pedagogy E2E Coverage:
 * - Zero-emoji chrome across Library, Sidebar, Guide, and Study views
 * - Guide Sources drawer (inspect chunks & delete), inline 3-ink Highlights +
 *   Highlights drawer (filter, edit ink & margin note, delete), and Archived Notes refiling
 * - Chat Memories inspector tab (list & delete episodic memories)
 * - DeckOptionsModal persistence, StatsDashboard, duplicate check API, `/interleaved`
 *   Type-answer scratchpad, and deterministic Why? Interceptor via `__toolboxWhyInterceptorRate`
 * - Architecture Critique History (`board_critiques`), Canvas PNG Export,
 *   BotE Calculator `Audit My Math`, and User BYOK routing controls
 */
import { buildEuclideanGeometryKit } from "./fixtures/kits.ts";
import {
  configureInstanceMockAi,
  startMockAiServer,
  type MockAiServer,
} from "./fixtures/mockAiServer.ts";
import {
  collectPageErrors,
  expect,
  gatedTest,
  resetLibrary,
  test,
} from "./fixtures/test.ts";
import { createZipArchive } from "../../server/platform/archive/zip.ts";

async function assertNoChromeEmojis(
  page: import("@playwright/test").Page,
  selectors: string[],
): Promise<void> {
  const offending = await page.evaluate((sels) => {
    const emojiRe = /\p{Emoji_Presentation}/u;
    const hits: string[] = [];
    for (const sel of sels) {
      for (const el of document.querySelectorAll(sel)) {
        const text = (el.textContent ?? "").trim();
        if (text && emojiRe.test(text)) {
          hits.push(`${sel}: ${text.slice(0, 80)}`);
        }
      }
    }
    return hits;
  }, selectors);
  expect(offending).toEqual([]);
}

test.describe("v2 Notebook Drawers, Pedagogy Flows & UI Polish", () => {
  let mockAi: MockAiServer;

  test.beforeAll(async () => {
    mockAi = await startMockAiServer();
  });

  test.afterAll(async () => {
    await mockAi?.stop();
  });

  test("walks Guide Sources & Highlights drawers, Archived Notes refile, Chat Memories, and zero-emoji chrome", async ({
    page,
    instance,
  }) => {
    const pageErrors = collectPageErrors(page);
    await resetLibrary(instance);
    await configureInstanceMockAi(instance, mockAi);

    const nowIso = new Date().toISOString();
    const skeleton = buildEuclideanGeometryKit({
      slug: "v2-notebook-lab",
      name: "V2 Notebook Lab",
      includeStarterContent: true,
    });
    const mdBytes = Buffer.from(
      "# Euclid Book I Notes\n\nCommon Notions and parallel angle constructions form a deductive baseline.",
      "utf8",
    );

    const zipBytes = await createZipArchive([
      {
        name: "kit.json",
        data: Buffer.from(JSON.stringify(skeleton), "utf8"),
      },
      {
        name: "userdata.json",
        data: Buffer.from(
          JSON.stringify({
            format: "toolbox-kit-userdata",
            schemaVersion: 1,
            exportedAt: nowIso,
            originalKitId: "orig-v2-notebook",
            guideContent: [
              {
                pillarId: "foundations",
                topicId: "parallel-postulate",
                sectionId: "core-postulates",
                content:
                  "Playfair's Axiom states that through a point not on a given line there exists a unique parallel line in planar geometry.",
                committedAt: nowIso,
              },
              {
                pillarId: "triangles-circles",
                topicId: "right-triangles",
                sectionId: "constructions",
                content:
                  "Archived candidate note: right triangle hypotenuse squares equal the sum of leg squares.",
                committedAt: nowIso,
              },
            ],
            episodicMemories: [
              {
                memoryText:
                  "Prefers constructive compass-and-straightedge proofs before algebraic shortcuts.",
                importanceScore: 8,
                createdAt: nowIso,
              },
            ],
            sources: [
              {
                id: "src-euclid-md",
                kind: "markdown",
                title: "Euclid Book I Notes.md",
                url: null,
                archiveEntryPath: "files/src-euclid-md/book1.md",
                safeBasename: "book1.md",
                mimeType: "text/markdown",
                sizeBytes: mdBytes.byteLength,
                createdAt: nowIso,
              },
            ],
            sourceChunks: [
              {
                id: "chunk-euclid-1",
                sourceId: "src-euclid-md",
                chunkIndex: 0,
                text: "Common Notions and parallel angle constructions form a deductive baseline.",
              },
            ],
          }),
          "utf8",
        ),
      },
      {
        name: "files/src-euclid-md/book1.md",
        data: mdBytes,
      },
    ]);

    const form = new FormData();
    form.append(
      "file",
      new Blob([Uint8Array.from(zipBytes)], { type: "application/zip" }),
      "v2-notebook-lab.toolbox-backup.zip",
    );
    const importRes = await fetch(`${instance.baseURL}/api/kits/import-backup`, {
      method: "POST",
      body: form,
    });
    expect(importRes.ok).toBe(true);
    const { kit } = (await importRes.json()) as { kit: { id: string } };

    // 1. Check zero-emoji chrome on Library Home + Sidebar navigation
    await page.goto("/");
    await expect(page.getByTestId("kit-card-v2-notebook-lab")).toBeVisible();
    await assertNoChromeEmojis(page, ["nav", "aside", "header", "h1", "h2", "button"]);

    // 2. Open Guide deep link -> verify Sources drawer (view chunks + delete)
    await page.goto("/k/v2-notebook-lab/guide/foundations/parallel-postulate");
    await expect(
      page.getByRole("heading", { name: "Parallel Postulate & Angles" }),
    ).toBeVisible();
    await assertNoChromeEmojis(page, ["nav", "h1", "button"]);

    await page.getByTestId("toggle-sources-drawer-btn").click();
    const sourcesDrawer = page.getByTestId("kit-sources-drawer");
    await expect(sourcesDrawer).toBeVisible();
    await expect(sourcesDrawer).toContainText("Euclid Book I Notes.md");
    await sourcesDrawer.getByRole("button", { name: "View Chunks" }).click();
    await expect(sourcesDrawer).toContainText("Common Notions and parallel angle constructions");

    // 3. Inline 3-ink selection highlight -> Highlights drawer filter, edit ink/note, delete
    const coreCard = page.locator("#blueprint-core-postulates");
    await expect(coreCard).toContainText("unique parallel line in planar geometry");
    await coreCard.evaluate((card) => {
      const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
      let matchNode: Text | null = null;
      while (walker.nextNode()) {
        const t = walker.currentNode as Text;
        if (t.data.includes("unique parallel line")) {
          matchNode = t;
          break;
        }
      }
      if (!matchNode) throw new Error("Missing target prose text node");
      const start = matchNode.data.indexOf("unique parallel line");
      const range = document.createRange();
      range.setStart(matchNode, start);
      range.setEnd(matchNode, start + "unique parallel line".length);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
      document.dispatchEvent(new Event("selectionchange"));
    });

    const selToolbar = page.getByTestId("highlight-selection-toolbar");
    await expect(selToolbar).toBeVisible();
    await selToolbar.getByRole("button", { name: "Highlight" }).click();
    await expect(coreCard.locator(".hl-mark.hl-amber")).toContainText("unique parallel line");

    await page.getByTestId("toggle-highlights-drawer-btn").click();
    const hlDrawer = page.getByTestId("kit-highlights-drawer");
    await expect(hlDrawer).toBeVisible();
    await hlDrawer.getByRole("button", { name: "Edit highlight" }).click();
    await hlDrawer.getByRole("button", { name: "Coral", exact: true }).click();
    await hlDrawer.getByPlaceholder("Margin note...").fill("Check Playfair uniqueness claim");
    await hlDrawer.getByRole("button", { name: "Save", exact: true }).click();
    await expect(coreCard.locator(".hl-mark.hl-coral")).toContainText("unique parallel line");

    await page.reload();
    await expect(page.locator("#blueprint-core-postulates .hl-mark.hl-coral")).toContainText(
      "unique parallel line",
    );
    await page.getByTestId("toggle-highlights-drawer-btn").click();
    const hlDrawerReloaded = page.getByTestId("kit-highlights-drawer");
    await expect(hlDrawerReloaded).toContainText("Check Playfair uniqueness claim");
    await hlDrawerReloaded.getByRole("button", { name: "coral", exact: true }).click();
    await expect(hlDrawerReloaded).toContainText("unique parallel line");
    await hlDrawerReloaded.getByRole("button", { name: "Delete highlight" }).click();
    await expect(page.locator("#blueprint-core-postulates .hl-mark")).toHaveCount(0);

    // Delete source inside Sources drawer and verify removal across reload
    await page.getByTestId("toggle-sources-drawer-btn").click();
    await page
      .getByTestId("kit-sources-drawer")
      .getByRole("button", { name: "Delete source Euclid Book I Notes.md" })
      .click();
    await expect(page.getByTestId("kit-sources-drawer")).toContainText(
      "No reference sources attached to this Kit.",
    );

    // 4. Sync trimmed skeleton replacing `constructions` section -> Archived Notes refile
    const trimmedSkeleton = {
      ...skeleton,
      pillars: skeleton.pillars.map((p) =>
        p.id === "triangles-circles"
          ? {
              ...p,
              sections: p.sections.map((s) =>
                s.id === "constructions"
                  ? { ...s, id: "applications", name: "Geometric Applications" }
                  : s,
              ),
            }
          : p,
      ),
    };
    await instance.api("POST", `/kits/${kit.id}/sync`, { skeleton: trimmedSkeleton });
    await page.reload();

    const archivedDrawer = page.getByTestId("archived-notes-drawer");
    await expect(archivedDrawer).toBeVisible();
    await archivedDrawer.getByRole("button", { name: /Archived Notes \(1\)/ }).click();
    await expect(archivedDrawer).toContainText("right triangle hypotenuse squares");
    await archivedDrawer.getByRole("button", { name: "Re-file" }).click();
    await archivedDrawer.getByRole("button", { name: "Move Note" }).click();
    await expect(archivedDrawer).toHaveCount(0);

    // 5. Chat Memories inspector tab (?memories=1) -> list & delete episodic memory
    await page.goto("/k/v2-notebook-lab/chat?memories=1");
    const memoriesPanel = page.getByTestId("chat-memories-panel");
    await expect(memoriesPanel).toBeVisible();
    await expect(memoriesPanel).toContainText(
      "Prefers constructive compass-and-straightedge proofs",
    );
    await memoriesPanel.getByRole("button", { name: "Delete memory" }).click();
    await expect(memoriesPanel).toContainText(
      "No episodic memories recorded for this Kit yet.",
    );

    expect(pageErrors).toEqual([]);
  });

  test("persists DeckOptionsModal, shows StatsDashboard, checks duplicates, and walks /interleaved + deterministic Why? Interceptor", async ({
    page,
    instance,
  }) => {
    const pageErrors = collectPageErrors(page);
    await resetLibrary(instance);
    await configureInstanceMockAi(instance, mockAi);

    await instance.api("POST", "/kits/import-kit", {
      skeleton: buildEuclideanGeometryKit(),
    });

    // 1. DeckOptionsModal persistence + StatsDashboard + duplicate check API
    await page.goto("/k/euclidean-geometry/study");
    await expect(page.getByText("Euclidean Geometry Core")).toBeVisible();

    const deckOptionsBtn = page.getByRole("button", {
      name: "Deck Options Euclidean Geometry Core",
    });
    await deckOptionsBtn.focus();
    await deckOptionsBtn.click();

    await page.locator("#deck-opt-new-limit").fill("15");
    await page.locator("#deck-opt-review-limit").fill("120");
    await page.getByRole("button", { name: "Save", exact: true }).click();

    await page.reload();
    const reloadedOptionsBtn = page.getByRole("button", {
      name: "Deck Options Euclidean Geometry Core",
    });
    await reloadedOptionsBtn.focus();
    await reloadedOptionsBtn.click();
    await expect(page.locator("#deck-opt-new-limit")).toHaveValue("15");
    await expect(page.locator("#deck-opt-review-limit")).toHaveValue("120");
    await page.getByRole("button", { name: "Cancel" }).click();

    const deckStatsBtn = page.getByRole("button", {
      name: "Deck Stats Euclidean Geometry Core",
    });
    await deckStatsBtn.focus();
    await deckStatsBtn.click();
    await expect(page.locator("#stats-dashboard")).toBeVisible();

    const decks = await instance.api<Array<{ id: string; name: string }>>(
      "GET",
      "/decks",
      undefined,
      { "X-Toolbox-Kit": "euclidean-geometry" },
    );
    const cards = await instance.api<Array<{ id: string; front: string; back: string }>>(
      "GET",
      `/decks/${decks[0].id}/cards`,
      undefined,
      { "X-Toolbox-Kit": "euclidean-geometry" },
    );
    const dupCheck = await instance.api<{
      results: Array<{ isDuplicate: boolean }>;
    }>(
      "POST",
      `/decks/${decks[0].id}/cards/check-duplicates`,
      { cards: [{ front: cards[0].front, back: cards[0].back }] },
      { "X-Toolbox-Kit": "euclidean-geometry" },
    );
    expect(dupCheck.results[0]?.isDuplicate).toBe(true);

    // Add an extra independent card so `/interleaved` has 2+ distinct unlocked cards
    await instance.api(
      "POST",
      `/decks/${decks[0].id}/cards`,
      {
        front: "Why do alternate interior angles match along a transversal of parallel lines?",
        back: "Playfair's unique parallel guarantees zero wedge divergence across the transversal.",
      },
      { "X-Toolbox-Kit": "euclidean-geometry" },
    );

    // 2. Deterministic Why? Interceptor + Type-answer scratchpad on /k/euclidean-geometry/interleaved
    await page.addInitScript(() => {
      (
        window as unknown as { __toolboxWhyInterceptorRate?: number }
      ).__toolboxWhyInterceptorRate = 1;
    });

    await page.goto("/k/euclidean-geometry/interleaved");
    await expect(page.locator("#interleaved-page")).toBeVisible();
    const firstCardPrompt =
      (await page.locator(".flashcard-markdown").first().textContent()) ?? "";

    await page.getByRole("button", { name: "Type answer" }).click();
    await page
      .getByTestId("review-type-answer-input")
      .fill("My quick recalled definition draft");

    await page.getByRole("button", { name: /Reveal Answer/i }).click();
    await page.getByRole("button", { name: /Good/i }).click();

    const whyModal = page.getByTestId("why-interceptor-modal");
    await expect(whyModal).toBeVisible();

    // Failing explanation triggers mock AI error feedback -> Accept & Rate Again
    await whyModal
      .getByLabel("Explain the underlying concept")
      .fill("Just a wrong guess without causal logic");
    await whyModal.getByRole("button", { name: "Submit Explanation" }).click();
    await expect(whyModal).toContainText("Revisit the underlying mechanism");
    const rateAgainPromise = page.waitForResponse(
      (res) => res.url().includes("/review") && res.request().method() === "PUT",
    );
    await whyModal.getByRole("button", { name: "Accept & Rate Again" }).click();
    await rateAgainPromise;
    await expect(whyModal).toHaveCount(0);

    // Wait for card index transition (`150ms` after PUT /review) before revealing next card
    await expect(page.locator(".flashcard-markdown").first()).not.toHaveText(
      firstCardPrompt,
    );
    await page.waitForTimeout(200);
    await page.getByRole("button", { name: /Reveal Answer/i }).click();
    await expect(page.getByRole("button", { name: /Good/i })).toBeEnabled();
    await page.getByRole("button", { name: /Good/i }).click();
    await expect(whyModal).toBeVisible();
    await whyModal
      .getByLabel("Explain the underlying concept")
      .fill("Euclid's axioms derive triangle angle sums from parallel line invariants.");
    const passReviewPromise = page.waitForResponse(
      (res) => res.url().includes("/review") && res.request().method() === "PUT",
    );
    await whyModal.getByRole("button", { name: "Submit Explanation" }).click();
    await passReviewPromise;
    await expect(whyModal).toHaveCount(0);

    expect(pageErrors).toEqual([]);
  });

  test("persists Builder AI critique history, exports Canvas PNG, and runs Calculator Audit My Math", async ({
    page,
    instance,
  }) => {
    const pageErrors = collectPageErrors(page);
    await resetLibrary(instance);
    await configureInstanceMockAi(instance, mockAi);
    await instance.api("POST", "/shared-kits/system-design/fork", {});

    // 1. Builder critique history persistence (`GET /api/boards/:id/critiques`) + PNG Export
    await page.goto("/k/system-design/builder");
    await page.locator("#template-btn").click();
    await page.locator("#template-gallery .template-card").first().click();
    await page.locator("#save-board-btn").click();
    await expect(page.locator("#builder-canvas .builder-node").first()).toBeVisible();

    await page.locator("#builder-audit-btn").click();
    await page.locator("#run-ai-critique-btn").click();
    await expect(page.getByTestId("rubric-feedback-card")).toBeVisible();
    await expect(page.getByTestId("rubric-pass-badge")).toContainText("Passed Rubric");
    await page.getByRole("button", { name: /Close/i }).last().click();

    await page.reload();
    await page.locator("#builder-audit-btn").click();
    await expect(page.getByTestId("rubric-feedback-card")).toBeVisible();
    await expect(page.getByTestId("rubric-pass-badge")).toContainText("Passed Rubric");
    await page.getByRole("button", { name: /Close/i }).last().click();

    const pngDownloadPromise = page.waitForEvent("download");
    await page.locator("#export-image-btn").click();
    const pngDownload = await pngDownloadPromise;
    expect(pngDownload.suggestedFilename()).toMatch(/\.png$/);

    // 2. Calculator Audit My Math
    await page.goto("/k/system-design/calculator");
    await page.locator("#calc-scenario-url-shortener").click();
    await page.locator("#calc-audit-btn").click();
    await expect(page.locator(".calc-audit-verdict")).toContainText("Estimate holds up");
    await expect(page.locator("#calc-audit")).toContainText(
      "3x multi-AZ replication factor",
    );

    expect(pageErrors).toEqual([]);
  });
});

gatedTest.describe("User BYOK Routing (AUTH_REQUIRED=true)", () => {
  gatedTest("persists per-user BYOK capability routing overrides in /settings", async ({
    page,
  }) => {
    const pageErrors = collectPageErrors(page);
    const setupRes = await page.request.post("/api/auth/setup", {
      data: {
        username: "byok_tester",
        displayName: "BYOK Tester",
        email: "byok@example.com",
        password: "CorrectHorseBatteryStaple1!",
      },
    });
    expect(setupRes.status()).toBe(201);

    await page.goto("/settings");
    const byok = page.locator("#user-byok-section");
    await expect(byok).toBeVisible();
    await expect(byok.locator("#byok-openai-key-input")).toBeVisible();
    const quickRouting = byok.getByLabel("Personal Quick Generation routing");
    await quickRouting.selectOption("auto");

    await page.reload();
    await expect(
      page.locator("#user-byok-section").getByLabel("Personal Quick Generation routing"),
    ).toHaveValue("auto");
    expect(pageErrors).toEqual([]);
  });
});
