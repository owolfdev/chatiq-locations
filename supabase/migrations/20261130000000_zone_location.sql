-- Manual GPS pin for a zone. Captured in the aisle, not at later publish time.
ALTER TABLE _locations_zones
  ADD COLUMN IF NOT EXISTS latitude double precision,
  ADD COLUMN IF NOT EXISTS longitude double precision,
  ADD COLUMN IF NOT EXISTS location_accuracy_m double precision;
