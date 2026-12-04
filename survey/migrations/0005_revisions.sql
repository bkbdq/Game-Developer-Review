-- M14：凭长口令修改/补充评价
-- submissions 保存口令哈希与最后修改时间；revisions 保存已发布评价的修订申请
ALTER TABLE submissions ADD COLUMN passphrase_hash TEXT;
ALTER TABLE submissions ADD COLUMN updated_at TEXT;
ALTER TABLE submissions ADD COLUMN company_id TEXT;

UPDATE submissions SET updated_at = created_at WHERE updated_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_submissions_passphrase
  ON submissions (passphrase_hash);

CREATE TABLE IF NOT EXISTS revisions (
  id TEXT PRIMARY KEY,
  submission_id TEXT NOT NULL,
  review_id TEXT NOT NULL,
  company_id TEXT,
  company_name TEXT,
  project_name TEXT,
  old_score INTEGER NOT NULL,
  new_score INTEGER NOT NULL,
  old_comment TEXT NOT NULL,
  new_comment TEXT NOT NULL,
  old_tenure TEXT,
  new_tenure TEXT,
  status TEXT NOT NULL DEFAULT 'pending',   -- pending / approved / rejected
  created_at TEXT NOT NULL,
  reviewed_at TEXT,
  reviewer TEXT,
  reject_reason TEXT
);

CREATE INDEX IF NOT EXISTS idx_revisions_status_created
  ON revisions (status, created_at);

CREATE INDEX IF NOT EXISTS idx_revisions_submission
  ON revisions (submission_id, created_at);

CREATE TABLE IF NOT EXISTS manage_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ip_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_manage_attempts_ip
  ON manage_attempts (ip_hash, created_at);
