-- Banco do login e do progresso — Rumo à Faculdade (Cloudflare D1)
-- Cole este conteúdo inteiro no console do banco D1 e execute uma vez.

CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  name          TEXT,
  google_sub    TEXT UNIQUE,
  password_hash TEXT,
  password_salt TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS progress (
  user_id    TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  data       TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

-- Sala de estudo (presença: só nome + matéria, expira em 90s)
CREATE TABLE IF NOT EXISTS presence (
  user_id    TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  subject    TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Recuperação de senha (token guardado só como hash, vale 1 hora)
CREATE TABLE IF NOT EXISTS password_resets (
  token_hash TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  used_at    TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
