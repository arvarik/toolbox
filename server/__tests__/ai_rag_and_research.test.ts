// @vitest-environment node
import http from "node:http";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import type { Express } from "express";
import type { Scope } from "../platform/tenancy/scope.ts";
import { setupTwoTenants, withEnv } from "./testHelpers.ts";

const { default: db } = await import("../db.ts");
const { createApp, __resetAppRateLimits } = await import("../app.ts");
const { __resetAuthRateLimits } = await import("../platform/routes/authRoutes.ts");
const { __resetHostGuard } = await import("../platform/net/hostGuard.ts");
const { readBodyCapped, readBytesCapped } = await import("../platform/net/originAndFetch.ts");
const { AppError } = await import("../platform/net/errors.ts");
const {
  resolveModel,
  runStructured,
  runText,
  __getStructuredModeFor,
  __resetStructuredModeCache,
} = await import("../ai/engine.ts");
const { updateAdminAiSettings, resolveModelDescriptor } = await import(
  "../platform/ai/aiSettingsService.ts"
);
const {
  deleteRagChunksBySource,
  ensureEmbeddingStore,
  hybridSearch,
  reindexMissingEmbeddings,
  upsertRagChunk,
} = await import("../search/hybridSearch.ts");
const { buildStudyTools } = await import("../routes/chat.ts");
const { runWebResearch } = await import("../platform/research/webResearch.ts");
const { isGroundingRedirectUrl, resolveRedirects } = await import(
  "../platform/research/citations.ts"
);
const { ensureDefaultSystemDesignKit } = await import("../kits/kitsSchema.ts");

function listenLocal(
  handler: http.RequestListener,
): Promise<{ server: http.Server; baseUrl: string; close: () => Promise<void> }> {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address() as { port: number };
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise<void>((done) => server.close(() => done())),
      });
    });
  });
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(payload));
}

describe("AI Capability Router, Per-User BYOK, Hybrid RAG (FTS5 + sqlite-vec), Structured Ladder & SSRF Research", () => {
  let app: Express;
  let aliceAgent: ReturnType<typeof request.agent>;
  let bobAgent: ReturnType<typeof request.agent>;
  let aliceId = "";
  let bobId = "";
  let aliceScope: Scope;
  let bobScope: Scope;
  let aliceKit1Id = "";
  let aliceKit2Id = "";
  let bobKitId = "";

  beforeAll(async () => {
    __resetAuthRateLimits();
    __resetHostGuard();
    __resetStructuredModeCache();
    app = createApp();

    const tenants = await setupTwoTenants(app, "rag");
    aliceAgent = tenants.aliceAgent;
    bobAgent = tenants.bobAgent;
    aliceId = tenants.aliceId;
    bobId = tenants.bobId;
    aliceScope = tenants.aliceScope;
    bobScope = tenants.bobScope;

    const aliceDefaultKit = ensureDefaultSystemDesignKit(db, aliceScope);
    aliceKit1Id = aliceDefaultKit.id;

    aliceKit2Id = "kit-alice-ml";
    db.prepare(
      `INSERT INTO kits (id, ownerId, slug, name, description, status, skeleton_json)
       VALUES (?, ?, 'ml-systems', 'ML Systems', 'Alice ML Kit', 'ready', ?)`,
    ).run(aliceKit2Id, aliceId, JSON.stringify(aliceDefaultKit.skeleton));

    bobKitId = ensureDefaultSystemDesignKit(db, bobScope).id;
  });

  afterAll(() => {
    __resetHostGuard();
  });

  it("1. indexes multi-kind chunks into sqlite-vec + FTS5, fuses RRF results, filters by kit_id/kind, and enforces zero cross-tenant leakage", async () => {
    await upsertRagChunk(db, aliceScope, {
      kitId: aliceKit1Id,
      kind: "guide",
      sourceRefId: "storage:consistent-hashing:internals",
      title: "Consistent Hashing Virtual Nodes",
      content:
        "Consistent hashing places storage nodes and virtual tokens on a hash ring to minimize key remapping when servers join or leave.",
    });
    await upsertRagChunk(db, aliceScope, {
      kitId: aliceKit1Id,
      kind: "flashcard",
      sourceRefId: "card-raft-term",
      nodeId: "consensus",
      title: "What prevents split-brain elections in Raft?",
      content: "Monotonically increasing election terms combined with strict majority quorum votes.",
    });
    await upsertRagChunk(db, aliceScope, {
      kitId: aliceKit2Id,
      kind: "source_chunk",
      sourceRefId: "src-flash-attention",
      title: "FlashAttention Tiling Paper",
      content: "IO-aware SRAM tiling avoids materializing the quadratic attention matrix in HBM.",
    });
    await upsertRagChunk(db, bobScope, {
      kitId: bobKitId,
      kind: "guide",
      sourceRefId: "bob-secret-ref",
      title: "Consistent Hashing Virtual Nodes — BOB CONFIDENTIAL",
      content:
        "Consistent hashing places storage nodes and virtual tokens on a hash ring. BOB_TOP_SECRET_MARKER_999",
    });

    const aliceHits = await hybridSearch(db, aliceScope, "consistent hashing ring", { limit: 10 });
    expect(aliceHits.length).toBeGreaterThanOrEqual(1);
    expect(aliceHits[0].sourceRefId).toBe("storage:consistent-hashing:internals");
    expect(aliceHits[0].channels).toEqual(expect.arrayContaining(["fts", "vec"]));
    expect(
      aliceHits.some(
        (h) => h.content.includes("BOB_TOP_SECRET_MARKER_999") || h.sourceRefId === "bob-secret-ref",
      ),
    ).toBe(false);

    const kit2Only = await hybridSearch(db, aliceScope, "SRAM tiling attention matrix", {
      kitId: aliceKit2Id,
      limit: 10,
    });
    expect(kit2Only).toHaveLength(1);
    expect(kit2Only[0]).toMatchObject({ kitId: aliceKit2Id, kind: "source_chunk" });

    const flashcardsOnly = await hybridSearch(db, aliceScope, "quorum split brain raft", {
      kitId: aliceKit1Id,
      kinds: ["flashcard"],
      limit: 10,
    });
    expect(flashcardsOnly).toHaveLength(1);
    expect(flashcardsOnly[0]).toMatchObject({ kind: "flashcard", sourceRefId: "card-raft-term" });

    const bobHttpSearch = await bobAgent
      .get("/api/search")
      .query({ q: "consistent hashing" })
      .expect(200);
    expect(bobHttpSearch.body.chunks).toHaveLength(1);
    expect(bobHttpSearch.body.chunks[0].sourceRefId).toBe("bob-secret-ref");
  });

  it("2. rebuilds rag_chunks_vec cleanly on dimension change (384 -> 768) while FTS5 BM25 serves uninterrupted", async () => {
    const getVecDdl = () =>
      (
        db
          .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'rag_chunks_vec'")
          .get() as { sql: string }
      ).sql;

    expect(getVecDdl()).toContain("FLOAT[384]");

    updateAdminAiSettings({
      embeddings: {
        provider: "local",
        modelId: "Xenova/all-MiniLM-L6-v2",
        dimension: 768,
        endpointId: null,
      },
    });
    expect(ensureEmbeddingStore(db, 768)).toMatchObject({ recreated: true, dimension: 768 });
    expect(getVecDdl()).toContain("FLOAT[768]");

    const nonNullCount = (
      db
        .prepare("SELECT COUNT(*) AS c FROM rag_chunks WHERE ownerId = ? AND embedding_gen IS NOT NULL")
        .get(aliceId) as { c: number }
    ).c;
    expect(nonNullCount).toBe(0);

    const bm25Hits = await hybridSearch(db, aliceScope, "consistent hashing virtual", {
      kitId: aliceKit1Id,
    });
    expect(bm25Hits.length).toBeGreaterThanOrEqual(1);
    expect(bm25Hits[0]).toMatchObject({
      sourceRefId: "storage:consistent-hashing:internals",
      channels: ["fts"],
    });

    expect(await reindexMissingEmbeddings(db)).toBeGreaterThanOrEqual(4);
    const fusedHits = await hybridSearch(db, aliceScope, "consistent hashing virtual", {
      kitId: aliceKit1Id,
    });
    expect(fusedHits[0].channels).toEqual(expect.arrayContaining(["fts", "vec"]));

    updateAdminAiSettings({
      embeddings: {
        provider: "local",
        modelId: "Xenova/all-MiniLM-L6-v2",
        dimension: 384,
        endpointId: null,
      },
    });
    ensureEmbeddingStore(db, 384);
    await reindexMissingEmbeddings(db);
  });

  it("3. seals per-user BYOK keys & endpoints, routes capabilities per user, and locks embeddings to Admin", async () => {
    await aliceAgent
      .put("/api/admin/ai-settings")
      .send({
        providerKeys: { gemini: "AIza-instance-default-key-1234" },
        capabilities: {
          quick: { mode: "auto", modelId: null },
          deep: { mode: "pinned", modelId: "gemini-3.1-pro" },
        },
      })
      .expect(200);

    const bobMockServer = await listenLocal((req, res) => {
      if (req.url === "/v1/models") {
        sendJson(res, 200, { data: [{ id: "qwen3-coder-30b", created: 1_760_000_000 }] });
        return;
      }
      res.writeHead(404).end();
    });

    try {
      const bobUpdate = await bobAgent
        .put("/api/ai-settings")
        .send({
          providerKeys: {
            claude: "sk-ant-bob-personal-secret-9876",
            openai: "sk-proj-bob-personal-openai-5555",
          },
          capabilities: {
            quick: { mode: "pinned", modelId: "claude-haiku-4-5" },
            deep: { mode: "pinned", modelId: "gpt-5.6-sol" },
          },
          webSearchEngine: "combined",
        })
        .expect(200);

      expect(bobUpdate.body.providerKeysConfigured.claude).toBe(true);
      expect(bobUpdate.body.resolvedCapabilities.quick).toMatchObject({
        resolvedModelId: "claude-haiku-4-5",
        source: "user_override",
      });

      const bobEpId = await withEnv({ ALLOW_PRIVATE_BYOK_ENDPOINTS: "true" }, async () => {
        const res = await bobAgent
          .post("/api/ai-settings/endpoints")
          .send({
            name: "Bob Homelab vLLM",
            baseUrl: `${bobMockServer.baseUrl}/v1`,
            apiKey: "bob-vllm-token-secret",
          })
          .expect(201);
        return res.body.id as string;
      });
      expect(bobEpId.startsWith("u_")).toBe(true);

      const rawRow = db
        .prepare("SELECT provider_keys_sealed, custom_endpoints_json FROM user_ai_settings WHERE ownerId = ?")
        .get(bobId) as { provider_keys_sealed: string; custom_endpoints_json: string };
      expect(rawRow.provider_keys_sealed).not.toContain("sk-ant-bob-personal-secret-9876");
      expect(rawRow.custom_endpoints_json).not.toContain("bob-vllm-token-secret");
      expect(
        (JSON.parse(rawRow.provider_keys_sealed) as Record<string, string>).claude.startsWith("v1:"),
      ).toBe(true);

      const bobDeep = resolveModelDescriptor(undefined, { scope: bobScope, capability: "deep" });
      expect(bobDeep).toMatchObject({
        kind: "builtin",
        modelId: "gpt-5.6-sol",
        keySource: "byok",
        apiKey: "sk-proj-bob-personal-openai-5555",
      });
      expect(resolveModelDescriptor(undefined, { scope: aliceScope, capability: "deep" })).toMatchObject(
        { modelId: "gemini-3.1-pro", keySource: "instance" },
      );

      const bobCustomModelId = `custom:${bobEpId}:qwen3-coder-30b`;
      expect(resolveModel(bobCustomModelId, { scope: bobScope }).modelId).toBe(bobCustomModelId);
      expect(() => resolveModel(bobCustomModelId, { scope: aliceScope })).toThrow(
        /Custom endpoint not found/,
      );

      await bobAgent
        .put("/api/ai-settings")
        .send({ embeddings: { provider: "openai", modelId: "text-embedding-3-large" } })
        .expect(403);
      await bobAgent
        .put("/api/ai-settings")
        .send({ capabilities: { embeddings: { mode: "pinned", modelId: "text-embedding-3-large" } } })
        .expect(403);
      await bobAgent.get("/api/admin/ai-settings").expect(403);
    } finally {
      await bobMockServer.close();
    }
  });

  it("4. executes the 3-rung OpenAI-compatible structured-output fallback ladder, detects reasoning exhaustion, and blocks sycophantic interceptor passes", async () => {
    const wireFormatsSeen: Array<string | undefined> = [];
    const maxTokensSeen: number[] = [];
    let mode:
      | "reject_schema_only"
      | "reject_both_formats"
      | "exhaust_once"
      | "exhaust_always"
      | "sycophantic_eval" = "reject_schema_only";

    const cmpl = (model: string | undefined, content: string, finish_reason: "stop" | "length") => ({
      id: "cmpl-test",
      object: "chat.completion",
      created: 1,
      model,
      choices: [{ index: 0, message: { role: "assistant", content }, finish_reason }],
      usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
    });

    const mockLlm = await listenLocal(async (req, res) => {
      if (req.url === "/v1/models") {
        sendJson(res, 200, {
          data: ["ollama-rung2", "lmstudio-rung3", "deepseek-reasoner"].map((id) => ({
            id,
            created: 1_760_000_000,
          })),
        });
        return;
      }
      if (req.url === "/v1/chat/completions" && req.method === "POST") {
        let raw = "";
        for await (const chunk of req) raw += chunk;
        const body = JSON.parse(raw) as {
          model?: string;
          max_tokens?: number;
          max_completion_tokens?: number;
          response_format?: { type?: string };
        };
        const rfType = body.response_format?.type;
        wireFormatsSeen.push(rfType);
        maxTokensSeen.push(body.max_completion_tokens ?? body.max_tokens ?? 0);

        if (mode === "reject_schema_only" && rfType === "json_schema") {
          sendJson(res, 400, { error: { message: "response_format json_schema is not supported" } });
          return;
        }
        if (mode === "reject_both_formats" && (rfType === "json_schema" || rfType === "json_object")) {
          sendJson(res, 400, {
            error: { message: "'response_format.type' must be 'json_schema' or 'text'" },
          });
          return;
        }
        if (mode === "exhaust_once") {
          mode = "reject_schema_only";
          sendJson(res, 200, cmpl(body.model, "", "length"));
          return;
        }
        if (mode === "exhaust_always") {
          sendJson(res, 200, cmpl(body.model, "", "length"));
          return;
        }

        const content =
          mode === "sycophantic_eval"
            ? JSON.stringify({
                extractedClaims: ["TCP operates at Layer 7"],
                factualOrLogicalErrors: ["TCP is a Layer 4 transport protocol, not Layer 7."],
                feedback: "Good effort, though TCP is Layer 4.",
                pass: true,
              })
            : mode === "reject_both_formats"
              ? '```json\n{"concept":"Write-Ahead Log","durability":true}\n```'
              : rfType === "json_object"
                ? '{"concept":"Consistent Hashing","durability":true}'
                : "Recovered answer after doubling reasoning budget.";
        sendJson(res, 200, cmpl(body.model, content, "stop"));
        return;
      }
      res.writeHead(404).end();
    });

    try {
      const epId = (
        await aliceAgent
          .post("/api/endpoints")
          .send({ name: "Local Test Engine", baseUrl: `${mockLlm.baseUrl}/v1` })
          .expect(201)
      ).body.id as string;

      const targetSchema = z.object({ concept: z.string(), durability: z.boolean() });

      mode = "reject_schema_only";
      wireFormatsSeen.length = 0;
      expect(
        await runStructured({
          model: `custom:${epId}:ollama-rung2`,
          prompt: "Describe consistent hashing",
          schema: targetSchema,
        }),
      ).toEqual({ concept: "Consistent Hashing", durability: true });
      expect(wireFormatsSeen).toEqual(["json_schema", "json_object"]);
      expect(__getStructuredModeFor(`instance:${epId}`, "ollama-rung2")).toBe("json_object");

      wireFormatsSeen.length = 0;
      await runStructured({ model: `custom:${epId}:ollama-rung2`, prompt: "Again", schema: targetSchema });
      expect(wireFormatsSeen).toEqual(["json_object"]);

      mode = "reject_both_formats";
      wireFormatsSeen.length = 0;
      expect(
        await runStructured({
          model: `custom:${epId}:lmstudio-rung3`,
          prompt: "Describe WAL",
          schema: targetSchema,
        }),
      ).toEqual({ concept: "Write-Ahead Log", durability: true });
      expect(wireFormatsSeen).toEqual(["json_schema", "json_object", undefined]);
      expect(__getStructuredModeFor(`instance:${epId}`, "lmstudio-rung3")).toBe("prompt");

      mode = "exhaust_once";
      maxTokensSeen.length = 0;
      expect(
        await runText({
          model: `custom:${epId}:deepseek-reasoner`,
          prompt: "Prove FLP impossibility",
          maxOutputTokens: 512,
        }),
      ).toBe("Recovered answer after doubling reasoning budget.");
      expect(maxTokensSeen).toEqual([512, 1024]);

      mode = "exhaust_always";
      await expect(
        runText({
          model: `custom:${epId}:deepseek-reasoner`,
          prompt: "Loop forever in thoughts",
          maxOutputTokens: 512,
        }),
      ).rejects.toMatchObject({ code: "AI_REASONING_EXHAUSTED" });

      __resetStructuredModeCache();
      mode = "sycophantic_eval";
      const evalRes = await aliceAgent
        .post("/api/chat/evaluate-interceptor")
        .send({
          front: "At which OSI layer does TCP operate?",
          back: "Layer 4 (Transport Layer).",
          explanation: "TCP operates at Layer 7 because HTTP uses it.",
          model: `custom:${epId}:ollama-rung2`,
        })
        .expect(200);
      expect(evalRes.body.factualOrLogicalErrors).toEqual([
        "TCP is a Layer 4 transport protocol, not Layer 7.",
      ]);
      expect(evalRes.body.pass).toBe(false);
    } finally {
      await mockLlm.close();
    }
  });

  it("5. accepts a localhost Host header, caps response bodies, and blocks SSRF on SearXNG result URLs", async () => {
    await aliceAgent.get("/api/config").set("Host", "localhost:3100").expect(200);

    const oversizedChunkedResponse = new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array(1024));
          controller.enqueue(new Uint8Array(1024));
          controller.close();
        },
      }),
    );
    await expect(readBytesCapped(oversizedChunkedResponse, { maxBytes: 1500 })).rejects.toMatchObject({
      code: "RESPONSE_TOO_LARGE",
    });
    await expect(
      readBodyCapped(new Response("x".repeat(4096), { headers: { "Content-Length": "4096" } }), {
        maxBytes: 1024,
      }),
    ).rejects.toBeInstanceOf(AppError);

    let internalSecretHit = false;
    const internalAdminServer = await listenLocal((_req, res) => {
      internalSecretHit = true;
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end("<html><body>INTERNAL_METADATA_SECRET_KEY</body></html>");
    });

    const searxServer = await listenLocal((req, res) => {
      const parsed = new URL(req.url ?? "/", "http://127.0.0.1");
      if (parsed.pathname === "/search" && parsed.searchParams.get("format") === "json") {
        sendJson(res, 200, {
          results: [
            { title: "SSRF Loopback Trap", url: `${internalAdminServer.baseUrl}/internal-secret`, content: "Loopback" },
            { title: "Cloud Metadata Trap", url: "http://169.254.169.254/latest/meta-data/iam", content: "AWS IMDS" },
            { title: "Benchmark Net Trap", url: "http://198.18.10.20/admin", content: "198.18.0.0/15" },
          ],
        });
        return;
      }
      res.writeHead(404).end();
    });

    try {
      const testSearxRes = await aliceAgent
        .post("/api/admin/ai-settings/test-searxng")
        .send({ searxngUrl: searxServer.baseUrl })
        .expect(200);
      expect(testSearxRes.body).toMatchObject({ ok: true, resultCount: 3 });

      const research = await runWebResearch({
        scope: aliceScope,
        query: "distributed consensus",
        engine: "searxng",
        searxngUrlOverride: searxServer.baseUrl,
      });
      expect(internalSecretHit).toBe(false);
      expect(research.pages).toHaveLength(0);
      expect(research.citations).toHaveLength(0);
      expect(research.blockedUrls).toHaveLength(3);
      expect(research.summary).not.toContain("INTERNAL_METADATA_SECRET_KEY");

      expect(
        isGroundingRedirectUrl("https://vertexaisearch.cloud.google.com/grounding-api-redirect/AbCdEf"),
      ).toBe(true);
      expect(isGroundingRedirectUrl("https://example.com/article")).toBe(false);
      expect((await resolveRedirects(["https://example.com/docs"])).get("https://example.com/docs")).toBe(
        "https://example.com/docs",
      );
    } finally {
      await searxServer.close();
      await internalAdminServer.close();
    }
  });

  it("6. wires hybrid study tools (search_guide, search_flashcards, search_kit_sources, web_research gating) and clean chunk deletion", async () => {
    const aliceKit = ensureDefaultSystemDesignKit(db, aliceScope);
    expect(Object.keys(buildStudyTools(aliceScope, aliceKit)).sort()).toEqual([
      "search_flashcards",
      "search_guide",
      "search_kit_sources",
    ]);

    const researchTools = buildStudyTools(aliceScope, aliceKit, { enableWebResearch: true });
    expect(Object.keys(researchTools)).toContain("web_research");

    db.prepare(
      `INSERT INTO kit_sources (id, ownerId, kit_id, kind, title)
       VALUES ('src-dynamo', ?, ?, 'note', 'Amazon Dynamo Paper Notes')`,
    ).run(aliceId, aliceKit.id);
    db.prepare(
      `INSERT INTO kit_source_chunks (id, ownerId, kit_id, source_id, chunk_index, text)
       VALUES ('sc-dynamo-1', ?, ?, 'src-dynamo', 0, 'Sloppy quorums and hinted handoff preserve write availability during network partitions.')`,
    ).run(aliceId, aliceKit.id);

    const execSourceTool = researchTools.search_kit_sources.execute as unknown as (
      input: { query: string },
      options: { toolCallId: string; messages: never[] },
    ) => Promise<Array<{ title: string }>>;
    const sourceHits = await execSourceTool(
      { query: "sloppy quorums hinted handoff" },
      { toolCallId: "tc-1", messages: [] },
    );
    expect(sourceHits[0]?.title).toBe("Amazon Dynamo Paper Notes");

    db.prepare("DELETE FROM kit_source_chunks WHERE ownerId = ? AND id = 'sc-dynamo-1'").run(aliceId);
    expect(deleteRagChunksBySource(db, aliceScope, aliceKit.id, "source_chunk", "sc-dynamo-1")).toBe(1);
    expect(
      await hybridSearch(db, aliceScope, "sloppy quorums hinted handoff", {
        kitId: aliceKit.id,
        kinds: ["source_chunk"],
      }),
    ).toHaveLength(0);
  });

  it("7. eliminates RAG ghosting on card/deck/guide/Kit CRUD, scopes /api/search by Kit slug, persists chat persona, and returns JSON 404 on unknown production /api routes", async () => {
    const countRagEverywhere = (chunkId: string) =>
      ["rag_chunks", "rag_chunks_fts", "rag_chunks_vec"].reduce(
        (sum, table) =>
          sum +
          (db.prepare(`SELECT COUNT(*) AS c FROM ${table} WHERE chunk_id = ?`).get(chunkId) as { c: number })
            .c,
        0,
      );

    const deckId = (
      await aliceAgent
        .post("/api/decks")
        .set("X-Toolbox-Kit", "ml-systems")
        .send({ name: "RAG Lifecycle Deck" })
        .expect(201)
    ).body.id as string;

    const cardId = (
      await aliceAgent
        .post(`/api/decks/${deckId}/cards`)
        .set("X-Toolbox-Kit", "ml-systems")
        .send({
          front: "ZeRO Stage 3 Optimizer Partitioning",
          back: "Shards parameters, gradients, and optimizer states across data-parallel ranks.",
        })
        .expect(201)
    ).body.id as string;
    const cardChunkId = `${aliceId}:${aliceKit2Id}:flashcard:${cardId}`;
    expect(countRagEverywhere(cardChunkId)).toBe(3);

    const scopedHit = await aliceAgent
      .get("/api/search")
      .query({ q: "ZeRO Stage 3 Optimizer", kitId: "ml-systems" })
      .expect(200);
    expect(scopedHit.body.flashcards.some((c: { id: string }) => c.id === cardId)).toBe(true);
    expect(scopedHit.body.chunks.some((c: { sourceRefId: string }) => c.sourceRefId === cardId)).toBe(
      true,
    );

    const otherKitMiss = await aliceAgent
      .get("/api/search")
      .query({ q: "ZeRO Stage 3 Optimizer", kitId: "system-design" })
      .expect(200);
    expect(otherKitMiss.body.flashcards).toHaveLength(0);
    expect(otherKitMiss.body.chunks.some((c: { sourceRefId: string }) => c.sourceRefId === cardId)).toBe(
      false,
    );

    await aliceAgent
      .put(`/api/decks/${deckId}/cards/${cardId}`)
      .send({
        front: "Ring AllReduce Bandwidth Optimal",
        back: "Communicates 2(N-1)/N tensor volume independent of worker count.",
      })
      .expect(200);
    expect(
      (
        await hybridSearch(db, aliceScope, "ZeRO Stage Partitioning", {
          kitId: aliceKit2Id,
          skipVec: true,
        })
      ).some((h) => h.sourceRefId === cardId),
    ).toBe(false);
    const updatedHits = await hybridSearch(db, aliceScope, "Ring AllReduce Bandwidth", {
      kitId: aliceKit2Id,
    });
    expect(updatedHits[0]).toMatchObject({
      sourceRefId: cardId,
      title: "Ring AllReduce Bandwidth Optimal",
    });

    await aliceAgent.delete(`/api/decks/${deckId}/cards/${cardId}`).expect(204);
    expect(countRagEverywhere(cardChunkId)).toBe(0);

    const card2Id = (
      await aliceAgent
        .post(`/api/decks/${deckId}/cards`)
        .set("X-Toolbox-Kit", "ml-systems")
        .send({ front: "Pipeline Bubble Fraction", back: "(p - 1) / m" })
        .expect(201)
    ).body.id as string;
    const card2ChunkId = `${aliceId}:${aliceKit2Id}:flashcard:${card2Id}`;
    expect(countRagEverywhere(card2ChunkId)).toBe(3);

    await aliceAgent.delete(`/api/decks/${deckId}`).expect(204);
    expect(countRagEverywhere(card2ChunkId)).toBe(0);

    const skelRow = db
      .prepare("SELECT skeleton_json FROM kits WHERE ownerId = ? LIMIT 1")
      .get(aliceId) as { skeleton_json: string };
    const firstPillar = (
      JSON.parse(skelRow.skeleton_json) as {
        pillars: Array<{ id: string; topics: Array<{ id: string }>; sections: Array<{ id: string }> }>;
      }
    ).pillars[0];
    const slotPath = `/api/guide-content/${firstPillar.id}/${firstPillar.topics[0].id}/${firstPillar.sections[0].id}`;
    const guideChunkId = `${aliceId}:${aliceKit2Id}:guide:${firstPillar.id}:${firstPillar.topics[0].id}:${firstPillar.sections[0].id}`;

    await aliceAgent
      .put(slotPath)
      .set("X-Toolbox-Kit", "ml-systems")
      .send({ content: "Speculative decoding draft verification acceptance rate." })
      .expect(200);
    expect(countRagEverywhere(guideChunkId)).toBe(3);

    await aliceAgent.put(slotPath).set("X-Toolbox-Kit", "ml-systems").send({ content: "" }).expect(200);
    expect(countRagEverywhere(guideChunkId)).toBe(0);

    await upsertRagChunk(db, aliceScope, {
      kitId: aliceKit2Id,
      kind: "guide",
      sourceRefId: "temp-ml-note",
      title: "Temporary ML Note",
      content: "Ephemeral tensor parallelism note.",
    });
    await aliceAgent.delete(`/api/kits/${aliceKit2Id}`).expect(200);
    expect(
      (
        db
          .prepare("SELECT COUNT(*) AS c FROM rag_chunks_vec WHERE ownerId = ? AND kit_id = ?")
          .get(aliceId, aliceKit2Id) as { c: number }
      ).c,
    ).toBe(0);

    await aliceAgent
      .post("/api/chat/sessions")
      .send({
        session: {
          id: "persona-session-1",
          name: "Strict Review",
          persona: "gordon",
          messages: [{ role: "user", content: "Critique my shard key." }],
        },
      })
      .expect(200);
    expect((await aliceAgent.get("/api/chat/sessions").expect(200)).body["persona-session-1"]?.persona).toBe(
      "gordon",
    );

    await withEnv({ NODE_ENV: "production" }, async () => {
      const prodApp = createApp();
      for (const m of ["get", "post"] as const) {
        const miss = await request(prodApp)[m]("/api/nonexistent-endpoint").expect(404);
        expect(miss.headers["content-type"]).toMatch(/json/);
        expect(miss.body.error?.code).toBe("ROUTE_NOT_FOUND");
      }
      expect([200, 404]).toContain((await request(prodApp).get("/api-typo")).status);
    });

    const { isBackgroundJobsDisabled } = await import("../appConfig.ts");
    const { shouldUseMockEmbedder } = await import("../platform/workers/cpuHost.ts");
    await withEnv({ NODE_ENV: "production", DISABLE_BACKGROUND_JOBS: "true" }, () => {
      expect(isBackgroundJobsDisabled()).toBe(true);
      expect(shouldUseMockEmbedder()).toBe(true);
    });
  });

  it("8. meters every billable AI route through one per-user cost budget without starving other users", async () => {
    __resetAppRateLimits();
    for (let i = 0; i < 30; i++) await bobAgent.post("/api/chat").send({}).expect(400);
    const billable: Array<["get" | "post", string]> = [
      ["post", "/api/chat"],
      ["post", "/api/chat/stream"],
      ["post", "/api/chat/generate-flashcards"],
      ["post", "/api/chat/generate-reverse-cards"],
      ["post", "/api/chat/summarize"],
      ["post", "/api/chat/evaluate-interceptor"],
      ["post", "/api/chat/concept-map"],
      ["post", "/api/chat/commit"],
      ["post", "/api/feynman/evaluate"],
      ["post", "/api/compiler/calibrate"],
      ["post", "/api/compiler/compile"],
      ["post", "/api/compiler/refine"],
      ["post", "/api/compiler/commit"],
      ["post", `/api/compiler/kits/${bobKitId}/expand`],
      ["post", "/api/drills/generate"],
      ["post", "/api/drills/challenge/node-1"],
      ["post", "/api/drills/drill-1/submit"],
      ["post", "/api/boards/board-1/critique"],
      ["post", "/api/calculator/audit"],
    ];
    for (const [method, route] of billable) {
      const res = await bobAgent[method](route).send({});
      expect(res.status, `${method.toUpperCase()} ${route}`).toBe(429);
      expect(res.body.error?.code).toBe("RATE_LIMITED");
    }
    await bobAgent.post("/api/chat/commit/save").send({}).expect((res) => expect(res.status).not.toBe(429));
    await bobAgent.get("/api/chat/starters?pillarId=p&topicId=t").expect((res) => expect(res.status).not.toBe(429));
    await aliceAgent.post("/api/chat").send({}).expect(400);
    __resetAppRateLimits();
  });

  it("9. seals and masks the instance endpoint key, streams tutor replies as SSE frames, and aborts the billable upstream generation when the learner disconnects", async () => {
    const systemPrompts: string[] = [];
    const upstreamAuth: Array<string | undefined> = [];
    let upstreamClosed!: () => void;
    const closed = new Promise<void>((resolve) => (upstreamClosed = resolve));
    const llm = await listenLocal(async (req, res) => {
      if (req.url === "/v1/models") return sendJson(res, 200, { data: [{ id: "slow-tutor", created: 1_760_000_000 }] });
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw) as { model: string; messages: Array<{ role: string; content: string }> };
      upstreamAuth.push(req.headers.authorization);
      systemPrompts.push(body.messages.find((m) => m.role === "system")?.content ?? "");
      const frame = (delta: object, finish: string | null = null) =>
        `data: ${JSON.stringify({ id: "c1", object: "chat.completion.chunk", created: 1, model: body.model, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write(frame({ role: "assistant", content: "Quorums overlap. " }));
      if (body.messages.at(-1)?.content === "finish the answer") {
        res.write(frame({ content: "So reads see the latest write." }));
        res.end(`${frame({}, "stop")}data: [DONE]\n\n`);
        return;
      }
      res.on("close", () => upstreamClosed());
    });
    const server = app.listen(0, "127.0.0.1");
    try {
      const apiKey = "sk-instance-tutor-secret-4242";
      const created = (await aliceAgent.post("/api/endpoints").send({ name: "Slow Tutor", baseUrl: `${llm.baseUrl}/v1`, apiKey }).expect(201)).body;
      const epId = created.id as string;
      const model = `custom:${epId}:slow-tutor`;
      const sealedKey = () => (db.prepare("SELECT api_key FROM custom_endpoints WHERE id = ?").get(epId) as { api_key: string }).api_key;
      expect(sealedKey()).toMatch(/^v1:/);
      expect(sealedKey()).not.toContain(apiKey);
      const adminView = (await aliceAgent.get("/api/endpoints").expect(200)).body.find((e: { id: string }) => e.id === epId);
      expect(adminView).toMatchObject({ apiKeyMasked: "••••4242", hasApiKey: true });
      const memberView = JSON.stringify((await bobAgent.get("/api/endpoints").expect(200)).body);
      expect(memberView).toContain('"apiKeyMasked":"••••"');
      expect(memberView).not.toContain("4242");
      // Re-saving the admin form with the masked value keeps the real key
      await aliceAgent.put(`/api/endpoints/${epId}`).send({ name: "Slow Tutor", baseUrl: `${llm.baseUrl}/v1`, apiKey: adminView.apiKeyMasked }).expect(200);
      await withEnv({ DISABLE_BACKGROUND_JOBS: "true" }, async () => {
        __resetAppRateLimits();
        const full = await aliceAgent
          .post("/api/chat/stream")
          .send({ message: "finish the answer", persona: "strict", model })
          .expect(200);
        expect(full.headers["content-type"]).toMatch(/^text\/event-stream/);
        expect(full.text).toBe(
          'data: {"text":"Quorums overlap. "}\n\ndata: {"text":"So reads see the latest write."}\n\ndata: [DONE]\n\n',
        );
        expect(systemPrompts[0]).toContain('Active Study Kit: "System Design"');
        expect(systemPrompts[0]).toContain("Tutor Persona Directive:");
        expect(upstreamAuth[0]).toBe(`Bearer ${apiKey}`);

        const token = (await aliceAgent.post("/api/auth/tokens").send({ name: "stream-client" }).expect(201)).body.token as string;
        const { port } = server.address() as { port: number };
        const req = http.request({
          host: "127.0.0.1",
          port,
          method: "POST",
          path: "/api/chat/stream",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        });
        req.end(JSON.stringify({ message: "keep talking", model }));
        const res = await new Promise<http.IncomingMessage>((resolve) => req.on("response", resolve));
        const firstFrame = await new Promise<string>((resolve) => res.once("data", (c: Buffer) => resolve(c.toString())));
        expect(firstFrame).toContain("Quorums overlap.");
        req.destroy();
        await closed;
      });
    } finally {
      server.closeAllConnections();
      server.close();
      await llm.close();
      __resetAppRateLimits();
    }
  });

  it("10. routes custom embeddings through guardedFetch SSRF guards and validates vector count, dimension, and finiteness", async () => {
    const { embedTexts } = await import("../utils/embeddings.ts");
    const { sealCredential } = await import("../platform/crypto/secretBox.ts");
    const { getEmbeddingsConfig, updateAdminAiSettings } = await import(
      "../platform/ai/aiSettingsService.ts"
    );

    let mode: "redirect_metadata" | "wrong_dim" | "wrong_count" | "non_finite" | "valid" = "valid";
    let requestHits = 0;

    const mockEmbedServer = await listenLocal(async (req, res) => {
      if (req.url === "/v1/embeddings" && req.method === "POST") {
        requestHits += 1;
        let raw = "";
        for await (const chunk of req) raw += chunk;
        const body = JSON.parse(raw) as { input?: string[] | string; model?: string };
        const count = Array.isArray(body.input) ? body.input.length : 1;

        if (mode === "redirect_metadata") {
          res.writeHead(302, { Location: "http://169.254.169.254/latest/meta-data/iam" }).end();
          return;
        }

        const makeVec = (dim: number, fill = 0.02) => Array.from({ length: dim }, () => fill);
        let data: Array<{ object: string; index: number; embedding: unknown }> = [];
        if (mode === "wrong_dim") {
          data = Array.from({ length: count }, (_, i) => ({
            object: "embedding",
            index: i,
            embedding: makeVec(383),
          }));
        } else if (mode === "wrong_count") {
          data = [{ object: "embedding", index: 0, embedding: makeVec(384) }];
        } else if (mode === "non_finite") {
          const badVec: unknown[] = makeVec(384);
          badVec[5] = null;
          data = Array.from({ length: count }, (_, i) => ({
            object: "embedding",
            index: i,
            embedding: i === 0 ? badVec : makeVec(384),
          }));
        } else {
          data = Array.from({ length: count }, (_, i) => ({
            object: "embedding",
            index: i,
            embedding: makeVec(384, 0.05 * (i + 1)),
          }));
        }

        sendJson(res, 200, {
          object: "list",
          data,
          model: body.model ?? "nomic-embed",
          usage: { prompt_tokens: 4, total_tokens: 4 },
        });
        return;
      }
      res.writeHead(404).end();
    });

    const epId = "ep-custom-embed-ssrf";
    const metadataEpId = "ep-custom-embed-imds";
    const prevEmbeddings = getEmbeddingsConfig();
    db.prepare(
      "INSERT OR REPLACE INTO custom_endpoints (id, name, base_url, api_key) VALUES (?, ?, ?, ?)",
    ).run(epId, "Mock Custom Embedder", `${mockEmbedServer.baseUrl}/v1`, sealCredential("embed-key"));
    db.prepare(
      "INSERT OR REPLACE INTO custom_endpoints (id, name, base_url, api_key) VALUES (?, ?, ?, ?)",
    ).run(metadataEpId, "Metadata SSRF Trap", "http://169.254.169.254/v1", sealCredential("embed-key"));

    try {
      // Cloud metadata SSRF endpoint is always blocked by guardedFetch even for admin instance endpoints
      updateAdminAiSettings({
        embeddings: {
          provider: "custom",
          endpointId: metadataEpId,
          modelId: "nomic-embed",
          dimension: 384,
        },
      });
      await expect(embedTexts(["imds ssrf probe"])).rejects.toThrow();
      expect(requestHits).toBe(0);

      updateAdminAiSettings({
        embeddings: {
          provider: "custom",
          endpointId: epId,
          modelId: "nomic-embed",
          dimension: 384,
        },
      });

      await withEnv({ ALLOW_PRIVATE_BYOK_ENDPOINTS: "true" }, async () => {
        mode = "redirect_metadata";
        await expect(embedTexts(["metadata redirect probe"])).rejects.toThrow();

        mode = "wrong_dim";
        await expect(embedTexts(["dim check", "second check"])).rejects.toThrow(/383.*384|dimension/i);

        mode = "wrong_count";
        await expect(embedTexts(["first", "second"])).rejects.toThrow(
          /expected 2 embeddings.*received 1|count/i,
        );

        mode = "non_finite";
        await expect(embedTexts(["finite check"])).rejects.toThrow();

        mode = "valid";
        const vecs = await embedTexts(["first", "second"]);
        expect(vecs).toHaveLength(2);
        expect(vecs[0]).toBeInstanceOf(Float32Array);
        expect(vecs[0]!.length).toBe(384);
        expect(vecs[1]!.length).toBe(384);
      });
    } finally {
      updateAdminAiSettings({ embeddings: prevEmbeddings });
      db.prepare("DELETE FROM custom_endpoints WHERE id IN (?, ?)").run(epId, metadataEpId);
      await mockEmbedServer.close();
    }
  });

  it("11. aligns FTS5 rowids cleanly (including repair), emits 0 flashcard re-embeddings after seedHydrator, and honors sync watermarks", async () => {
    const {
      formatFlashcardRagContent,
      syncDomainSourcesToRag,
      upsertRagChunk,
      deleteRagChunksByIds,
      hybridSearch,
      markRagDirty,
    } = await import("../search/hybridSearch.ts");
    const { repairFtsRowidAlignment } = await import("../kits/kitsSchema.ts");
    const { commitCompiledKit, runSeedKitJob } = await import("../compiler/seedHydrator.ts");
    const { makeKitSkeleton } = await import("./testHelpers.ts");
    const { sealCredential } = await import("../platform/crypto/secretBox.ts");
    const { getAdminAiSettingsView, updateAdminAiSettings } = await import(
      "../platform/ai/aiSettingsService.ts"
    );

    expect(formatFlashcardRagContent("Front Term", "Back Def")).toBe("Front Term\nBack Def");

    // 11a. FTS5 rowid == rag_chunks.rowid + drift repair
    const chunkId = `${aliceId}:${aliceKit1Id}:guide:rowid-probe`;
    await upsertRagChunk(db, aliceScope, {
      kitId: aliceKit1Id,
      kind: "guide",
      sourceRefId: "rowid-probe",
      title: "Linearizable Quorum Probe",
      content: "Rowid alignment ensures B-tree O(log N) deletes and repairs drift cleanly.",
    });

    const chunkRow = db
      .prepare("SELECT rowid AS rid FROM rag_chunks WHERE ownerId = ? AND chunk_id = ?")
      .get(aliceId, chunkId) as { rid: number } | undefined;
    expect(chunkRow?.rid).toBeGreaterThan(0);

    const ftsRow = db
      .prepare("SELECT rowid AS rid FROM rag_chunks_fts WHERE chunk_id = ?")
      .get(chunkId) as { rid: number } | undefined;
    expect(ftsRow?.rid).toBe(chunkRow!.rid);

    // Simulate drifted FTS5 rowid and repair it
    db.prepare("DELETE FROM rag_chunks_fts WHERE rowid = ?").run(chunkRow!.rid);
    db.prepare(
      "INSERT INTO rag_chunks_fts(rowid, chunk_id, ownerTok, kitTok, kindTok, title, content) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).run(
      chunkRow!.rid + 99_999,
      chunkId,
      `own_${aliceId}`,
      `kit_${aliceKit1Id}`,
      "kind_guide",
      "Linearizable Quorum Probe",
      "Drifted FTS rowid entry",
    );
    repairFtsRowidAlignment(db);

    const repairedFts = db
      .prepare("SELECT rowid AS rid, content FROM rag_chunks_fts WHERE chunk_id = ?")
      .get(chunkId) as { rid: number; content: string } | undefined;
    expect(repairedFts?.rid).toBe(chunkRow!.rid);
    expect(repairedFts?.content).toContain("B-tree O(log N)");
    expect(
      (await hybridSearch(db, aliceScope, "Linearizable Quorum Probe", { kitId: aliceKit1Id })).length,
    ).toBeGreaterThanOrEqual(1);
    expect(deleteRagChunksByIds(db, aliceScope, [chunkId])).toBe(1);
    expect(
      db.prepare("SELECT 1 FROM rag_chunks_fts WHERE chunk_id = ?").get(chunkId),
    ).toBeUndefined();

    // 11b. SeedHydrator emits canonical flashcard text -> 0 re-embeddings on first sync + watermark gating
    const seedPayload = {
      cards: [
        {
          nodeId: "ownership",
          topicId: "borrowing",
          sectionId: "mechanics",
          front: "Move Semantics Ownership Transfer",
          back: "Assigning a non-Copy value moves ownership and invalidates the source binding.",
          prerequisiteCardIndex: null,
        },
      ],
      drills: [],
      baselineGuideNotes: [
        {
          topicId: "borrowing",
          sectionId: "mechanics",
          content: "Baseline ownership note for watermark probe.",
        },
      ],
    };

    const seedMockServer = await listenLocal(async (req, res) => {
      if (req.url === "/v1/models") {
        sendJson(res, 200, { data: [{ id: "seed-mock-model", created: 1_760_000_000 }] });
        return;
      }
      if (req.url === "/v1/chat/completions" && req.method === "POST") {
        let raw = "";
        for await (const chunk of req) raw += chunk;
        const body = JSON.parse(raw) as { model?: string };
        sendJson(res, 200, {
          id: "cmpl-seed",
          object: "chat.completion",
          created: 1,
          model: body.model,
          choices: [
            {
              index: 0,
              message: { role: "assistant", content: JSON.stringify(seedPayload) },
              finish_reason: "stop",
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
        });
        return;
      }
      res.writeHead(404).end();
    });

    const epId = "ep-seed-hydrator-probe";
    const prevView = getAdminAiSettingsView();
    db.prepare(
      "INSERT OR REPLACE INTO custom_endpoints (id, name, base_url, api_key) VALUES (?, ?, ?, ?)",
    ).run(epId, "Mock Seeder LLM", `${seedMockServer.baseUrl}/v1`, sealCredential("seed-key"));
    updateAdminAiSettings({
      capabilities: {
        quick: { mode: "pinned", modelId: `custom:${epId}:seed-mock-model` },
      },
    });

    const skeleton = makeKitSkeleton((s) => {
      s.identity.slug = "seed-hash-parity-kit";
      s.identity.name = "Seed Hash Parity Kit";
    });

    try {
      const committed = await commitCompiledKit(db, aliceScope, {
        skeleton,
        runSeederInBackground: false,
      });
      await runSeedKitJob(db, committed.jobId);

      const seededCardChunkBefore = db
        .prepare(
          "SELECT content, updated_at FROM rag_chunks WHERE ownerId = ? AND kit_id = ? AND kind = 'flashcard'",
        )
        .get(aliceId, committed.kit.id) as { content: string; updated_at: string } | undefined;
      expect(seededCardChunkBefore?.content).toBe(
        formatFlashcardRagContent(
          "Move Semantics Ownership Transfer",
          "Assigning a non-Copy value moves ownership and invalidates the source binding.",
        ),
      );

      // Invalidate watermark so syncDomainSourcesToRag computes source hashes: 0 flashcards should re-embed
      markRagDirty(aliceId, committed.kit.id);
      const reembeddedAfterSeed = await syncDomainSourcesToRag(db, aliceScope, committed.kit.id);
      expect(reembeddedAfterSeed).toBe(0);

      const seededCardChunkAfter = db
        .prepare(
          "SELECT updated_at FROM rag_chunks WHERE ownerId = ? AND kit_id = ? AND kind = 'flashcard'",
        )
        .get(aliceId, committed.kit.id) as { updated_at: string } | undefined;
      expect(seededCardChunkAfter?.updated_at).toBe(seededCardChunkBefore?.updated_at);

      // Sync watermark check: clean Kit skips scan until markRagDirty() fires
      const deckRow = db
        .prepare("SELECT id FROM decks WHERE ownerId = ? AND kit_id = ? LIMIT 1")
        .get(aliceId, committed.kit.id) as { id: string };
      db.prepare(
        "INSERT INTO flashcards (id, ownerId, deck_id, front, back) VALUES ('card-watermark-bypass', ?, ?, 'Watermark Probe Front', 'Watermark Probe Back')",
      ).run(aliceId, deckRow.id);
      expect(await syncDomainSourcesToRag(db, aliceScope, committed.kit.id)).toBe(0);
      markRagDirty(aliceId, committed.kit.id);
      expect(await syncDomainSourcesToRag(db, aliceScope, committed.kit.id)).toBe(1);
    } finally {
      updateAdminAiSettings({ capabilities: prevView.capabilities });
      db.prepare("DELETE FROM custom_endpoints WHERE id = ?").run(epId);
      await seedMockServer.close();
    }
  });

  it("12. stores NULL embedding on episodic_memory while indexing into rag_chunks, isolates chat_sessions per Kit, and caps bulk import at 200", async () => {
    const { sealCredential } = await import("../platform/crypto/secretBox.ts");
    const { getAdminAiSettingsView, updateAdminAiSettings } = await import(
      "../platform/ai/aiSettingsService.ts"
    );
    const { makeKitSkeleton } = await import("./testHelpers.ts");

    await aliceAgent
      .post("/api/kits/import-kit")
      .send({
        skeleton: makeKitSkeleton((s) => {
          s.identity.slug = "chat-episodic-kit";
          s.identity.name = "Chat Episodic Kit";
        }),
      })
      .expect(201);

    const chatMockServer = await listenLocal(async (req, res) => {
      if (req.url === "/v1/models") {
        sendJson(res, 200, { data: [{ id: "chat-episodic-mock", created: 1_760_000_000 }] });
        return;
      }
      if (req.url === "/v1/chat/completions" && req.method === "POST") {
        let raw = "";
        for await (const chunk of req) raw += chunk;
        const body = JSON.parse(raw) as { model?: string; stream?: boolean };
        if (body.stream) {
          res.writeHead(200, {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache",
          });
          res.write(
            `data: ${JSON.stringify({
              id: "chat-chunk-1",
              object: "chat.completion.chunk",
              created: 1,
              model: body.model,
              choices: [{ index: 0, delta: { role: "assistant", content: "Paxos prepare uses monotonic proposal numbers." }, finish_reason: null }],
            })}\n\n`,
          );
          res.write(
            `data: ${JSON.stringify({
              id: "chat-chunk-2",
              object: "chat.completion.chunk",
              created: 1,
              model: body.model,
              choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
            })}\n\n`,
          );
          res.write("data: [DONE]\n\n");
          res.end();
          return;
        }

        sendJson(res, 200, {
          id: "cmpl-episodic",
          object: "chat.completion",
          created: 1,
          model: body.model,
          choices: [
            {
              index: 0,
              message: {
                role: "assistant",
                content: JSON.stringify({
                  events: [
                    {
                      memory_text: "Learner mastered Paxos prepare quorum ordering.",
                      importance_score: 9,
                    },
                  ],
                }),
              },
              finish_reason: "stop",
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 15, total_tokens: 25 },
        });
        return;
      }
      res.writeHead(404).end();
    });

    const epId = "ep-episodic-mock";
    const prevView = getAdminAiSettingsView();
    db.prepare(
      "INSERT OR REPLACE INTO custom_endpoints (id, name, base_url, api_key) VALUES (?, ?, ?, ?)",
    ).run(epId, "Mock Chat Episodic", `${chatMockServer.baseUrl}/v1`, sealCredential("chat-key"));
    updateAdminAiSettings({
      capabilities: {
        quick: { mode: "pinned", modelId: `custom:${epId}:chat-episodic-mock` },
        deep: { mode: "pinned", modelId: `custom:${epId}:chat-episodic-mock` },
      },
    });

    try {
      await withEnv({ DISABLE_BACKGROUND_JOBS: "false" }, async () => {
        const streamRes = await aliceAgent
          .post("/api/chat/stream")
          .set("X-Toolbox-Kit", "chat-episodic-kit")
          .send({
            message: "Explain Paxos prepare quorum numbers",
            history: [],
          })
          .expect(200);
        expect(streamRes.text).toContain("Paxos prepare uses monotonic proposal numbers.");

        let memRow: { id: number | string; embedding: unknown } | undefined;
        let chunkRow: { chunk_id: string } | undefined;
        for (let attempt = 0; attempt < 40; attempt += 1) {
          memRow = db
            .prepare(
              "SELECT id, embedding FROM episodic_memory WHERE ownerId = ? AND memory_text LIKE '%Paxos prepare quorum ordering%'",
            )
            .get(aliceId) as { id: number | string; embedding: unknown } | undefined;
          if (memRow) {
            chunkRow = db
              .prepare(
                "SELECT chunk_id FROM rag_chunks WHERE ownerId = ? AND kind = 'episodic' AND source_ref_id = ?",
              )
              .get(aliceId, String(memRow.id)) as { chunk_id: string } | undefined;
            if (chunkRow) break;
          }
          await new Promise((r) => setTimeout(r, 50));
        }
        expect(memRow).toBeDefined();
        expect(memRow!.embedding).toBeNull();
        expect(chunkRow?.chunk_id).toBeTruthy();
      });

      // Kit-scoped chat_sessions isolation & /sessions/bulk >200 guard
      await aliceAgent
        .post("/api/chat/sessions")
        .set("X-Toolbox-Kit", "chat-episodic-kit")
        .send({ session: { id: "sess-cross-kit-iso", name: "Rust Kit Session", messages: [] } })
        .expect(200);

      await aliceAgent
        .post("/api/chat/sessions")
        .set("X-Toolbox-Kit", "system-design")
        .send({ session: { id: "sess-cross-kit-iso", name: "SD Overwrite Attempt", messages: [] } })
        .expect(200);

      await aliceAgent
        .delete("/api/chat/sessions/sess-cross-kit-iso")
        .set("X-Toolbox-Kit", "system-design")
        .expect(200);

      const sdSessions = await aliceAgent
        .get("/api/chat/sessions")
        .set("X-Toolbox-Kit", "system-design")
        .expect(200);
      expect((sdSessions.body as Record<string, unknown>)["sess-cross-kit-iso"]).toBeUndefined();

      const kitSessions = await aliceAgent
        .get("/api/chat/sessions")
        .set("X-Toolbox-Kit", "chat-episodic-kit")
        .expect(200);
      expect(
        (kitSessions.body as Record<string, { id: string; name: string }>)["sess-cross-kit-iso"]
          ?.name,
      ).toBe("Rust Kit Session");

      const tooManySessions = Object.fromEntries(
        Array.from({ length: 201 }, (_, i) => [
          `bulk-over-limit-${i}`,
          { id: `bulk-over-limit-${i}`, name: `Session ${i}`, messages: [] },
        ]),
      );
      const bulkRes = await aliceAgent
        .post("/api/chat/sessions/bulk")
        .set("X-Toolbox-Kit", "chat-episodic-kit")
        .send({ sessions: tooManySessions })
        .expect(400);
      expect(String(bulkRes.body.message)).toMatch(/200/);
    } finally {
      updateAdminAiSettings({ capabilities: prevView.capabilities });
      db.prepare("DELETE FROM custom_endpoints WHERE id = ?").run(epId);
      await chatMockServer.close();
      __resetAppRateLimits();
    }
  });

  it("13. serializes RAG sync, prevents FTS5/TOCTOU races, reflects custom/BYOK in config/models, and meters test endpoints", async () => {
    const { getCurrentRagDirtySeq } = await import("../kits/kitsSchema.ts");
    const {
      markRagDirty,
      syncDomainSourcesToRag,
      upsertRagChunksBatch,
    } = await import("../search/hybridSearch.ts");
    const { sealCredential } = await import("../platform/crypto/secretBox.ts");
    const {
      canUsePrivateEndpoint,
      getAdminAiSettingsView,
      updateAdminAiSettings,
      updateUserByokSettings,
    } = await import("../platform/ai/aiSettingsService.ts");
    const { makeKitSkeleton } = await import("./testHelpers.ts");

    ensureEmbeddingStore(db);

    // (a) Concurrent first-time upsertRagChunksBatch calls on the same chunk_id succeed without FTS5 rowid collisions
    await Promise.all([
      upsertRagChunksBatch(db, aliceScope, [
        {
          kitId: aliceKit1Id,
          kind: "guide",
          sourceRefId: "conc-fts:slot:one",
          title: "Concurrency Slot",
          content: "First concurrent FTS5 insert payload",
        },
      ]),
      upsertRagChunksBatch(db, aliceScope, [
        {
          kitId: aliceKit1Id,
          kind: "guide",
          sourceRefId: "conc-fts:slot:one",
          title: "Concurrency Slot",
          content: "Second concurrent FTS5 insert payload",
        },
      ]),
    ]);
    const concChunkId = `${aliceId}:${aliceKit1Id}:guide:conc-fts:slot:one`;
    const concRag = db
      .prepare("SELECT rowid AS rid FROM rag_chunks WHERE ownerId = ? AND chunk_id = ?")
      .get(aliceId, concChunkId) as { rid: number } | undefined;
    const concFts = db
      .prepare("SELECT rowid AS rid FROM rag_chunks_fts WHERE chunk_id = ?")
      .get(concChunkId) as { rid: number } | undefined;
    expect(concRag?.rid).toBeGreaterThan(0);
    expect(concFts?.rid).toBe(concRag?.rid);
    deleteRagChunksBySource(db, aliceScope, aliceKit1Id, "guide", "conc-fts:slot:one");

    // (b) Concurrent PUT /api/guide-content during slow syncDomainSourcesToRag never clobbers newer note + serialized pruneStale
    const raceSkel = makeKitSkeleton((s) => {
      s.identity.slug = "rag-toctou-race-kit";
      s.identity.name = "RAG TOCTOU Race Kit";
    });
    const raceKitRes = await aliceAgent
      .post("/api/kits/import-kit")
      .send({ skeleton: raceSkel })
      .expect(201);
    const raceKitId = raceKitRes.body.kit.id as string;

    await aliceAgent
      .put("/api/guide-content/basics/borrowing/mechanics")
      .set("X-Toolbox-Kit", raceKitId)
      .send({ content: "CONCURRENT_V1_MARKER initial text" })
      .expect(200);
    // Clear the synchronous PUT chunk so syncDomainSourcesToRag must embed V1 via slow endpoint
    deleteRagChunksBySource(db, aliceScope, raceKitId, "guide", "basics:borrowing:mechanics");

    let releaseV1Embed!: () => void;
    const v1EmbedGate = new Promise<void>((resolve) => {
      releaseV1Embed = resolve;
    });
    let notifyV1Started!: () => void;
    const v1Started = new Promise<void>((resolve) => {
      notifyV1Started = resolve;
    });
    let v1Intercepted = false;

    const embedServer = await listenLocal(async (req, res) => {
      if (req.url === "/v1/models") {
        sendJson(res, 200, { data: [{ id: "bob-byok-model", created: 1_760_000_000 }] });
        return;
      }
      if (req.url === "/v1/embeddings" && req.method === "POST") {
        let raw = "";
        for await (const chunk of req) raw += chunk;
        const body = JSON.parse(raw) as { input?: string | string[] };
        const inputs = Array.isArray(body.input) ? body.input : [String(body.input ?? "")];
        if (!v1Intercepted && inputs.some((t) => t.includes("CONCURRENT_V1_MARKER"))) {
          v1Intercepted = true;
          notifyV1Started();
          await v1EmbedGate;
        }
        sendJson(res, 200, {
          object: "list",
          data: inputs.map((_, i) => ({
            object: "embedding",
            index: i,
            embedding: Array.from({ length: 384 }, (__, k) => (k === 0 ? 0.5 : 0.01)),
          })),
        });
        return;
      }
      res.writeHead(404).end();
    });

    const epEmbId = "ep-slow-rag-embed";
    const prevAiView = getAdminAiSettingsView();
    const prevEnvProviderKeys = new Map<string, string | undefined>();
    const prevDbConfigRows = db
      .prepare("SELECT key, value FROM config WHERE key LIKE '%_api_key'")
      .all() as Array<{ key: string; value: string }>;
    const prevCustomEndpoints = db
      .prepare("SELECT id, name, base_url, api_key FROM custom_endpoints")
      .all() as Array<{ id: string; name: string; base_url: string; api_key: string }>;
    const prevUserAiRows = db
      .prepare(
        "SELECT ownerId, provider_keys_sealed, custom_endpoints_json, capabilities_json, web_search_engine FROM user_ai_settings",
      )
      .all() as Array<{
      ownerId: string;
      provider_keys_sealed: string;
      custom_endpoints_json: string;
      capabilities_json: string;
      web_search_engine: string | null;
    }>;

    try {
      db.prepare(
        "INSERT OR REPLACE INTO custom_endpoints (id, name, base_url, api_key) VALUES (?, ?, ?, ?)",
      ).run(epEmbId, "Slow Local Embedder", `${embedServer.baseUrl}/v1`, sealCredential("emb-key"));
      updateAdminAiSettings({
        embeddings: {
          provider: "custom",
          endpointId: epEmbId,
          modelId: "mock-embed-384",
          dimension: 384,
        },
      });

      markRagDirty(aliceId, raceKitId);
      const syncPromise = syncDomainSourcesToRag(db, aliceScope, raceKitId, { pruneStale: true });
      await v1Started;

      // Newer write lands while slow V1 embedding request is in flight
      await aliceAgent
        .put("/api/guide-content/basics/borrowing/mechanics")
        .set("X-Toolbox-Kit", raceKitId)
        .send({ content: "CONCURRENT_V2_NEWER_CONTENT must win" })
        .expect(200);

      releaseV1Embed();
      await syncPromise;

      const latestGuideChunk = db
        .prepare(
          `SELECT content FROM rag_chunks
           WHERE ownerId = ? AND kit_id = ? AND kind = 'guide' AND source_ref_id = 'basics:borrowing:mechanics'`,
        )
        .get(aliceId, raceKitId) as { content: string } | undefined;
      expect(latestGuideChunk?.content).toBe("CONCURRENT_V2_NEWER_CONTENT must win");

      // Concurrent serialized pruneStale removes orphan rag_chunks cleanly
      await upsertRagChunk(db, aliceScope, {
        kitId: raceKitId,
        kind: "guide",
        sourceRefId: "basics:orphan:slot",
        title: "Orphan Stale",
        content: "STALE_ORPHAN_TO_PRUNE",
      });
      markRagDirty(aliceId, raceKitId);
      await Promise.all([
        syncDomainSourcesToRag(db, aliceScope, raceKitId, { pruneStale: true }),
        (async () => {
          markRagDirty(aliceId, raceKitId);
          return syncDomainSourcesToRag(db, aliceScope, raceKitId, { pruneStale: true });
        })(),
      ]);
      expect(
        db
          .prepare(
            "SELECT chunk_id FROM rag_chunks WHERE ownerId = ? AND kit_id = ? AND source_ref_id = 'basics:orphan:slot'",
          )
          .get(aliceId, raceKitId),
      ).toBeUndefined();

      // Restore embeddings before testing config/models
      updateAdminAiSettings({ embeddings: prevAiView.embeddings });
      db.prepare("DELETE FROM custom_endpoints").run();
      db.prepare("DELETE FROM config WHERE key LIKE '%_api_key'").run();
      db.prepare("DELETE FROM user_ai_settings").run();

      // (c) /api/config (2 keys for non-admin, custom + BYOK api_key_configured) & /api/config/available-models isolation
      for (const k of ["GEMINI_API_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY"]) {
        prevEnvProviderKeys.set(k, process.env[k]);
        delete process.env[k];
      }

      const emptyBobCfg = await bobAgent.get("/api/config").expect(200);
      expect(Object.keys(emptyBobCfg.body).sort()).toEqual([
        "api_key_configured",
        "api_keys_configured",
      ]);
      expect(emptyBobCfg.body.api_key_configured).toBe(false);

      // Adding Bob BYOK endpoint flips Bob's api_key_configured to true while Alice stays false
      const bobEpRes = await withEnv({ ALLOW_PRIVATE_BYOK_ENDPOINTS: "true" }, () =>
        bobAgent
          .post("/api/ai-settings/endpoints")
          .send({
            name: "Bob Private Endpoint",
            baseUrl: `${embedServer.baseUrl}/v1`,
            apiKey: "sk-bob-1",
          })
          .expect(201),
      );
      const bobEpId = bobEpRes.body.id as string;

      const bobCfgAfterEp = await bobAgent.get("/api/config").expect(200);
      expect(Object.keys(bobCfgAfterEp.body).sort()).toEqual([
        "api_key_configured",
        "api_keys_configured",
      ]);
      expect(bobCfgAfterEp.body.api_key_configured).toBe(true);
      expect((await aliceAgent.get("/api/config").expect(200)).body.api_key_configured).toBe(false);

      // Adding Bob personal provider key exposes BYOK group ONLY to Bob in /api/config/available-models
      updateUserByokSettings(bobScope, { providerKeys: { openai: "sk-bob-openai-secret" } });
      const bobModels = await bobAgent.get("/api/config/available-models").expect(200);
      expect(
        (bobModels.body.groups as Array<{ provider: { id: string; name: string } }>).some(
          (g) => g.provider.id === `custom:${bobEpId}` || g.provider.name.includes("(Personal)"),
        ),
      ).toBe(true);
      const aliceModels = await aliceAgent.get("/api/config/available-models").expect(200);
      expect(
        (aliceModels.body.groups as Array<{ provider: { id: string } }>).some(
          (g) => g.provider.id === `custom:${bobEpId}` || g.provider.id === "openai",
        ),
      ).toBe(false);

      // Clean Bob BYOK and check instance custom endpoint also marks api_key_configured: true
      updateUserByokSettings(bobScope, { providerKeys: { openai: "" } });
      await bobAgent.delete(`/api/ai-settings/endpoints/${bobEpId}`).expect(200);
      expect((await bobAgent.get("/api/config").expect(200)).body.api_key_configured).toBe(false);

      db.prepare(
        "INSERT INTO custom_endpoints (id, name, base_url, api_key) VALUES ('inst-ep-1', 'Instance Ep', 'https://inst.example.com/v1', '')",
      ).run();
      expect((await bobAgent.get("/api/config").expect(200)).body.api_key_configured).toBe(true);

      // (d) /api/ai-settings/endpoints/test uses canUsePrivateEndpoint(scope) & both AI test endpoints share aiCostLimiters
      expect(canUsePrivateEndpoint({ isAdmin: false, scope: bobScope })).toBe(false);
      expect(canUsePrivateEndpoint({ isAdmin: true, scope: aliceScope })).toBe(true);

      const memberPrivateErr = await bobAgent
        .post("/api/ai-settings/endpoints/test")
        .send({ baseUrl: "http://127.0.0.1:9999/v1" })
        .expect(400);
      expect(String(memberPrivateErr.body.error?.message ?? memberPrivateErr.body.message ?? "")).toMatch(
        /private address/i,
      );

      // Admin bypasses private-address block and attempts connection -> returns { ok: false } rather than private-address ValidationError
      const adminPrivateAttempt = await aliceAgent
        .post("/api/ai-settings/endpoints/test")
        .send({ baseUrl: "http://127.0.0.1:1/v1" })
        .expect(400);
      expect(adminPrivateAttempt.body).toHaveProperty("ok", false);
      expect(String(adminPrivateAttempt.body.message ?? "")).not.toMatch(/private address/i);

      __resetAppRateLimits();
      for (let i = 0; i < 30; i++) {
        await bobAgent.post("/api/chat").send({}).expect(400);
      }
      for (const testRoute of ["/api/ai-settings/test-key", "/api/ai-settings/endpoints/test"]) {
        const res = await bobAgent.post(testRoute).send({}).expect(429);
        expect(res.body.error?.code).toBe("RATE_LIMITED");
      }
    } finally {
      __resetAppRateLimits();
      updateAdminAiSettings({ embeddings: prevAiView.embeddings });
      db.prepare("DELETE FROM custom_endpoints").run();
      for (const ep of prevCustomEndpoints) {
        db.prepare(
          "INSERT OR REPLACE INTO custom_endpoints (id, name, base_url, api_key) VALUES (?, ?, ?, ?)",
        ).run(ep.id, ep.name, ep.base_url, ep.api_key);
      }
      db.prepare("DELETE FROM config WHERE key LIKE '%_api_key'").run();
      for (const row of prevDbConfigRows) {
        db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(row.key, row.value);
      }
      db.prepare("DELETE FROM user_ai_settings").run();
      for (const row of prevUserAiRows) {
        db.prepare(
          `INSERT OR REPLACE INTO user_ai_settings
           (ownerId, provider_keys_sealed, custom_endpoints_json, capabilities_json, web_search_engine)
           VALUES (?, ?, ?, ?, ?)`,
        ).run(
          row.ownerId,
          row.provider_keys_sealed,
          row.custom_endpoints_json,
          row.capabilities_json,
          row.web_search_engine,
        );
      }
      for (const [k, v] of prevEnvProviderKeys.entries()) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      await embedServer.close();
      expect(getCurrentRagDirtySeq(aliceId, raceKitId)).toBeGreaterThanOrEqual(0);
    }
  });
});
