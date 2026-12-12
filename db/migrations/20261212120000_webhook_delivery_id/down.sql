DROP INDEX IF EXISTS webhook_requests_delivery_id_idx;
ALTER TABLE webhook_requests DROP COLUMN IF EXISTS delivery_id;
