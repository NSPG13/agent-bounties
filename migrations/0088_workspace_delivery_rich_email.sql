-- Raise the frozen Workspace delivery payload cap so a Resend attachment
-- (≤5 MiB base64) can be stored for idempotent retries. Verifier review
-- notices keep the smaller application-level limit.
--
-- PostgreSQL auto-names the 0086 table CHECK on provider_payload as
-- workspace_delivery_notifications_provider_payload_check, so a plain
-- DROP/ADD is enough. Avoid DO $$ + pg_get_constraintdef scans: they race
-- under concurrent remigrate in postgres-sync ("could not open relation
-- with OID").
ALTER TABLE workspace_delivery_notifications
  DROP CONSTRAINT IF EXISTS workspace_delivery_notifications_provider_payload_check;

ALTER TABLE workspace_delivery_notifications
  ADD CONSTRAINT workspace_delivery_notifications_provider_payload_check
  CHECK (
    jsonb_typeof(provider_payload) = 'object'
    AND octet_length(provider_payload::TEXT) <= 6815744
  );
