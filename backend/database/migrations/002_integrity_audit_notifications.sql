-- 002_integrity_audit_notifications.sql
-- Upgrades the original 9-table schema (001) without losing data:
--   * status CHECK constraints, timestamps, updated_at triggers
--   * users.full_name (back-filled), case-insensitive unique username
--   * students: drops redundant standard/division (verified identical to classes first)
--   * attendance_sessions: COMPLETED / OVERRIDDEN
--   * attendance_audit_log (immutable) + audit_log
--   * whatsapp_notifications: dedup_key (DB-derived), failure_reason, attempts, provider, CANCELLED
--   * holiday guard trigger (defence in depth; the API validates independently)
-- The migration runner wraps this file in a single transaction.

-- ---------------------------------------------------------------------------
-- Safety checks: abort (and roll back) if the data cannot be migrated losslessly
-- ---------------------------------------------------------------------------
DO $$
DECLARE mismatches INT;
BEGIN
  SELECT COUNT(*) INTO mismatches
  FROM students s JOIN classes c ON c.class_id = s.class_id
  WHERE s.standard IS DISTINCT FROM c.standard OR s.division IS DISTINCT FROM c.division;
  IF mismatches > 0 THEN
    RAISE EXCEPTION 'Migration 002 aborted: % student row(s) have standard/division that differ from their class. Fix or move these students first.', mismatches;
  END IF;

  IF EXISTS (SELECT 1 FROM users WHERE status NOT IN ('ACTIVE','INACTIVE')) THEN
    RAISE EXCEPTION 'Migration 002 aborted: users.status contains values other than ACTIVE/INACTIVE.';
  END IF;
  IF EXISTS (SELECT 1 FROM students WHERE status NOT IN ('ACTIVE','INACTIVE')) THEN
    RAISE EXCEPTION 'Migration 002 aborted: students.status contains values other than ACTIVE/INACTIVE.';
  END IF;
  IF EXISTS (SELECT 1 FROM (SELECT lower(username) u FROM users GROUP BY 1 HAVING COUNT(*) > 1) d) THEN
    RAISE EXCEPTION 'Migration 002 aborted: usernames that differ only by letter case exist.';
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- Shared trigger functions
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at := NOW();
  RETURN NEW;
END $$ LANGUAGE plpgsql;

-- ---------------------------------------------------------------------------
-- users
-- ---------------------------------------------------------------------------
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS full_name            VARCHAR(120),
  ADD COLUMN IF NOT EXISTS last_login_at        TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS is_demo              BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE users u SET full_name = COALESCE(
  (SELECT t.name FROM teachers t WHERE t.user_id = u.user_id),
  (SELECT a.name FROM admins   a WHERE a.user_id = u.user_id),
  u.username)
WHERE u.full_name IS NULL;

ALTER TABLE users ALTER COLUMN full_name SET NOT NULL;
ALTER TABLE users ALTER COLUMN created_at SET NOT NULL;
ALTER TABLE users ALTER COLUMN updated_at SET NOT NULL;
ALTER TABLE users ADD CONSTRAINT users_status_check CHECK (status IN ('ACTIVE','INACTIVE'));
CREATE UNIQUE INDEX IF NOT EXISTS uq_users_username_lower ON users (lower(username));
CREATE TRIGGER trg_users_updated_at BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------------------
-- teachers / admins
-- ---------------------------------------------------------------------------
ALTER TABLE teachers
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
UPDATE teachers SET status = 'ACTIVE' WHERE status IS NULL;
ALTER TABLE teachers ALTER COLUMN status SET NOT NULL;
ALTER TABLE teachers ADD CONSTRAINT teachers_status_check CHECK (status IN ('ACTIVE','INACTIVE'));
CREATE TRIGGER trg_teachers_updated_at BEFORE UPDATE ON teachers FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE admins
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
UPDATE admins SET status = 'ACTIVE' WHERE status IS NULL;
ALTER TABLE admins ALTER COLUMN status SET NOT NULL;
ALTER TABLE admins ADD CONSTRAINT admins_status_check CHECK (status IN ('ACTIVE','INACTIVE'));
CREATE TRIGGER trg_admins_updated_at BEFORE UPDATE ON admins FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------------------
-- classes
-- ---------------------------------------------------------------------------
ALTER TABLE classes
  ADD COLUMN IF NOT EXISTS academic_year VARCHAR(9) NOT NULL DEFAULT '2026-2027',
  ADD COLUMN IF NOT EXISTS room          VARCHAR(40),
  ADD COLUMN IF NOT EXISTS is_demo       BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW();
UPDATE classes SET status = 'ACTIVE' WHERE status IS NULL;
ALTER TABLE classes ALTER COLUMN status SET NOT NULL;
ALTER TABLE classes ADD CONSTRAINT classes_status_check CHECK (status IN ('ACTIVE','INACTIVE'));
ALTER TABLE classes ADD CONSTRAINT classes_academic_year_check CHECK (academic_year ~ '^[0-9]{4}-[0-9]{4}$');
CREATE INDEX IF NOT EXISTS idx_classes_teacher ON classes (assigned_teacher_id);
CREATE TRIGGER trg_classes_updated_at BEFORE UPDATE ON classes FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------------------
-- students
--   * standard/division were copies of the class values (verified identical above) -> dropped
--   * roll numbers are unique among ACTIVE students of a class, so a deactivated
--     student's roll number can be reused while the history stays intact
-- ---------------------------------------------------------------------------
ALTER TABLE students DROP COLUMN IF EXISTS standard;
ALTER TABLE students DROP COLUMN IF EXISTS division;
ALTER TABLE students
  ADD COLUMN IF NOT EXISTS guardian_phone  VARCHAR(25),
  ADD COLUMN IF NOT EXISTS deactivated_at  TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS is_demo         BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW();
UPDATE students SET status = 'ACTIVE' WHERE status IS NULL;
ALTER TABLE students ALTER COLUMN status SET NOT NULL;
ALTER TABLE students ADD CONSTRAINT students_status_check CHECK (status IN ('ACTIVE','INACTIVE'));
ALTER TABLE students ADD CONSTRAINT students_roll_positive CHECK (roll_number > 0);
ALTER TABLE students DROP CONSTRAINT IF EXISTS students_class_id_roll_number_key;
CREATE UNIQUE INDEX IF NOT EXISTS uq_students_active_roll ON students (class_id, roll_number) WHERE status = 'ACTIVE';
CREATE INDEX IF NOT EXISTS idx_students_class_status ON students (class_id, status);
CREATE INDEX IF NOT EXISTS idx_students_name_lower ON students (lower(name));
CREATE TRIGGER trg_students_updated_at BEFORE UPDATE ON students FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------------------
-- holidays
-- ---------------------------------------------------------------------------
ALTER TABLE holidays
  ADD COLUMN IF NOT EXISTS is_demo            BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS created_by_user_id INT REFERENCES users(user_id),
  ADD COLUMN IF NOT EXISTS created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW();
CREATE TRIGGER trg_holidays_updated_at BEFORE UPDATE ON holidays FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------------------
-- attendance_sessions: one row per class per date (the concurrency anchor)
-- ---------------------------------------------------------------------------
ALTER TABLE attendance_sessions DROP CONSTRAINT IF EXISTS attendance_sessions_status_check;
ALTER TABLE attendance_sessions ADD CONSTRAINT attendance_sessions_status_check CHECK (status IN ('COMPLETED','OVERRIDDEN'));
ALTER TABLE attendance_sessions ALTER COLUMN submitted_at SET NOT NULL;
ALTER TABLE attendance_sessions
  ADD COLUMN IF NOT EXISTS last_modified_by_user_id INT REFERENCES users(user_id),
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
CREATE INDEX IF NOT EXISTS idx_sessions_date ON attendance_sessions (attendance_date);
CREATE TRIGGER trg_sessions_updated_at BEFORE UPDATE ON attendance_sessions FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------------------
-- attendance
-- ---------------------------------------------------------------------------
ALTER TABLE attendance ALTER COLUMN submitted_at SET NOT NULL;
ALTER TABLE attendance ALTER COLUMN correction_flag SET NOT NULL;
ALTER TABLE attendance
  ADD COLUMN IF NOT EXISTS updated_by_user_id INT REFERENCES users(user_id),
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
CREATE INDEX IF NOT EXISTS idx_attendance_date_status ON attendance (attendance_date, status);
CREATE INDEX IF NOT EXISTS idx_attendance_session ON attendance (session_id);
CREATE TRIGGER trg_attendance_updated_at BEFORE UPDATE ON attendance FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Defence in depth: attendance can never be created on a school holiday, even if
-- application validation were bypassed. (The API validates this independently.)
CREATE OR REPLACE FUNCTION block_holiday_attendance() RETURNS trigger AS $$
DECLARE hname TEXT;
BEGIN
  SELECT holiday_name INTO hname FROM holidays WHERE holiday_date = NEW.attendance_date;
  IF hname IS NOT NULL THEN
    RAISE EXCEPTION 'Attendance cannot be recorded on a school holiday (% on %)', hname, NEW.attendance_date
      USING ERRCODE = 'P0001', HINT = 'HOLIDAY_BLOCKED';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER trg_sessions_no_holiday   BEFORE INSERT ON attendance_sessions FOR EACH ROW EXECUTE FUNCTION block_holiday_attendance();
CREATE TRIGGER trg_attendance_no_holiday BEFORE INSERT ON attendance          FOR EACH ROW EXECUTE FUNCTION block_holiday_attendance();

-- ---------------------------------------------------------------------------
-- attendance_audit_log: every admin create/override, with original and new value
-- Immutable: UPDATE and DELETE are rejected by trigger.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS attendance_audit_log (
  audit_id           BIGSERIAL PRIMARY KEY,
  attendance_id      INT NOT NULL REFERENCES attendance(attendance_id),
  student_id         INT NOT NULL REFERENCES students(student_id),
  class_id           INT NOT NULL REFERENCES classes(class_id),
  attendance_date    DATE NOT NULL,
  action             VARCHAR(10) NOT NULL CHECK (action IN ('CREATE','OVERRIDE')),
  old_status         VARCHAR(10) CHECK (old_status IN ('PRESENT','ABSENT')),
  new_status         VARCHAR(10) NOT NULL CHECK (new_status IN ('PRESENT','ABSENT')),
  reason             TEXT NOT NULL CHECK (length(btrim(reason)) > 0),
  changed_by_user_id INT NOT NULL REFERENCES users(user_id),
  changed_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT audit_override_has_old CHECK (action <> 'OVERRIDE' OR old_status IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_att_audit_attendance ON attendance_audit_log (attendance_id);
CREATE INDEX IF NOT EXISTS idx_att_audit_class_date ON attendance_audit_log (class_id, attendance_date);
CREATE INDEX IF NOT EXISTS idx_att_audit_changed_at ON attendance_audit_log (changed_at DESC);

CREATE OR REPLACE FUNCTION prevent_audit_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'attendance_audit_log is append-only (% rejected)', TG_OP USING ERRCODE = 'P0001';
END $$ LANGUAGE plpgsql;
CREATE TRIGGER trg_att_audit_immutable BEFORE UPDATE OR DELETE ON attendance_audit_log FOR EACH ROW EXECUTE FUNCTION prevent_audit_mutation();

-- ---------------------------------------------------------------------------
-- audit_log: generic trail for admin management actions (create/update/deactivate ...)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit_log (
  audit_id      BIGSERIAL PRIMARY KEY,
  actor_user_id INT REFERENCES users(user_id),
  action        VARCHAR(60) NOT NULL,
  entity_type   VARCHAR(40) NOT NULL,
  entity_id     TEXT,
  details       JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_audit_log_entity  ON audit_log (entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_log_created ON audit_log (created_at DESC);
CREATE TRIGGER trg_audit_log_immutable BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION prevent_audit_mutation();

-- ---------------------------------------------------------------------------
-- whatsapp_notifications
--   dedup_key is derived by the database (BEFORE INSERT) so no code path can
--   create a second notification for the same student and date.
--   Status lifecycle: QUEUED -> SENT | FAILED ; QUEUED/FAILED -> CANCELLED (absence corrected)
--   provider records which adapter handled it: 'simulated' means NO real WhatsApp message.
-- ---------------------------------------------------------------------------
ALTER TABLE whatsapp_notifications
  ADD COLUMN IF NOT EXISTS dedup_key        VARCHAR(100),
  ADD COLUMN IF NOT EXISTS provider         VARCHAR(30) NOT NULL DEFAULT 'simulated',
  ADD COLUMN IF NOT EXISTS failure_reason   TEXT,
  ADD COLUMN IF NOT EXISTS attempts         INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_attempt_at  TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW();

UPDATE whatsapp_notifications n
SET dedup_key = 'absence:' || a.student_id || ':' || to_char(a.attendance_date, 'YYYY-MM-DD')
FROM attendance a
WHERE a.attendance_id = n.attendance_id AND n.dedup_key IS NULL;

ALTER TABLE whatsapp_notifications ALTER COLUMN dedup_key SET NOT NULL;
ALTER TABLE whatsapp_notifications ALTER COLUMN created_at SET NOT NULL;
ALTER TABLE whatsapp_notifications ADD CONSTRAINT uq_notifications_dedup UNIQUE (dedup_key);
ALTER TABLE whatsapp_notifications DROP CONSTRAINT IF EXISTS whatsapp_notifications_status_check;
ALTER TABLE whatsapp_notifications ADD CONSTRAINT whatsapp_notifications_status_check
  CHECK (status IN ('QUEUED','SENT','FAILED','CANCELLED'));
ALTER TABLE whatsapp_notifications ADD CONSTRAINT notifications_attempts_nonneg CHECK (attempts >= 0);
CREATE INDEX IF NOT EXISTS idx_notifications_status_created ON whatsapp_notifications (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_created ON whatsapp_notifications (created_at DESC);

CREATE OR REPLACE FUNCTION set_notification_dedup_key() RETURNS trigger AS $$
DECLARE k TEXT;
BEGIN
  SELECT 'absence:' || a.student_id || ':' || to_char(a.attendance_date, 'YYYY-MM-DD') INTO k
  FROM attendance a WHERE a.attendance_id = NEW.attendance_id;
  IF k IS NULL THEN
    RAISE EXCEPTION 'Cannot create notification: attendance % does not exist', NEW.attendance_id;
  END IF;
  NEW.dedup_key := k;   -- always derived from the attendance row; callers cannot override it
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER trg_notifications_dedup BEFORE INSERT ON whatsapp_notifications FOR EACH ROW EXECUTE FUNCTION set_notification_dedup_key();
CREATE TRIGGER trg_notifications_updated_at BEFORE UPDATE ON whatsapp_notifications FOR EACH ROW EXECUTE FUNCTION set_updated_at();
