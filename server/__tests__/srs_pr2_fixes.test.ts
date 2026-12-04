// @vitest-environment node
import request from "supertest";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Express } from "express";
import { makeKitSkeleton, setupTwoTenants } from "./testHelpers.ts";

const mockRunStructured = vi.fn();

vi.mock("../ai/engine.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../ai/engine.ts")>();
  return {
    ...actual,
    runStructured: (...args: unknown[]) => mockRunStructured(...args),
  };
});

const {
  DAY_MS,
  deriveReviewElapsedDays,
  formatRelativeTime,
  retrievability,
} = await import("../srs/scheduler.ts");
const { cardStatus } = await import("../graph/health.ts");
const { isShaky, planRemediation } = await import("../graph/remediation.ts");
const { default: db } = await import("../db.ts");
const { createApp } = await import("../app.ts");
const { __resetAuthRateLimits } = await import(
  "../platform/routes/authRoutes.ts"
);
const { scopeForOwnerId } = await import("../platform/tenancy/scope.ts");
const { ensureLocalOwner } = await import("../platform/db/connection.ts");
const { computeFsrsRetrievabilityPct } = await import(
  "../../shared/srs/fsrsCore.ts"
);

describe("PR 2 SRS, FIRe, Feynman, Decks, TZ & Graph Priority Fixes", () => {
  let app: Express;
  let aliceAgent: ReturnType<typeof request.agent>;
  let bobAgent: ReturnType<typeof request.agent>;
  let aliceId: string;
  let bobId: string;

  beforeAll(async () => {
    __resetAuthRateLimits();
    ensureLocalOwner();
    app = await createApp();
    const tenants = await setupTwoTenants(app, "pr2");
    aliceAgent = tenants.aliceAgent;
    bobAgent = tenants.bobAgent;
    aliceId = tenants.aliceId;
    bobId = tenants.bobId;
  });

  beforeEach(() => {
    mockRunStructured.mockReset();
    __resetAuthRateLimits();
  });

  it("maintains FIRe elapsed-day continuity across due timestamp (nextMs <= nowMs) and aligns shared R%", () => {
    const baseMs = Date.UTC(2026, 10, 1, 12, 0, 0);
    const lastReviewed = new Date(baseMs - 30 * DAY_MS).toISOString();
    // FIRe ran at baseMs - 10d and extended interval=10d -> next_review = baseMs
    const nextReview = new Date(baseMs).toISOString();
    const card = {
      state: 2,
      stability: 10,
      interval: 10,
      last_reviewed: lastReviewed,
      next_review: nextReview,
    };

    const beforeDue = deriveReviewElapsedDays(card, 10, baseMs - 60_000, {
      minDays: 0,
    });
    const afterDue = deriveReviewElapsedDays(card, 10, baseMs + 60_000, {
      minDays: 0,
    });

    expect(beforeDue).toBeCloseTo(10, 2);
    expect(afterDue).toBeCloseTo(10, 2);
    expect(Math.abs(afterDue - beforeDue)).toBeLessThan(0.01);

    const rPct = computeFsrsRetrievabilityPct(card, baseMs);
    expect(rPct).toBe(Math.round(retrievability(10, 10) * 100));
    expect(rPct).toBe(90);
  });

  it("calibrates cardStatus and isShaky to FSRS-6 S/R/lapses while keeping legacy stability==null fallback", () => {
    const now = new Date("2026-11-15T12:00:00.000Z");
    const lastFiveDaysAgo = new Date(now.getTime() - 5 * DAY_MS).toISOString();
    const dueNextWeek = new Date(now.getTime() + 10 * DAY_MS).toISOString();
    const longAgo = new Date(now.getTime() - 60 * DAY_MS).toISOString();
    const overdue = new Date(now.getTime() - 55 * DAY_MS).toISOString();

    // FSRS-6 card with low SM-2 ease_factor=1.83 from an old Again, now consolidated (S=25d, R~97%)
    const consolidatedWithLowEase = {
      id: "c-cons",
      node_id: "n1",
      front: "Q",
      back: "A",
      state: 2,
      ease_factor: 1.83,
      interval: 25,
      stability: 25,
      difficulty: 6.41,
      lapses: 1,
      last_reviewed: lastFiveDaysAgo,
      next_review: dueNextWeek,
    };
    expect(cardStatus(consolidatedWithLowEase, now)).toBe("mastered");
    expect(isShaky(consolidatedWithLowEase, now)).toBe(false);

    // FSRS-6 card with Hard-start ease=2.36 and S=24d is also mastered
    const hardStarted = {
      ...consolidatedWithLowEase,
      id: "c-hard",
      ease_factor: 2.36,
      stability: 24,
      difficulty: 5.1,
    };
    expect(cardStatus(hardStarted, now)).toBe("mastered");

    // FSRS-6 card whose retrievability dropped below 70% becomes lapsed/shaky
    const forgotLowR = {
      id: "c-low-r",
      node_id: "n1",
      front: "Q",
      back: "A",
      state: 2,
      ease_factor: 2.6,
      interval: 5,
      stability: 5,
      difficulty: 4.5,
      lapses: 0,
      last_reviewed: longAgo,
      next_review: overdue,
    };
    expect(cardStatus(forgotLowR, now)).toBe("lapsed");
    expect(isShaky(forgotLowR, now)).toBe(true);

    // Legacy SM-2 fallback when stability is null/undefined
    expect(
      cardStatus(
        {
          id: "legacy",
          front: "Q",
          back: "A",
          state: 2,
          ease_factor: 1.8,
          interval: 30,
          stability: null,
          next_review: dueNextWeek,
        },
        now,
      ),
    ).toBe("lapsed");
    expect(
      isShaky(
        {
          state: 2,
          ease_factor: 2.1,
          interval: 10,
          stability: null,
          next_review: dueNextWeek,
        },
        now,
      ),
    ).toBe(true);

    // planRemediation prioritizes lower retrievability FSRS-6 card first
    const strongerPrereq = {
      ...consolidatedWithLowEase,
      id: "p-strong",
      stability: 3,
      interval: 3,
      last_reviewed: new Date(now.getTime() - 1 * DAY_MS).toISOString(),
      next_review: new Date(now.getTime() + 2 * DAY_MS).toISOString(),
    };
    const weakerPrereq = {
      ...consolidatedWithLowEase,
      id: "p-weak",
      stability: 3,
      interval: 3,
      last_reviewed: new Date(now.getTime() - 2 * DAY_MS).toISOString(),
      next_review: new Date(now.getTime() + 1 * DAY_MS).toISOString(),
    };
    const failed = {
      id: "child",
      node_id: "n2",
      front: "Child",
      back: "Child back",
      state: 3,
      prerequisite_id: null,
    };
    const plan = planRemediation(
      failed,
      [strongerPrereq, weakerPrereq, failed],
      {
        nodes: [
          { id: "n1", name: "Prereq", pillarId: "p1", keywords: [], topicId: "t1" },
          { id: "n2", name: "Child", pillarId: "p1", keywords: [], topicId: "t2" },
        ],
        edges: [{ from: "n1", to: "n2" }],
        now,
      },
    );
    expect(plan[0]?.cardId).toBe("p-weak");
  });

  it("formats calendar yesterday accurately (< 24h elapsed) and honors client X-Timezone-Offset", async () => {
    const tzOffsetMinutes = 480; // PST (UTC-8)
    // Now = 2026-12-05T08:30:00Z = Dec 5 00:30 PST; Reviewed = 2026-12-05T07:30:00Z = Dec 4 23:30 PST (1h ago!)
    const nowMs = Date.parse("2026-12-05T08:30:00.000Z");
    const oneHourAgoPrevDay = "2026-12-05 07:30:00";
    expect(
      formatRelativeTime(oneHourAgoPrevDay, { tzOffsetMinutes, nowMs }),
    ).toBe("Yesterday");
    expect(
      formatRelativeTime("2026-12-05T08:15:00.000Z", {
        tzOffsetMinutes,
        nowMs,
      }),
    ).toBe("Today");

    // Verify API honors X-Timezone-Offset for study_sessions
    const deckRes = await aliceAgent
      .post("/api/decks")
      .send({ name: "TZ Deck" })
      .expect(201);
    const cardRes = await aliceAgent
      .post(`/api/decks/${deckRes.body.id}/cards`)
      .send({ front: "TZ Q", back: "TZ A" })
      .expect(201);
    await aliceAgent
      .put(`/api/decks/${deckRes.body.id}/cards/${cardRes.body.id}/review`)
      .set("X-Timezone-Offset", "-600") // UTC+10
      .send({ quality: 4, confidence: "high" })
      .expect(200);

    const expectedDate = new Date(Date.now() + 600 * 60_000)
      .toISOString()
      .slice(0, 10);
    const row = db
      .prepare(
        "SELECT count FROM study_sessions WHERE ownerId = ? AND date = ?",
      )
      .get(aliceId, expectedDate) as { count: number } | undefined;
    expect(row?.count).toBeGreaterThanOrEqual(1);
  });

  it("validates settings desired_retention (0.75..0.97), persists node_id on PUT, and aligns deck counts with prereq gate", async () => {
    const deckRes = await aliceAgent
      .post("/api/decks")
      .send({ name: "Aligned Deck" })
      .expect(201);
    const deckId = deckRes.body.id as string;

    // Out-of-range desired_retention must 400 instead of silently clamping
    await aliceAgent
      .put(`/api/decks/${deckId}/settings`)
      .send({ desired_retention: 0.5 })
      .expect(400);
    await aliceAgent
      .put(`/api/decks/${deckId}/settings`)
      .send({ desired_retention: 0.99 })
      .expect(400);

    const validSettings = await aliceAgent
      .put(`/api/decks/${deckId}/settings`)
      .send({
        desired_retention: 0.85,
        learning_steps: "2m 15m",
        relearning_steps: "15m",
        interval_modifier: 1.2,
      })
      .expect(200);
    expect(validSettings.body.settings).toMatchObject({
      desired_retention: 0.85,
      steps: "2m 15m",
      learning_steps: "2m 15m",
      lapse_steps: "15m",
      relearning_steps: "15m",
      interval_modifier: 1.2,
    });

    // Root + prereq-locked child card; PUT updates node_id & source_section_id
    const rootRes = await aliceAgent
      .post(`/api/decks/${deckId}/cards`)
      .send({ front: "Root Q", back: "Root A" })
      .expect(201);
    const childRes = await aliceAgent
      .post(`/api/decks/${deckId}/cards`)
      .send({
        front: "Child Q",
        back: "Child A",
        prerequisite_id: rootRes.body.id,
      })
      .expect(201);

    const updatedChild = await aliceAgent
      .put(`/api/decks/${deckId}/cards/${childRes.body.id}`)
      .send({
        node_id: "consistent-hashing",
        source_pillar_id: "distributed-mechanics",
        source_topic_id: "partitioning-sharding",
        source_section_id: "description",
      })
      .expect(200);
    expect(updatedChild.body.node_id).toBe("consistent-hashing");
    expect(updatedChild.body.source_section_id).toBe("description");

    // Child is gated behind ungraduated Root, so only 1 new card is unlocked
    const singleDeck = await aliceAgent.get(`/api/decks/${deckId}`).expect(200);
    expect(singleDeck.body.new_count).toBe(1);
    const listRes = await aliceAgent.get("/api/decks").expect(200);
    const found = (listRes.body as Array<{ id: string; new_count: number }>).find(
      (d) => d.id === deckId,
    );
    expect(found?.new_count).toBe(1);
  });

  it("persists feynman_attempts scoped by ownerId, handles multi-node topics cleanly, and wires FIRe + remediation", async () => {
    const multiSkeleton = makeKitSkeleton((s) => {
      s.identity.slug = "feynman-pr2-kit";
      s.identity.name = "Feynman Kit";
      s.pillars[0].topics = [
        { id: "t-shared", name: "Shared Topic", summary: "Both concepts" },
      ];
      s.graph = {
        nodes: [
          {
            id: "n-p1",
            name: "Foundation Concept",
            pillarId: s.pillars[0].id,
            topicId: "t-shared",
            summary: "Foundation",
            keywords: ["foundation"],
            components: [],
          },
          {
            id: "n-child",
            name: "Advanced Concept",
            pillarId: s.pillars[0].id,
            topicId: "t-shared",
            summary: "Advanced",
            keywords: ["advanced"],
            components: [],
          },
        ],
        edges: [{ from: "n-p1", to: "n-child" }],
        tracks: [],
      };
    });

    const importRes = await aliceAgent
      .post("/api/kits/import-kit")
      .send({ skeleton: multiSkeleton, onCollision: "error" })
      .expect(201);
    const aliceKitId = importRes.body.kit.id as string;

    const deckRes = await aliceAgent
      .post("/api/decks")
      .set("X-Toolbox-Kit", "feynman-pr2-kit")
      .send({ name: "Feynman Deck" })
      .expect(201);
    const deckId = deckRes.body.id as string;

    // Seed a graduated prereq card on n-p1 reviewed 20d ago (overdue -> eligible for FIRe & remediation)
    const prereqCardRes = await aliceAgent
      .post(`/api/decks/${deckId}/cards`)
      .set("X-Toolbox-Kit", "feynman-pr2-kit")
      .send({ front: "Foundation Q", back: "Foundation A", node_id: "n-p1" })
      .expect(201);
    const prereqCardId = prereqCardRes.body.id as string;
    const twentyDaysAgo = new Date(Date.now() - 20 * DAY_MS).toISOString();
    const tenDaysAgo = new Date(Date.now() - 10 * DAY_MS).toISOString();
    db.prepare(
      `UPDATE flashcards
       SET state = 2, stability = 5, difficulty = 4.5, interval = 10,
           repetitions = 2, last_reviewed = ?, next_review = ?
       WHERE ownerId = ? AND id = ?`,
    ).run(twentyDaysAgo, tenDaysAgo, aliceId, prereqCardId);

    // 1) Ambiguous (pillarId, topicId) without nodeId or unique conceptName should NOT guess arbitrarily
    mockRunStructured.mockResolvedValueOnce({
      extractedClaims: ["Ambiguous claim"],
      factualOrLogicalErrors: [],
      unexplainedJargon: [],
      rubricChecks: [{ point: "Core", met: true, evidenceOrGap: "Ok" }],
      socraticFollowUp: "Why?",
      constructiveFeedback: "Good",
      score: 0.9,
      pass: true,
    });
    const ambiguousRes = await aliceAgent
      .post("/api/feynman/evaluate")
      .set("X-Toolbox-Kit", "feynman-pr2-kit")
      .send({
        pillarId: multiSkeleton.pillars[0].id,
        topicId: "t-shared",
        conceptName: "Custom Topic Title",
        explanation: "Detailed explanation of custom concept.",
      })
      .expect(200);
    expect(ambiguousRes.body.nodeId).toBeNull();
    expect(ambiguousRes.body.attemptId).toBeTruthy();

    // 2) High score on n-child awards FIRe implicit credit to n-p1 & persists feynman_attempts
    mockRunStructured.mockResolvedValueOnce({
      extractedClaims: ["Advanced mechanism uses foundation."],
      factualOrLogicalErrors: [],
      unexplainedJargon: [],
      rubricChecks: [{ point: "Core", met: true, evidenceOrGap: "Solid." }],
      socraticFollowUp: "Edge case?",
      constructiveFeedback: "Crisp.",
      score: 0.9,
      pass: true,
    });
    const passRes = await aliceAgent
      .post("/api/feynman/evaluate")
      .set("X-Toolbox-Kit", "feynman-pr2-kit")
      .send({
        nodeId: "n-child",
        explanation: "First-principles derivation of Advanced Concept.",
      })
      .expect(200);
    expect(passRes.body.implicit_credit_count).toBeGreaterThanOrEqual(1);
    expect(passRes.body.implicitCredit?.nodesCredited).toContain("n-p1");

    // 3) Low score on n-child queues remediation when prerequisite card is shaky/due
    db.prepare(
      `UPDATE flashcards SET next_review = ?, interval = 2, stability = 2
       WHERE ownerId = ? AND id = ?`,
    ).run(tenDaysAgo, aliceId, prereqCardId);

    mockRunStructured.mockResolvedValueOnce({
      extractedClaims: [],
      factualOrLogicalErrors: ["Confuses foundation invariant."],
      unexplainedJargon: ["Magic box"],
      rubricChecks: [{ point: "Core", met: false, evidenceOrGap: "Missed." }],
      socraticFollowUp: "What guarantees safety?",
      constructiveFeedback: "Revisit foundation.",
      score: 0.35,
      pass: false,
    });
    const failRes = await aliceAgent
      .post("/api/feynman/evaluate")
      .set("X-Toolbox-Kit", "feynman-pr2-kit")
      .send({
        nodeId: "n-child",
        explanation: "Hand-wavy magic box answer.",
      })
      .expect(200);
    expect(failRes.body.remediation?.length).toBeGreaterThanOrEqual(1);

    // Tenant scoping check on feynman_attempts: Alice has 3 rows, Bob has 0
    const aliceAttempts = db
      .prepare(
        "SELECT id, node_id, score FROM feynman_attempts WHERE ownerId = ? AND kit_id = ?",
      )
      .all(aliceId, aliceKitId) as Array<{ id: string; node_id: string | null; score: number }>;
    const bobAttempts = db
      .prepare("SELECT id FROM feynman_attempts WHERE ownerId = ?")
      .all(bobId) as Array<{ id: string }>;
    expect(aliceAttempts).toHaveLength(3);
    expect(bobAttempts).toHaveLength(0);
    expect(scopeForOwnerId(aliceId).ownerId).toBe(aliceId);
    expect(bobAgent).toBeDefined();
  });

  it("prioritizes remediation > due/lapsed > learning > new in graph node/track sessions", async () => {
    const kitRes = await aliceAgent
      .get("/api/graph")
      .expect(200);
    expect(Array.isArray(kitRes.body.nodes)).toBe(true);
    expect(Array.isArray(kitRes.body.nodes[0]?.unsatisfiedPrereqs)).toBe(true);

    const deckRes = await aliceAgent
      .post("/api/decks")
      .send({ name: "Graph Priority Deck" })
      .expect(201);
    const deckId = deckRes.body.id as string;

    // Create 25 new cards first on node `cdn`
    for (let i = 0; i < 25; i++) {
      await aliceAgent
        .post(`/api/decks/${deckId}/cards`)
        .send({ front: `New CDN ${i}`, back: `Back ${i}`, node_id: "cdn" })
        .expect(201);
    }

    // Create 1 due review card and 1 remediation card on `cdn`
    const dueCardRes = await aliceAgent
      .post(`/api/decks/${deckId}/cards`)
      .send({ front: "Due CDN Card", back: "Due Back", node_id: "cdn" })
      .expect(201);
    const remCardRes = await aliceAgent
      .post(`/api/decks/${deckId}/cards`)
      .send({ front: "Remediation CDN Card", back: "Rem Back", node_id: "cdn" })
      .expect(201);

    const pastIso = new Date(Date.now() - 3600_000).toISOString();
    db.prepare(
      `UPDATE flashcards SET state = 2, stability = 5, interval = 5, next_review = ?
       WHERE ownerId = ? AND id = ?`,
    ).run(pastIso, aliceId, dueCardRes.body.id);

    const kitRow = db
      .prepare("SELECT kit_id FROM decks WHERE ownerId = ? AND id = ?")
      .get(aliceId, deckId) as { kit_id: string };
    db.prepare(
      `INSERT INTO remediation_queue (ownerId, kit_id, card_id, source_card_id, node_id, node_name, reason)
       VALUES (?, ?, ?, ?, 'cdn', 'CDN', 'Prerequisite gap')`,
    ).run(aliceId, kitRow.kit_id, remCardRes.body.id, dueCardRes.body.id);

    const sessionRes = await aliceAgent
      .post("/api/graph/nodes/cdn/session")
      .expect(200);
    const ids = (sessionRes.body.cards as Array<{ id: string }>).map((c) => c.id);
    expect(ids).toHaveLength(20);
    expect(ids[0]).toBe(remCardRes.body.id);
    expect(ids[1]).toBe(dueCardRes.body.id);
  });
});
