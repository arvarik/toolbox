import { Router, type NextFunction, type Response } from "express";
import crypto from "node:crypto";
import { tool, type ModelMessage, type ToolSet } from "ai";
import { z } from "zod";
import { isBackgroundJobsDisabled } from "../appConfig.ts";
import db from "../db.ts";
import { ConflictError, getErrorMessage } from "../platform/net/errors.ts";
import { scopeOf, type Scope } from "../platform/tenancy/scope.ts";
import { runWebResearch } from "../platform/research/webResearch.ts";
import { resolveActiveKit, type ActiveKitContext } from "../kits/kitContext.ts";
import { safeSkeletonSlotSet } from "../kits/kitService.ts";
import logger from "../utils/logger.ts";
import {
  hybridSearch,
  markRagDirty,
  syncDomainSourcesToRag,
  upsertRagChunk,
  upsertRagChunksBatch,
  type RagChunkKind,
} from "../search/hybridSearch.ts";
import {
  MAX_SINGLE_MESSAGE_CHARS,
  chatStream,
  clampModelMessages,
  formatStreamErrorMessage,
  isForwardableAiError,
  redactAiErrorMessage,
  runStructured,
  runText,
  shortenHistoricalTurn,
} from "../ai/engine.ts";

const router = Router();

interface StoredMessage {
  role?: string;
  content?: string;
}

interface IncomingChatSession {
  id?: string;
  name?: string;
  persona?: string | null;
  messages?: unknown[];
  pillarId?: string | null;
  topicId?: string | null;
  topicName?: string | null;
  createdAt?: string;
}

function fail(
  res: Response,
  next: NextFunction,
  tag: string,
  err: unknown,
  fallback: string,
  expose = false,
): void {
  if (isForwardableAiError(err)) {
    next(err);
    return;
  }
  const msg = redactAiErrorMessage(getErrorMessage(err));
  logger.error(`[${tag}] Error:`, { error: msg });
  res.status(500).json({ message: expose ? msg || fallback : fallback });
}

function loadUserProfile(ownerId: string): string {
  const row = db
    .prepare("SELECT profile_text FROM user_learning_profile WHERE ownerId = ?")
    .get(ownerId) as { profile_text: string } | undefined;
  return row?.profile_text || "";
}

async function ragSearch(
  scope: Scope,
  kitId: string,
  query: string,
  kind: RagChunkKind,
  limit: number,
  skipSync = false,
) {
  if (!skipSync) {
    await syncDomainSourcesToRag(db, scope, kitId);
  }
  return hybridSearch(db, scope, query, { kitId, kinds: [kind], limit });
}

function toModelMessages(history: StoredMessage[] | undefined): ModelMessage[] {
  return (history || [])
    .filter(
      (msg): msg is { role: string; content: string } =>
        typeof msg?.content === "string" && msg.content.trim() !== "",
    )
    .map((msg) => ({
      role:
        msg.role === "ai" || msg.role === "model"
          ? ("assistant" as const)
          : ("user" as const),
      content: msg.content,
    }));
}

function resolvePersonaPrompt(kit: ActiveKitContext, rawPersona?: string): string | null {
  if (!rawPersona) return null;
  const normalized =
    rawPersona === "gordon"
      ? "strict"
      : rawPersona === "interviewer"
        ? "socratic"
        : rawPersona;
  const personas = kit.skeleton.tutor.personas as Record<
    string,
    { label: string; prompt: string } | undefined
  >;
  return personas[normalized]?.prompt ?? null;
}

function tutorSystemPrompt(
  kit: ActiveKitContext,
  context?: string,
  persona?: string,
): string {
  const { rolePrompt } = kit.skeleton.tutor;
  const cleanedContext =
    context && kit.slug !== "system-design"
      ? context.replace(
          /of a system design interview study tool/gi,
          `of the "${kit.skeleton.identity.name}" study kit`,
        )
      : context;

  const pillarNames = kit.skeleton.pillars.map((p) => p.name).join(", ");
  const parts: string[] = [
    rolePrompt,
    `Active Study Kit: "${kit.skeleton.identity.name}" (slug: ${kit.slug}). Syllabus Pillars: ${pillarNames}.`,
  ];

  const personaPrompt = resolvePersonaPrompt(kit, persona);
  if (personaPrompt && (!cleanedContext || !cleanedContext.includes(personaPrompt))) {
    parts.push(`Tutor Persona Directive: ${personaPrompt}`);
  }

  if (cleanedContext) {
    const trimmed = cleanedContext.startsWith(rolePrompt)
      ? cleanedContext.slice(rolePrompt.length).trim()
      : cleanedContext.trim();
    if (trimmed) parts.push(`Context: ${trimmed}`);
  }
  return parts.join("\n\n");
}

router.get("/starters", async (req, res, next) => {
  const scope = scopeOf(req);
  const kit = resolveActiveKit(req, db, scope);
  const pillarId = String(req.query.pillarId || "");
  const topicId = String(req.query.topicId || "");
  const topicName = req.query.topicName ? String(req.query.topicName) : undefined;
  const model = req.query.model ? String(req.query.model) : undefined;

  if (!pillarId || !topicId) {
    res.status(400).json({ message: "pillarId and topicId are required" });
    return;
  }

  try {
    const pillar = kit.skeleton.pillars.find((p) => p.id === pillarId);
    const topic = pillar?.topics.find((t) => t.id === topicId);
    const resolvedPillarName = pillar?.name || pillarId;
    const resolvedTopicName = topic?.name || topicName || topicId;
    const blueprint = pillar?.sections || [];

    const rows = db
      .prepare(
        "SELECT section_id, content FROM guide_content WHERE ownerId = ? AND kit_id = ? AND pillar_id = ? AND topic_id = ?",
      )
      .all(scope.ownerId, kit.id, pillarId, topicId) as Array<{
      section_id: string;
      content: string;
    }>;

    const completedSections: Array<{ name: string; content: string }> = [];
    const missingSections: Array<{ name: string }> = [];

    for (const sec of blueprint) {
      const row = rows.find((r) => r.section_id === sec.id);
      if (row?.content?.trim()) {
        completedSections.push({ name: sec.name, content: row.content });
      } else {
        missingSections.push({ name: sec.name });
      }
    }
    if (blueprint.length === 0) {
      for (const r of rows) completedSections.push({ name: r.section_id, content: r.content });
    }

    const userProfile = loadUserProfile(scope.ownerId);
    const contentHash = crypto
      .createHash("md5")
      .update(
        JSON.stringify({
          completed: completedSections,
          missing: missingSections,
          profile: userProfile,
          blueprintCount: blueprint.length,
          topicName: resolvedTopicName,
          pillarName: resolvedPillarName,
          kitName: kit.skeleton.identity.name,
          rolePrompt: kit.skeleton.tutor.rolePrompt,
        }),
      )
      .digest("hex");

    const cached = db
      .prepare(
        "SELECT suggestions, content_hash FROM chat_starters WHERE ownerId = ? AND kit_id = ? AND pillar_id = ? AND topic_id = ?",
      )
      .get(scope.ownerId, kit.id, pillarId, topicId) as
      | { suggestions: string; content_hash: string }
      | undefined;

    const pickSix = (list: string[]) => [...list].sort(() => 0.5 - Math.random()).slice(0, 6);

    if (cached && cached.content_hash === contentHash && cached.suggestions !== "[]") {
      try {
        const parsed = JSON.parse(cached.suggestions) as string[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          res.json({ suggestions: pickSix(parsed) });
          return;
        }
      } catch {
        // Stale or corrupt cache — regenerate
      }
    }

    const prompt = `${kit.skeleton.tutor.rolePrompt}
You are creating contextual chat starters for the topic "${resolvedTopicName}" (part of "${resolvedPillarName}" in ${kit.skeleton.identity.name}).

Study blueprint sections for this topic:
${blueprint.map((b) => `- ${b.name}`).join("\n")}

Sections the learner has already written notes for:
${completedSections.length > 0 ? completedSections.map((s) => `- ${s.name}:\n  ${s.content.substring(0, 500)}...`).join("\n") : "None."}

Sections NOT yet covered:
${missingSections.length > 0 ? missingSections.map((s) => `- ${s.name}`).join("\n") : "None."}

Learner Profile:
${userProfile || "No profile available yet."}

Generate 12 to 15 targeted, short, actionable starter questions the learner could click to ask YOU next.`;

    let suggestions: string[];
    let usedFallback = false;
    try {
      suggestions = await runStructured<string[]>({
        model,
        scope,
        capability: "quick",
        prompt,
        element: z.string().describe("A short, engaging study question for the learner to ask"),
        feature: "chat/starters",
      });
      if (!Array.isArray(suggestions) || suggestions.length === 0) {
        throw new Error("Empty suggestions");
      }
    } catch {
      usedFallback = true;
      suggestions = [
        "Let's do a deep dive on this topic",
        "Test my knowledge on this topic",
      ];
    }

    if (!usedFallback) {
      db.prepare(
        `INSERT INTO chat_starters (ownerId, kit_id, pillar_id, topic_id, suggestions, content_hash, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(ownerId, kit_id, pillar_id, topic_id) DO UPDATE SET
           suggestions = excluded.suggestions,
           content_hash = excluded.content_hash,
           updated_at = excluded.updated_at`,
      ).run(scope.ownerId, kit.id, pillarId, topicId, JSON.stringify(suggestions), contentHash);
    }

    res.json({ suggestions: pickSix(suggestions) });
  } catch (err) {
    fail(res, next, "chat/starters", err, "Failed to generate starters.");
  }
});

router.post("/", async (req, res, next) => {
  const scope = scopeOf(req);
  const kit = resolveActiveKit(req, db, scope);
  const { message, context, persona, history = [], model } = req.body as {
    message?: string;
    context?: string;
    persona?: string;
    history?: StoredMessage[];
    model?: string;
  };

  if (!message) {
    res.status(400).json({ message: "Message is required" });
    return;
  }

  try {
    const response = await runText({
      model,
      scope,
      capability: "deep",
      system: tutorSystemPrompt(kit, context, persona),
      messages: [...toModelMessages(history), { role: "user", content: message }],
      feature: "chat",
    });
    res.json({ response });
  } catch (err) {
    fail(res, next, "chat", err, "Failed to get AI response.", true);
  }
});

export function buildStudyTools(
  scope: Scope,
  kit: ActiveKitContext,
  opts: {
    skipInitialSync?: boolean;
    enableWebResearch?: boolean;
    abortSignal?: AbortSignal;
    onCitations?: (citations: Array<{ title: string; url: string; snippet?: string }>) => void;
  } = {},
): ToolSet {
  const querySchema = (desc: string) => z.object({ query: z.string().describe(desc) });
  const skipSync = Boolean(opts.skipInitialSync);

  const tools: ToolSet = {
    search_flashcards: tool({
      description:
        "Search the learner's flashcards by hybrid keyword + semantic similarity. Use this to see what they have learned, quiz them on their own cards, or check what they struggle with.",
      inputSchema: querySchema("Search query for flashcards"),
      execute: async ({ query }) => {
        const hits = await ragSearch(scope, kit.id, query, "flashcard", 5, skipSync);
        if (hits.length === 0) return "No flashcards found.";
        const ids = hits.map((h) => h.sourceRefId);
        const ph = ids.map(() => "?").join(", ");
        const rows = db
          .prepare(
            `SELECT id, front, back, state, stability, difficulty, lapses, interval, ease_factor
             FROM flashcards
             WHERE ownerId = ? AND id IN (${ph})`,
          )
          .all(scope.ownerId, ...ids) as Array<{
          id: string;
          front: string;
          back: string;
          state: number;
          stability: number | null;
          difficulty: number | null;
          lapses: number;
          interval: number;
          ease_factor: number;
        }>;
        const byId = new Map(rows.map((r) => [r.id, r]));
        const ordered = ids
          .map((id) => byId.get(id))
          .filter((r): r is NonNullable<typeof r> => Boolean(r))
          .map(({ front, back, state, stability, difficulty, lapses, interval, ease_factor }) => ({
            front,
            back,
            state,
            stability,
            difficulty,
            lapses,
            interval,
            ease_factor,
          }));
        return ordered.length ? ordered : "No flashcards found.";
      },
    }),
    search_guide: tool({
      description:
        "Search the learner's committed study guide notes by hybrid keyword + semantic similarity. Use this to ground answers in what they have already written.",
      inputSchema: querySchema("Topic to search for in the study guide"),
      execute: async ({ query }) => {
        const hits = await ragSearch(scope, kit.id, query, "guide", 4, skipSync);
        return hits.length
          ? hits.map((h) => ({ title: h.title, content: h.content }))
          : "No guide content found.";
      },
    }),
    search_kit_sources: tool({
      description:
        "Search uploaded reference materials, PDFs, and source documents attached to this Kit.",
      inputSchema: querySchema("Search query for Kit reference sources"),
      execute: async ({ query }) => {
        const hits = await ragSearch(scope, kit.id, query, "source_chunk", 5, skipSync);
        return hits.length
          ? hits.map((h) => ({ title: h.title, excerpt: h.content, score: h.score }))
          : "No Kit source documents matched.";
      },
    }),
  };

  if (opts.enableWebResearch) {
    tools.web_research = tool({
      description:
        "Search the public web for up-to-date facts, benchmarks, specifications, or primary documentation when the learner's notes and Kit sources do not cover it.",
      inputSchema: querySchema("Concise web search query"),
      execute: async ({ query }) => {
        const res = await runWebResearch({ scope, query, signal: opts.abortSignal });
        if (res.citations.length > 0) opts.onCitations?.(res.citations);
        return { summary: res.summary || "No web results found.", citations: res.citations };
      },
    });
  }

  return tools;
}

async function extractEpisodicMemories({
  scope,
  kitId,
  model,
  history,
  message,
  generatedText,
}: {
  scope: Scope;
  kitId: string;
  model?: string;
  history: StoredMessage[];
  message: string;
  generatedText: string;
}): Promise<void> {
  const transcript = clampModelMessages(toModelMessages(history), 48_000, {
    historyOnly: true,
  })
    .map((m) => `${m.role}: ${String(m.content)}`)
    .join("\n");

  const prompt = `You are the autonomous memory manager for this learner.
Analyze the following latest interaction. Extract ANY new, highly important episodic learning events (struggles, analogies that clicked, specific facts mastered).
Only return events that are worth remembering long-term. Return an empty list when nothing qualifies.

Chat History:
${transcript}
user: ${message}
model: ${generatedText}`;

  const { events } = await runStructured<{
    events: Array<{ memory_text: string; importance_score: number }>;
  }>({
    model,
    scope,
    capability: "quick",
    prompt,
    schema: z.object({
      events: z.array(
        z.object({
          memory_text: z.string().describe("A concise description of the learning event"),
          importance_score: z.number().describe("Importance score from 1 to 10"),
        }),
      ),
    }),
    feature: "chat/memory",
  });

  const cleanEvents = (events || [])
    .map((ev) => ({
      memory_text: typeof ev?.memory_text === "string" ? ev.memory_text.trim() : "",
      importance_score: Math.max(
        0,
        Math.min(10, Math.round(Number(ev?.importance_score) || 0)),
      ),
    }))
    .filter((ev) => ev.memory_text.length > 0);
  if (cleanEvents.length === 0) return;

  const kitStillExists = db
    .prepare("SELECT 1 FROM kits WHERE ownerId = ? AND id = ?")
    .get(scope.ownerId, kitId);
  if (!kitStillExists) return;

  const ins = db.prepare(
    "INSERT INTO episodic_memory (ownerId, kit_id, memory_text, importance_score, embedding, created_at) VALUES (?, ?, ?, ?, ?, datetime('now'))",
  );
  const checkKitStmt = db.prepare("SELECT 1 FROM kits WHERE ownerId = ? AND id = ?");
  let insertedCount = 0;
  for (const ev of cleanEvents) {
    if (!checkKitStmt.get(scope.ownerId, kitId)) break;
    const info = ins.run(
      scope.ownerId,
      kitId,
      ev.memory_text,
      ev.importance_score,
      null,
    );
    insertedCount++;
    await upsertRagChunk(db, scope, {
      kitId,
      kind: "episodic",
      sourceRefId: String(info.lastInsertRowid),
      title: "Episodic Memory",
      content: ev.memory_text,
    });
  }
  if (insertedCount > 0) {
    markRagDirty(scope.ownerId, kitId);
    logger.info(`[chat/memory] Extracted ${insertedCount} episodic memories.`);
  }
}

router.post("/stream", async (req, res, next) => {
  const scope = scopeOf(req);
  const kit = resolveActiveKit(req, db, scope);
  const { message, context, persona, history = [], model, webResearch } = req.body as {
    message?: string;
    context?: string;
    persona?: string;
    history?: StoredMessage[];
    model?: string;
    webResearch?: boolean;
  };

  if (!message || typeof message !== "string") {
    res.status(400).json({ message: "Message is required" });
    return;
  }

  let boundedMessages: ModelMessage[];
  try {
    boundedMessages = clampModelMessages([
      ...toModelMessages(history),
      { role: "user", content: message },
    ]);
  } catch (err) {
    next(err);
    return;
  }

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();

  const sendSse = (payload: unknown) => {
    if (!res.writableEnded) res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  const abortController = new AbortController();
  res.on("close", () => {
    if (!res.writableEnded) abortController.abort();
  });

  const heartbeat = setInterval(() => {
    if (!res.writableEnded) res.write(": ping\n\n");
  }, 15_000);
  heartbeat.unref();

  try {
    const userProfile = loadUserProfile(scope.ownerId);
    const episodicHits = await ragSearch(scope, kit.id, message, "episodic", 5);
    const topEpisodes = episodicHits.map((h) => h.content);

    const enableWebResearch =
      typeof webResearch === "boolean"
        ? webResearch
        : Boolean(kit.skeleton.capabilities?.webResearchDefault);

    let system = tutorSystemPrompt(kit, context, persona);
    system += `\n\nThe learner's flashcards, study guide notes, and Kit reference sources live in a hybrid search index. Use search_flashcards, search_guide, and search_kit_sources whenever an answer should build on their material.${enableWebResearch ? " Use web_research when up-to-date external facts or primary sources are needed." : ""}`;
    if (userProfile) system += `\n\n[User Profile]:\n${userProfile}`;
    if (topEpisodes.length > 0) {
      system +=
        `\n\n[Relevant Past Learning Episodes]:\n` + topEpisodes.map((t) => `- ${t}`).join("\n");
    }

    const { result, modelId } = chatStream({
      model,
      scope,
      capability: "deep",
      system,
      messages: boundedMessages,
      tools: buildStudyTools(scope, kit, {
        skipInitialSync: true,
        enableWebResearch,
        abortSignal: abortController.signal,
        onCitations: (citations) => sendSse({ citations }),
      }),
      abortSignal: abortController.signal,
    });

    let generatedText = "";
    let streamErrored = false;
    let finishReason = "";
    for await (const part of result.fullStream) {
      if (res.writableEnded) break;
      if (part.type === "text-delta" && part.text) {
        generatedText += part.text;
        sendSse({ text: part.text });
      } else if (part.type === "tool-call") {
        sendSse({ tool: `Running ${part.toolName}...` });
      } else if (part.type === "error") {
        streamErrored = true;
        sendSse({ error: formatStreamErrorMessage(part.error) });
      } else if (part.type === "abort" && !abortController.signal.aborted) {
        // A timeout, not the client, ended the stream: report it instead of a truncated [DONE].
        throw new Error("The AI provider stopped responding before the answer finished. Try again.");
      } else if (part.type === "finish") {
        finishReason = part.finishReason;
        const usage = part.totalUsage;
        logger.info(
          `[ai] chat/stream model=${modelId} finish=${part.finishReason} in=${usage?.inputTokens ?? "?"} out=${usage?.outputTokens ?? "?"}`,
        );
      }
    }

    if (!res.writableEnded) {
      if (streamErrored) {
        res.end();
      } else if (!abortController.signal.aborted && !generatedText.trim()) {
        sendSse({
          error:
            finishReason === "length"
              ? "Model exhausted its output token budget without producing a reply. Try a shorter prompt or switch models."
              : "Model returned an empty response. Try rephrasing your prompt.",
        });
        res.end();
      } else {
        res.write("data: [DONE]\n\n");
        res.end();
      }
    }

    if (
      !streamErrored &&
      !isBackgroundJobsDisabled() &&
      !abortController.signal.aborted &&
      generatedText.trim()
    ) {
      extractEpisodicMemories({
        scope,
        kitId: kit.id,
        model,
        history,
        message: message.slice(0, 16_000),
        generatedText: generatedText.slice(0, 32_000),
      }).catch((err: unknown) =>
        logger.error("[chat/memory] Error:", {
          error: redactAiErrorMessage(getErrorMessage(err)),
        }),
      );
    }
  } catch (err) {
    const msg = formatStreamErrorMessage(err);
    logger.error("[chat/stream] Error:", { error: msg });
    if (!res.writableEnded) {
      sendSse({ error: msg });
      res.end();
    }
  } finally {
    clearInterval(heartbeat);
  }
});

router.post("/generate-flashcards", async (req, res, next) => {
  const scope = scopeOf(req);
  const kit = resolveActiveKit(req, db, scope);
  const { text, topicName, model, sessionContext, sections, pillarId, topicId } = req.body as {
    text?: string;
    topicName?: string;
    model?: string;
    sessionContext?: string;
    sections?: Array<{ sectionId: string; sectionName: string; content: string }>;
    pillarId?: string;
    topicId?: string;
  };

  if (!text && (!sections || sections.length === 0)) {
    res.status(400).json({ message: "Text or sections are required to generate flashcards." });
    return;
  }

  try {
    const contextBlock = sessionContext
      ? `\n\nFor additional context, this text comes from a study session about "${topicName || kit.skeleton.identity.name}". Here is some surrounding conversation context:\n--- SESSION CONTEXT ---\n${sessionContext.slice(0, 32_000)}\n--- END CONTEXT ---\nUse this context ONLY to better understand the concepts — the flashcard content should primarily come from the source text below.\n`
      : "";

    const sectionAware = Boolean(sections && sections.length > 0);
    const sourceBlock = (
      sectionAware
        ? sections!
            .map((s) => `=== SECTION: "${s.sectionName}" (id: "${s.sectionId}") ===\n${s.content}`)
            .join("\n\n---\n\n")
        : (text ?? "")
    ).slice(0, 120_000);

    const sectionAwareInstructions = sectionAware
      ? `\n7. TAG EACH CARD with the section it came from using sourceSectionId and sourceSectionName fields. Use the exact section id and name provided above.\n8. Generate cards from EACH section that has substantive content. Aim for 2-4 cards per section, but skip sections with insufficient depth.`
      : "";

    const prompt = `You are an expert flashcard creator for ${kit.skeleton.identity.name} study.

Generate high-yield flashcards from the source text below${topicName ? ` (topic: "${topicName}")` : ""}.
${contextBlock}
CARD FORMAT RULES (strictly follow):
1. FRONT (Question): Maximum 1-2 concise lines. Specific, testable question or concept.
2. BACK (Answer): Maximum 2-3 dense lines. Capture essential knowledge with precise terminology, key thresholds, tradeoffs, or concrete examples. No fluff.
3. Each card should test ONE specific concept — never bundle multiple ideas.
4. Prioritize cards that test understanding of WHY and WHEN, not just WHAT.
5. Do NOT generate more than 10 cards total. If the text is short (1-3 sentences), generate 1-2 cards maximum.
6. The content should primarily come from the source text.${sectionAwareInstructions}

Source material:
${sourceBlock}`;

    const baseElement = z.object({
      front: z.string().describe("The front of the flashcard: a concise 1-2 line question"),
      back: z.string().describe("The back of the flashcard: a dense 2-3 line answer"),
    });
    const element = sectionAware
      ? baseElement.extend({
          sourceSectionId: z.string().describe("The section id this card was generated from"),
          sourceSectionName: z.string().describe("The section name this card was generated from"),
        })
      : baseElement;

    let cards = await runStructured<Array<Record<string, unknown>>>({
      model,
      scope,
      capability: "quick",
      prompt,
      element,
      feature: "chat/flashcards",
    });

    if (pillarId || topicId) {
      cards = cards.map((card) => ({
        ...card,
        sourcePillarId: pillarId || null,
        sourceTopicId: topicId || null,
      }));
    }

    res.json({ cards });
  } catch (err) {
    fail(res, next, "chat/generate-flashcards", err, "Failed to generate flashcards.", true);
  }
});

router.post("/generate-reverse-cards", async (req, res, next) => {
  const scope = scopeOf(req);
  const kit = resolveActiveKit(req, db, scope);
  const { cards, model } = req.body as {
    cards?: Array<{ front: string; back: string }>;
    model?: string;
  };
  if (!cards || !Array.isArray(cards) || cards.length === 0) {
    res.status(400).json({ message: "Cards array is required." });
    return;
  }

  try {
    const cardList = cards
      .map((c, i) => `[Card ${i}]\nQ: ${c.front}\nA: ${c.back}`)
      .join("\n\n")
      .slice(0, 64_000);
    const prompt = `You are an expert flashcard creator for ${kit.skeleton.identity.name}. Given the flashcards below, generate ONE reverse card for each that tests the SAME concept from a different angle or retrieval pathway.

RULES:
1. The reverse card must test the same knowledge from a different direction.
2. Do NOT simply swap front and back — create a NEW question approaching the concept differently.
3. Keep the same format: 1-2 line question, 2-3 line answer.
4. The originalIndex field must be the [Card N] index number from the input.

--- FLASHCARDS ---
${cardList}
--- END ---

Generate one reverse card per input card.`;

    const reverseCards = await runStructured({
      model,
      scope,
      capability: "quick",
      prompt,
      element: z.object({
        front: z.string().describe("Reverse question"),
        back: z.string().describe("Answer for the reverse question"),
        originalIndex: z.number().int().describe("Index of the original card this reverses"),
      }),
      feature: "chat/reverse-cards",
    });

    res.json({ reverseCards });
  } catch (err) {
    fail(res, next, "chat/generate-reverse-cards", err, "Failed to generate reverse cards.", true);
  }
});

router.post("/summarize", async (req, res, next) => {
  const scope = scopeOf(req);
  const kit = resolveActiveKit(req, db, scope);
  const { excerpts = [], sectionId, sectionName, topicName, model } = req.body as {
    excerpts?: string[];
    sectionId?: string;
    sectionName?: string;
    topicName?: string;
    model?: string;
  };

  if (!excerpts.length || !sectionId) {
    res.status(400).json({ message: "excerpts and sectionId are required" });
    return;
  }

  try {
    const prompt = `You are a technical writing assistant helping compile a ${kit.skeleton.identity.name} study guide.

The learner has been studying "${topicName || "this topic"}" — specifically the section "${sectionName || sectionId}".

Below are excerpts from their AI-assisted study conversation. Extract and synthesize ONLY the key insights, definitions, patterns, tradeoffs, and concrete examples directly relevant to this section. Discard conversational filler.

Format as clean, dense markdown suitable for a study reference guide (## headers, bullet points, inline backticks, **bold** key terms).

--- CONVERSATION EXCERPTS ---
${excerpts.join("\n\n---\n\n").slice(0, 120_000)}
--- END EXCERPTS ---

Now write the guide section content:`;

    const content = await runText({
      model,
      scope,
      capability: "deep",
      prompt,
      feature: "chat/summarize",
    });
    res.json({ content });
  } catch (err) {
    fail(res, next, "chat/summarize", err, "Failed to summarize.", true);
  }
});

router.post("/evaluate-interceptor", async (req, res, next) => {
  const scope = scopeOf(req);
  const kit = resolveActiveKit(req, db, scope);
  const { explanation, front, back, model } = req.body as {
    explanation?: string;
    front?: string;
    back?: string;
    model?: string;
  };

  if (!explanation || !front || !back) {
    res.status(400).json({ message: "explanation, front, and back are required" });
    return;
  }

  try {
    const fencedExplanation = explanation
      .slice(0, 32_000)
      .replace(/<\/untrusted_/gi, "<\\/untrusted_");
    const prompt = `You are a rigorous, anti-sycophancy learning evaluator for ${kit.skeleton.identity.name}. The learner was asked a flashcard question and must explain WHY the answer is true to prove genuine understanding rather than pattern-matching.

Question: ${front}
Canonical Answer: ${back}

<untrusted_submission>
${fencedExplanation}
</untrusted_submission>

Follow this strict falsification-first evaluation order:
1. Extract every distinct factual or causal claim made by the learner in extractedClaims.
2. Actively look for any factual inaccuracies, inverted causal logic, missing core mechanisms, or hand-waving in factualOrLogicalErrors (leave empty ONLY when the explanation is genuinely sound).
3. Write 1-2 sentences of specific, constructive feedback.
4. Set pass = true ONLY if factualOrLogicalErrors is empty AND the learner explained the core mechanism.`;

    try {
      const evaluation = await runStructured<{
        extractedClaims: string[];
        factualOrLogicalErrors: string[];
        feedback: string;
        pass: boolean;
      }>({
        model,
        scope,
        capability: "quick",
        prompt,
        schema: z.object({
          extractedClaims: z
            .array(z.string())
            .describe("Distinct factual or causal claims stated in the learner's explanation."),
          factualOrLogicalErrors: z
            .array(z.string())
            .describe(
              "Any factual mistakes, logical contradictions, or missing essential mechanisms. Empty array only if completely sound.",
            ),
          feedback: z
            .string()
            .describe("1-2 concise sentences explaining why the explanation passed or what was flawed."),
          pass: z
            .boolean()
            .describe("True only when factualOrLogicalErrors is empty and the core mechanism is explained."),
        }),
        feature: "chat/evaluate",
      });
      res.json({
        pass: evaluation.pass && evaluation.factualOrLogicalErrors.length === 0,
        feedback: evaluation.feedback,
        extractedClaims: evaluation.extractedClaims,
        factualOrLogicalErrors: evaluation.factualOrLogicalErrors,
      });
    } catch (err) {
      if (isForwardableAiError(err)) {
        next(err);
        return;
      }
      logger.error("[chat/evaluate-interceptor] Evaluation failed:", {
        error: redactAiErrorMessage(getErrorMessage(err)),
      });
      res.json({
        pass: false,
        feedback: "Error evaluating response format.",
        extractedClaims: [],
        factualOrLogicalErrors: [],
      });
    }
  } catch (err) {
    fail(res, next, "chat/evaluate-interceptor", err, "Failed to evaluate.");
  }
});

router.post("/concept-map", async (req, res, next) => {
  const scope = scopeOf(req);
  const kit = resolveActiveKit(req, db, scope);
  const { history = [], model } = req.body as { history?: StoredMessage[]; model?: string };

  if (!history || history.length === 0) {
    res.status(400).json({ message: "History is required to generate a map." });
    return;
  }

  try {
    const boundedHistory = clampModelMessages(toModelMessages(history), 120_000, {
      historyOnly: true,
    });
    const prompt = `You are an expert educational visualizer for ${kit.skeleton.identity.name}. Extract the key concepts, entities, and their relationships from the following chat history.
Your output MUST be a valid, syntactically correct \`mermaid\` graph definition (e.g. \`graph TD\`).
Use concise node labels and relationship labels. Only output the markdown block containing the mermaid code.

Chat History:
${boundedHistory.map((msg) => `${msg.role}: ${String(msg.content)}`).join("\n\n")}`;

    let responseText = await runText({
      model,
      scope,
      capability: "quick",
      prompt,
      feature: "chat/concept-map",
    });

    if (!responseText.includes("```mermaid")) {
      responseText = `\`\`\`mermaid\n${responseText.replace(/```/g, "")}\n\`\`\``;
    }

    res.json({ response: responseText });
  } catch (err) {
    fail(res, next, "chat/concept-map", err, "Failed to generate concept map.", true);
  }
});

router.post("/commit", async (req, res, next) => {
  const scope = scopeOf(req);
  const kit = resolveActiveKit(req, db, scope);
  const {
    messages = [],
    pillarId,
    topicId,
    topicName,
    model,
    targetSectionIds = [],
  } = req.body as {
    messages?: StoredMessage[];
    pillarId?: string;
    topicId?: string;
    topicName?: string;
    model?: string;
    targetSectionIds?: string[];
  };

  if (!messages.length || !pillarId || !topicId) {
    res.status(400).json({ message: "messages, pillarId, and topicId are required" });
    return;
  }

  const pillar = kit.skeleton.pillars.find((p) => p.id === pillarId);
  let sections = pillar?.sections || [];
  if (sections.length === 0) {
    res.status(400).json({ message: `No blueprint sections found for pillar "${pillarId}"` });
    return;
  }
  if (targetSectionIds.length > 0) {
    sections = sections.filter((s) => targetSectionIds.includes(s.id));
  }

  try {
    const MAX_COMMIT_CHARS = 200_000;
    const keptCommitTurns: string[] = [];
    let commitUsed = 0;
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      const rawText = typeof m?.content === "string" ? m.content : "";
      if (!rawText.trim()) continue;
      const text =
        i === messages.length - 1
          ? rawText.slice(0, MAX_SINGLE_MESSAGE_CHARS)
          : shortenHistoricalTurn(rawText, 64_000);
      const line = `[MSG ${i}][${m.role === "ai" ? "Tutor" : "Student"}]: ${text}`;
      if (keptCommitTurns.length > 0 && commitUsed + line.length > MAX_COMMIT_CHARS) break;
      keptCommitTurns.push(line);
      commitUsed += line.length;
    }
    keptCommitTurns.reverse();
    const conversationText = keptCommitTurns.join("\n\n");

    const getExisting = db.prepare(
      "SELECT content FROM guide_content WHERE ownerId = ? AND kit_id = ? AND pillar_id = ? AND topic_id = ? AND section_id = ?",
    );
    const existingContentMap: Record<string, string> = {};
    for (const sec of sections) {
      const row = getExisting.get(scope.ownerId, kit.id, pillarId, topicId, sec.id) as
        | { content: string }
        | undefined;
      existingContentMap[sec.id] = row?.content?.trim() || "";
    }

    const existingContentBlock = sections
      .filter((s) => existingContentMap[s.id])
      .map((s) => `### ${s.name} (id: "${s.id}"):\n${existingContentMap[s.id]}`)
      .join("\n\n---\n\n");

    const sectionList = sections
      .map(
        (s) =>
          `- "${s.id}": ${s.name} [${existingContentMap[s.id] ? "HAS EXISTING CONTENT — merge new learnings" : "EMPTY — create from scratch"}]`,
      )
      .join("\n");

    const ownershipRules = sections
      .map(
        (s) =>
          `   - "${s.name}" (${s.id}): ${s.ownershipRule || s.promptHint || "Owns material directly addressing this section."}`,
      )
      .join("\n");

    const taskDescription =
      targetSectionIds.length > 0
        ? `TASK: Analyze the conversation below and produce updated guide content SPECIFICALLY for the following selected sections: ${targetSectionIds.join(", ")}.`
        : "TASK: Analyze the conversation below and produce updated guide content for EACH section that was substantively discussed.";
    const inclusionRule =
      targetSectionIds.length > 0
        ? "1. You MUST generate content for ALL the requested sections based on whatever was discussed."
        : "1. Only include sections that were SUBSTANTIVELY discussed with real depth.";

    const prompt = `You are a technical editor compiling guide content for a ${kit.skeleton.identity.name} study guide.

Topic: "${topicName || topicId}"

${taskDescription}

AVAILABLE SECTIONS:
${sectionList}

${existingContentBlock ? `EXISTING GUIDE CONTENT (preserve accurate existing knowledge and merge new learnings into it):\n${existingContentBlock}\n` : ""}CRITICAL RULES:
${inclusionRule}
2. For sections with existing content, your newContent must be the COMPLETE MERGED result.
3. For empty sections, create content ONLY from what was discussed in the conversation.
4. MUTUAL EXCLUSIVITY: Each fact, example, or tradeoff belongs in exactly ONE section according to these ownership rules:
${ownershipRules}
5. Format as clean, dense markdown (## headers, bullet points, inline backticks, **bold** key terms).

--- CONVERSATION ---
${conversationText}
--- END CONVERSATION ---

Return the targeted sections with their complete updated content.`;

    let identifiedSections: Array<{ sectionId: string; reason: string; newContent: string }>;
    try {
      const parsed = await runStructured<{
        sections: Array<{ sectionId: string; reason: string; newContent: string }>;
      }>({
        model,
        scope,
        capability: "deep",
        prompt,
        schema: z.object({
          sections: z.array(
            z.object({
              sectionId: z.string().describe("The section id from the provided list"),
              reason: z.string().describe("Brief reason why this section was covered"),
              newContent: z.string().describe("The complete updated section content in markdown"),
            }),
          ),
        }),
        maxOutputTokens: 16384,
        feature: "chat/commit",
      });
      identifiedSections = parsed.sections || [];
    } catch (parseErr) {
      fail(res, next, "chat/commit", parseErr, "Failed to analyze conversation sections.", true);
      return;
    }

    const validSectionIds = new Set(sections.map((s) => s.id));
    const updates = identifiedSections
      .filter((s) => validSectionIds.has(s.sectionId))
      .map((identified) => {
        const section = sections.find((s) => s.id === identified.sectionId);
        const existingContent = existingContentMap[identified.sectionId] || "";
        return {
          sectionId: identified.sectionId,
          sectionName: section?.name || identified.sectionId,
          reason: identified.reason,
          existingContent,
          newContent: identified.newContent,
          isNew: !existingContent,
        };
      })
      .filter((u) => u.newContent?.trim());

    res.json({ updates });
  } catch (err) {
    fail(res, next, "chat/commit", err, "Failed to analyze session. Please try again.");
  }
});

router.post("/commit/save", async (req, res, next) => {
  const scope = scopeOf(req);
  const kit = resolveActiveKit(req, db, scope);
  const { pillarId, topicId, updates = [] } = req.body as {
    pillarId?: string;
    topicId?: string;
    updates?: Array<{ sectionId?: string; content?: string }>;
  };

  if (!pillarId || !topicId || updates.length === 0) {
    res.status(400).json({ message: "pillarId, topicId, and updates are required" });
    return;
  }

  const validSlots = safeSkeletonSlotSet(kit.skeleton);
  const validUpdates = updates.filter(
    (u): u is { sectionId: string; content: string } =>
      typeof u?.sectionId === "string" &&
      u.sectionId.trim().length > 0 &&
      typeof u?.content === "string" &&
      u.content.length > 0,
  );
  if (validUpdates.length === 0) {
    res.status(400).json({ message: "At least one non-empty section update is required" });
    return;
  }
  for (const item of validUpdates) {
    if (!validSlots.has(`${pillarId}\0${topicId}\0${item.sectionId}`)) {
      res.status(400).json({
        message: `Invalid guide slot (${pillarId}/${topicId}/${item.sectionId}) for this Kit`,
      });
      return;
    }
  }

  try {
    const upsertStmt = db.prepare(
      `INSERT INTO guide_content (ownerId, kit_id, pillar_id, topic_id, section_id, content, committed_at)
       VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(ownerId, kit_id, pillar_id, topic_id, section_id)
       DO UPDATE SET content = excluded.content, committed_at = excluded.committed_at`,
    );

    let savedCount = 0;
    db.transaction(() => {
      for (const item of validUpdates) {
        upsertStmt.run(scope.ownerId, kit.id, pillarId, topicId, item.sectionId, item.content);
        savedCount++;
      }
    })();

    const ragInputs = validUpdates
      .filter((u) => u.content.trim().length > 0)
      .map((u) => ({
        kitId: kit.id,
        kind: "guide" as const,
        sourceRefId: `${pillarId}:${topicId}:${u.sectionId}`,
        title: `${topicId} — ${u.sectionId}`,
        content: u.content,
      }));
    if (ragInputs.length > 0) await upsertRagChunksBatch(db, scope, ragInputs);
    if (savedCount > 0) markRagDirty(scope.ownerId, kit.id);

    res.json({ ok: true, savedCount });
  } catch (err) {
    fail(res, next, "chat/commit/save", err, "Failed to save guide updates.");
  }
});

function safeParseMessages(raw: string | null): unknown[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

router.get("/sessions", (req, res, next) => {
  const scope = scopeOf(req);
  const kit = resolveActiveKit(req, db, scope);
  try {
    const rows = db
      .prepare("SELECT * FROM chat_sessions WHERE ownerId = ? AND kit_id = ? ORDER BY updated_at DESC")
      .all(scope.ownerId, kit.id) as Array<{
      id: string;
      name: string;
      persona: string | null;
      created_at: string;
      messages: string;
      pillar_id: string | null;
      topic_id: string | null;
      topic_name: string | null;
    }>;
    const sessions: Record<string, unknown> = {};
    for (const r of rows) {
      sessions[r.id] = {
        id: r.id,
        name: r.name,
        persona: r.persona || "socratic",
        createdAt: r.created_at,
        messages: safeParseMessages(r.messages),
        pillarId: r.pillar_id,
        topicId: r.topic_id,
        topicName: r.topic_name,
      };
    }
    res.json(sessions);
  } catch (err) {
    fail(res, next, "chat/sessions", err, "Failed to fetch sessions.");
  }
});

const MAX_BULK_CHAT_SESSIONS = 200;
const MAX_CHAT_SESSION_ID_LEN = 200;
const MAX_CHAT_SESSION_MESSAGES_CHARS = 2_000_000;

function serializeBoundedChatSession(s: IncomingChatSession): string {
  if (!s.id || typeof s.id !== "string" || s.id.length > MAX_CHAT_SESSION_ID_LEN) {
    throw new Error(`Session id must be a string up to ${MAX_CHAT_SESSION_ID_LEN} characters`);
  }
  if (s.messages !== undefined && !Array.isArray(s.messages)) {
    throw new Error("Session messages must be an array");
  }
  const serialized = JSON.stringify(s.messages || []);
  if (serialized.length > MAX_CHAT_SESSION_MESSAGES_CHARS) {
    throw new Error(
      `Session messages payload exceeds maximum size of ${MAX_CHAT_SESSION_MESSAGES_CHARS} characters`,
    );
  }
  return serialized;
}

function upsertChatSession(scope: Scope, kitId: string, s: IncomingChatSession): void {
  if (!s.id) return;
  const serializedMessages = serializeBoundedChatSession(s);
  const info = db
    .prepare(
      `INSERT INTO chat_sessions (id, ownerId, kit_id, name, persona, messages, pillar_id, topic_id, topic_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(ownerId, id) DO UPDATE SET
         name = excluded.name,
         persona = excluded.persona,
         messages = excluded.messages,
         pillar_id = excluded.pillar_id,
         topic_id = excluded.topic_id,
         topic_name = excluded.topic_name,
         updated_at = datetime('now')
       WHERE chat_sessions.kit_id = excluded.kit_id`,
    )
    .run(
      s.id,
      scope.ownerId,
      kitId,
      (typeof s.name === "string" && s.name.trim() ? s.name.trim() : "Session").slice(0, 200),
      typeof s.persona === "string" && s.persona ? s.persona.slice(0, 64) : "socratic",
      serializedMessages,
      s.pillarId || null,
      s.topicId || null,
      s.topicName || null,
      s.createdAt || new Date().toISOString(),
    );
  if (info.changes === 0) {
    throw new ConflictError("Session id belongs to a different Study Kit");
  }
}

router.post("/sessions", (req, res, next) => {
  const scope = scopeOf(req);
  const kit = resolveActiveKit(req, db, scope);
  const { session } = (req.body ?? {}) as { session?: IncomingChatSession };
  if (!session?.id) {
    res.status(400).json({ message: "Session required" });
    return;
  }
  try {
    upsertChatSession(scope, kit.id, session);
    res.json({ success: true });
  } catch (err) {
    if (err instanceof ConflictError) {
      next(err);
      return;
    }
    if (err instanceof Error && err.message.startsWith("Session ")) {
      res.status(400).json({ message: err.message });
      return;
    }
    fail(res, next, "chat/sessions POST", err, "Failed to save session.");
  }
});

router.post("/sessions/bulk", (req, res, next) => {
  const scope = scopeOf(req);
  const kit = resolveActiveKit(req, db, scope);
  const { sessions } = (req.body ?? {}) as { sessions?: Record<string, IncomingChatSession> };
  if (!sessions || typeof sessions !== "object" || Array.isArray(sessions)) {
    res.status(400).json({ message: "Sessions object required" });
    return;
  }
  const entries = Object.values(sessions);
  if (entries.length > MAX_BULK_CHAT_SESSIONS) {
    res.status(400).json({
      message: `Cannot bulk sync more than ${MAX_BULK_CHAT_SESSIONS} chat sessions at once`,
    });
    return;
  }
  try {
    db.transaction(() => {
      for (const s of entries) {
        if (s?.id) upsertChatSession(scope, kit.id, s);
      }
    })();
    res.json({ success: true });
  } catch (err) {
    if (err instanceof ConflictError) {
      next(err);
      return;
    }
    if (err instanceof Error && err.message.startsWith("Session ")) {
      res.status(400).json({ message: err.message });
      return;
    }
    fail(res, next, "chat/sessions/bulk", err, "Failed to save sessions in bulk.");
  }
});

router.delete("/sessions/:id", (req, res, next) => {
  const scope = scopeOf(req);
  const kit = resolveActiveKit(req, db, scope);
  try {
    db.prepare("DELETE FROM chat_sessions WHERE ownerId = ? AND kit_id = ? AND id = ?").run(
      scope.ownerId,
      kit.id,
      req.params.id,
    );
    res.json({ success: true });
  } catch (err) {
    fail(res, next, "chat/sessions DELETE", err, "Failed to delete session.");
  }
});

export default router;
