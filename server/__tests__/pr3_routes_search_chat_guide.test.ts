// @vitest-environment node
import http from "node:http";
import type { Express } from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { __resetAppRateLimits, createApp } from "../app.ts";
import db from "../db.ts";
import { ensureDefaultSystemDesignKit } from "../kits/kitsSchema.ts";
import { __resetAuthRateLimits } from "../platform/routes/authRoutes.ts";
import { buildStudyTools } from "../routes/chat.ts";
import { upsertRagChunk } from "../search/hybridSearch.ts";
import { makeKitSkeleton, setupTwoTenants, type TwoTenantsContext } from "./testHelpers.ts";

describe("PR 3 Server Routes: Search metadata/chunks, Guide topicId highlights, Chat resilience & FSRS-6", () => {
  let app: Express;
  let tenants: TwoTenantsContext;

  beforeAll(async () => {
    __resetAuthRateLimits();
    __resetAppRateLimits();
    app = createApp();
    tenants = await setupTwoTenants(app, "pr3srv");
  });

  afterAll(() => {
    __resetAppRateLimits();
  });

  it("1. returns cross-Kit slug/id, deck_name, and sourceId on search chunks and flashcards", async () => {
    const { aliceAgent, aliceId, aliceScope } = tenants;
    ensureDefaultSystemDesignKit(db, aliceScope);

    const rustSkeleton = makeKitSkeleton();
    rustSkeleton.identity.slug = "rust-pr3";
    rustSkeleton.identity.name = "Rust PR3 Kit";
    const rustKitId = "kit-rust-pr3";

    db.prepare(
      `INSERT INTO kits (id, ownerId, slug, name, description, icon, color, status, skeleton_json)
       VALUES (?, ?, ?, ?, ?, '🦀', '#c2410c', 'ready', ?)`,
    ).run(
      rustKitId,
      aliceId,
      "rust-pr3",
      "Rust PR3 Kit",
      "Ownership and borrow rules",
      JSON.stringify(rustSkeleton),
    );

    const deckRes = await aliceAgent
      .post("/api/decks")
      .set("X-Toolbox-Kit", "rust-pr3")
      .send({ name: "Rust Ownership Deck", description: "NLL and borrows" })
      .expect(201);
    const deckId = deckRes.body.id as string;

    const cardRes = await aliceAgent
      .post(`/api/decks/${deckId}/cards`)
      .set("X-Toolbox-Kit", "rust-pr3")
      .send({
        front: "Why does NLL accept disjoint borrows cleanly?",
        back: "Non-lexical lifetimes track last-use instead of lexical scope.",
      })
      .expect(201);
    const cardId = cardRes.body.id as string;

    db.prepare(
      `UPDATE flashcards
       SET stability = 4.5, difficulty = 3.2, lapses = 1, interval = 7
       WHERE ownerId = ? AND id = ?`,
    ).run(aliceId, cardId);

    db.prepare(
      `INSERT INTO kit_sources (id, ownerId, kit_id, kind, title)
       VALUES ('src-rust-pdf', ?, ?, 'note', 'Rustonomicon Notes')`,
    ).run(aliceId, rustKitId);
    db.prepare(
      `INSERT INTO kit_source_chunks (id, ownerId, kit_id, source_id, chunk_index, text)
       VALUES ('sc-rust-1', ?, ?, 'src-rust-pdf', 0, 'Covariance preserves subtyping over immutable references.')`,
    ).run(aliceId, rustKitId);

    await upsertRagChunk(db, aliceScope, {
      kitId: rustKitId,
      kind: "source_chunk",
      sourceRefId: "sc-rust-1",
      title: "Rustonomicon Variance Notes",
      content: "Covariance preserves subtyping over immutable references.",
    });

    await upsertRagChunk(db, aliceScope, {
      kitId: rustKitId,
      kind: "episodic",
      sourceRefId: "ep-rust-1",
      title: "Learner struggled with variance",
      content: "Learner confused covariance and invariance on mutable references.",
    });

    // Global flashcard search resolves kit_id, kit_slug, and deck_name
    const cardSearch = await aliceAgent
      .get("/api/search")
      .query({ q: "disjoint borrows" })
      .expect(200);
    expect(cardSearch.body.flashcards.length).toBeGreaterThanOrEqual(1);
    expect(cardSearch.body.flashcards[0]).toMatchObject({
      id: cardId,
      deck_id: deckId,
      deck_name: "Rust Ownership Deck",
      kit_id: rustKitId,
      kit_slug: "rust-pr3",
    });

    // Global source_chunk search returns chunks[] with kitId, kitSlug, kitName, and sourceId
    const chunkSearch = await aliceAgent
      .get("/api/search")
      .query({ q: "Covariance subtyping" })
      .expect(200);
    expect(Array.isArray(chunkSearch.body.chunks)).toBe(true);
    const sourceChunkHit = (
      chunkSearch.body.chunks as Array<Record<string, unknown>>
    ).find((c) => c.kind === "source_chunk" && c.sourceRefId === "sc-rust-1");
    expect(sourceChunkHit).toMatchObject({
      kind: "source_chunk",
      kitId: rustKitId,
      kitSlug: "rust-pr3",
      kitName: "Rust PR3 Kit",
      sourceId: "src-rust-pdf",
    });

    // Global episodic search returns chunk hit linked to rust-pr3
    const episodicSearch = await aliceAgent
      .get("/api/search")
      .query({ q: "invariance mutable references" })
      .expect(200);
    const episodicHit = (
      episodicSearch.body.chunks as Array<Record<string, unknown>>
    ).find((c) => c.kind === "episodic");
    expect(episodicHit).toMatchObject({
      kind: "episodic",
      kitId: rustKitId,
      kitSlug: "rust-pr3",
    });
  });

  it("2. filters GET /highlights by topicId alone and updates note & color via PATCH", async () => {
    const { aliceAgent } = tenants;

    const hl1 = await aliceAgent
      .post("/api/guide-content/highlights")
      .set("X-Toolbox-Kit", "system-design")
      .send({
        pillarId: "compute",
        topicId: "traffic-gateways",
        sectionId: "description",
        quote: "L7 proxies inspect HTTP headers",
        color: "amber",
        note: "Initial note",
      })
      .expect(201);

    await aliceAgent
      .post("/api/guide-content/highlights")
      .set("X-Toolbox-Kit", "system-design")
      .send({
        pillarId: "storage",
        topicId: "caches-kv-stores",
        sectionId: "description",
        quote: "Write-through caches keep backing store fresh",
        color: "coral",
        note: "Other topic",
      })
      .expect(201);

    // Query with topicId only (omitting pillarId)
    const filtered = await aliceAgent
      .get("/api/guide-content/highlights")
      .set("X-Toolbox-Kit", "system-design")
      .query({ topicId: "traffic-gateways" })
      .expect(200);
    const filteredList = filtered.body as Array<{ id: string; topicId: string }>;
    expect(filteredList.length).toBeGreaterThanOrEqual(1);
    expect(filteredList.every((h) => h.topicId === "traffic-gateways")).toBe(true);

    // Update note & color via PATCH
    const patchRes = await aliceAgent
      .patch(`/api/guide-content/highlights/${hl1.body.id as string}`)
      .set("X-Toolbox-Kit", "system-design")
      .send({ color: "sage", note: "Updated L7 note" })
      .expect(200);
    expect(patchRes.body).toMatchObject({
      id: hl1.body.id,
      color: "sage",
      note: "Updated L7 note",
    });
  });

  it("3. exposes FSRS-6 fields in search_flashcards, rejects invalid /commit/save slots, handles corrupt session JSON & persona, and invalidates chat starters on metadata edits", async () => {
    const { aliceAgent, aliceId, aliceScope } = tenants;
    const { getOwnedKit } = await import("../kits/kitService.ts");
    const rustKit = getOwnedKit(db, aliceScope, "rust-pr3");

    // 3a. FSRS-6 fields returned by search_flashcards tool
    const tools = buildStudyTools(aliceScope, rustKit);
    const execCards = tools.search_flashcards.execute as unknown as (
      input: { query: string },
      options: { toolCallId: string; messages: never[] },
    ) => Promise<Array<Record<string, unknown>>>;
    const cardHits = await execCards(
      { query: "disjoint borrows" },
      { toolCallId: "tc-fsrs", messages: [] },
    );
    expect(cardHits.length).toBeGreaterThanOrEqual(1);
    expect(cardHits[0]).toMatchObject({
      stability: 4.5,
      difficulty: 3.2,
      lapses: 1,
      interval: 7,
    });

    // 3b. /commit/save validates (pillarId, topicId, sectionId) against skeleton slots
    await aliceAgent
      .post("/api/chat/commit/save")
      .set("X-Toolbox-Kit", "rust-pr3")
      .send({
        pillarId: "bogus-pillar",
        topicId: "bogus-topic",
        updates: [{ sectionId: "bogus-section", content: "Should be rejected" }],
      })
      .expect(400);

    await aliceAgent
      .post("/api/chat/commit/save")
      .set("X-Toolbox-Kit", "rust-pr3")
      .send({
        pillarId: "basics",
        topicId: "borrowing",
        updates: [{ sectionId: "mechanics", content: "Valid borrow checker note" }],
      })
      .expect(200);

    // 3c. /sessions preserves persona & recovers gracefully from corrupt messages JSON
    await aliceAgent
      .post("/api/chat/sessions")
      .set("X-Toolbox-Kit", "rust-pr3")
      .send({
        session: {
          id: "sess-persona-corrupt",
          name: "Socratic Session",
          persona: "socratic",
          messages: [{ role: "user", content: "Hello" }],
        },
      })
      .expect(200);

    const cleanSessions = await aliceAgent
      .get("/api/chat/sessions")
      .set("X-Toolbox-Kit", "rust-pr3")
      .expect(200);
    expect(cleanSessions.body["sess-persona-corrupt"]?.persona).toBe("socratic");

    db.prepare(
      "UPDATE chat_sessions SET messages = '{corrupt-json' WHERE ownerId = ? AND kit_id = ? AND id = ?",
    ).run(aliceId, rustKit.id, "sess-persona-corrupt");

    const recoveredSessions = await aliceAgent
      .get("/api/chat/sessions")
      .set("X-Toolbox-Kit", "rust-pr3")
      .expect(200);
    expect(recoveredSessions.body["sess-persona-corrupt"]?.messages).toEqual([]);

    // 3d. /chat/starters invalidates cached starters when Kit topic metadata changes
    let llmHits = 0;
    const mockServer = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        llmHits += 1;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            id: `cmpl-starters-${llmHits}`,
            object: "chat.completion",
            created: 1,
            model: "gpt-mock",
            choices: [
              {
                index: 0,
                message: {
                  role: "assistant",
                  content: JSON.stringify({
                    elements: [
                      `Starter one v${llmHits}`,
                      `Starter two v${llmHits}`,
                      `Starter three v${llmHits}`,
                    ],
                  }),
                },
                finish_reason: "stop",
              },
            ],
            usage: { prompt_tokens: 10, completion_tokens: 12, total_tokens: 22 },
          }),
        );
      });
    });

    await new Promise<void>((resolve) => mockServer.listen(0, "127.0.0.1", resolve));
    const addr = mockServer.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;
    const epId = "ep-pr3-starters";
    db.prepare(
      `INSERT OR REPLACE INTO custom_endpoints (id, name, base_url, api_key)
       VALUES (?, 'PR3 Mock OpenAI', ?, 'sk-mock')`,
    ).run(epId, `http://127.0.0.1:${port}/v1`);

    try {
      const model = `custom:${epId}:gpt-mock`;
      const first = await aliceAgent
        .get("/api/chat/starters")
        .set("X-Toolbox-Kit", "rust-pr3")
        .query({ pillarId: "basics", topicId: "borrowing", model })
        .expect(200);
      expect(llmHits).toBe(1);
      expect(first.body.suggestions).toEqual(
        expect.arrayContaining([
          "Starter one v1",
          "Starter two v1",
          "Starter three v1",
        ]),
      );

      // Repeat with unchanged metadata -> cache hit
      const cached = await aliceAgent
        .get("/api/chat/starters")
        .set("X-Toolbox-Kit", "rust-pr3")
        .query({ pillarId: "basics", topicId: "borrowing", model })
        .expect(200);
      expect(llmHits).toBe(1);
      expect(cached.body.suggestions).toHaveLength(3);

      // Update Kit topic name in skeleton_json -> contentHash misses and regenerates
      const updatedSkeleton = makeKitSkeleton();
      updatedSkeleton.identity.slug = "rust-pr3";
      updatedSkeleton.identity.name = "Rust PR3 Kit";
      updatedSkeleton.pillars[0].topics[0].name = "Borrow Checker & Lifetimes v2";
      db.prepare("UPDATE kits SET skeleton_json = ? WHERE ownerId = ? AND id = ?").run(
        JSON.stringify(updatedSkeleton),
        aliceId,
        rustKit.id,
      );

      const refreshed = await aliceAgent
        .get("/api/chat/starters")
        .set("X-Toolbox-Kit", "rust-pr3")
        .query({ pillarId: "basics", topicId: "borrowing", model })
        .expect(200);
      expect(llmHits).toBe(2);
      expect(refreshed.body.suggestions).toEqual(
        expect.arrayContaining([
          "Starter one v2",
          "Starter two v2",
          "Starter three v2",
        ]),
      );
    } finally {
      db.prepare("DELETE FROM custom_endpoints WHERE id = ?").run(epId);
      await new Promise<void>((resolve) => mockServer.close(() => resolve()));
    }
  });
});
