CREATE SCHEMA IF NOT EXISTS radio;

CREATE TABLE IF NOT EXISTS radio.guest_sessions (
  id text PRIMARY KEY,
  token_hash char(64) NOT NULL UNIQUE,
  display_name varchar(32) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS radio.group_rooms (
  id uuid PRIMARY KEY,
  code varchar(16) NOT NULL UNIQUE,
  name varchar(48) NOT NULL,
  description varchar(180) NOT NULL DEFAULT '',
  visibility varchar(8) NOT NULL CHECK (visibility IN ('public','private')),
  owner_session_id text NOT NULL REFERENCES radio.guest_sessions(id) ON DELETE CASCADE,
  max_participants integer NOT NULL DEFAULT 50 CHECK (max_participants BETWEEN 2 AND 50),
  livekit_room_name varchar(80) NOT NULL UNIQUE,
  status varchar(12) NOT NULL DEFAULT 'active',
  current_speaker_session_id text,
  talk_lease_id uuid,
  talk_started_at timestamptz,
  talk_expires_at timestamptz,
  empty_since timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS radio.group_members (
  id bigserial PRIMARY KEY,
  room_id uuid NOT NULL REFERENCES radio.group_rooms(id) ON DELETE CASCADE,
  session_id text NOT NULL REFERENCES radio.guest_sessions(id) ON DELETE CASCADE,
  role varchar(12) NOT NULL DEFAULT 'member',
  status varchar(12) NOT NULL DEFAULT 'active',
  joined_at timestamptz NOT NULL DEFAULT now(),
  last_seen timestamptz NOT NULL DEFAULT now(),
  UNIQUE(room_id, session_id)
);

CREATE TABLE IF NOT EXISTS radio.group_invites (
  token_hash char(64) PRIMARY KEY,
  room_id uuid NOT NULL REFERENCES radio.group_rooms(id) ON DELETE CASCADE,
  created_by text NOT NULL REFERENCES radio.guest_sessions(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS radio.talk_requests (
  id bigserial PRIMARY KEY,
  room_id uuid NOT NULL REFERENCES radio.group_rooms(id) ON DELETE CASCADE,
  session_id text NOT NULL REFERENCES radio.guest_sessions(id) ON DELETE CASCADE,
  status varchar(12) NOT NULL,
  lease_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  granted_at timestamptz,
  finished_at timestamptz
);

CREATE INDEX IF NOT EXISTS group_rooms_public_idx ON radio.group_rooms(status, visibility, created_at DESC);
CREATE INDEX IF NOT EXISTS group_rooms_expiry_idx ON radio.group_rooms(expires_at, empty_since);
CREATE INDEX IF NOT EXISTS group_rooms_talk_expiry_idx ON radio.group_rooms(talk_expires_at) WHERE current_speaker_session_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS group_members_room_idx ON radio.group_members(room_id, status);
CREATE INDEX IF NOT EXISTS talk_requests_queue_idx ON radio.talk_requests(room_id, status, created_at);
