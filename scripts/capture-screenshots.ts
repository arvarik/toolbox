/**
 * Generates the 7 v2 documentation screenshots in `docs/screenshots/` from a
 * running production server with deterministic mock AI and seeded System Design
 * study data. Run after `npm run build` via `npm run screenshots`.
 */
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium, type Page } from "@playwright/test";
import { REPO_ROOT } from "../tests/e2e/fixtures/paths.ts";
import { ToolboxInstance } from "../tests/e2e/fixtures/instance.ts";
import {
  configureInstanceMockAi,
  startMockAiServer,
} from "../tests/e2e/fixtures/mockAiServer.ts";

const OUT_DIR = path.join(REPO_ROOT, "docs", "screenshots");
const KIT_HEADER = { "X-Toolbox-Kit": "system-design" };

interface DeckSummary {
  id: string;
  name: string;
}

interface CardItem {
  id: string;
  node_id: string | null;
  front: string;
}

async function dismissToasts(page: Page): Promise<void> {
  const buttons = page.locator('button[aria-label^="Dismiss "]');
  while ((await buttons.count()) > 0) {
    await buttons.first().click({ timeout: 1000 }).catch(() => undefined);
    await page.waitForTimeout(80);
  }
}

async function capture(page: Page, filename: string): Promise<void> {
  await dismissToasts(page);
  await page.waitForTimeout(300);
  const buffer = await page.screenshot({ type: "png" });
  await writeFile(path.join(OUT_DIR, filename), buffer);
  console.log(`captured docs/screenshots/${filename}`);
}

async function seedSystemDesignData(instance: ToolboxInstance): Promise<void> {
  // Fork official System Design starter Kit from the instance Shared Library.
  await instance.api("POST", "/shared-kits/system-design/fork", {});

  // Seed rich Guide content + dogear + 3-ink highlights on Partitioning & Sharding.
  await instance.api(
    "PUT",
    "/guide-content/distributed-mechanics/partitioning-sharding/concept",
    {
      content: [
        "### Why Naive Modulo Partitioning Breaks Under Elasticity",
        "",
        "Routing keys with `hash(key) % N` binds every partition assignment to the cluster size `N`. Adding or removing a single shard shifts `(N - 1) / N` of the keyspace, causing a massive cache stampede and saturated network rebalancing.",
        "",
        "Consistent hashing places both shard replicas and request keys onto a shared ring $[0, 2^{32} - 1]$. Each key resolves clockwise to the first active shard token, keeping average key movement bounded to $K / N$ when capacity scales.",
        "",
        "| Strategy | Keys Moved on Node Join | Hotspot Mitigation | Lookup Complexity |",
        "| --- | --- | --- | --- |",
        "| Modulo `hash(k) % N` | ~`100%` of keyspace | Poor unless pre-sharded | $O(1)$ |",
        "| Consistent Hashing + Vnodes | $K / N$ keys on average | Uniform with `100-200` vnodes/host | $O(\\log V)$ |",
        "| Rendezvous (HRW) | Minimal ($K / N$) | Deterministic without ring state | $O(N)$ |",
        "",
        "> Always separate **logical shards** from **physical hosts** so replica placement and hardware swaps never require rewriting routing metadata.",
      ].join("\n"),
    },
    KIT_HEADER,
  );

  await instance.api(
    "PUT",
    "/guide-content/distributed-mechanics/partitioning-sharding/strategies",
    {
      content: [
        "- **Virtual Nodes (vnodes)**: Assign multiple ring positions per physical node proportional to instance memory and IOPS capacity.",
        "- **Compound Shard Keys**: Prefix high-cardinality tenants (`tenantId#bucket`) so monotonic timestamps cannot pin writes onto one hot leader.",
      ].join("\n"),
    },
    KIT_HEADER,
  );

  await instance.api(
    "POST",
    "/guide-content/dogears/toggle",
    {
      pillarId: "distributed-mechanics",
      topicId: "partitioning-sharding",
      sectionId: "concept",
    },
    KIT_HEADER,
  );

  const highlights: Array<{
    quote: string;
    color: "amber" | "sage" | "coral";
    note: string;
  }> = [
    {
      quote: "keeping average key movement bounded to",
      color: "sage",
      note: "Core elasticity win: O(K/N) key movement during node scaling.",
    },
    {
      quote: "causing a massive cache stampede and saturated network rebalancing",
      color: "coral",
      note: "Watch out for cascading origin DB saturation during shard churn.",
    },
    {
      quote: "logical shards from physical hosts",
      color: "amber",
      note: "Virtual nodes decouple capacity topology from physical failover.",
    },
  ];
  for (const hl of highlights) {
    await instance.api(
      "POST",
      "/guide-content/highlights",
      {
        pillarId: "distributed-mechanics",
        topicId: "partitioning-sharding",
        sectionId: "concept",
        ...hl,
      },
      KIT_HEADER,
    );
  }

  await instance.api(
    "PUT",
    "/guide-content/resume",
    {
      pillarId: "distributed-mechanics",
      topicId: "partitioning-sharding",
      sectionId: "concept",
    },
    KIT_HEADER,
  );

  // Seed a concise, realistic Chat conversation anchored to Partitioning & Sharding
  // so the hero Chat screenshot showcases both the conversation and the live Guide inspector.
  await instance.api(
    "POST",
    "/chat/sessions",
    {
      session: {
        id: "shot-sharding-session",
        name: "Consistent Hashing & Virtual Nodes",
        persona: "socratic",
        pillarId: "distributed-mechanics",
        topicId: "partitioning-sharding",
        topicName: "Partitioning & Sharding",
        createdAt: new Date().toISOString(),
        messages: [
          {
            id: "shot-msg-1",
            role: "user",
            content:
              "How do virtual nodes keep consistent hashing balanced during rolling deployments or heterogeneous host sizes?",
          },
          {
            id: "shot-msg-2",
            role: "ai",
            content: [
              "Assigning `V` ring tokens (vnodes) per physical host turns an uneven cluster into many small, independent ranges:",
              "",
              "1. **Variance Reduction**: With `100–200` vnodes per node, key skew shrinks while adding or draining a server moves only $K / N$ keys on average.",
              "2. **Capacity Weighting**: A `64 GB` cache box receives $2\\times$ as many vnodes as a `32 GB` box, scaling load proportionally without changing hash routing.",
              "",
              "**Check your intuition:** What failure mode occurs if vnode count is too high vs too low during gossip metadata sync across 5,000 nodes?",
            ].join("\n"),
          },
        ],
      },
    },
    KIT_HEADER,
  );
}

async function main(): Promise<void> {
  const mockAi = await startMockAiServer();
  const instance = await ToolboxInstance.start();
  const browser = await chromium.launch();

  try {
    await configureInstanceMockAi(instance, mockAi);
    await seedSystemDesignData(instance);

    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
      reducedMotion: "reduce",
      timezoneId: "UTC",
      locale: "en-US",
    });
    const page = await context.newPage();

    // Forking system-design hydrates its curated System Design Foundations deck.
    // If empty for any reason, fall back to loading it via the Study UI button.
    let decks = await instance.api<DeckSummary[]>(
      "GET",
      "/decks",
      undefined,
      KIT_HEADER,
    );
    if (decks.length === 0) {
      await page.goto(`${instance.baseURL}/k/system-design/study`);
      await page.locator("#load-starter-deck-btn").click();
      await page
        .getByText("System Design Foundations", { exact: false })
        .first()
        .waitFor();
      decks = await instance.api<DeckSummary[]>(
        "GET",
        "/decks",
        undefined,
        KIT_HEADER,
      );
    }
    const foundationsDeck =
      decks.find((d) => d.name.includes("System Design Foundations")) ?? decks[0];
    if (!foundationsDeck) {
      throw new Error("Starter deck was not created");
    }

    const cards = await instance.api<CardItem[]>(
      "GET",
      `/decks/${foundationsDeck.id}/cards`,
      undefined,
      KIT_HEADER,
    );
    const keepDueCard =
      cards.find((c) => c.node_id === "consistent-hashing") ?? cards[0];
    const reviewCandidates = cards.filter((c) => c.id !== keepDueCard.id);
    for (const [idx, card] of reviewCandidates.slice(0, 7).entries()) {
      const quality = idx === 6 ? 1 : idx < 4 ? 5 : 4;
      await instance.api(
        "POST",
        `/decks/${foundationsDeck.id}/cards/${card.id}/review`,
        { quality, confidence: "medium" },
        KIT_HEADER,
      );
    }

    // 1. Chat (hero screenshot in README.md)
    await page.goto(`${instance.baseURL}/k/system-design/chat`);
    await page
      .getByText("Assigning", { exact: false })
      .waitFor({ timeout: 15_000 });
    await page.waitForTimeout(300);
    await capture(page, "screenshot-chat.png");

    // 2. Knowledge Graph (with FSRS-6 retrievability states across DAG nodes)
    await page.goto(`${instance.baseURL}/k/system-design/graph`);
    await page.locator(".react-flow__node").first().waitFor({ timeout: 15_000 });
    await page.waitForTimeout(700);
    const fitViewGraph = page.locator(".react-flow__controls-fitview");
    if (await fitViewGraph.isVisible()) {
      await fitViewGraph.click();
      await page.waitForTimeout(350);
    }
    const graphNode = page.locator(".react-flow__node", {
      hasText: "Consistent Hashing",
    });
    if ((await graphNode.count()) > 0) {
      await graphNode.first().click();
      await page.waitForTimeout(300);
    }
    await capture(page, "screenshot-graph.png");

    // 3. Architecture Canvas (URL Shortener template loaded + saved)
    await page.goto(`${instance.baseURL}/k/system-design/builder`);
    await page.locator("#template-btn").click();
    await page
      .locator("#template-gallery .template-card", { hasText: "URL Shortener" })
      .click();
    await page.locator(".react-flow__node").first().waitFor({ timeout: 15_000 });
    await page.locator("#save-board-btn").click();
    await page.waitForTimeout(450);
    const fitViewBuilder = page.locator(".react-flow__controls-fitview");
    if (await fitViewBuilder.isVisible()) {
      await fitViewBuilder.click();
      await page.waitForTimeout(350);
    }
    await capture(page, "screenshot-builder.png");

    // 4. Knowledge Guide (dogeared page + 3-ink highlights + markdown table/math)
    await page.goto(
      `${instance.baseURL}/k/system-design/guide/distributed-mechanics/partitioning-sharding`,
    );
    await page
      .getByText("Why Naive Modulo Partitioning Breaks", { exact: false })
      .waitFor({ timeout: 15_000 });
    await page.locator(".hl-mark").first().waitFor({ timeout: 10_000 });
    await page.waitForTimeout(300);
    await capture(page, "screenshot-guide.png");

    // 5. FSRS-6 Flashcards (Anki reviewMode with revealed answer, KaTeX, and interval buttons)
    await page.goto(`${instance.baseURL}/k/system-design/interleaved`);
    await page.getByRole("button", { name: /Reveal Answer/i }).waitFor({ timeout: 15_000 });
    await page.getByRole("button", { name: /Reveal Answer/i }).click();
    await page.getByRole("button", { name: /Good/i }).waitFor({ timeout: 10_000 });
    await page.waitForTimeout(300);
    await capture(page, "screenshot-flashcards.png");

    // 6. BotE Calculator (Social Feed preset showing rich traffic, cache, bandwidth & hardware)
    await page.goto(`${instance.baseURL}/k/system-design/calculator`);
    await page.locator("#calc-scenario-social-feed").click();
    await page.waitForTimeout(250);
    await capture(page, "screenshot-calculator.png");

    // 7. Feynman Evaluator (evaluated response with rubric breakdown)
    await page.goto(`${instance.baseURL}/k/system-design/feynman`);
    const nodeSelect = page.locator("#feynman-node-select");
    await nodeSelect.waitFor({ timeout: 15_000 });
    const targetOption = await nodeSelect.evaluate((el) => {
      const select = el as HTMLSelectElement;
      const opts = Array.from(select.options).filter((opt) => opt.value);
      const preferred =
        opts.find((opt) => /consensus/i.test(opt.text)) ??
        opts.find((opt) => /quorum/i.test(opt.text)) ??
        opts[0];
      return preferred?.value ?? "";
    });
    if (targetOption) {
      await nodeSelect.selectOption(targetOption);
    }
    await page
      .locator("#feynman-explanation-input")
      .fill(
        "Consensus groups elect a leader with a majority quorum of floor(N/2)+1 replicas so any new election quorum overlaps the commit quorum in at least one up-to-date voter, while monotonic term numbers immediately fence stale leaders on RPC contact.",
      );
    await page.locator("#feynman-analyze-btn").click();
    await page
      .getByText("Clear, mechanistically grounded explanation", { exact: false })
      .waitFor({ timeout: 15_000 });
    await page.waitForTimeout(250);
    await capture(page, "screenshot-feynman.png");

    await context.close();
  } finally {
    await browser.close();
    await instance.stop();
    await mockAi.stop();
  }
}

await main();
