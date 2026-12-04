-- M11：评价「有帮助」点赞
-- likes 只存公开的点赞事件，不含网络地址；like_guards 只用于 30 天去重与频率限制
CREATE TABLE IF NOT EXISTS likes (
  id TEXT PRIMARY KEY,
  review_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_likes_review
  ON likes (review_id);

CREATE TABLE IF NOT EXISTS like_guards (
  review_id TEXT NOT NULL,
  ip_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (review_id, ip_hash)
);

CREATE INDEX IF NOT EXISTS idx_like_guards_ip
  ON like_guards (ip_hash, created_at);
