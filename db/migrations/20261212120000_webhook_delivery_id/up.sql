-- Webhook ingestion idempotency (WP3, 2026-12-12 architecture re-review).
-- A delivery id identifies one logical delivery across sender retries; the
-- partial unique index lets the ingestion endpoints resolve a replay to the
-- original row instead of storing and re-broadcasting it. NULL (legacy
-- senders, admin composer rows) never collides.
ALTER TABLE webhook_requests ADD COLUMN IF NOT EXISTS delivery_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS webhook_requests_delivery_id_idx
  ON webhook_requests (delivery_id)
  WHERE delivery_id IS NOT NULL;
