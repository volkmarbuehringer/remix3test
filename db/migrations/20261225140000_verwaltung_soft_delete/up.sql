-- Server-confirmed inline undo for /verwaltung/offerings, /verwaltung/appointments,
-- and /verwaltung/offering-configs: each deleted row keeps a tombstone so the
-- grid's undo notice can restore it with the same identity.

ALTER TABLE appointoffering ADD COLUMN IF NOT EXISTS deleted_at BIGINT;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS deleted_at BIGINT;
ALTER TABLE offering_configs ADD COLUMN IF NOT EXISTS deleted_at BIGINT;

-- Tombstoned rows must not keep occupying a booking/offering slot, otherwise
-- recreating the same slot while the undo notice is open would conflict.
ALTER TABLE appointoffering DROP CONSTRAINT IF EXISTS no_overlapping_offerings;
ALTER TABLE appointoffering ADD CONSTRAINT no_overlapping_offerings
  EXCLUDE USING GIST (resource_id WITH =, day WITH =, during WITH &&)
  WHERE (deleted_at IS NULL);

ALTER TABLE appointments DROP CONSTRAINT IF EXISTS no_overlapping_seats;
ALTER TABLE appointments ADD CONSTRAINT no_overlapping_seats
  EXCLUDE USING GIST (resource_id WITH =, date WITH =, during WITH &&)
  WHERE (deleted_at IS NULL);

-- A resource may have at most one active configuration, but a tombstone must
-- not block creating a new configuration for the same resource.
ALTER TABLE offering_configs DROP CONSTRAINT IF EXISTS offering_configs_resource_id_key;
CREATE UNIQUE INDEX IF NOT EXISTS offering_configs_active_resource_id_idx
  ON offering_configs (resource_id)
  WHERE deleted_at IS NULL;
