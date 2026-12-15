CREATE TABLE IF NOT EXISTS workspace_delivery_notifications (
    project_id UUID NOT NULL,
    revision BIGINT NOT NULL CHECK (revision > 0),
    idempotency_key TEXT NOT NULL UNIQUE,
    recipient_account_id TEXT NOT NULL,
    recipient_email TEXT NOT NULL,
    provider_payload JSONB NOT NULL,
    status TEXT NOT NULL DEFAULT 'leased',
    first_attempt_at TIMESTAMPTZ NOT NULL,
    retry_until TIMESTAMPTZ NOT NULL,
    attempt_count INTEGER NOT NULL DEFAULT 1,
    lease_token UUID,
    lease_expires_at TIMESTAMPTZ,
    provider_id TEXT,
    accepted_at TIMESTAMPTZ,
    last_code TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (project_id, revision),
    CHECK (idempotency_key = 'workspace-delivery:' || project_id::TEXT || ':' || revision::TEXT),
    CHECK (char_length(recipient_account_id) = 64),
    CHECK (char_length(recipient_email) BETWEEN 3 AND 320),
    CHECK (jsonb_typeof(provider_payload) = 'object'
        AND octet_length(provider_payload::TEXT) <= 65536),
    CHECK (status IN ('pending', 'leased', 'accepted', 'cancelled', 'failed')),
    CHECK ((status = 'leased') = (lease_token IS NOT NULL AND lease_expires_at IS NOT NULL)),
    CHECK (retry_until > first_attempt_at AND retry_until < first_attempt_at + INTERVAL '24 hours'),
    CHECK (attempt_count BETWEEN 1 AND 100),
    CHECK (last_code IS NULL OR last_code ~ '^[a-z0-9_]{1,64}$'),
    CHECK (provider_id IS NULL OR char_length(provider_id) BETWEEN 1 AND 256),
    CHECK ((status = 'accepted') = (accepted_at IS NOT NULL AND provider_id IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS workspace_delivery_notifications_recipient_idx
    ON workspace_delivery_notifications (recipient_account_id)
    WHERE status IN ('pending', 'leased');
