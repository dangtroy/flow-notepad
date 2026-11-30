# Flow redesign: Today, Clients, Stream, smarter composer, learning, nudges

Branch `redesign-today`, cut from `self-host` (the version live at
flow.dangtroy.workers.dev). Each phase is committed separately. Production is
only touched by additive database changes; the new UI ships to a preview URL.

## What exists today (and what's reused)

| Area | Today | Reuse |
|---|---|---|
| App | TanStack Start (React 19) on a Cloudflare Worker; Supabase Postgres + auth with row-level security | Same |
| AI | **Runs in the Worker**, not Supabase edge functions: `src/lib/ai.server.ts` (OpenAI-compatible, Gemini 3.1 Flash-Lite), `organize.server.ts` (tagging, task + due-date detection, new-tag suggestions), `cleanup.server.ts` (light rewrite) | New AI work is added as Worker server functions and Worker routes, so there is one place AI lives and one set of secrets |
| Stream | `src/routes/_authenticated/index.tsx`: burst-grouped notes, replies, tasks/reminders/saved views, link cards, attention strip | Moved to `/stream` unchanged in behaviour |
| Sidebar | Stream / Tasks / Saved + tag tree | Shown on Stream only |
| Composer | TipTap editor, `#tag` autocomplete, reminder chip, "Clean before sending" switch, Clean & send, drafts | Becomes the Raw · Light · Smart composer |
| Revision history | `messages.original_content(_html)`, `message_revisions` trigger, Restore original | Every AI cleanup keeps the raw text the same way |
| Tags | `tags` (+ groups, maturity, positive/negative examples, exclusion hints), `message_tags`, `tag_suggestions`, `tag_feedback` | Clients are tags; feedback tables feed learning |
| Tasks | Tag in the "Tasks" group + `due_at`, `task_messages` view | Same |
| Link previews | `getLinkPreview` + oEmbed | Add favicon; track "opened" for Saved links |

## Design system

Dark slate `#1B1E27`, surfaces `#232733`, borders `#3A4054`, accent `#AEB7FF`,
warning `#F2A65A`, overdue `#F07A6A`. Instrument Sans for anything written by
the user; IBM Plex Mono for AI output and metadata (times, counts,
suggestions, flags). Client colour only on tags and dots. Hover controls never
shift layout; touch targets are at least 44px.

## Database (all additive; nothing dropped or rewritten)

- `tags.is_client boolean` (null = automatic: any tag outside the Tasks group with notes). Editable in Settings.
- `messages.embedding vector(768)`, `messages.link_opened_at`, `messages.metadata.entities` (people, amounts, order numbers, codes, urls, dates).
- `client_profiles` (tag_id, aliases, people, products, recurring_tasks, cadence_days, linger_days, notes).
- `glossary` (term → expansion, kind: client | person | shorthand, source: learned | user, hits).
- `ai_feedback` (kind: cleanup_edit | tag_added | tag_removed | suggestion_rejected | undo | nudge_dismissed | nudge_accepted, before/after JSON, processed_at).
- `nudges` (kind: lingering | follow_up | missing_detail | duplicate_task | duplicate_tag | conflicting_dates, question, payload, score, status, snooze_until, dedupe_key).
- RPC `match_messages(query_embedding, notepad, k)` with an HNSW index.
- `pgvector`, `pg_cron` and `pg_net` extensions.

## New server functions and routes (Worker)

- `smartCleanup`: stronger model, on send only. Gets glossary, client profiles and the most similar past notes; returns split notes with tasks, dates and entities.
- `lightCleanup`: the existing cheap rewrite, with a guard that falls back to Raw if the result drifts in meaning (large length change, lost URLs or numbers).
- `embedMessage`: runs after organize.
- `getToday`, `getClientsOutline`, `listNudges`, `actOnNudge`, `memory` CRUD, `logFeedback`.
- `POST /api/internal/nightly` (shared secret): folds feedback into profiles and glossary, backfills embeddings, recomputes nudges. Called daily by Supabase `pg_cron` → `pg_net`. On-save checks run inline after organize.
- Live client hint: computed in the browser from tags, aliases and glossary. No AI call per keystroke.

## Models and cost

Light uses `AI_MODEL` (Gemini 3.1 Flash-Lite). Smart uses `AI_MODEL_SMART`
(default `gemini-3.6-flash`, falling back to `AI_MODEL` if that errors), only
on send, with results cached per draft. Embeddings use `gemini-embedding-001`,
truncated to 768 dimensions.

## Risks

- **One shared database:** the preview and production use the same Supabase project. Migrations are additive and the preview writes only to new tables and columns. Test notes made in the preview appear in production.
- **Model names drift** (one has already 404'd): every model call falls back to the base model.
- **Smart splitting** could misfile a thought: preview before send, Esc keeps raw, and Undo cleanup restores the original.
- **Free-tier AI limits:** nightly work is batched and capped.
- **Privacy masking** is regex-based (addresses, phone numbers), so it can miss things or over-mask.
