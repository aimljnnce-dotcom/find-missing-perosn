PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS citizens (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  phone TEXT NOT NULL UNIQUE,
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS police_officers (
  id TEXT PRIMARY KEY,
  police_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  station TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
);

CREATE TABLE IF NOT EXISTS missing_persons (
  id TEXT PRIMARY KEY,
  citizen_id TEXT NOT NULL REFERENCES citizens(id),
  name TEXT NOT NULL,
  age INTEGER NOT NULL CHECK (age BETWEEN 0 AND 120),
  gender TEXT NOT NULL DEFAULT '',
  height INTEGER,
  weight INTEGER,
  build TEXT NOT NULL DEFAULT '',
  identification_marks TEXT NOT NULL DEFAULT '',
  languages TEXT NOT NULL DEFAULT '',
  photo TEXT NOT NULL,
  last_seen_date TEXT NOT NULL,
  last_seen_time TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL,
  clothing TEXT NOT NULL DEFAULT '',
  belongings TEXT NOT NULL DEFAULT '',
  circumstances TEXT NOT NULL DEFAULT '',
  reporter_name TEXT NOT NULL,
  reporter_relation TEXT NOT NULL DEFAULT '',
  reporter_phone TEXT NOT NULL,
  reporter_email TEXT NOT NULL,
  police_station_contacted TEXT NOT NULL DEFAULT '',
  complaint_reference TEXT NOT NULL DEFAULT '',
  police_notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cases (
  id TEXT PRIMARY KEY,
  case_id TEXT NOT NULL UNIQUE,
  missing_person_id TEXT NOT NULL UNIQUE REFERENCES missing_persons(id),
  citizen_id TEXT NOT NULL REFERENCES citizens(id),
  assigned_officer_id TEXT REFERENCES police_officers(id),
  assigned_station TEXT NOT NULL DEFAULT '',
  current_remarks TEXT NOT NULL DEFAULT '',
  current_status TEXT NOT NULL CHECK (current_status IN (
    'Report Submitted',
    'Under Verification',
    'FIR Registered',
    'Investigation Started',
    'Person Found',
    'Case Closed'
  )),
  verified INTEGER NOT NULL DEFAULT 0 CHECK (verified IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS case_status_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  case_id TEXT NOT NULL REFERENCES cases(id),
  status TEXT NOT NULL CHECK (status IN (
    'Report Submitted',
    'Under Verification',
    'FIR Registered',
    'Investigation Started',
    'Person Found',
    'Case Closed'
  )),
  remarks TEXT NOT NULL DEFAULT '',
  actor_type TEXT NOT NULL CHECK (actor_type IN ('citizen', 'police')),
  actor_id TEXT NOT NULL,
  officer_id TEXT REFERENCES police_officers(id),
  citizen_id TEXT REFERENCES citizens(id),
  officer_name TEXT NOT NULL DEFAULT '',
  officer_police_id TEXT NOT NULL DEFAULT '',
  police_station TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  citizen_id TEXT NOT NULL REFERENCES citizens(id),
  case_id TEXT NOT NULL REFERENCES cases(id),
  message TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  read_at TEXT
);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_type TEXT NOT NULL CHECK (actor_type IN ('citizen', 'police', 'system')),
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_cases_citizen_updated
  ON cases(citizen_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_cases_status_verified
  ON cases(current_status, verified);
CREATE INDEX IF NOT EXISTS idx_missing_persons_name
  ON missing_persons(name COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_missing_persons_location
  ON missing_persons(location COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_case_history_case_created
  ON case_status_history(case_id, created_at, id);
CREATE INDEX IF NOT EXISTS idx_notifications_citizen_created
  ON notifications(citizen_id, created_at DESC);
