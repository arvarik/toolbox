import { Router } from "express";
import db from "../db.ts";
import { resolveKitById } from "../kits/kitContext.ts";
import { asyncHandler, NotFoundError, ValidationError } from "../platform/net/errors.ts";
import { scopeOf } from "../platform/tenancy/scope.ts";
import {
  hybridSearch,
  syncDomainSourcesToRag,
  type RagChunkKind,
} from "../search/hybridSearch.ts";
import logger from "../utils/logger.ts";

const router = Router();

const VALID_KINDS = new Set<RagChunkKind>([
  "guide",
  "flashcard",
  "source_chunk",
  "episodic",
]);
const MAX_SEARCH_QUERY_LEN = 500;

function escapeLikePattern(term: string): string {
  return `%${term.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
}

router.get(
  "/",
  asyncHandler(async (req, res) => {
    const scope = scopeOf(req);
    const {
      q,
      kitId: rawKitId,
      kit: rawKitParam,
      kinds: rawKinds,
      limit: rawLimit,
    } = req.query;

    if (!q || typeof q !== "string" || q.trim() === "") {
      res.json({
        flashcards: [],
        guideContent: [],
        boards: [],
        decks: [],
        chunks: [],
      });
      return;
    }

    const trimmed = q.trim();
    if (trimmed.length > MAX_SEARCH_QUERY_LEN) {
      throw new ValidationError(
        `Search query must be ${MAX_SEARCH_QUERY_LEN} characters or fewer`,
      );
    }
    const headerVal = req.headers["x-toolbox-kit"];
    const headerSlug = Array.isArray(headerVal) ? headerVal[0] : headerVal;
    const rawSelector =
      typeof rawKitId === "string" && rawKitId.trim()
        ? rawKitId.trim()
        : typeof rawKitParam === "string" && rawKitParam.trim()
          ? rawKitParam.trim()
          : typeof headerSlug === "string" && headerSlug.trim()
            ? headerSlug.trim()
            : undefined;

    let kitId: string | undefined;
    if (
      rawSelector &&
      rawSelector.toLowerCase() !== "all" &&
      rawSelector !== "*"
    ) {
      const resolved = resolveKitById(db, scope, rawSelector);
      if (!resolved) {
        throw new NotFoundError("Kit", rawSelector);
      }
      kitId = resolved.id;
    }

    const kinds =
      typeof rawKinds === "string" && rawKinds.trim()
        ? rawKinds
            .split(",")
            .map((s) => s.trim() as RagChunkKind)
            .filter((k) => VALID_KINDS.has(k))
        : undefined;

    let limit = 10;
    if (rawLimit !== undefined && rawLimit !== "") {
      if (typeof rawLimit !== "string") {
        throw new ValidationError("limit must be a positive integer");
      }
      const parsedLimit = Number(rawLimit.trim());
      if (!Number.isFinite(parsedLimit) || !Number.isInteger(parsedLimit) || parsedLimit < 1) {
        throw new ValidationError("limit must be a positive integer");
      }
      limit = Math.min(parsedLimit, 50);
    }

  try {
    await syncDomainSourcesToRag(db, scope, kitId);
    const chunks = await hybridSearch(db, scope, trimmed, {
      kitId,
      kinds,
      limit,
    });

    const likePattern = escapeLikePattern(trimmed);
    const k = kitId ?? null;

    const kitRows = db
      .prepare("SELECT id, slug, name, skeleton_json FROM kits WHERE ownerId = ?")
      .all(scope.ownerId) as Array<{
      id: string;
      slug: string;
      name: string;
      skeleton_json: string;
    }>;
    const kitMetaById = new Map<
      string,
      { slug: string; name: string; canvas: "none" | "concept" | "architecture" }
    >();
    for (const r of kitRows) {
      let canvas: "none" | "concept" | "architecture" = "architecture";
      try {
        const parsed = JSON.parse(r.skeleton_json) as {
          capabilities?: { canvas?: string };
        };
        const c = parsed?.capabilities?.canvas;
        if (c === "none" || c === "concept" || c === "architecture") {
          canvas = c;
        }
      } catch {
        // Use default canvas capability when skeleton JSON is malformed
      }
      kitMetaById.set(r.id, { slug: r.slug, name: r.name, canvas });
    }

    const withKitMeta = (row: Record<string, unknown>, rawKitIdVal: unknown) => {
      const resolvedKitId = typeof rawKitIdVal === "string" && rawKitIdVal ? rawKitIdVal : undefined;
      const meta = resolvedKitId ? kitMetaById.get(resolvedKitId) : undefined;
      return {
        ...row,
        ...(resolvedKitId ? { kit_id: resolvedKitId } : {}),
        ...(meta ? { kit_slug: meta.slug } : {}),
      };
    };

    // Hydrate hybrid flashcard hits first, then supplement with substring LIKE matches
    const cardIdsFromHybrid = chunks
      .filter((c) => c.kind === "flashcard")
      .map((c) => c.sourceRefId);

    const flashcardsMap = new Map<string, Record<string, unknown>>();
    if (cardIdsFromHybrid.length > 0) {
      const ph = cardIdsFromHybrid.map(() => "?").join(", ");
      const rows = db
        .prepare(
          `SELECT f.id, f.deck_id, f.front, f.back, f.state, d.name AS deck_name, d.kit_id
           FROM flashcards f
           LEFT JOIN decks d ON d.id = f.deck_id AND d.ownerId = f.ownerId
           WHERE f.ownerId = ? AND f.id IN (${ph})`,
        )
        .all(scope.ownerId, ...cardIdsFromHybrid) as Array<
        Record<string, unknown>
      >;
      const byId = new Map(rows.map((r) => [String(r.id), r]));
      for (const id of cardIdsFromHybrid) {
        const row = byId.get(id);
        if (row) {
          const { kit_id: rawK, ...rest } = row;
          flashcardsMap.set(id, withKitMeta(rest, rawK));
        }
      }
    }

    const likeCards = db
      .prepare(
        `SELECT f.id, f.deck_id, f.front, f.back, f.state, d.name AS deck_name, d.kit_id
         FROM flashcards f
         LEFT JOIN decks d ON d.id = f.deck_id AND d.ownerId = f.ownerId
         WHERE f.ownerId = ? AND (? IS NULL OR d.kit_id = ?)
           AND (f.front LIKE ? ESCAPE '\\' OR f.back LIKE ? ESCAPE '\\')
         LIMIT 10`,
      )
      .all(scope.ownerId, k, k, likePattern, likePattern) as Array<
      Record<string, unknown>
    >;

    for (const c of likeCards) {
      const id = String(c.id);
      if (!flashcardsMap.has(id) && flashcardsMap.size < 10) {
        const { kit_id: rawK, ...rest } = c;
        flashcardsMap.set(id, withKitMeta(rest, rawK));
      }
    }

    // Hydrate hybrid guide hits in one batched query, then supplement with substring LIKE matches
    const guideMap = new Map<string, Record<string, unknown>>();
    const guideRefs: Array<{
      key: string;
      kitId: string;
      pillarId: string;
      topicId: string;
      sectionId: string;
    }> = [];
    for (const chunk of chunks) {
      if (chunk.kind !== "guide") continue;
      const parts = chunk.sourceRefId.split(":");
      if (parts.length < 3) continue;
      const [pillar_id, topic_id, ...rest] = parts;
      const section_id = rest.join(":");
      if (!pillar_id || !topic_id || !section_id) continue;
      guideRefs.push({
        key: `${chunk.kitId}:${chunk.sourceRefId}`,
        kitId: chunk.kitId,
        pillarId: pillar_id,
        topicId: topic_id,
        sectionId: section_id,
      });
    }
    if (guideRefs.length > 0) {
      const tupleConds = guideRefs
        .map(() => "(kit_id = ? AND pillar_id = ? AND topic_id = ? AND section_id = ?)")
        .join(" OR ");
      const tupleParams: string[] = [];
      for (const g of guideRefs) {
        tupleParams.push(g.kitId, g.pillarId, g.topicId, g.sectionId);
      }
      const guideRows = db
        .prepare(
          `SELECT kit_id, pillar_id, topic_id, section_id, content
           FROM guide_content
           WHERE ownerId = ? AND content IS NOT NULL AND trim(content, ' ' || char(9) || char(10) || char(13)) != '' AND (${tupleConds})`,
        )
        .all(scope.ownerId, ...tupleParams) as Array<Record<string, unknown>>;
      const bySlot = new Map(
        guideRows.map((r) => [
          `${r.kit_id}:${r.pillar_id}:${r.topic_id}:${r.section_id}`,
          withKitMeta(
            {
              pillar_id: r.pillar_id,
              topic_id: r.topic_id,
              section_id: r.section_id,
              content: r.content,
            },
            r.kit_id,
          ),
        ]),
      );
      for (const ref of guideRefs) {
        const hit = bySlot.get(ref.key);
        if (hit) guideMap.set(ref.key, hit);
      }
    }

    const likeGuides = db
      .prepare(
        `SELECT kit_id, pillar_id, topic_id, section_id, content
         FROM guide_content
         WHERE ownerId = ? AND (? IS NULL OR kit_id = ?)
           AND content IS NOT NULL AND trim(content, ' ' || char(9) || char(10) || char(13)) != ''
           AND (content LIKE ? ESCAPE '\\' OR section_id LIKE ? ESCAPE '\\' OR topic_id LIKE ? ESCAPE '\\')
         LIMIT 10`,
      )
      .all(scope.ownerId, k, k, likePattern, likePattern, likePattern) as Array<
      Record<string, unknown>
    >;

    for (const g of likeGuides) {
      const key = `${g.kit_id}:${g.pillar_id}:${g.topic_id}:${g.section_id}`;
      if (!guideMap.has(key) && guideMap.size < 10) {
        guideMap.set(
          key,
          withKitMeta(
            {
              pillar_id: g.pillar_id,
              topic_id: g.topic_id,
              section_id: g.section_id,
              content: g.content,
            },
            g.kit_id,
          ),
        );
      }
    }

    const boardRows = db
      .prepare(
        `SELECT id, kit_id, name
         FROM boards
         WHERE ownerId = ? AND (? IS NULL OR kit_id = ?) AND name LIKE ? ESCAPE '\\'
         LIMIT 10`,
      )
      .all(scope.ownerId, k, k, likePattern) as Array<{
      id: string;
      kit_id: string;
      name: string;
    }>;
    const boards = boardRows.map((b) => {
      const meta = kitMetaById.get(b.kit_id);
      return {
        id: b.id,
        name: b.name,
        kit_id: b.kit_id,
        ...(meta ? { kit_slug: meta.slug, kit_canvas: meta.canvas } : {}),
      };
    });

    const deckRows = db
      .prepare(
        `SELECT id, kit_id, name, description, tags
         FROM decks
         WHERE ownerId = ? AND (? IS NULL OR kit_id = ?)
           AND (name LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\' OR tags LIKE ? ESCAPE '\\')
         LIMIT 10`,
      )
      .all(scope.ownerId, k, k, likePattern, likePattern, likePattern) as Array<{
      id: string;
      kit_id: string;
      name: string;
      description: string | null;
      tags: string | null;
    }>;
    const decks = deckRows.map((d) =>
      withKitMeta(
        {
          id: d.id,
          name: d.name,
          description: d.description,
          tags: d.tags,
        },
        d.kit_id,
      ),
    );

    const sourceChunkIds = chunks
      .filter((c) => c.kind === "source_chunk")
      .map((c) => c.sourceRefId);
    const sourceIdByChunkId = new Map<string, string>();
    if (sourceChunkIds.length > 0) {
      const ph = sourceChunkIds.map(() => "?").join(", ");
      const srcRows = db
        .prepare(
          `SELECT id, source_id FROM kit_source_chunks WHERE ownerId = ? AND id IN (${ph})`,
        )
        .all(scope.ownerId, ...sourceChunkIds) as Array<{
        id: string;
        source_id: string;
      }>;
      for (const sr of srcRows) {
        sourceIdByChunkId.set(sr.id, sr.source_id);
      }
    }

    const enrichedChunks = chunks.map((c) => {
      const meta = kitMetaById.get(c.kitId);
      return {
        ...c,
        ...(meta ? { kitSlug: meta.slug, kitName: meta.name } : {}),
        ...(c.kind === "source_chunk"
          ? { sourceId: sourceIdByChunkId.get(c.sourceRefId) ?? null }
          : {}),
      };
    });

    res.json({
      flashcards: [...flashcardsMap.values()],
      guideContent: [...guideMap.values()],
      boards,
      decks,
      chunks: enrichedChunks,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logger.error("[search] Error running global search:", msg);
    res.status(500).json({ message: "Failed to run global search" });
  }
  }),
);

export default router;
