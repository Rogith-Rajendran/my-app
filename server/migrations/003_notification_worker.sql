ALTER TABLE email_notifications DROP CONSTRAINT IF EXISTS email_notifications_status_check;
ALTER TABLE email_notifications ADD CONSTRAINT email_notifications_status_check
  CHECK (status IN ('PENDING', 'SENDING', 'SENT', 'FAILED'));
ALTER TABLE email_notifications ADD COLUMN IF NOT EXISTS next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE email_notifications ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
CREATE INDEX IF NOT EXISTS email_notifications_retry_idx ON email_notifications(status, attempts, created_at);
