-- Run with psql -X -v ON_ERROR_STOP=1 -f db/migrate.sql as the migration owner.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '30s';
SELECT pg_advisory_xact_lock(181832325, 1);

CREATE SCHEMA IF NOT EXISTS kai AUTHORIZATION CURRENT_USER;
DO $$
BEGIN
    IF (SELECT nspowner FROM pg_namespace WHERE nspname = 'kai') <> current_user::regrole THEN
        RAISE EXCEPTION 'Run migrations as the owner of schema kai';
    END IF;
    IF to_regclass('kai.ai_principals') IS NULL THEN
        RAISE EXCEPTION 'Identity prerequisite missing: kai.ai_principals (P2-02)';
    END IF;
END
$$;

REVOKE ALL ON SCHEMA kai FROM PUBLIC;
CREATE TABLE IF NOT EXISTS kai.schema_migrations (
    version TEXT PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
REVOKE ALL ON kai.schema_migrations FROM PUBLIC;

SELECT NOT EXISTS (
    SELECT 1 FROM kai.schema_migrations WHERE version = '001_catalog'
) AS apply_catalog \gset
\if :apply_catalog
    \ir migrations/001_catalog.sql
    INSERT INTO kai.schema_migrations (version) VALUES ('001_catalog');
\endif

SELECT NOT EXISTS (
    SELECT 1 FROM kai.schema_migrations WHERE version = '006_integration_settings'
) AS apply_integration_settings \gset
\if :apply_integration_settings
    \ir migrations/006_integration_settings.sql
    INSERT INTO kai.schema_migrations (version) VALUES ('006_integration_settings');
\endif

SELECT NOT EXISTS (
    SELECT 1 FROM kai.schema_migrations WHERE version = '007_more_settings'
) AS apply_more_settings \gset
\if :apply_more_settings
    \ir migrations/007_more_settings.sql
    INSERT INTO kai.schema_migrations (version) VALUES ('007_more_settings');
\endif

SELECT NOT EXISTS (
    SELECT 1 FROM kai.schema_migrations WHERE version = '008_rebind_unverified'
) AS apply_rebind_unverified \gset
\if :apply_rebind_unverified
    \ir migrations/008_rebind_unverified.sql
    INSERT INTO kai.schema_migrations (version) VALUES ('008_rebind_unverified');
\endif

SELECT NOT EXISTS (
    SELECT 1 FROM kai.schema_migrations WHERE version = '009_smtp_settings'
) AS apply_smtp_settings \gset
\if :apply_smtp_settings
    \ir migrations/009_smtp_settings.sql
    INSERT INTO kai.schema_migrations (version) VALUES ('009_smtp_settings');
\endif

SELECT NOT EXISTS (
    SELECT 1 FROM kai.schema_migrations WHERE version = '010_release_ch_username'
) AS apply_release_ch_username \gset
\if :apply_release_ch_username
    \ir migrations/010_release_ch_username.sql
    INSERT INTO kai.schema_migrations (version) VALUES ('010_release_ch_username');
\endif

SELECT NOT EXISTS (
    SELECT 1 FROM kai.schema_migrations WHERE version = '011_pricing_settings'
) AS apply_pricing_settings \gset
\if :apply_pricing_settings
    \ir migrations/011_pricing_settings.sql
    INSERT INTO kai.schema_migrations (version) VALUES ('011_pricing_settings');
\endif

SELECT NOT EXISTS (
    SELECT 1 FROM kai.schema_migrations WHERE version = '012_semantic_definitions'
) AS apply_semantic_definitions \gset
\if :apply_semantic_definitions
    \ir migrations/012_semantic_definitions.sql
    INSERT INTO kai.schema_migrations (version) VALUES ('012_semantic_definitions');
\endif

SELECT NOT EXISTS (
    SELECT 1 FROM kai.schema_migrations WHERE version = '013_audit_events'
) AS apply_audit_events \gset
\if :apply_audit_events
    \ir migrations/013_audit_events.sql
    INSERT INTO kai.schema_migrations (version) VALUES ('013_audit_events');
\endif

SELECT NOT EXISTS (
    SELECT 1 FROM kai.schema_migrations WHERE version = '014_metadata_fields'
) AS apply_metadata_fields \gset
\if :apply_metadata_fields
    \ir migrations/014_metadata_fields.sql
    INSERT INTO kai.schema_migrations (version) VALUES ('014_metadata_fields');
\endif

SELECT NOT EXISTS (
    SELECT 1 FROM kai.schema_migrations WHERE version = '015_catalog_scan_status'
) AS apply_catalog_scan_status \gset
\if :apply_catalog_scan_status
    \ir migrations/015_catalog_scan_status.sql
    INSERT INTO kai.schema_migrations (version) VALUES ('015_catalog_scan_status');
\endif
COMMIT;
