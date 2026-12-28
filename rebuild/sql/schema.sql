-- MUNYAR RADIO v2 isolated schema. Apply only to a dedicated database.
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE SCHEMA IF NOT EXISTS munyar_radio;
CREATE TABLE IF NOT EXISTS munyar_radio.rooms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_code varchar(12) NOT NULL UNIQUE,
  livekit_room varchar(80) NOT NULL UNIQUE,
  creator_token_hash char(64) NOT NULL,
  status varchar(16) NOT NULL DEFAULT 'active' CHECK (status IN ('active','closed','expired')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  closed_at timestamptz
);
CREATE TABLE IF NOT EXISTS munyar_radio.participants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id uuid NOT NULL REFERENCES munyar_radio.rooms(id) ON DELETE CASCADE,
  participant_token_hash char(64) NOT NULL,
  display_name varchar(32) NOT NULL,
  joined_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  left_at timestamptz,
  UNIQUE(room_id, participant_token_hash)
);
CREATE INDEX IF NOT EXISTS rooms_active_expiry_idx ON munyar_radio.rooms(expires_at) WHERE status='active';
CREATE INDEX IF NOT EXISTS participants_room_active_idx ON munyar_radio.participants(room_id) WHERE left_at IS NULL;
