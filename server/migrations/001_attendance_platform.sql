ALTER TABLE students ADD COLUMN IF NOT EXISTS email VARCHAR(254);
ALTER TABLE students ADD COLUMN IF NOT EXISTS parent_email VARCHAR(254);
ALTER TABLE students ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email VARCHAR(254) NOT NULL UNIQUE,
  name VARCHAR(160) NOT NULL,
  password_hash TEXT NOT NULL,
  role VARCHAR(20) NOT NULL CHECK (role IN ('ADMIN', 'TEACHER', 'STUDENT')),
  student_id UUID UNIQUE REFERENCES students(id) ON DELETE RESTRICT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((role = 'STUDENT' AND student_id IS NOT NULL) OR (role <> 'STUDENT' AND student_id IS NULL))
);

CREATE TABLE IF NOT EXISTS classrooms (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(120) NOT NULL,
  building VARCHAR(120) NOT NULL DEFAULT '',
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  radius_meters INTEGER NOT NULL DEFAULT 30 CHECK (radius_meters BETWEEN 5 AND 500),
  max_gps_accuracy_meters INTEGER NOT NULL DEFAULT 50 CHECK (max_gps_accuracy_meters BETWEEN 5 AND 500),
  wifi_required BOOLEAN NOT NULL DEFAULT FALSE,
  wifi_provider VARCHAR(32) NOT NULL DEFAULT 'NONE' CHECK (wifi_provider IN ('NONE', 'CONTROLLER')),
  bluetooth_required BOOLEAN NOT NULL DEFAULT FALSE,
  beacon_id VARCHAR(120),
  beacon_public_key TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((latitude IS NULL AND longitude IS NULL) OR (latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180))
);

CREATE TABLE IF NOT EXISTS subjects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(40) NOT NULL UNIQUE,
  name VARCHAR(160) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS class_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  subject_id UUID NOT NULL REFERENCES subjects(id) ON DELETE RESTRICT,
  classroom_id UUID NOT NULL REFERENCES classrooms(id) ON DELETE RESTRICT,
  label VARCHAR(160) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (teacher_id, subject_id, classroom_id, label)
);

CREATE TABLE IF NOT EXISTS class_enrollments (
  assignment_id UUID NOT NULL REFERENCES class_assignments(id) ON DELETE RESTRICT,
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (assignment_id, student_id)
);

CREATE TABLE IF NOT EXISTS registered_devices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
  public_key JSONB NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'REVOKED')),
  registered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ,
  revoked_by UUID REFERENCES users(id) ON DELETE SET NULL,
  device_label VARCHAR(100) NOT NULL DEFAULT 'Personal device'
);
CREATE UNIQUE INDEX IF NOT EXISTS registered_devices_one_active_per_student
  ON registered_devices(student_id) WHERE status = 'ACTIVE';

CREATE TABLE IF NOT EXISTS device_challenges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id UUID NOT NULL REFERENCES registered_devices(id) ON DELETE CASCADE,
  purpose VARCHAR(20) NOT NULL CHECK (purpose IN ('ATTENDANCE', 'REGISTER')),
  challenge_hash CHAR(64) NOT NULL,
  session_id UUID,
  qr_token_hash CHAR(64),
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS device_challenges_expiry_idx ON device_challenges(expires_at);

CREATE TABLE IF NOT EXISTS attendance_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id UUID NOT NULL REFERENCES class_assignments(id) ON DELETE RESTRICT,
  teacher_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'REVIEW', 'FINALIZED')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at TIMESTAMPTZ,
  finalized_at TIMESTAMPTZ,
  current_qr_hash CHAR(64),
  qr_expires_at TIMESTAMPTZ,
  challenge_interval_minutes INTEGER NOT NULL DEFAULT 12 CHECK (challenge_interval_minutes BETWEEN 3 AND 60),
  challenge_window_minutes INTEGER NOT NULL DEFAULT 3 CHECK (challenge_window_minutes BETWEEN 1 AND 10),
  next_presence_at TIMESTAMPTZ NOT NULL DEFAULT NOW() + INTERVAL '8 minutes'
);
CREATE UNIQUE INDEX IF NOT EXISTS attendance_one_active_per_assignment
  ON attendance_sessions(assignment_id) WHERE status = 'ACTIVE';
CREATE INDEX IF NOT EXISTS attendance_sessions_teacher_idx ON attendance_sessions(teacher_id, started_at DESC);

CREATE TABLE IF NOT EXISTS qr_tokens (
  token_hash CHAR(64) PRIMARY KEY,
  session_id UUID NOT NULL REFERENCES attendance_sessions(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  consumed_by UUID REFERENCES students(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS qr_tokens_session_expiry_idx ON qr_tokens(session_id, expires_at);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'device_challenges_session_fk') THEN
    ALTER TABLE device_challenges ADD CONSTRAINT device_challenges_session_fk
      FOREIGN KEY (session_id) REFERENCES attendance_sessions(id) ON DELETE CASCADE;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS attendance_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES attendance_sessions(id) ON DELETE RESTRICT,
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
  status VARCHAR(20) NOT NULL CHECK (status IN ('PRESENT', 'ABSENT', 'REVIEW_REQUIRED')),
  verified_at TIMESTAMPTZ,
  corrected_by UUID REFERENCES users(id) ON DELETE RESTRICT,
  correction_reason TEXT,
  evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (session_id, student_id)
);
CREATE INDEX IF NOT EXISTS attendance_records_student_idx ON attendance_records(student_id, created_at DESC);

CREATE TABLE IF NOT EXISTS presence_challenges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES attendance_sessions(id) ON DELETE RESTRICT,
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
  nonce_hash CHAR(64) NOT NULL UNIQUE,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  completed_at TIMESTAMPTZ,
  status VARCHAR(16) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'COMPLETED', 'MISSED', 'REVIEW'))
);
CREATE INDEX IF NOT EXISTS presence_challenges_student_idx ON presence_challenges(student_id, status, expires_at);

CREATE TABLE IF NOT EXISTS wifi_attestations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  challenge_hash CHAR(64) NOT NULL UNIQUE,
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
  session_id UUID NOT NULL REFERENCES attendance_sessions(id) ON DELETE RESTRICT,
  network_identity VARCHAR(120) NOT NULL,
  attested_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS verification_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID REFERENCES attendance_sessions(id) ON DELETE SET NULL,
  student_id UUID REFERENCES students(id) ON DELETE SET NULL,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  status VARCHAR(32) NOT NULL,
  reason_code VARCHAR(64) NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS verification_logs_session_idx ON verification_logs(session_id, created_at DESC);

CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGSERIAL PRIMARY KEY,
  actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  action VARCHAR(80) NOT NULL,
  entity_type VARCHAR(60) NOT NULL,
  entity_id TEXT,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS audit_logs_created_idx ON audit_logs(created_at DESC);

CREATE TABLE IF NOT EXISTS email_notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES attendance_sessions(id) ON DELETE RESTRICT,
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
  recipient_email VARCHAR(254) NOT NULL,
  recipient_type VARCHAR(12) NOT NULL CHECK (recipient_type IN ('STUDENT', 'PARENT')),
  status VARCHAR(12) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'SENT', 'FAILED')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (session_id, student_id, recipient_email)
);
CREATE INDEX IF NOT EXISTS email_notifications_pending_idx ON email_notifications(status, created_at);

ALTER TABLE attendance_sessions ADD COLUMN IF NOT EXISTS current_qr_hash CHAR(64);
