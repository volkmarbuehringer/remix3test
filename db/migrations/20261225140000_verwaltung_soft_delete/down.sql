DELETE FROM appointments WHERE deleted_at IS NOT NULL;
ALTER TABLE appointments DROP CONSTRAINT IF EXISTS no_overlapping_seats;
ALTER TABLE appointments ADD CONSTRAINT no_overlapping_seats
  EXCLUDE USING GIST (resource_id WITH =, date WITH =, during WITH &&);
ALTER TABLE appointments DROP COLUMN IF EXISTS deleted_at;

DELETE FROM appointoffering WHERE deleted_at IS NOT NULL;
ALTER TABLE appointoffering DROP CONSTRAINT IF EXISTS no_overlapping_offerings;
ALTER TABLE appointoffering ADD CONSTRAINT no_overlapping_offerings
  EXCLUDE USING GIST (resource_id WITH =, day WITH =, during WITH &&);
ALTER TABLE appointoffering DROP COLUMN IF EXISTS deleted_at;

DROP INDEX IF EXISTS offering_configs_active_resource_id_idx;
DELETE FROM offering_configs WHERE deleted_at IS NOT NULL;
ALTER TABLE offering_configs ADD CONSTRAINT offering_configs_resource_id_key UNIQUE (resource_id);
ALTER TABLE offering_configs DROP COLUMN IF EXISTS deleted_at;
