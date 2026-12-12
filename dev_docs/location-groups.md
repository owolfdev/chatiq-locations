# Location groups: cross-branch map lookup

Status: coded locally; linked database migration applied and verified 2026-12-12. Code deploy and live smoke still required.

## Scope

An account team may manage unrelated brands. A **location group** connects only the places that may appear together in a cross-branch search. One place belongs to at most one group. A bot stays bound to one primary place and inherits its group from that place. Group searches do not rebind or switch bots.

The first lookup searches **published item names and their mapped zones**. A map match is not live stock. Replies must say “mapped/listed at Branch B, shelf 3,” never “in stock,” until a separate stock source exists. Draft items, unpublished zones, inactive places, and places in other groups are excluded.

## Routing

- Ordinary “Where is X?” uses only `map.resolve_item(place_id, item_query)`. No group lookup or extra database query is added to that path.
- If the local lookup has no clear match, the bot may offer to check other branches. It waits for the customer's answer.
- An explicit “Which branch has X?”, “Search other locations,” or acceptance of that offer exposes `map.resolve_group_item` to the LLM. The command derives the group from the bot's bound place and verifies the account team.
- Staff may ask for a group search directly in a bound bot. They do not need a second master bot. This first version does not give staff different inventory data; role-specific stock counts require a future authenticated stock source.

## Dashboard and storage

The mapper's **Location groups** page creates a group and assigns each team place to one group or none. `_locations_groups` holds the group, and `_locations_places.group_id` holds membership. A composite foreign key ensures the group and place share `team_id`. The bot has no separate group setting.

## Rollout

1. ✅ Applied `supabase/migrations/20261212000000_location_groups.sql` to the linked shared Locations database on 2026-12-12. Verified group table, `group_id`, same-team FK, index, and migration history. This was applied alone via `supabase db query`, then recorded with `migration repair --status applied` because this checkout and the shared booking database have different migration histories. Do not run a blanket `supabase db push` from this checkout until the older history differences are reconciled.
2. Deploy `chatiq-locations`, then ChatIQ (pending production deployment).
3. In the mapper, create a test group and assign two places on the same account team. Leave another team/brand's place outside it.
4. Confirm local “Where is X?” names only the bound place; explicit “Which branch has X?” names only the test group's branches; “yes” after an offer triggers the group search. Confirm a draft item, inactive place, and unrelated group do not appear.

Live POS/ERP stock, exact counts, reservations, ISBN/SKU catalog identity, and a chain-wide unbound bot are separate future work.
