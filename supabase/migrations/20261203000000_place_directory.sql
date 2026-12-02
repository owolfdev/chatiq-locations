-- A place can be a store or a mall. A zone can name its directory group,
-- and a mall zone can point at another place the shopper opens with a keyword.

ALTER TABLE _locations_places
  ADD COLUMN IF NOT EXISTS category text;

ALTER TABLE _locations_zones
  ADD COLUMN IF NOT EXISTS category text,
  ADD COLUMN IF NOT EXISTS linked_place_id uuid REFERENCES _locations_places(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS launch_keyword text;

COMMENT ON COLUMN _locations_places.category IS 'What this place is, such as store or mall.';
COMMENT ON COLUMN _locations_zones.category IS 'Directory group, such as Clothing or Food. Empty keeps a flat list.';
COMMENT ON COLUMN _locations_zones.linked_place_id IS 'Another place this zone opens. Empty when the zone is only a directory line.';
COMMENT ON COLUMN _locations_zones.launch_keyword IS 'demo: keyword that opens the linked place. Letters, numbers, hyphen.';
