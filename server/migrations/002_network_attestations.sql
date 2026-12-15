CREATE TABLE IF NOT EXISTS classroom_networks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  classroom_id UUID NOT NULL REFERENCES classrooms(id) ON DELETE RESTRICT,
  network_identity VARCHAR(120) NOT NULL UNIQUE,
  display_name VARCHAR(120) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS integration_nonces (
  nonce_hash CHAR(64) PRIMARY KEY,
  integration VARCHAR(24) NOT NULL CHECK (integration IN ('WIFI_CONTROLLER', 'BEACON')),
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS integration_nonces_expiry_idx ON integration_nonces(expires_at);
