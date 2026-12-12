import assert from "node:assert/strict";
import test from "node:test";

import { canSearchFromPlace, placesInGroup } from "../src/lib/groups/access.ts";

const origin = { id: "branch-a", team_id: "team-a", group_id: "group-a", is_active: true };

test("group search requires the bot's active bound place on its own team", () => {
  assert.equal(canSearchFromPlace(origin, "team-a", ["branch-a"]), true);
  assert.equal(canSearchFromPlace(origin, "team-b", ["branch-a"]), false);
  assert.equal(canSearchFromPlace(origin, "team-a", ["branch-b"]), false);
  assert.equal(canSearchFromPlace({ ...origin, group_id: null }, "team-a", ["branch-a"]), false);
  assert.equal(canSearchFromPlace({ ...origin, is_active: false }, "team-a", ["branch-a"]), false);
});

test("group results exclude other teams, other brands, and inactive branches", () => {
  const places = [
    origin,
    { id: "branch-b", team_id: "team-a", group_id: "group-a", is_active: true },
    { id: "other-brand", team_id: "team-a", group_id: "group-b", is_active: true },
    { id: "other-team", team_id: "team-b", group_id: "group-a", is_active: true },
    { id: "closed", team_id: "team-a", group_id: "group-a", is_active: false },
  ];
  assert.deepEqual(placesInGroup(places, "team-a", "group-a").map((place) => place.id), [
    "branch-a",
    "branch-b",
  ]);
});
