-- Raise the frozen Workspace delivery payload cap so a Resend attachment
-- (≤5 MiB base64) can be stored for idempotent retries. Verifier review
-- notices keep the smaller application-level limit.
--
-- Applied via sqlx::raw_sql (not ';' splitting) so the DO block stays intact.
DO $$
DECLARE
  constraint_name text;
BEGIN
  FOR constraint_name IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    WHERE nsp.nspname = 'public'
      AND rel.relname = 'workspace_delivery_notifications'
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) LIKE '%provider_payload%'
      AND pg_get_constraintdef(con.oid) LIKE '%65536%'
  LOOP
    EXECUTE format(
      'ALTER TABLE workspace_delivery_notifications DROP CONSTRAINT %I',
      constraint_name
    );
  END LOOP;
END $$;

ALTER TABLE workspace_delivery_notifications
  DROP CONSTRAINT IF EXISTS workspace_delivery_notifications_provider_payload_check;

ALTER TABLE workspace_delivery_notifications
  ADD CONSTRAINT workspace_delivery_notifications_provider_payload_check
  CHECK (
    jsonb_typeof(provider_payload) = 'object'
    AND octet_length(provider_payload::TEXT) <= 6815744
  );
