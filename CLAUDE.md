# CLAUDE.md

Guidance for coding agents working in **All Novel Can Be Galgame** — a locally-deployable AI workbench that converts Chinese txt novels into playable visual novels (Web Preview + Ren'Py export). It is a faithful narrative-to-VN converter, not a creative rewriting tool (dialogue retention >= 95%, non-original text <= 5%).

## Commands

pnpm workspace (`pnpm@9.15.4`) + Turborepo. Root scripts (`package.json`):

- `pnpm verify` — full `turbo build && turbo test`
- `pnpm build` / `pnpm test` / `pnpm typecheck` / `pnpm lint`
- `pnpm smoke:dry` / `pnpm smoke:real` — E2E chapter pipeline smoke checks
- `pnpm cache:adopt` / `pnpm cache:prune` — stage cache utilities
- `pnpm --filter @novel2gal/api dev` — Express API + SQLite (`PORT`, default `3002`)
- `pnpm --filter @novel2gal/workbench dev` — React 19 + Vite 6 SPA (`5173`)
- All packages run **Vitest** (`vitest run`). ESLint is not configured (`lint` runs `tsc --noEmit`).

## Architecture (v2)

```
Novel (.txt)
   │
   ├─► Pass 0: BookCastingAgent → WorldBible v2.0 (characters, visualSpec, locations)
   │
   ▼
Pure-TS ChapterRunner (packages/pipeline/src/runner/chapter-runner.ts)
   └─ Structure → NarrativeParsing → Attribution → SceneSegmentation
      → VNMapping → FidelityReview → VisualPrompt → StageCompiler (8 exprs, BGM, framing)
   │
   ▼
VN Script IR v1.2 (packages/ir — 11 step types, runtime Zod single source of truth)
   │
   ├─► packages/export   (Ren'Py project builder: GameBuilder)
   └─► packages/runtime  (Web Preview playback engine)
```

- **Pure-TS Orchestrator**: LangGraph and ChromaDB/RAG were removed. `packages/pipeline` orchestrates stages directly with file-backed stage caching (`stage-cache.ts`), `Semaphore` scene concurrency, and `StageCompiler` post-processing (`packages/pipeline/src/compiler/stage-compiler.ts`).
- **Cross-chapter Consistency**: `consistency_review` runs cross-chapter via `POST /projects/:id/consistency/run`.
- **Asset Pipeline (`packages/asset`)**: Extracts manifest -> generates backgrounds & character expression sheets (white-backdrop alpha matting in `alpha-processor.ts`) -> caches under `data/projects/<id>/assets/images/` -> syncs into Ren'Py `game/images/`.

## Monorepo & Single Sources of Truth

- `apps/api/` — Express REST backend (`routes/projects.ts`, `scenes.ts`, `config.ts`, `export.ts`, `auto-export.ts`, `progress.ts`, `assets.ts`), `PipelineTaskQueue`, `asset-generation-service.ts`.
- `apps/workbench/` — 5-step creator workbench routes under `/projects/:projectId/`:
  `overview` -> `bible` -> `director` -> `art` -> `preview` (plus `tasks` and global `/config`).
- `packages/core/` — Domain types, SQLite/app models, and `sanitizeAssetId` (SSOT in `constants/ids.ts`). Also owns `CANONICAL_EXPRESSIONS` (8 studio expressions in `domain/world-bible.ts`).
- `packages/ir/` — **Authoritative runtime IR v1.2 schema** (`VNScriptSchema`, `validateIR`, 11 step types: `bg`, `show`, `hide`, `narration`, `say`, `thought`, `pause`, `transition`, `action`, `scene_description`, `bgm`). Type parity with `packages/core/src/domain/vn-script.ts` is enforced by compile-time check in `packages/export/src/__test__/renpy-v12-export.test.ts`.
- `packages/agents/` — Pure AI stage functions + `EXPRESSION_MAP` / `normalizeExpression` (`LEGACY_M5_EXPRESSIONS` in `shared/expression-map.ts`).
- `packages/providers/` — `FetchLLMProvider` (sole LLM transport), Image providers (`agnes-image`, `siliconflow-image`, `zhipu-image`, `openai-image`, `custom-image`), and video interfaces.
- `packages/storage/` — SQLite (`better-sqlite3`, `busy_timeout = 5000`) + filesystem repositories + evidence retention (`pruneEvidenceFiles`).
- `packages/pipeline/`, `packages/asset/`, `packages/export/`, `packages/runtime/`, `packages/evaluation/`.

## Runtime Config & Routing

- **3-Slot Model Config** (`apps/api/src/config/index.ts`): `textDirector`, `textFast` (including `local-sft` / Ollama fallback), and `imageCloud`.
- **Network / DNS**: `dns.setDefaultResultOrder("ipv4first")` in `apps/api/src/index.ts` prevents IPv6 TLS hangs behind proxies/VPNs — keep it.
- **Channel & Scene IDs**: L0 structure emits bare `chapter_0001`; project persistence scopes to `{projectId}_chapter_{index}`. WorldBible v2.0 (`world_bible.json`) is strictly project-scoped.

## Stage Cache & Snapshot Gates

`packages/pipeline/src/stages/stage-cache.ts` keys cache entries on `{stage, stageVersion, inputHash, promptHash, model}`.

- Changing stage logic, output schemas, or compiler/post-processing **requires** bumping the stage version in `STAGE_VERSIONS` (`packages/pipeline/src/stages/types.ts`).
- Regenerate guarded test snapshots cleanly when intentionally changing gated code/schemas:
  - `UPDATE_SCHEMA_SNAPSHOT=1` -> `schema-version-snapshot.test.ts` (`schema-hashes.json`)
  - `UPDATE_STAGE_SOURCE_SNAPSHOT=1` -> `stage-source-version-gate.test.ts` (`stage-source-hashes.json`)
- Input completeness is checked by `stage-cache-key-sensitivity.test.ts`.

## Evidence Retention & Runtime Data Safety

- **Evidence files (I3)**: LLM parse failures write raw evidence under `data/projects/{pid}/logs/`. `pruneEvidenceFiles` (`packages/storage/src/filesystem/evidence-retention.ts`) clears chapter evidence on terminal success or `waiting_review`, keeps the 最近 3 份 files per `(chapterId, stage)`, and caps project logs at 50MB (`N2G_PROJECT_LOGS_MAX_BYTES`). **隐私警告：证据文件含小说原文片段，分享日志或提 issue 前不要原样粘贴。**
- **Runtime `data/` hygiene**: `data/` is git-ignored except `data/prompts/*.md`, `data/eval/*`, `data/evaluation/*`, and `data/config/model-profiles.example.json`. Never commit `app.db`, `projects/`, or caches.
- **SQLite safety**: Stop the API server before touching `.db` files; `-wal`/`-shm` files must travel with their `.db`. Never run `git checkout --`, `git restore`, or `git reset --hard` on runtime paths.

## Documentation

Tracked repository documentation is indexed in `docs/README.md`:
- `docs/design/产品定位与原则.txt`
- `docs/design/核心Agent评测指标与验收标准.txt`
- `docs/plans/architecture-v2-optimization-plan.md`
- `docs/training/model_cards.md`, `docs/training/TRAINING_LOG.md`
