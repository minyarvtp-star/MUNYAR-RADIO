CREATE SCHEMA IF NOT EXISTS radio;

CREATE TABLE IF NOT EXISTS radio.rooms (
  code text PRIMARY KEY,
  owner_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS radio.participants (
  id text PRIMARY KEY,
  room_code text NOT NULL REFERENCES radio.rooms(code) ON DELETE CASCADE,
  token_hash char(64) NOT NULL,
  last_seen timestamptz NOT NULL DEFAULT now(),
  connected boolean NOT NULL DEFAULT false,
  ever_connected boolean NOT NULL DEFAULT false
);

CREATE INDEX IF NOT EXISTS radio_participants_room_idx ON radio.participants(room_code);
CREATE INDEX IF NOT EXISTS radio_rooms_expiry_idx ON radio.rooms(expires_at);
