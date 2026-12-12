# Mission: Locations sibling v1 (`chatiq-locations`)

Last updated: 2026-11-30  
Status: **Sibling live** (pilots + concierge + vision draft + album mapper UX + recipe shopping list + aisle-sign What's here + manual zone GPS + "what's on aisle 5" + category inference from What's here). Next: ask the Gourmet demo for plates and for flour, and confirm a real product row still wins when one exists.

Owner: Engineering

**Prior art:** organic mapping + archived ChatIQ Locations design.  
**Pattern:** same strangler as booking → [`../../chatiq-booking/dev_docs/_mission-booking-sibling-v1.md`](../../chatiq-booking/dev_docs/_mission-booking-sibling-v1.md).  
**Repo roadmap:** [`../ROADMAP.md`](../ROADMAP.md) · Workspace index: [`../../ROADMAP.md`](../../ROADMAP.md).

**Spec pack:**

| Doc | Role |
|-----|------|
| [`organic-mapping.md`](./organic-mapping.md) | Product principles — place first, any grain, multi-agent, draft vs publish |
| [`operator-input-and-hosting.md`](./operator-input-and-hosting.md) | **Locked 2026-11-07** — ChatIQ control plane vs sibling mapper; source-agnostic ingest |
| [`locations-salvage.md`](./locations-salvage.md) | Keep / Adapt / Defer / Drop from in-`chatiq` work |
| [`locations-command-library.md`](./locations-command-library.md) | Concierge + staff + extract command contract draft |
| [`../ROADMAP.md`](../ROADMAP.md) | Phased plan + progress snapshot |

## Resume here (next session)

**Next action (2026-12-12):** Deploy the location-group code after pushing both repos, then smoke local-only and same-group search. The linked database has the group schema. The older `20261203000000_place_directory.sql` columns are present even though that version is absent from remote migration history; reconcile the older shared-database history before any blanket `db push`.

ChatIQ env: `LOCATIONS_RUNTIME=sibling`, URL, token (Open mapper passes `access_token`). Sibling: `OPENAI_API_KEY`, same service/mapper token.

## Decisions (locked)

| Topic | Choice |
|-------|--------|
| **Shape** | Sibling Next.js app **`chatiq-locations/`** (own git + Vercel). |
| **Why sibling** | Mapping + vision + publish must not ride ChatIQ deploys. |
| **Organic mapping** | Place first; any grain; multi-agent; publish gates shopper answers. [`organic-mapping.md`](./organic-mapping.md). |
| **Hosting split** | **ChatIQ** = `locations_mode` + **one bound place** + launch mapper. **Sibling** = mapper UI + ingest/vision/publish engines. [`operator-input-and-hosting.md`](./operator-input-and-hosting.md). |
| **One bot ↔ one place** | No multi-store picker in shopper chat. |
| **Field day** | Mapper is a PWA. Sign-in uses the ChatIQ account via API and a signed team pass. Home screen lists that team’s stores. Picking a store does not rebind a bot. |
| **Source-agnostic ingest** | Image / voice / spreadsheet / chat → text → LLM normalize → draft → publish. |
| **LLM normalize** | Required for freeform; deterministic sibling applies typed patches only; no auto-publish. |
| **Mapper UX** | Active zone (load/save/rename/delete) + Images (named photo sets + live Process) + text/speak + compass. |
| **Photos** | Ephemeral evidence; durable SoT is text + pose metadata (+ optional thumbnail). |
| **Source of truth** | Sibling `_locations_*` DB; no dual-write forever. |
| **Legacy in-`chatiq`** | Dashboard UI archived 2026-11-07; in-process libs quarantined. |
| **Out of scope v1** | Geo nearest-store, AR measure, native App Store client, live ERP stock. Phone client is the PWA. |

## 1) Why

ChatIQ’s core mission is multilingual chat, channels, and bot runtime. Locations needs long-running vision jobs, operator mapping UX, and place graphs. Keeping that in-process forced `locations_mode` quarantine and left extraction ~half-operable. Extract so trial-and-error on mapping cannot regress core chat.

## 2) Definition of Done (sibling v1)

### Phase 0 — Skeleton

- [x] Repo `chatiq-locations` created; `/api/health` (local)
- [x] Service-token auth helper; env contract in `.env.example`
- [x] Root `ROADMAP.md` + spec pack under `dev_docs/`
- [x] ChatIQ adapter stub (`chatiq/src/lib/locations-sibling`) — fail closed; zero calls when gated off
- [x] Commands execute stub + core SQL migration draft + Supabase client
- [ ] Dedicated Supabase project created + migration applied
- [ ] Vercel project + production deploy

### Phase 1 — Organic data + commands (deterministic, **manual first**)

- [x] `_locations_*` tables on shared booking Supabase
- [x] Commands/API: places, zones, publish, `map.resolve_item` (+ coverage / place map)
- [x] Smoke **without vision**: `npm run smoke:organic`
- [x] ChatIQ bound-place picker + Open mapper link
- [x] Sibling mapper shell (text/image/compass) + heuristic normalize → draft (LLM normalize later)
- [x] **Pilot DoD (manual):** allowlisted bots answer “where is X?” (Villa + Gourmet Bangkapi)

### Phase 2 — Operator extraction (salvage quality)

- [x] Multi-image pipeline staged + observable (capture sets + extract jobs + cron tick)
- [x] Mapper camera batch → draft → review → publish (OpenAI vision → Text/speak; no auto-publish)
- [x] Failures surface `failure_reason`; photos in Storage with TTL cleanup

### Phase 3 — ChatIQ concierge thin path

- [x] `locations_mode=full` + sibling → LLM concierge + `map.resolve_item`
- [ ] In-process `locations-flow` / extraction demoted or deleted behind flag
- [x] Pilot chat smoke (Villa + Bangkapi)

### Phase 4 — Strangler closeout

- [x] Soft-land legacy `/dashboard/locations` (2026-11-07)
- [x] Roadmaps / `_active-focus` point at sibling
- [ ] Stop any remaining ChatIQ writes to location truth; optional delete in-process libs

## 3) Non-goals (this mission)

- Replacing the place/zone product design
- Native App Store capture client (mobile web first)
- AR measuring / CAD floor plans
- Payments / checkout for retail
- Requiring complete floor plans before any shopper answer

## 4) Progress Log

### 2026-12-12 — Group schema applied to linked database

**What changed:** Applied only `20261212000000_location_groups.sql` inside a transaction through `supabase db query --linked`. Read-only checks confirmed `_locations_groups`, `_locations_places.group_id`, the same-team FK, and the group-name index. Recorded that one version as applied in Supabase history. Did not replay or alter older migration versions; this shared database has manually applied Locations schema alongside booking migrations.

**Next:** Commit/push and deploy the two codebases only on explicit request, then run live branch-isolation smoke. Do not run blanket `db push` until history differences are reconciled.

```text
chatiq-locations: group lookup: [##################__] ~90% -> deploy + live branch isolation smoke
chatiq: group routing:          [#################___] ~85% -> deploy + live dialog smoke
```

### 2026-12-12 — Location groups and explicit cross-branch lookup

**What changed:** Added team-owned location groups, one optional group per place, mapper group management, and `map.resolve_group_item`. A group search derives scope from the bot's bound place and returns only published item locations with branch names. ChatIQ exposes the group tool only for an explicit request or a yes after an offer; ordinary local lookup still uses `map.resolve_item`. This does not claim stock availability.

**Next:** Apply `20261212000000_location_groups.sql` before deploying either repo, then smoke same-group results, other-group exclusion, and local-only answers with real places. See [`location-groups.md`](./location-groups.md).

```text
chatiq-locations: group lookup: [################____] ~80% -> migration + live branch isolation smoke
chatiq: group routing:          [#################___] ~85% -> deploy + live dialog smoke
```

### 2026-12-04 — A zone picks a visit route the bot already has

**What changed:** The place mapper no longer asks for a linked place or a typed launch keyword. A zone chooses a keyword from the visit routes on the bot bound to that place. In ChatIQ those routes are labeled Visit routes, and the commands are `demo:`, `visit:`, and `shop:`.

**Next:** On the mall bot, confirm Visit routes lists gourmet, then pick that route on the Gourmet zone and ask to visit.

```text
chatiq: [###################_] ~98% -> Pick gourmet from the bot's visit routes
chatiq-locations: [###################_] ~98% -> Pick gourmet from the bot's visit routes
```

### 2026-12-04 — A yes accepts the visit button

**What changed:** After the bot asks to visit one shop, yes sends that shop's `visit:` command. A LINE button labeled Visit does the same. Inside the shop, yes after "Would you like to go back?" sends `visit:exit`.

**Next:** On a mall bot with a gourmet route, ask to shop at Gourmet, say yes, then ask to go back.

```text
chatiq: [###################_] ~98% -> Smoke yes into a linked shop and back
```

### 2026-12-04 — Shoppers are offered a visit, not a demo command

**What changed:** `visit:` and `shop:` open the same bot as `demo:`. The directory a shopper reads no longer prints the command. A locations bot whose place has linked shops is told those shop names and keywords, and to ask before a switch. A locations bot with no linked shops does not get that note.

**Next:** A yes or a Visit button should send `visit:gourmet`. Coming back should send `visit:exit`.

```text
chatiq-locations: [###################_] ~97% -> Yes or a Visit button sends visit:gourmet
chatiq: [###################_] ~97% -> Yes or a Visit button sends visit:gourmet
```

### 2026-12-03 — A place has a directory

**What changed:** The mapper says place. A zone can be a shop or a facility. A place and a zone can have a category. Asking what is here prints the published zones: a flat aisle list, or groups such as Clothing when a zone has a category. A zone can point at another place and show demo:keyword. Sending that keyword still uses the existing demo switch.

**Next:** Apply `supabase/migrations/20261203000000_place_directory.sql` in the SQL editor, then ask the Gourmet demo what is here.

```text
chatiq-locations: [###################_] ~97% -> Apply directory SQL, then ask what is here
chatiq: [###################_] ~97% -> Apply directory SQL, then ask what is here
```

### 2026-12-02 — A recipe aisle survives extra category words

**What changed:** A live chocolate-cookie list left every ingredient blank. The placement was dropped when the aisle text carried the sign words with it. The aisle is kept when it is a real returned place. Sign text that names the food, such as FLOUR or SUGAR, still counts. A pancake mix still does not count as butter.

**Next:** Ask the Gourmet demo for chocolate cookies again. Flour and sugar should name aisle 31. Butter stays blank if the only product is pancake mix.

```text
chatiq: [###################_] ~97% -> Demo-smoke cookie ingredients
```

### 2026-12-02 — A recipe keeps a real product and drops a near-miss

**What changed:** The recipe list no longer prints the first word hit. One check sees the candidates and the aisle categories. Brown cane sugar stays. Brown rice and a butter pancake mix do not. An ingredient with no real home stays blank.

**Next:** Ask the Gourmet demo for chocolate chip cookies. Brown sugar should not land on the rice aisle.

```text
chatiq: [###################_] ~97% -> Demo-smoke cookie ingredients
```

### 2026-12-02 — Recipe lines omit an unknown aisle

**What changed:** A recipe ingredient with a known aisle or section still names it. A section reads as "in the produce section." An ingredient with no location is listed by name only. If any ingredient has no location, the list ends by asking the shopper to check with a staff member nearby. The words "published map" are not used.

**Next:** Ask the Gourmet demo for a chili recipe and confirm unmapped ingredients have no aisle phrase.

```text
chatiq: [###################_] ~97% -> Demo-smoke a chili recipe list
```

### 2026-12-02 — The shopper model calls the recipe list

**What changed:** A recipe is no longer opened by an English word list before the conversation is read. The store assistant reads the thread, chooses the dish and the language of the latest message, and calls the recipe list. That call looks up aisles and prints the list. A vague hint can be answered with "Do you want a recipe?"

**Next:** On the Gourmet demo, ask how to make a lemon cake, then "do you have a recipe?", then ask why the language is wrong if it switches.

```text
chatiq: [###################_] ~97% -> Demo-smoke a lemon cake follow-up
```

### 2026-12-01 — Recipe text follows the question

**What changed:** The recipe list is written in the language of the question. Ingredient names, amounts, steps, and the short headings come back in that language. The store name stays as stored. Aisle lookup terms stay English.

**Next:** Ask the Gourmet demo "巧克力蛋糕怎么做？" and confirm the list is in Chinese.

```text
chatiq: [###################_] ~97% -> Demo-smoke a Chinese chocolate cake recipe
```

### 2026-12-01 — Recipe list for any language

**What changed:** English "how to make" still opens the recipe list with no extra call. A message in another script gets one short yes-or-no check. A recipe then uses the same ingredient list and steps. An aisle question stays with the concierge.

**Next:** Ask the Gourmet demo "วิธีทำเค้กวนิลา" and confirm the list matches the English cake reply.

```text
chatiq: [###################_] ~97% -> Demo-smoke a Thai vanilla cake recipe
```

### 2026-11-30 — Infer an aisle from What's here

**What changed:** A product question still looks up real product rows. The same lookup now includes every published aisle and its What's here categories. When no product is the thing they asked for, the model infers the aisle: flour with baking supplies, plates with kitchenware. A recipe ingredient with no product row is placed the same way. A product row still wins.

**Next:** On the Gourmet demo, ask for plates and for flour. Then add one product row and confirm that product is the answer.

```text
chatiq-locations: [###################_] ~97% -> Demo-smoke plates from kitchenware
chatiq: [###################_] ~97% -> Demo-smoke plates from kitchenware
```

### 2026-11-30 — Ask what is on an aisle

**What changed:** "What's on aisle 5?" is the aisle itself. The lookup returns that aisle's What's here line and up to 40 product names, and it does not match aisle 15. The concierge lists those and says "and more" when the list is long. An empty aisle says to ask a staff member nearby. Numbered aisles in the mapper list sort numerically.

**Next:** On the Gourmet demo, ask what is on an aisle that has a What's here list, and one that has product rows.

```text
chatiq-locations: [###################_] ~97% -> Demo-smoke "what's on aisle 5"
chatiq: [###################_] ~97% -> Demo-smoke "what's on aisle 5"
```

### 2026-11-30 — Zone location is a manual capture

**What changed:** A zone keeps a GPS pin only when the mapper taps Capture location while standing there. Save zone can store a pin captured before the zone existed. Publishing text later does not write the phone's new position onto the zone.

**Next:** Apply `supabase/migrations/20261130000000_zone_location.sql`, then capture a pin in an aisle and publish the text from somewhere else.

```text
chatiq-locations: [###################_] ~97% -> Apply zone-location migration and phone-smoke the pin
```

### 2026-11-27 — Aisle sign fills What's here

**What changed:** What's here stays a text area you can edit. Add or Replace writes into that same list, the same choice the product list uses. Read aisle sign sends one photo of the hanging sign, fills the aisle number, and adds or replaces the list. Save zone publishes it. Shelf photo Process is unchanged and still drafts product rows.

**Next:** On a phone, photograph one aisle sign into a blank aisle, save it, and ask the bot for a word on that sign.

```text
chatiq-locations: [###################_] ~97% -> Phone-smoke one aisle sign
chatiq: [###################_] ~97% -> Demo-smoke a recipe shopping list
```

### 2026-11-27 — Recipe answers use the published map

**What changed:** A recipe question on the sibling path ("how to make a vanilla cake") no longer stops at the concierge refusal. ChatIQ plans a short ingredient list, looks each one up with `map.resolve_item`, and prints only that aisle. A miss says it is not on the published map. Promotions are not attached to the recipe reply. Aisle questions still go to the concierge.

**Next:** On the Gourmet demo, ask how to make a vanilla cake. Confirm mapped staples show an aisle and unmapped ones stay honest.

```text
chatiq-locations: [###################_] ~97% -> Phone-smoke one promotion
chatiq: [###################_] ~97% -> Demo-smoke a recipe shopping list
```

### 2026-11-20 — Promotion can repeat for a demo

**What changed:** Each promotion has a switch, off by default. Off sends the offer once per conversation, including when a follow-up repeats the keyword. On sends it again on every match so a demo can reuse the same chat.

**Next:** Save the pasta-sauce offer with the switch on, ask twice, then turn it off and confirm the next ask in that chat does not repeat it.

```text
chatiq-locations: [###################_] ~97% -> Phone-smoke one promotion
chatiq: a matching promotion is attached once per conversation, unless that offer is set to send every match
```

### 2026-11-20 — Store page and promotions

**What changed:** The map page is the map. Store details moved to their own page. Promotions are a third page for the open branch: match words, offer text, a picture (generated from a prompt or uploaded), a duration, and a store logo for that branch. A current promotion whose words match the shopper's search is delivered with the aisle answer — text, picture, or both. Each promotion is sent once per conversation.

**Next:** On the phone, open Promotions, save a running offer, ask the bot, then ask again and confirm the offer is not repeated.

```text
chatiq-locations: [###################_] ~97% -> Phone-smoke one promotion
chatiq: a matching promotion is attached once per conversation
```

### 2026-11-19 — Store contact details

**What changed:** The mapper has a This store section: name, address, phone, website, contact, and notes. These sit on the place, separate from aisle notes. A shopper who asks for the address or phone is answered from those fields.

**Next:** Apply the place-contact migration, then save a store and ask the bot for its phone.

```text
chatiq-locations: [###################_] ~96% -> Apply place-contact migration + phone-smoke
chatiq: concierge can quote stored store contact details
```

### 2026-11-18 — What's here, plus how to find it

**What changed:** Active zone has a **What's here** box (`zone_description`) beside **How to find it**. A shopper search matches the summary, so "beer" can find an aisle whose summary says "beer, craft beer". Directions stay a separate note.

**Next:** Save both notes on a real aisle and ask the bot for the summary and for directions.

```text
chatiq-locations: [###################_] ~96% -> Phone-smoke zone summary + directions
chatiq: concierge speaks the inventory line and the directions separately
```

### 2026-11-16 — Brand follow-ups see the products in the aisle

**What changed:** A shopper lookup can return several products from the same aisle, and a plural such as "crackers" matches a product named "cracker". A follow-up ("what about Haitai?") is a new search. If a hit contains that brand, the bot names it instead of repeating an earlier cracker.

**Next:** Ask the live bot for Haitai and for whole wheat crackers after this is deployed.

```text
chatiq-locations: [###################_] ~96% -> Confirm Haitai follow-up on the live bot
chatiq: concierge treats a follow-up as a new search
```

### 2026-11-16 — Screen stays on during Process

**What changed:** Process asks the phone to keep the display awake until the draft is ready or the run stops. The progress line says the screen stays on. Leaving the app or pressing the side button still locks it.

**Next:** Phone-smoke a dozen photos with the phone set down and confirm it does not lock at 30 seconds.

```text
chatiq-locations: [###################_] ~96% -> Phone-smoke screen-awake Process
```

### 2026-11-14 — How to find a zone

**What changed:** Active zone has a **How to find it** box. Save zone stores those directions and publishes the area. Adding products no longer clears the note. The shopper bot uses the note when someone asks where that area is.

**Next:** Phone-smoke on-phone process, then save a note on a real aisle and ask the bot where that area is.

```text
chatiq-locations: [###################_] ~96% -> Phone-smoke on-phone process + zone directions
chatiq: concierge speaks the stored directions
```

### 2026-11-14 — Process from the phone again

**What changed:** Process sends the photos already on the phone, one at a time, with a live count and time left. Named sets are stored on the phone. A Supabase copy uploads only while the mapper is open and pauses when the phone is locked or left. The server extract queue is no longer the process path.

**Next:** Phone-smoke: process a set with the screen open, confirm the draft, then confirm the server copy pauses when the app is backgrounded.

```text
chatiq-locations: [###################_] ~96% -> Phone-smoke on-phone process + foreground copy
```

### 2026-11-13 — Field-day mapper (PWA, ChatIQ login, store list)

**What changed:** Spec in [`operator-input-and-hosting.md`](./operator-input-and-hosting.md). Mapper home screen is a PWA. Sign-in posts to ChatIQ `POST /api/locations/mapper-session`, which checks the existing password and returns a 14-day signed pass with `team_id`. The home dropdown lists that team’s stores. The aisle screen can switch stores. Bot binding stays in ChatIQ settings. When `MAPPER_SESSION_SECRET` is set, map actions and survey calls are limited to that team. The shared mapper token still works for the old Open mapper link.

**Next:** Set the same secret on both Vercel projects, set `CHATIQ_BASE_URL` on locations, then phone-smoke sign-in and store switch.

```text
chatiq-locations: [###################_] ~96% -> Phone-smoke field-day login + server extract
chatiq: mapper-session API shipped locally
```

### 2026-11-12 — Server extract chain

**What changed:** Process uploads the photo set and queues extract. Each Vercel run takes several photos, then starts the next run. A stale "running" photo is retried. Reopening the mapper loads the unpublished draft into Text/speak. Retry extract re-runs a failed set. Spec: [`survey-capture-jobs.md`](./survey-capture-jobs.md).

**Next:** Phone-smoke: upload, leave the page, come back to the draft.

```text
chatiq-locations: [####################] ~96% -> Phone-smoke server extract
```

### 2026-11-12 — In-page aisle camera

**What changed:** Take photo opens a viewfinder that stays up. Each shutter press lands in the Images grid with no Use image step, up to 24. Lens buttons 0.5 / 1 / 2 plus pinch; opens at 0.5 when the phone reports that zoom. System camera remains the fallback. Spec: [`survey-capture-jobs.md`](./survey-capture-jobs.md).

**Next:** Phone-smoke an aisle walk: rapid shots, 0.5 start, pinch, Done, then Process.

```text
chatiq-locations: [####################] ~96% -> Phone-smoke continuous camera
```

### 2026-11-10 — Album Images + Active zone mapper UX

**What changed:** Replaced dual Camera/Survey mental model with one **Images** card (take/library/load set/save set, per-photo × + detail, Process live). **Sticky zone** → **Active zone** with save/rename/delete + load from list. Zone rename/delete store APIs; set download URLs + delete asset/set. Spec: [`survey-capture-jobs.md`](./survey-capture-jobs.md).

**Next:** Deploy; phone-smoke load/save set → Process → publish; rename zone.

```text
chatiq-locations: [####################] ~96% -> Deploy album UX smoke
```

### 2026-11-09 — Survey capture sets + background extract

**What changed:** Capture sets / assets / extract jobs tables + `locations-capture` bucket; signed upload APIs; mapper Survey UI; cron `/api/cron/extract-tick`; draft → Use draft → Add/Replace; ChatIQ Open mapper passes `access_token`. Spec: [`survey-capture-jobs.md`](./survey-capture-jobs.md).

**Next:** Apply SQL migration on Supabase; deploy both apps; smoke aisle walk → desktop queue.

```text
chatiq-locations: [###################_] ~94% -> Migration apply + LLM normalize
```

### 2026-11-09 — Multi-photo Process: compress + sequential API

**What changed:** Multi-image Server Action uploads were crashing the mapper page on Vercel (body/timeout). Client now compresses shots, POSTs `/api/map/process-photos` one image at a time (`maxDuration` 60), merges drafts locally. Queue cap raised to **12** (aisle walks); not a platform memory hard limit.

**Next:** Deploy; phone-smoke 2–3 shelf shots.

```text
chatiq-locations: [##################__] ~92% -> Deploy multi-photo fix
```

### 2026-11-09 — Matcher: brand + category fillers (Ruffles)

**What changed:** `map.resolve_item` no longer requires filler words like `potato` when the query ends in an ambiguous noun (`chips`). Brand-led queries (`ruffles potato chips`) match `Ruffles Original` / variants; peanut-butter guard still holds.

**Next:** Deploy sibling; re-ask Gourmet Bangkapi chat for Ruffles.

```text
chatiq-locations: [##################__] ~91% -> Deploy matcher fix + vision smoke
```

### 2026-11-08 — Vision extract → Text/speak draft

**What changed:** Ported OpenAI vision into sibling (`src/lib/vision/*`); `processMapperPhotos` FormData action; mapper **Process photos** fills editable Text/speak draft (Add/Replace unchanged). `OPENAI_API_KEY` / optional `LOCATIONS_VISION_MODEL` in `.env.example`; server action body limit 24mb.

**Next:** Set key on Vercel + deploy; phone smoke; then job telemetry or LLM normalize.

```text
chatiq-locations: [##################__] ~90% -> Deploy vision + telemetry / LLM normalize
```

### 2026-11-07 — Zone item add / remove / replace + vision next-doc

**What changed:** Mapper Add / Remove / Clear all / Replace-all text mode; [`vision-extract-next.md`](./vision-extract-next.md) locked (OpenAI port from archived extract, draft → Text/speak).

**Next:** Implement vision extract per that doc.

```text
chatiq-locations: [#################___] ~86% -> Vision extract
```

### 2026-11-07 — Mapper shell v1 (text / speak / compass)

**What changed:** `/map?place_id=` phone UI — sticky zone, text+speak ingest (heuristic normalize → upsert items → publish), compass/GPS readout, zone list + inspect/add item, photo batch queue (vision TBD).

**Next:** Deploy; LLM normalize; vision extract on photo batch; mapper auth/handoff.

```text
chatiq-locations: [#################___] ~85% -> Vision + LLM normalize
```

### 2026-11-07 — Bound-place picker + mapper handoff

**What changed:** Sibling commands `places.list_for_team` + `place.bind_bot`; ChatIQ bot Settings bound-place dropdown + Open store mapper → `/map?place_id=`; sibling `/map` placeholder page.

**Next:** Real mapper shell (text/camera/compass) + deploy both apps.

```text
chatiq: [##################__] control plane picker shipped (needs deploy)
chatiq-locations: [################____] ~78% -> Mapper shell
```

### 2026-11-07 — Operator input + hosting split locked

**What changed (docs):** [`operator-input-and-hosting.md`](./operator-input-and-hosting.md) — ChatIQ control plane (mode + bound place + Open mapper) vs sibling mapper (text/image/compass, source-agnostic ingest, LLM normalize, ephemeral photos). Roadmap Phase 1b added.

**Next:** Build bound-place picker in ChatIQ; scaffold sibling mapper shell.

```text
chatiq-locations: [###############_____] ~72% -> Bound-place picker + mapper shell
```

### 2026-11-07 — ChatIQ legacy Locations archive fence

**What changed (in `chatiq`):** Soft-landed `/dashboard/locations/**`; removed sidebar entry; archived in-process docs under `dev_docs/item-location-knowledge/_archive/2026-legacy-inprocess/`; roadmaps/`_active-focus` point only at this sibling for product work.

**Next:** Operator UI / denser map coverage (e.g. Bangkapi peanut butter, cereal, flour gaps).

```text
chatiq: [####################] archive fence done
chatiq-locations: [###############_____] ~72% -> Operator UI / coverage
```

### 2026-11-06 — Villa bind + resolve matcher

**What changed:** Grocery bot unbound from Fuji/Gourmet (was answering Fuji “Paper Products” shelf); bound **Villa Market Thong Lo** only. Resolve matcher: whole-word tokens (scott≠scottish), generic last-token guard (`paper products`≠tomato products), aisle-first match rank, shelf `where` phrasing.

**Verified locally:** `toilet paper` → Aisle 6 + Household section; `paper products` hits paper goods not tomato/hair “products”; `Scott` no longer Scottish salmon.

**Next:** Commit/push → Vercel; chat smoke toilet paper / paper products → numbered aisles.

```text
chatiq-locations: [##############______] ~70% -> Live aisle smoke after deploy
```

### 2026-11-06 — ChatIQ sibling wire + Vercel

**What changed:** Production deploy health green. ChatIQ loads places from sibling when gated; item lookups call `map.resolve_item` and return aisle answers (skips in-process place concierge/recipe when sibling on).

**Next:** Create place for pilot bot_id via commands API; chat smoke with `locations_mode=full`.

```text
chatiq-locations: [############________] ~58% -> Pilot chat smoke
```

### 2026-11-05 — Phase 1 organic commands

**What changed:** Shared DB with `_locations_*` prefix applied; store + `executeLocationsCommand` for place/zone/items/publish/resolve; `npm run smoke:organic` green locally.

**Verified:** `/api/health` persistence=supabase; organic smoke place→zone→oat milk→publish→resolve.

```text
chatiq-locations: sibling v1: [##########__________] ~48% -> Operator UI / ChatIQ pilot wire-up next
```

### 2026-11-05 — Adapter stub + Supabase skeleton

**What changed:** ChatIQ `locations-sibling` adapter/env/tests; sibling `POST /api/v1/commands/execute` stub; Supabase admin client + health probe; core migration `places` / layouts / `zones` / `zone_items` / `zone_publications`; [`supabase-setup.md`](./supabase-setup.md).

**Verified:** locations adapter unit tests; sibling typecheck after install.

**Approx. toward DoD:**

```text
chatiq-locations: sibling v1: [######______________] ~28% -> Create Supabase project + apply migration
chatiq (adapter): locations sibling stub: [####################] 100% -> Phase 0 adapter
```

**Next:** Operator creates Supabase project; then Phase 1 command implementations.

### 2026-11-04 — Sibling folder scaffolded

**What changed:** Created `chatiq-locations/` Next.js app (port 3004), `GET /api/health`, `LOCATIONS_SERVICE_TOKEN` helper, root `ROADMAP.md`, copied spec pack into `dev_docs/`, `git init`.

**Verified:** `npm install`; `tsc --noEmit` clean.

**Approx. toward DoD:**

```text
chatiq-locations: sibling v1: [####________________] ~18% -> Phase 0 local; Vercel + ChatIQ adapter next
```

**Next:** Vercel project; ChatIQ adapter stub + allowlist.

### 2026-11-04 — Spec + roadmap pack

**What changed (docs):** Locked organic-mapping principles; salvage Keep/Adapt/Defer/Drop table; command-library draft (guest/staff/extract); phased `ROADMAP-locations-sibling.md`. Phase 1 explicitly **manual path before vision**.

**Verified:** Docs only; no sibling repo yet.

**Approx. toward DoD:** Spec ~done; Phase 0 still **0%** code.

```text
chatiq (docs): locations sibling spec: [####################] 100% -> Spec pack
chatiq-locations: sibling v1: [##__________________] ~8% -> Phase 0 scaffold next
```

**Next:** Scaffold `chatiq-locations` + `/api/health` + ChatIQ adapter stub + allowlist env.

### 2026-11-04 — Sibling decision locked

**What changed (docs):** Product decision: Locations becomes a **sibling app** (`chatiq-locations`), same strangler pattern as booking. In-process ChatIQ Locations remains quarantined; do not expand extraction in core. Mission + roadmap pointers added.

**Verified:** Decision recorded with operator (this session).

**Approx. toward DoD:** Phase 0 **0%** (repo not created).

```text
chatiq-locations: sibling v1: [____________________] 0% -> Phase 0 scaffold
```

**Next:** Create `chatiq-locations` repo + health endpoint; draft API contract v0; wire ChatIQ adapter stub + allowlist env.
