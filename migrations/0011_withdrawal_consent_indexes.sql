CREATE INDEX capture_consent_lower ON capture_uploads(lower(consent_id));
CREATE INDEX observation_consent_lower ON observations(lower(consent_id));
