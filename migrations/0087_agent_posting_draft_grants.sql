CREATE TABLE IF NOT EXISTS agent_posting_draft_grants (
    account_id TEXT NOT NULL REFERENCES site_auth_accounts(account_key) ON DELETE CASCADE,
    operation_id UUID NOT NULL,
    token_hash BYTEA NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
    expires_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (account_id, operation_id)
);
