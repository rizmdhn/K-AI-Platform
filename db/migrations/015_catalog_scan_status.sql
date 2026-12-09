-- Apply through db/migrate.sql. Last scan summary of the OpenMetadata draft worker (counts only, no secret),
-- shown in Admin Panel → Metadata.
ALTER TABLE kai.integration_settings DROP CONSTRAINT integration_settings_name_check,
    ADD CONSTRAINT integration_settings_name_check CHECK (name IN ('openmetadata', 'batch_model', 'limits', 'smtp', 'pricing',
    'metadata_fields', 'catalog_scan'));
