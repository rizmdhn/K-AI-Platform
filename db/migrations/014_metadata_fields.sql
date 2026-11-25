-- Apply through db/migrate.sql. Metadata field template (Admin Panel → Metadata → Field), no secret.
ALTER TABLE kai.integration_settings DROP CONSTRAINT integration_settings_name_check,
    ADD CONSTRAINT integration_settings_name_check CHECK (name IN ('openmetadata', 'batch_model', 'limits', 'smtp', 'pricing',
    'metadata_fields'));
