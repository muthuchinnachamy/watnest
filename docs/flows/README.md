# Flow engine + industry packs

Part F of `docs/Phase0/INDUSTRY_FLOW_PACKS.md`. Two things live in this
system and it's easy to conflate them:

- **The flow engine** (`src/lib/flows/`) — a generic, DB-stored node
  graph runner. It knows nothing about "industry packs"; it just walks
  `flows`/`flow_nodes` rows.
- **Industry packs** (`src/lib/packs/`) — TypeScript configs that
  *author* a flow graph (via a simpler schema than raw `flow_nodes`)
  plus non-flow metadata (templates, default offers, catalog
  categories, lead stages). `apply-pack.ts` compiles a pack's flow
  into real `flows`/`flow_nodes` rows the engine then runs exactly
  like a hand-built one.

A hand-built flow (the pre-existing Flows BETA builder UI, `/flows`)
and a pack-sourced flow are indistinguishable to the engine once
compiled — the only difference is a `business_flows` row (which only
pack-sourced flows have) tracking which pack/flow key produced it and
any owner text overrides.

## How the engine works

Entry point: `dispatchInboundToFlows()` in `engine.ts`, called by the
WhatsApp webhook for every inbound message on an account that's opted
into the Flows beta. Order of decisions:

1. **`contacts.bot_paused_until`** (migration 038) — if set and in the
   future, the engine does nothing at all for this contact (no advance,
   no new run). Set by a `handover_to_staff` node or a Coexistence
   owner-reply echo. Fails open on a lookup error.
2. **An active run already exists for this contact?** →
   `handleReplyForActiveRun`. First checks per-wamid idempotency
   (`isDuplicateInbound` — a `reply_received` event already logged for
   this exact Meta message id on any of the contact's runs) so a Meta
   retry never double-advances. Then:
   - An interactive tap on a `send_buttons`/`send_list`/`show_catalog`
     node, or valid text on a `collect_input` node → captures the
     value into `flow_runs.vars`, resets `reprompt_count`, advances to
     the matched `next_node_key`.
   - A reply while sitting at a `wait` node → treated as "the wait is
     satisfied": cancels the node's pending scheduled job
     (`cancelPendingJobsForFlowRun`, `scheduled-jobs.ts`) and advances
     immediately, rather than making the customer sit through the
     fallback path for a node that never sent a prompt.
   - A pack-authored `collect_input` with its own `max_retries` on an
     invalid reply → reprompt (or resend `retry_text`) up to
     `max_retries` times, then hand off (`flows_runs.status =
     'handed_off'`, the conversation flips to `pending`).
   - Everything else → `runFallbackForReply` (`reply-fallback.ts`),
     which applies the flow's own `fallback_policy`
     (`ignore`/`reprompt`/`handoff` on each unmatched reply, then
     `handoff`/`end` once `max_reprompts` is exhausted — see
     `fallback.ts`). This is a `reprompt_count` policy, not a
     wall-clock throttle.
3. **No active run** → `findEntryFlow` (`trigger-matching.ts`) scans
   this user's `active` flows (oldest-created first) for one whose
   entry trigger matches. An **interactive reply** only ever matches a
   `button_id` trigger (never a keyword/first-message flow — those
   only match typed text). For typed text, the loop returns the
   *first* match in creation order — in practice this means creation
   order decides which flow wins when more than one could match, not a
   trigger-type priority tier. `qr_tag`/`ad_referral` triggers exist in
   the schema but aren't wired into this plain-text entry point yet
   (the payload threading from the webhook's QR/ad branches into here
   is pack-specific work that hasn't been done — see STATUS.md).
   `manual`/`inactivity` never auto-start from an inbound at all.
4. **Flow matched** → `startNewRun`: inserts a `flow_runs` row (a
   partial unique index makes two simultaneous starts for one contact
   collide safely — the loser's insert raises `23505` and is treated
   as "another webhook handled it"), bumps the flow's
   `execution_count` via an atomic RPC, then runs the advance loop from
   the entry node.

The **advance loop** (`advance-loop.ts`) walks auto-advancing node
types (`send_text`, `send_media`, `send_offer`, `tag_contact`,
`set_lead`, `notify_owner`, `schedule_template`, `condition`, `goto`,
...) in one in-memory pass — `loadAllNodes` fetches the whole flow's
nodes in a single SELECT so a long auto-advancing chain costs one
round trip, not one per node — and stops only at a node that needs
customer input (`collect_input`, `send_buttons`, `send_list`,
`show_catalog`) or a terminal one (`end`, `handover_to_staff`, `wait`).
Each node type's actual work (sending the WhatsApp message, writing to
`leads`, scheduling a job, ...) lives in `node-handlers.ts` /
`node-handlers-catalog.ts` / `node-executors.ts` — split out of
`engine.ts`/`advance-loop.ts` to stay under the file-size budget.

**Scheduling**: `wait` and `schedule_template` nodes write a row to
`flow_scheduled_jobs` (migration 061) instead of acting immediately.
`runFlowScheduledJobsCron` (`scheduled-jobs.ts`), hit by a cron-driven
API route, claims due jobs with a conditional UPDATE (no literal
`SELECT ... FOR UPDATE SKIP LOCKED` — PostgREST can't issue one) and
runs them. `cancelPendingJobsForFlowRun` cancels every still-pending
job for one flow run — called both when a reply arrives while a `wait`
is pending (above) and when Part D4's leads view moves a lead to a
terminal stage (Won/Lost/Completed).

**The 24h service window** (`service-window.ts`,
`isConversationWithinServiceWindow`) is enforced in exactly one place
today: a `wait` job's cron resumption refuses to fire (throws, logged,
retried/failed per the job's own backoff) if the conversation has
fallen outside Meta's 24h free-form window. Ordinary in-flow
auto-advance sends have **no** window check and no automatic
"send a template instead" fallback — a known, already-flagged gap, not
solved by this pass.

## How to add a new industry pack

1. **Write the pack file** at `src/lib/packs/<your_key>.ts`, exporting
   one `IndustryPackManifest` (shape in `src/lib/packs/types.ts`). Copy
   the skeleton below and fill it in — or copy an existing pack
   (`grocery.ts` is the smallest single-flow one) if yours is similar.
2. **Register it** in `src/lib/packs/index.ts`: import your manifest
   and add it to the `PACKS` record. That's the only wiring — nothing
   in the engine itself needs to know your pack exists.
3. **Validate**: `src/lib/packs/index.test.ts` already loops every
   registered pack through `packDefinitionSchema` (zod shape) and
   `validatePackFlow` (every `next`/`goto` target exists, every step
   is reachable from `steps[0]`, every **enabled** language has real
   text on every text field). Run `npx vitest run src/lib/packs/index.test.ts`
   — it will fail loudly with the exact step/field that's wrong.
4. **Preview it**: `npx vitest run src/lib/packs/preview-simulator-packs.test.ts`
   drives your flow end-to-end with auto-picked first choices; add it
   automatically just by registering the pack (the test iterates
   `listPacks()`). For a visual check, `/automations/packs/<your_key>`
   in the app (Part D1) renders the same preview with the real chat
   simulator.
5. **Apply it** to a test business (`POST /api/packs/<your_key>/apply`)
   to see the compiled `flows`/`flow_nodes` rows and, if your pack
   declares `catalogCategories`, the provisioned `product_categories`
   rows.
6. **Submit templates** (if your pack declares any) via
   `POST /api/packs/<your_key>/templates/submit` — reuses the existing
   single-template Meta submit path per template × declared language.

### Copyable skeleton

```ts
// src/lib/packs/my_pack.ts
import type { IndustryPackManifest } from "./types";
import type { PackDefinition } from "@/lib/flows/pack-schema";

const definition: PackDefinition = {
  key: "my_pack",
  name: { en: "My Pack", ta: "என் தொகுப்பு" },
  flows: [
    {
      key: "my_pack_main",
      name: { en: "Main flow", ta: "முதன்மை ஓட்டம்" },
      trigger: { type: "first_message" },
      active_default: true,
      steps: [
        { id: "welcome", type: "send_text", text: { en: "Hi! Welcome.", ta: "வணக்கம்!" }, next: "main_menu" },
        {
          id: "main_menu",
          type: "list",
          text: { en: "What would you like?", ta: "உங்களுக்கு என்ன வேண்டும்?" },
          button_label: { en: "Menu", ta: "மெனு" },
          rows: [
            { id: "option_a", title: { en: "Option A", ta: "தேர்வு A" }, next: "end_a" },
            { id: "talk_to_staff", title: { en: "Talk to staff", ta: "பணியாளரிடம் பேசவும்" }, next: "handoff" },
          ],
        },
        { id: "end_a", type: "end", text: { en: "Thanks!", ta: "நன்றி!" } },
        { id: "handoff", type: "handover_to_staff", text: { en: "Connecting you to our team.", ta: "எங்கள் குழுவுடன் இணைக்கிறோம்." } },
      ],
    },
  ],
};

export const myPack: IndustryPackManifest = {
  key: "my_pack",
  name: { en: "My Pack", ta: "என் தொகுப்பு" },
  description: { en: "One-line description for the pack picker.", ta: "ஒரு வரி விளக்கம்." },
  icon: "sparkles", // one of sidebar's known icon strings, or it falls back to a generic one
  isLeadBusiness: false, // true only if a step writes to `leads` via `set_lead`
  definition,
  templates: [], // PackTemplateSpec[] — WhatsApp templates to bulk-submit
  defaultOffers: [], // PackOfferSpec[] — informational; send_offer always issues the one consent_settings coupon regardless of offer_key (a known v1 limitation)
  quickReplies: [],
  catalogCategories: [], // provisioned into product_categories on apply
  leadStages: undefined, // string[] in owner-chosen stage order, only for isLeadBusiness packs — include "Won"/"Lost"/"Completed" for the ones meant to cancel pending follow-ups (lead-stages.ts)
  seasonalIdeas: [],
  assetPlaceholders: [], // relative paths under assets/templates/<key>/ for header images/documents, to replace before submitting
};
```

Then in `src/lib/packs/index.ts`:

```ts
import { myPack } from "./my_pack";
// ...
export const PACKS: Record<string, IndustryPackManifest> = {
  // ...
  my_pack: myPack,
};
```

**Step types available** (`pack-schema.ts`): `send_text`, `send_media`,
`buttons` (1-3 options), `list` (1-10 rows), `show_catalog`,
`send_offer`, `collect_input` (validation: `text`/`number`/`date`/
`time`/`phone`/`choice`/`email`/`regex`/`any`, plus `max_retries` and
an optional `retry_text`), `tag_contact`, `set_lead` (only meaningful
for `isLeadBusiness` packs), `wait`, `notify_owner`,
`schedule_template`, `goto`, `end`, `handover_to_staff`. Every text
field accepts either a plain string or an `{en: "...", ta: "..."}` map.

**Owner-editable fields after apply**: only `text`, `prompt_text`,
`caption`, `button_label`, `retry_text` on a compiled node's config
(`apply-pack.ts`'s `OVERRIDABLE_TEXT_KEYS`) — nested button/list-row
titles are structure, not owner-editable text.

## How to add a language

Everything flows from one file: `src/lib/i18n/languages.ts`.

1. Add a row to the `LANGUAGES` array: `{ code: "kn", label: "Kannada",
   enabled: true }`. Leave `enabled: false` if you're staging the
   language ahead of having real translations ready (see below).
2. **No engine or migration change is needed** — every DB column that
   stores a language code (e.g. `contacts.language`, migration 061) is
   a format check, not an enum, specifically so this step alone is
   enough.
3. Every pack's i18n text fields (`{en: "...", ta: "..."}`) need a
   `kn` entry once the language is `enabled: true` —
   `pack-validate.ts`'s `checkLanguageCoverage` enforces this and
   `index.test.ts` will fail loudly listing every missing field.
   Staging a language as `enabled: false` first lets you add the row
   and prefix placeholder text with `NEEDS_REVIEW: ` (the
   `NEEDS_REVIEW_PREFIX` export) without failing validation, flip
   `enabled: true` once real translations land.
4. `resolveI18nText` (same file) already falls back through
   `preferred → business's configured languages → DEFAULT_LANGUAGE_CODE
   ('en') → whatever key exists` — nothing to change there for a new
   language.
