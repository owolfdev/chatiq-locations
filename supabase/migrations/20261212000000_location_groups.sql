-- A location group is a chain/brand inside one ChatIQ account team.
-- A place belongs to at most one group; a bot inherits it from its bound place.
CREATE TABLE IF NOT EXISTS _locations_groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id uuid NOT NULL,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, team_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_locations_groups_team_name
  ON _locations_groups (team_id, lower(name));
CREATE INDEX IF NOT EXISTS idx_locations_groups_team_id
  ON _locations_groups (team_id);

ALTER TABLE _locations_places
  ADD COLUMN IF NOT EXISTS group_id uuid;

CREATE INDEX IF NOT EXISTS idx_locations_places_group_id
  ON _locations_places (group_id)
  WHERE group_id IS NOT NULL;

-- Composite FK prevents a place from joining another account team's group.
ALTER TABLE _locations_places
  ADD CONSTRAINT locations_place_group_same_team
  FOREIGN KEY (group_id, team_id)
  REFERENCES _locations_groups (id, team_id);
