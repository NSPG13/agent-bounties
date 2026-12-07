# Starting a service against an externally migrated database

For a database migrated offline, supply `AGENT_BOUNTIES_RUNTIME_MIGRATION_HISTORIES` to the service process. The value is a JSON array of one to four records. Each record names a schema and table with text columns `filename` and `sha256`, the expected row count, and a SHA-256 digest of those rows. Generate the expected values from the reviewed source manifests before deployment. Never derive the expected values from the live database.

Sort the expected filenames by their ASCII bytes. For each file hash the filename, a single zero byte, its 64-character lowercase hexadecimal SHA-256 and a newline. Compare the lowercase hexadecimal SHA-256 of the complete sequence. The service checks every configured table under its existing migration advisory lock. Missing records, drift, invalid configuration or a role with ledger-write or public schema-owner privileges stop startup. With a valid match, startup skips all embedded DDL. Leaving the variable unset preserves legacy startup behavior. Keep the deployment role distinct from the runtime login, grant only the ordinary reads and writes the application needs, and verify the catalog independently after migration.

This option does not grant database privileges, close admission, authorize payments or change indexing.
