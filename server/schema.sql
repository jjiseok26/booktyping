-- 문학 타자연습 관계형 스키마
-- students 1 --- * typing_sessions
-- students 1 --- * book_reports
-- 작품 본문은 src/data/books.ts 정적 데이터 (DB 미사용)
-- 글꼴/타자음 설정은 기기 localStorage

CREATE TABLE IF NOT EXISTS students (
  id TEXT PRIMARY KEY,
  school_year TEXT NOT NULL,
  school_name TEXT NOT NULL,
  grade INTEGER NOT NULL,
  class_num INTEGER NOT NULL,
  student_num INTEGER NOT NULL,
  name TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  last_login_at BIGINT NOT NULL,
  failed_logins INTEGER NOT NULL DEFAULT 0,
  lock_level INTEGER NOT NULL DEFAULT 0,
  locked_until BIGINT NOT NULL DEFAULT 0,
  approved INTEGER NOT NULL DEFAULT 0,
  practice_days TEXT NOT NULL DEFAULT '[]',
  UNIQUE (school_year, school_name, grade, class_num, student_num)
);

CREATE TABLE IF NOT EXISTS typing_sessions (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  excerpt_id TEXT NOT NULL,
  book_title TEXT NOT NULL,
  author TEXT NOT NULL,
  excerpt_title TEXT NOT NULL,
  cpm REAL NOT NULL,
  wpm REAL NOT NULL,
  peak_cpm REAL NOT NULL,
  accuracy REAL NOT NULL,
  error_count INTEGER NOT NULL,
  total_chars INTEGER NOT NULL,
  total_strokes INTEGER NOT NULL,
  duration_seconds INTEGER NOT NULL,
  mistyped_letters TEXT NOT NULL DEFAULT '{}',
  effort_points INTEGER NOT NULL DEFAULT 0,
  repeat_count INTEGER NOT NULL DEFAULT 1,
  score_weight REAL NOT NULL DEFAULT 1,
  created_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_student ON typing_sessions (student_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sessions_student_excerpt ON typing_sessions (student_id, excerpt_id);

CREATE TABLE IF NOT EXISTS typing_progress (
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  excerpt_id TEXT NOT NULL,
  sentence_index INTEGER NOT NULL,
  user_input TEXT NOT NULL DEFAULT '',
  payload TEXT NOT NULL DEFAULT '{}',
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (student_id, excerpt_id)
);

CREATE TABLE IF NOT EXISTS book_reports (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  excerpt_id TEXT NOT NULL,
  book_title TEXT NOT NULL,
  author TEXT NOT NULL,
  excerpt_title TEXT NOT NULL,
  cpm REAL NOT NULL,
  accuracy REAL NOT NULL,
  duration_seconds INTEGER NOT NULL,
  title TEXT NOT NULL,
  rating INTEGER NOT NULL,
  memorable_quote TEXT NOT NULL DEFAULT '',
  quote_reason TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL DEFAULT '',
  personal_takeaway TEXT NOT NULL DEFAULT '',
  paragraph_notes TEXT NOT NULL DEFAULT '[]',
  teacher_comment TEXT NOT NULL DEFAULT '',
  teacher_stamp TEXT NOT NULL DEFAULT '',
  reviewed_by TEXT NOT NULL DEFAULT '',
  reviewed_at BIGINT NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_reports_student ON book_reports (student_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_reports_student_excerpt ON book_reports (student_id, excerpt_id);

CREATE TABLE IF NOT EXISTS teachers (
  id TEXT PRIMARY KEY,
  school_name TEXT NOT NULL,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  grade INTEGER NOT NULL DEFAULT 0,
  class_num INTEGER NOT NULL DEFAULT 0,
  is_school_admin INTEGER NOT NULL DEFAULT 0,
  approved INTEGER NOT NULL DEFAULT 1,
  created_at BIGINT NOT NULL,
  last_login_at BIGINT NOT NULL,
  failed_logins INTEGER NOT NULL DEFAULT 0,
  lock_level INTEGER NOT NULL DEFAULT 0,
  locked_until BIGINT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS admins (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  last_login_at BIGINT NOT NULL,
  failed_logins INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash TEXT PRIMARY KEY,
  admin_id TEXT NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
  created_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS school_works (
  id TEXT PRIMARY KEY,
  school_name TEXT NOT NULL,
  teacher_username TEXT NOT NULL,
  title TEXT NOT NULL,
  author TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  sentences TEXT NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_school_works_school ON school_works (school_name, created_at DESC);

CREATE TABLE IF NOT EXISTS class_assignments (
  id TEXT PRIMARY KEY,
  school_name TEXT NOT NULL,
  grade INTEGER NOT NULL DEFAULT 0,
  class_num INTEGER NOT NULL DEFAULT 0,
  excerpt_id TEXT NOT NULL,
  book_title TEXT NOT NULL,
  author TEXT NOT NULL DEFAULT '',
  due_date TEXT NOT NULL DEFAULT '',
  require_report INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  teacher_username TEXT NOT NULL DEFAULT '',
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_assignments_school ON class_assignments (school_name, created_at DESC);

CREATE TABLE IF NOT EXISTS race_rooms (
  id TEXT PRIMARY KEY,
  school_name TEXT NOT NULL,
  teacher_username TEXT NOT NULL,
  host_student_id TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  sentence TEXT NOT NULL DEFAULT '',
  round INTEGER NOT NULL DEFAULT 0,
  time_limit INTEGER NOT NULL DEFAULT 60,
  started_at BIGINT NOT NULL DEFAULT 0,
  ends_at BIGINT NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS race_entries (
  room_id TEXT NOT NULL REFERENCES race_rooms(id) ON DELETE CASCADE,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  round INTEGER NOT NULL DEFAULT 0,
  typed TEXT NOT NULL DEFAULT '',
  strokes INTEGER NOT NULL DEFAULT 0,
  accuracy INTEGER NOT NULL DEFAULT 0,
  elapsed_ms INTEGER NOT NULL DEFAULT 0,
  done INTEGER NOT NULL DEFAULT 0,
  last_seen BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (room_id, student_id)
);
