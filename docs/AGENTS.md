# Toolbox v2 — Agent Instructions & Architecture Reference

> **For AI agents**: Read this file before modifying the codebase.

---

## Project Identity

**Toolbox** is a self-hosted, multi-tenant AI study platform organized around a **Library** of portable, AI-synthesized learning **Kits** (with **System Design** seeded as an Official Starter Kit).

- By default (`AUTH_REQUIRED=false`), Toolbox runs with zero friction under an implicit local owner (`local@toolbox.local`).
- Operators can secure any instance into multi-user mode (`AUTH_REQUIRED=true` or **Settings → Secure This Instance**) with `scrypt` passwords, HttpOnly cookie sessions (`toolbox_session`), Passkeys (`@simplewebauthn/*`), OIDC SSO (`openid-client`), personal `tbk_` API tokens, online SQLite backups, and audit logging.

---

## Tech Stack

| Layer | Choice | Notes |
|---|---|---|
| Runtime | Node.js ≥ 26 (`node server/index.ts`) | Native TypeScript type-stripping — no server build step |
| Contracts | TypeScript + Zod v4 (`shared/`) | Runtime-pure (`scripts/tenant-lint.mjs` blocks `node:*` and `react` imports) |
| Frontend | React 19 + Vite 8 + React Router 8 | Zustand stores in `src/stores/` |
| Styling | Tailwind v4 semantic `@theme` (`src/theme.css`) + legacy CSS (`src/index.css`) | WCAG 2.1 AA contrast verified by `scripts/contrast-audit.mjs` and `src/__tests__/theme_contrast.test.ts` |
| Icons | `lucide-react` | Consistent icon set |
| Diagrams & Math | `@xyflow/react` + `dagre`, strict `mermaid`, sanitized `language-svg`, bundled `katex` | Canvas + Knowledge Graph DAG + inline constructive figures |
| Database & RAG | SQLite (`better-sqlite3`, WAL + `foreign_keys = ON`) + `sqlite-vec` + `FTS5` | Tenant-scoped via branded `Scope`; local ONNX embeddings in persistent worker |
| MCP | `@modelcontextprotocol/sdk` (`POST /api/mcp`) | Stateless Streamable HTTP authenticated via `tbk_` bearer tokens |
| Lint & Gates | `oxlint`, `tsc --noEmit`, `scripts/tenant-lint.mjs` | Run together via `npm run lint` |

---

## Modularity & Tenancy Rules (Enforced in CI)

1. **One-Way `platform/` Boundary**:
   - Reusable self-hosted infrastructure lives in `server/platform/*` and `shared/platform/*` (`auth`, `tenancy`, `crypto`, `audit`, `mail`, `settings`, `net`, `db`, `archive`, `workers`, `ai`).
   - Toolbox domain code lives in `server/kits/*`, `server/compiler/*`, `server/srs/*`, `server/graph/*`, `server/mcp/*`, `server/search/*`, `server/ai/*`, `server/routes/*`, and `shared/kits/*`.
   - Domain imports `platform/`; **`platform/` never imports domain** (enforced by `scripts/tenant-lint.mjs`).
2. **Single `server/appConfig.ts` for Brand Constants**:
   - Keep app-specific identifiers (`APP_SLUG`, `SESSION_COOKIE`, `TOKEN_PREFIX = "tbk_"`, `SECRET_KEY_ENV = "TOOLBOX_SECRET_KEY"`, `DEFAULT_PORT = 3100`) centralized in `server/appConfig.ts`.
3. **Branded `Scope` + `tenant-lint` on Every Owned Table**:
   - Every HTTP route touching user-owned tables (`kits`, `guide_content`, `guide_dogears`, `guide_highlights`, `chat_starters`, `decks`, `flashcards`, `remediation_queue`, `drills`, `drill_attempts`, `feynman_attempts`, `boards`, `board_critiques`, `chat_sessions`, `kit_sources`, `kit_source_chunks`, `episodic_memory`, `study_sessions`, `user_learning_profile`, `user_ai_settings`, `rag_chunks`) MUST extract `const scope = scopeOf(req)` and filter SQL with `ownerId = ?` (`scope.ownerId`).
   - `npm run lint:tenant` statically checks every SQL string in `server/**/*.ts` that names an owned table (DDL excluded). Only add `// tenant-lint: allow <reason>` on genuine instance-wide admin/migration queries with a clear explanation.
4. **Encrypted Credentials at Rest (`secretBox`)**:
   - Never store plaintext API keys, OIDC secrets, or SMTP passwords in SQLite. Seal with `sealCredential()` / `secretBox.seal()` (`AES-256-GCM` keyed by `TOOLBOX_SECRET_KEY` or `<DATA_DIR>/secret.key`).
5. **Co-Located Subsystem Schemas**:
   - Platform tables live in `initPlatformSchema(db)` (`server/platform/db/platformSchema.ts`); Kit/study tables and legacy v1→v2 automatic migration live in `initKitsSchema(db)` (`server/kits/kitsSchema.ts`) plus `ensureHybridSearchTables(db)` (`server/search/hybridSearch.ts`), orchestrated by `server/db.ts`.
6. **Semantic `@theme` Tokens & WCAG AA Contrast**:
   - New `.tsx` views use Contrack-compatible semantic Tailwind v4 tokens (`bg-surface`, `bg-surface-container`, `bg-surface-container-lowest`, `text-on-surface`, `text-on-surface-variant`, `bg-primary`, `text-on-primary`, `text-on-primary-wash`, `text-ai`, `text-on-ai-wash`, `border-outline-variant`, `text-danger`, `text-success`, `text-warning`).
   - `src/theme.css` is the single source of color tokens. Every text/surface and pill-wash pair must stay ≥ 4.5:1 in both dark and light modes (`npm run audit:contrast` and `src/__tests__/theme_contrast.test.ts` parse `src/theme.css` directly).

---

## Key Directories

```
shared/
├── mcpTools.ts             # MCP tool catalog & safety annotations
├── platform/               # Shared Auth, Admin & AI Capability Router Zod v4 schemas
└── kits/
    ├── kitSkeleton.ts      # Canonical .toolbox-kit.json v1 schema + pure DAG helpers
    └── systemDesignKit.ts  # Official System Design Starter Kit skeleton

server/
├── appConfig.ts            # Centralized brand/cookie/env/model constants
├── app.ts                  # Express app factory (used by index.ts and supertest)
├── index.ts                # Production/dev HTTP server entrypoint
├── db.ts                   # SQLite initialization + subsystem schema runner
├── platform/               # Reusable auth, tenancy, secretBox, archive, workers, AI router
├── kits/                   # Multi-tenant Kit tables, .toolbox-kit.json & .toolbox-backup.zip I/O
├── compiler/               # 4-Stage Deep Research Kit Compiler & Living Kit expansion
├── ai/engine.ts            # Multi-provider AI engine + capability routing + BYOK resolution
├── srs/                    # Pure-TS FSRS-6 21-weight scheduler + anti-sycophancy grading
├── graph/                  # Retrievability health, FIRe-Lite upward credit & downward remediation
├── search/hybridSearch.ts  # FTS5 + sqlite-vec Reciprocal Rank Fusion (RRF) search
├── mcp/                    # Stateless Streamable HTTP MCP server (/api/mcp)
└── routes/                 # Tenant-scoped Express routers

src/
├── App.tsx                 # React Router route definitions
├── theme.css               # Tailwind v4 semantic @theme tokens (dark + light)
├── index.css               # Legacy design system classes (.btn, .card, .sidebar, etc.)
├── components/auth/        # AuthGate.tsx + useAuth() context
├── components/settings/    # Account, Passkeys, BYOK, Capability Router, tbk_ Tokens & Admin UI
├── pages/                  # Library, NewKitStudio, KitPath, Drills, Review, Chat, Guide, Canvas, etc.
├── stores/                 # Zustand global state (appStore, useKitStore, useTimerStore, useCalcStore, useCommitStore)
└── utils/                  # API clients (api.ts, authApi.ts, compilerApi.ts, pedagogyApi.ts, aiSettingsApi.ts), sanitizeSvg.ts, markdownPreprocess.ts
```

---

## Commands

```bash
npm run dev                        # Concurrent Vite (:5173) + Express (:3100)
npm run lint                       # oxlint + tsc --noEmit + tenant-lint
npm run audit:contrast             # Static WCAG 2.1 AA contrast audit
npm test                           # Vitest unit + supertest integration suite
npm run test:coverage              # Vitest with v8 coverage
npm run test:e2e                   # Playwright end-to-end suite
npm run build                      # Production Vite frontend bundle
npm run check:bundle               # Enforce Initial JS/CSS and lazy-chunk gzip budgets
npm run test:load                  # Production load and soak test (requires build)
npm run brand                      # Regenerate docs/brand/* and public/* brand assets
npm run reset-password -- <user>   # CLI temporary password reset for locked-out operators
```

---

## Common Gotchas (Preserve These)

1. **SRS state after edits**: After saving card content via the card browser, re-fetch the full deck (`decksApi.get(deckId)`) to sync FSRS-6 state back to the UI.
2. **Board auto-save vs manual save**: Boards auto-save after 3 seconds of inactivity. New boards (tracked in `unsavedIds` in `BuilderPage.tsx`) are NOT auto-saved until first manual save.
3. **Chat panel state**: Each page (`guide`, `builder`, `study`) has its own chat panel state in `appStore.chatOpen`. Toggle with `toggleChat(page)`.
4. **Streaming abort**: Always pass an `AbortController.signal` to `chatApi.stream()` so users can stop generation.
5. **Toast notifications**: Use `addToast({ type: 'success'|'error'|'info', message: '...' })` from `useAppStore` for user feedback. Never use `alert()`.
6. **Two board shapes**: `appStore` holds whiteboard state in React Flow shape (`position: {x,y}`, `data: {...}`, `source`/`target`), while SQLite and templates persist `{x, y, from, to}` (plus optional `mode` and edge `label` for Novakian concept maps). Convert ONLY at boundaries via `src/components/builder/boardModel.ts`.
7. **Global `svg { max-width: 100% }` reset**: React Flow's edge SVGs collapse to zero width without `.react-flow svg { max-width: none }` in `src/index.css` — keep that override intact, and keep bare-element resets inside `@layer base` so Tailwind v4 utilities win cleanly.
8. **Persistent ONNX worker (`cpuHost.ts`)**: Never terminate/respawn the `worker_threads` worker once `onnxruntime-node` has initialized in-process, because unloading native ONNX C++ bindings crashes V8 on thread re-entry.
