-- Private draft materials have no projection into the posting draft or public terms.
CREATE TABLE IF NOT EXISTS site_posting_materials (
    id UUID PRIMARY KEY,
    account_id TEXT NOT NULL,
    operation_id UUID NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('access', 'file', 'image')),
    filename TEXT CHECK (octet_length(filename) BETWEEN 1 AND 200),
    size INTEGER NOT NULL CHECK (size > 0),
    sha256 TEXT NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
    sealed BYTEA CHECK (octet_length(sealed) = size + 28),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '30 days'),
    FOREIGN KEY (account_id, operation_id)
        REFERENCES site_posting_drafts (account_id, operation_id) ON DELETE CASCADE,
    CHECK (
        (kind = 'access' AND filename IS NULL AND size <= 8192)
        OR (kind = 'file' AND filename IS NOT NULL AND size <= 10485760)
        OR (kind = 'image' AND filename IS NOT NULL AND size <= 5242880)
    )
);
CREATE UNIQUE INDEX IF NOT EXISTS site_posting_materials_access_per_draft
    ON site_posting_materials (account_id, operation_id)
    WHERE kind = 'access' AND sealed IS NOT NULL;
CREATE INDEX IF NOT EXISTS site_posting_materials_expiry
    ON site_posting_materials (expires_at, id);
CREATE INDEX IF NOT EXISTS site_posting_materials_drafts
    ON site_posting_materials (account_id, operation_id, id);

-- Deleting a draft frees its ciphertext, but does not reset the rolling upload limit.
CREATE TABLE IF NOT EXISTS site_posting_material_upload_usage (
    id UUID PRIMARY KEY,
    account_id TEXT NOT NULL,
    size INTEGER NOT NULL CHECK (size > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS site_posting_material_upload_usage_account
    ON site_posting_material_upload_usage (account_id, created_at);
CREATE INDEX IF NOT EXISTS site_posting_material_upload_usage_expiry
    ON site_posting_material_upload_usage (created_at, id);

-- The server creates this immutable binding from the approved draft and the
-- canonical factory plan before requesting any wallet transaction.
CREATE TABLE IF NOT EXISTS site_posting_material_destinations (
    account_id TEXT NOT NULL,
    operation_id UUID NOT NULL,
    bounty_id TEXT NOT NULL UNIQUE CHECK (bounty_id ~ '^0x[0-9a-f]{64}$'),
    bounty_contract TEXT NOT NULL UNIQUE CHECK (bounty_contract ~ '^0x[0-9a-f]{40}$'),
    creator TEXT NOT NULL CHECK (creator ~ '^0x[0-9a-f]{40}$'),
    terms_hash TEXT NOT NULL CHECK (terms_hash ~ '^0x[0-9a-f]{64}$'),
    approved_draft_hash TEXT NOT NULL CHECK (approved_draft_hash ~ '^[0-9a-f]{64}$'),
    prepared_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (account_id, operation_id),
    FOREIGN KEY (account_id, operation_id)
        REFERENCES site_posting_drafts (account_id, operation_id) ON DELETE CASCADE
);
