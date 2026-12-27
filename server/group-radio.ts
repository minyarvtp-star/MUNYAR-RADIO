import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { AccessToken, RoomServiceClient, TrackSource } from "livekit-server-sdk";
import { databasePool, hasPersistentDatabase } from "./rooms";

const TALK_SECONDS = 60;
const EMPTY_GRACE_SECONDS = 90;
const MAX_PARTICIPANTS = 50;
const MAX_ACTIVE_OWNED_ROOMS = 3;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const token = (bytes = 32) => randomBytes(bytes).toString("base64url");
const lkHost = () => (process.env.LIVEKIT_URL || "").trim().replace(/^wss:/i,"https:").replace(/^ws:/i,"http:").replace(/\/+$/, "");
const lkClientUrl = () => lkHost().replace(/^https:/i,"wss:").replace(/^http:/i,"ws:");
const lkReady = () => Boolean(lkHost() && process.env.LIVEKIT_API_KEY && process.env.LIVEKIT_API_SECRET);
let lk: RoomServiceClient | undefined;
function livekit() {
  if (!lkReady()) throw new Error("LiveKit is not configured");
  return lk ||= new RoomServiceClient(lkHost(), process.env.LIVEKIT_API_KEY!, process.env.LIVEKIT_API_SECRET!);
}
type Guest = { id: string; displayName: string };
type Room = { id: string; code: string; name: string; description: string; visibility: string; owner_session_id: string; max_participants: number; livekit_room_name: string; current_speaker_session_id?: string | null; talk_expires_at?: string | Date | null; talk_lease_id?: string | null; expires_at?: string | Date; status?: string };
async function guest(req: Request): Promise<Guest | null> {
  const raw = req.header("x-guest-token") || "";
  if (raw.length < 32 || raw.length > 128 || !hasPersistentDatabase()) return null;
  const result = await databasePool().query("SELECT id,display_name FROM radio.guest_sessions WHERE token_hash=$1 AND expires_at>now()", [hash(raw)]);
  if (!result.rowCount) return null;
  void databasePool().query("UPDATE radio.guest_sessions SET last_seen=now() WHERE id=$1", [result.rows[0].id]).catch(() => {});
  return { id: result.rows[0].id, displayName: result.rows[0].display_name };
}
function requireLiveKit(res: Response) {
  if (lkReady()) return true;
  res.status(503).json({ error: "الغرف الجماعية غير مفعلة بعد؛ يلزم إعداد مفاتيح LiveKit على الخادم." });
  return false;
}
async function participantToken(roomName: string, person: Guest) {
  const access = new AccessToken(process.env.LIVEKIT_API_KEY!, process.env.LIVEKIT_API_SECRET!, { identity: person.id, name: person.displayName, ttl: "10m" });
  access.addGrant({ roomJoin: true, room: roomName, canPublish: false, canPublishSources: [TrackSource.MICROPHONE], canSubscribe: true, canPublishData: false });
  return access.toJwt();
}
async function setPublisher(roomName: string, identity: string, enabled: boolean) {
  try {
    await livekit().updateParticipant(roomName, identity, { permission: { canPublish: enabled, canPublishSources: [TrackSource.MICROPHONE], canSubscribe: true, canPublishData: false } });
  } catch (error) {
    const message = error instanceof Error ? error.message.toLowerCase() : "";
    if (message.includes("participant") && (message.includes("not found") || message.includes("does not exist"))) return;
    throw error;
  }
}
async function grantNext(room: Room, oldSpeaker: string | null) {
  const db = databasePool();
  const client = await db.connect();
  let next: string | null = null;
  let lease: string | null = null;
  let expires: Date | null = null;
  try {
    await client.query("BEGIN");
    const locked = await client.query("SELECT current_speaker_session_id,talk_lease_id,talk_expires_at FROM radio.group_rooms WHERE id=$1 FOR UPDATE", [room.id]);
    if (!locked.rowCount) { await client.query("ROLLBACK"); return null; }
    const state = locked.rows[0];
    if (state.current_speaker_session_id && state.talk_expires_at && new Date(state.talk_expires_at).getTime() > Date.now()) {
      await client.query("COMMIT");
      return null;
    }
    if (state.current_speaker_session_id) {
      await client.query("UPDATE radio.talk_requests SET status='expired',finished_at=now() WHERE room_id=$1 AND lease_id=$2 AND status='granted'", [room.id, state.talk_lease_id]);
      oldSpeaker = state.current_speaker_session_id;
    }
    const queued = await client.query("SELECT id,session_id FROM radio.talk_requests WHERE room_id=$1 AND status='pending' ORDER BY created_at,id LIMIT 1 FOR UPDATE", [room.id]);
    if (queued.rowCount) {
      next = queued.rows[0].session_id;
      lease = randomUUID();
      expires = new Date(Date.now() + TALK_SECONDS * 1000);
      await client.query("UPDATE radio.talk_requests SET status='granted',lease_id=$2,granted_at=now() WHERE id=$1", [queued.rows[0].id, lease]);
      await client.query("UPDATE radio.group_rooms SET current_speaker_session_id=$2,talk_lease_id=$3,talk_started_at=now(),talk_expires_at=$4 WHERE id=$1", [room.id, next, lease, expires]);
    } else {
      await client.query("UPDATE radio.group_rooms SET current_speaker_session_id=NULL,talk_lease_id=NULL,talk_started_at=NULL,talk_expires_at=NULL WHERE id=$1", [room.id]);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally { client.release(); }
  if (oldSpeaker) await setPublisher(room.livekit_room_name, oldSpeaker, false);
  if (next) await setPublisher(room.livekit_room_name, next, true);
  await livekit().updateRoomMetadata(room.livekit_room_name, JSON.stringify({ currentSpeakerId: next, talkExpiresAt: expires?.toISOString() || null, maxTalkSeconds: TALK_SECONDS }));
  return { nextSpeakerId: next, leaseId: lease, expiresAt: expires?.toISOString() || null };
}

export async function initGroupRadio() {
  if (!hasPersistentDatabase()) return;
  const db = databasePool();
  await db.query("CREATE TABLE IF NOT EXISTS radio.guest_sessions (id text PRIMARY KEY,token_hash char(64) NOT NULL UNIQUE,display_name varchar(32) NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),last_seen timestamptz NOT NULL DEFAULT now(),expires_at timestamptz NOT NULL)");
  await db.query("CREATE TABLE IF NOT EXISTS radio.group_rooms (id uuid PRIMARY KEY,code varchar(16) NOT NULL UNIQUE,name varchar(48) NOT NULL,description varchar(180) NOT NULL DEFAULT '',visibility varchar(8) NOT NULL CHECK(visibility IN ('public','private')),owner_session_id text NOT NULL REFERENCES radio.guest_sessions(id) ON DELETE CASCADE,max_participants integer NOT NULL DEFAULT 50 CHECK(max_participants BETWEEN 2 AND 50),livekit_room_name varchar(80) NOT NULL UNIQUE,status varchar(12) NOT NULL DEFAULT 'active',current_speaker_session_id text,talk_lease_id uuid,talk_started_at timestamptz,talk_expires_at timestamptz,empty_since timestamptz,created_at timestamptz NOT NULL DEFAULT now(),expires_at timestamptz NOT NULL)");
  await db.query("CREATE TABLE IF NOT EXISTS radio.group_members (id bigserial PRIMARY KEY,room_id uuid NOT NULL REFERENCES radio.group_rooms(id) ON DELETE CASCADE,session_id text NOT NULL REFERENCES radio.guest_sessions(id) ON DELETE CASCADE,role varchar(12) NOT NULL DEFAULT 'member',status varchar(12) NOT NULL DEFAULT 'active',joined_at timestamptz NOT NULL DEFAULT now(),last_seen timestamptz NOT NULL DEFAULT now(),UNIQUE(room_id,session_id))");
  await db.query("CREATE TABLE IF NOT EXISTS radio.group_invites (token_hash char(64) PRIMARY KEY,room_id uuid NOT NULL REFERENCES radio.group_rooms(id) ON DELETE CASCADE,created_by text NOT NULL REFERENCES radio.guest_sessions(id) ON DELETE CASCADE,created_at timestamptz NOT NULL DEFAULT now(),expires_at timestamptz NOT NULL)");
  await db.query("CREATE TABLE IF NOT EXISTS radio.talk_requests (id bigserial PRIMARY KEY,room_id uuid NOT NULL REFERENCES radio.group_rooms(id) ON DELETE CASCADE,session_id text NOT NULL REFERENCES radio.guest_sessions(id) ON DELETE CASCADE,status varchar(12) NOT NULL,lease_id uuid,created_at timestamptz NOT NULL DEFAULT now(),granted_at timestamptz,finished_at timestamptz)");
  await db.query("CREATE INDEX IF NOT EXISTS group_rooms_public_idx ON radio.group_rooms(status,visibility,created_at DESC)");
  await db.query("CREATE INDEX IF NOT EXISTS group_rooms_expiry_idx ON radio.group_rooms(expires_at,empty_since)");
  await db.query("CREATE INDEX IF NOT EXISTS group_rooms_talk_expiry_idx ON radio.group_rooms(talk_expires_at) WHERE current_speaker_session_id IS NOT NULL");
  await db.query("CREATE INDEX IF NOT EXISTS group_members_room_idx ON radio.group_members(room_id,status)");
  await db.query("CREATE INDEX IF NOT EXISTS talk_requests_queue_idx ON radio.talk_requests(room_id,status,created_at)");
  const talkTimer = setInterval(() => { void expireTalkFloors().catch(error => console.error("talk floor timeout failed", error)); }, 250);
  const cleanupTimer = setInterval(() => { void cleanupGroupRadio().catch(error => console.error("group cleanup failed", error)); }, 15000);
  talkTimer.unref();
  cleanupTimer.unref();
}
async function expireTalkFloors() {
  if (!hasPersistentDatabase()) return;
  const db = databasePool();
  const expiredTalks = await db.query("SELECT r.* FROM radio.group_rooms r WHERE r.current_speaker_session_id IS NOT NULL AND r.talk_expires_at<=now()");
  for (const room of expiredTalks.rows as Room[]) await grantNext(room, room.current_speaker_session_id || null).catch(error => console.error("talk timeout failed", error));
}
export async function cleanupGroupRadio() {
  if (!hasPersistentDatabase()) return;
  const db = databasePool();
  const staleMembers = await db.query("UPDATE radio.group_members SET status='disconnected' WHERE status='active' AND last_seen<now()-interval '60 seconds' RETURNING room_id,session_id");
  for (const stale of staleMembers.rows) {
    await db.query("UPDATE radio.talk_requests SET status='cancelled',finished_at=now() WHERE room_id=$1 AND session_id=$2 AND status='pending'", [stale.room_id,stale.session_id]);
    const client = await db.connect();
    let staleRoom: any = null;
    let wasSpeaker = false;
    try {
      await client.query("BEGIN");
      const locked = await client.query("SELECT * FROM radio.group_rooms WHERE id=$1 FOR UPDATE", [stale.room_id]);
      if (locked.rowCount) {
        staleRoom = locked.rows[0];
        await client.query("UPDATE radio.talk_requests SET status='cancelled',finished_at=now() WHERE room_id=$1 AND session_id=$2 AND status='pending'", [stale.room_id,stale.session_id]);
        wasSpeaker = staleRoom.current_speaker_session_id === stale.session_id;
        if (wasSpeaker) {
          await client.query("UPDATE radio.talk_requests SET status='released',finished_at=now() WHERE room_id=$1 AND lease_id=$2", [stale.room_id,staleRoom.talk_lease_id]);
          await client.query("UPDATE radio.group_rooms SET current_speaker_session_id=NULL,talk_lease_id=NULL,talk_started_at=NULL,talk_expires_at=NULL WHERE id=$1", [stale.room_id]);
        }
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally { client.release(); }
    if (wasSpeaker && staleRoom) await grantNext(staleRoom,stale.session_id);
  }
  if (lkReady()) {
    const activeRooms = await db.query("SELECT id,livekit_room_name FROM radio.group_rooms WHERE status='active' AND expires_at>now()");
    for (const row of activeRooms.rows) {
      try {
        const participants = await livekit().listParticipants(row.livekit_room_name);
        if (participants.length === 0) await db.query("UPDATE radio.group_rooms SET empty_since=COALESCE(empty_since,now()) WHERE id=$1", [row.id]);
        else await db.query("UPDATE radio.group_rooms SET empty_since=NULL WHERE id=$1", [row.id]);
      } catch (error) { console.warn("could not refresh LiveKit room occupancy", error); }
    }
  }
  const toDelete = await db.query("SELECT id,livekit_room_name FROM radio.group_rooms WHERE expires_at<=now() OR empty_since<=now()-interval '90 seconds'");
  for (const row of toDelete.rows) {
    if (lkReady()) {
      try { await livekit().deleteRoom(row.livekit_room_name); }
      catch (error) { console.warn("LiveKit room deletion will be retried", error); continue; }
    }
    await db.query("DELETE FROM radio.group_rooms WHERE id=$1", [row.id]);
  }
  await db.query("DELETE FROM radio.guest_sessions WHERE expires_at<=now()");
}

export function registerGroupRadioRoutes(app: Express) {
  app.post("/api/guest/session", async (req, res) => {
    if (!hasPersistentDatabase()) return res.status(503).json({ error: "جلسات الضيوف تتطلب قاعدة بيانات دائمة." });
    const parsed = z.object({ displayName: z.string().trim().min(2).max(32).optional() }).safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: "الاسم المستعار يجب أن يكون بين حرفين و32 حرفاً." });
    const id = randomUUID();
    const secret = token();
    const displayName = parsed.data.displayName || "Radio-" + randomBytes(2).readUInt16BE(0).toString().slice(0, 4);
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    try {
      await databasePool().query("INSERT INTO radio.guest_sessions(id,token_hash,display_name,expires_at) VALUES($1,$2,$3,$4)", [id, hash(secret), displayName, expiresAt]);
      return res.status(201).json({ sessionId: id, token: secret, displayName, expiresAt: expiresAt.toISOString() });
    } catch (error) {
      console.error("guest session failed", error);
      return res.status(503).json({ error: "تعذر إنشاء جلسة الضيف." });
    }
  });

  app.get("/api/group-rooms/public", async (_req, res) => {
    try {
      const result = await databasePool().query("SELECT r.code,r.name,r.description,r.max_participants,count(m.id)::int AS participants,(r.current_speaker_session_id IS NOT NULL) AS has_speaker FROM radio.group_rooms r LEFT JOIN radio.group_members m ON m.room_id=r.id AND m.status='active' WHERE r.visibility='public' AND r.status='active' AND r.expires_at>now() GROUP BY r.id ORDER BY r.created_at DESC LIMIT 50");
      return res.json({ rooms: result.rows });
    } catch (error) {
      console.error("public rooms failed", error);
      return res.status(503).json({ error: "تعذر تحميل الغرف العامة." });
    }
  });

  app.post("/api/group-rooms", async (req, res) => {
    const person = await guest(req);
    if (!person) return res.status(401).json({ error: "جلسة الضيف غير صالحة أو انتهت." });
    if (!requireLiveKit(res)) return;
    const parsed = z.object({ name: z.string().trim().min(2).max(48), description: z.string().trim().max(180).default(""), visibility: z.enum(["public","private"]).default("public"), maxParticipants: z.number().int().min(2).max(MAX_PARTICIPANTS).default(MAX_PARTICIPANTS) }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "بيانات الغرفة غير صالحة." });
    const ownedRooms = await databasePool().query("SELECT count(*)::int AS total FROM radio.group_rooms WHERE owner_session_id=$1 AND status='active' AND expires_at>now()", [person.id]);
    if (ownedRooms.rows[0].total >= MAX_ACTIVE_OWNED_ROOMS) return res.status(429).json({ error: "يمكنك امتلاك ثلاث غرف نشطة كحد أقصى." });
    const id = randomUUID();
    const code = "MR-" + randomBytes(4).toString("hex").toUpperCase();
    const livekitRoomName = "munyar-" + id;
    const inviteCode = parsed.data.visibility === "private" ? token(18) : null;
    const expiresAt = new Date(Date.now() + 12 * 60 * 60 * 1000);
    try {
      await livekit().createRoom({ name: livekitRoomName, emptyTimeout: 300, departureTimeout: EMPTY_GRACE_SECONDS, maxParticipants: parsed.data.maxParticipants });
      const client = await databasePool().connect();
      try {
        await client.query("BEGIN");
        await client.query("INSERT INTO radio.group_rooms(id,code,name,description,visibility,owner_session_id,max_participants,livekit_room_name,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)", [id,code,parsed.data.name,parsed.data.description,parsed.data.visibility,person.id,parsed.data.maxParticipants,livekitRoomName,expiresAt]);
        await client.query("INSERT INTO radio.group_members(room_id,session_id,role) VALUES($1,$2,'owner')", [id,person.id]);
        if (inviteCode) await client.query("INSERT INTO radio.group_invites(token_hash,room_id,created_by,expires_at) VALUES($1,$2,$3,$4)", [hash(inviteCode),id,person.id,expiresAt]);
        await client.query("COMMIT");
      } catch (error) { await client.query("ROLLBACK").catch(() => {}); throw error; }
      finally { client.release(); }
      return res.status(201).json({ room: { id,code,name:parsed.data.name,description:parsed.data.description,visibility:parsed.data.visibility,maxParticipants:parsed.data.maxParticipants,expiresAt:expiresAt.toISOString() }, inviteCode, livekit: { url: lkClientUrl(), token: await participantToken(livekitRoomName,person) } });
    } catch (error) {
      await livekit().deleteRoom(livekitRoomName).catch(() => {});
      await databasePool().query("DELETE FROM radio.group_rooms WHERE id=$1", [id]).catch(() => {});
      console.error("group room create failed", error);
      return res.status(503).json({ error: "تعذر إنشاء الغرفة الجماعية." });
    }
  });

  app.post("/api/group-rooms/:code/join", async (req, res) => {
    const person = await guest(req);
    if (!person) return res.status(401).json({ error: "جلسة الضيف غير صالحة أو انتهت." });
    if (!requireLiveKit(res)) return;
    const client = await databasePool().connect();
    try {
      await client.query("BEGIN");
      const found = await client.query("SELECT * FROM radio.group_rooms WHERE code=$1 AND status='active' AND expires_at>now() FOR UPDATE", [req.params.code.toUpperCase()]);
      if (!found.rowCount) { await client.query("ROLLBACK"); return res.status(404).json({ error: "الغرفة غير موجودة أو انتهت." }); }
      const room = found.rows[0] as Room;
      if (room.visibility === "private") {
        const invite = await client.query("SELECT 1 FROM radio.group_invites WHERE room_id=$1 AND token_hash=$2 AND expires_at>now()", [room.id, hash(typeof req.body?.inviteCode === "string" ? req.body.inviteCode : "")]);
        if (!invite.rowCount && room.owner_session_id !== person.id) { await client.query("ROLLBACK"); return res.status(403).json({ error: "رمز الدعوة غير صحيح." }); }
      }
      const existing = await client.query("SELECT id FROM radio.group_members WHERE room_id=$1 AND session_id=$2 AND status='active'", [room.id,person.id]);
      if (!existing.rowCount) {
        const count = await client.query("SELECT count(*)::int AS n FROM radio.group_members WHERE room_id=$1 AND status='active'", [room.id]);
        if (count.rows[0].n >= room.max_participants) { await client.query("ROLLBACK"); return res.status(409).json({ error: "الغرفة وصلت إلى الحد الأقصى للمشاركين." }); }
        await client.query("INSERT INTO radio.group_members(room_id,session_id,role,status) VALUES($1,$2,'member','active') ON CONFLICT(room_id,session_id) DO UPDATE SET status='active',last_seen=now()", [room.id,person.id]);
      }
      await client.query("UPDATE radio.group_rooms SET empty_since=NULL WHERE id=$1", [room.id]);
      await client.query("COMMIT");
      return res.json({ room: { id:room.id,code:room.code,name:room.name,visibility:room.visibility,maxParticipants:room.max_participants }, livekit: { url:lkClientUrl(),token:await participantToken(room.livekit_room_name,person) } });
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      console.error("group room join failed", error);
      return res.status(503).json({ error: "تعذر الانضمام إلى الغرفة." });
    } finally { client.release(); }
  });

  app.post("/api/group-rooms/:code/talk/request", async (req, res) => {
    const person = await guest(req);
    if (!person) return res.status(401).json({ error: "جلسة الضيف غير صالحة أو انتهت." });
    if (!requireLiveKit(res)) return;
    const prior = await databasePool().query("SELECT r.* FROM radio.group_rooms r JOIN radio.group_members m ON m.room_id=r.id AND m.session_id=$2 AND m.status='active' WHERE r.code=$1 AND r.status='active'", [req.params.code.toUpperCase(),person.id]);
    if (prior.rowCount && prior.rows[0].current_speaker_session_id &&
        (!prior.rows[0].talk_expires_at || new Date(prior.rows[0].talk_expires_at).getTime() <= Date.now())) {
      await grantNext(prior.rows[0] as Room, prior.rows[0].current_speaker_session_id);
    }
    const client = await databasePool().connect();
    let room: Room | null = null;
    let leaseId: string | null = null;
    let granted = false;
    let expiredSpeaker: string | null = null;
    try {
      await client.query("BEGIN");
      const found = await client.query("SELECT r.* FROM radio.group_rooms r JOIN radio.group_members m ON m.room_id=r.id AND m.session_id=$2 AND m.status='active' WHERE r.code=$1 AND r.status='active' AND r.expires_at>now() FOR UPDATE OF r", [req.params.code.toUpperCase(),person.id]);
      if (!found.rowCount) { await client.query("ROLLBACK"); return res.status(404).json({ error: "الغرفة أو العضوية غير موجودة." }); }
      room = found.rows[0] as Room;
      if (room.current_speaker_session_id === person.id && room.talk_expires_at && new Date(room.talk_expires_at).getTime() > Date.now()) {
        await client.query("COMMIT");
        return res.json({ granted:true,alreadyGranted:true,leaseId:room.talk_lease_id,maxTalkSeconds:TALK_SECONDS });
      }
      if (room.current_speaker_session_id && room.talk_expires_at && new Date(room.talk_expires_at).getTime() > Date.now()) {
        const pending = await client.query("SELECT id FROM radio.talk_requests WHERE room_id=$1 AND session_id=$2 AND status='pending' LIMIT 1", [room.id,person.id]);
        if (!pending.rowCount) await client.query("INSERT INTO radio.talk_requests(room_id,session_id,status) VALUES($1,$2,'pending')", [room.id,person.id]);
      } else {
        if (room.current_speaker_session_id) {
          expiredSpeaker = room.current_speaker_session_id;
          await client.query("UPDATE radio.talk_requests SET status='expired',finished_at=now() WHERE room_id=$1 AND lease_id=$2 AND status='granted'", [room.id,room.talk_lease_id]);
        }
        leaseId = randomUUID();
        const expires = new Date(Date.now() + TALK_SECONDS * 1000);
        await client.query("UPDATE radio.group_rooms SET current_speaker_session_id=$2,talk_lease_id=$3,talk_started_at=now(),talk_expires_at=$4 WHERE id=$1", [room.id,person.id,leaseId,expires]);
        await client.query("INSERT INTO radio.talk_requests(room_id,session_id,status,lease_id,granted_at) VALUES($1,$2,'granted',$3,now())", [room.id,person.id,leaseId]);
        granted = true;
      }
      await client.query("COMMIT");
      if (expiredSpeaker) await setPublisher(room.livekit_room_name,expiredSpeaker,false);
      if (granted) {
        await setPublisher(room.livekit_room_name,person.id,true);
        await livekit().updateRoomMetadata(room.livekit_room_name, JSON.stringify({ currentSpeakerId:person.id,talkExpiresAt:new Date(Date.now()+TALK_SECONDS*1000).toISOString(),maxTalkSeconds:TALK_SECONDS }));
      }
      return res.status(granted ? 200 : 202).json({ granted,queued:!granted,leaseId,maxTalkSeconds:TALK_SECONDS });
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      if (granted && room && leaseId) await databasePool().query("UPDATE radio.group_rooms SET current_speaker_session_id=NULL,talk_lease_id=NULL,talk_started_at=NULL,talk_expires_at=NULL WHERE id=$1 AND talk_lease_id=$2", [room.id,leaseId]).catch(() => {});
      console.error("talk request failed", error);
      return res.status(503).json({ error: "تعذر طلب حق التحدث." });
    } finally { client.release(); }
  });

  app.post("/api/group-rooms/:code/talk/release", async (req, res) => {
    const person = await guest(req);
    if (!person) return res.status(401).json({ error: "جلسة الضيف غير صالحة أو انتهت." });
    const client = await databasePool().connect();
    let room: Room | null = null;
    let next: string | null = null;
    let nextLease: string | null = null;
    let nextExpiry: Date | null = null;
    try {
      await client.query("BEGIN");
      const found = await client.query("SELECT r.* FROM radio.group_rooms r JOIN radio.group_members m ON m.room_id=r.id AND m.session_id=$2 AND m.status='active' WHERE r.code=$1 AND r.status='active' FOR UPDATE OF r", [req.params.code.toUpperCase(),person.id]);
      if (!found.rowCount) { await client.query("ROLLBACK"); return res.status(404).json({ error: "الغرفة غير موجودة." }); }
      room = found.rows[0] as Room;
      if (room.current_speaker_session_id !== person.id || !room.talk_lease_id || room.talk_lease_id !== req.body?.leaseId) { await client.query("ROLLBACK"); return res.status(409).json({ error: "لا تملك دور التحدث الحالي." }); }
      await client.query("UPDATE radio.talk_requests SET status='released',finished_at=now() WHERE room_id=$1 AND lease_id=$2", [room.id,room.talk_lease_id]);
      const queued = await client.query("SELECT id,session_id FROM radio.talk_requests WHERE room_id=$1 AND status='pending' ORDER BY created_at,id LIMIT 1 FOR UPDATE", [room.id]);
      if (queued.rowCount) {
        next = queued.rows[0].session_id;
        nextLease = randomUUID();
        nextExpiry = new Date(Date.now()+TALK_SECONDS*1000);
        await client.query("UPDATE radio.talk_requests SET status='granted',lease_id=$2,granted_at=now() WHERE id=$1", [queued.rows[0].id,nextLease]);
        await client.query("UPDATE radio.group_rooms SET current_speaker_session_id=$2,talk_lease_id=$3,talk_started_at=now(),talk_expires_at=$4 WHERE id=$1", [room.id,next,nextLease,nextExpiry]);
      } else {
        await client.query("UPDATE radio.group_rooms SET current_speaker_session_id=NULL,talk_lease_id=NULL,talk_started_at=NULL,talk_expires_at=NULL WHERE id=$1", [room.id]);
      }
      await client.query("COMMIT");
      await setPublisher(room.livekit_room_name,person.id,false);
      if (next) await setPublisher(room.livekit_room_name,next,true);
      await livekit().updateRoomMetadata(room.livekit_room_name,JSON.stringify({currentSpeakerId:next,talkExpiresAt:nextExpiry?.toISOString()||null,maxTalkSeconds:TALK_SECONDS}));
      return res.json({released:true,nextSpeakerId:next,nextLeaseId:nextLease});
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      console.error("talk release failed", error);
      return res.status(503).json({ error: "تعذر تحرير دور التحدث." });
    } finally { client.release(); }
  });


  app.post("/api/group-rooms/:code/talk/cancel", async (req, res) => {
    const person = await guest(req);
    if (!person) return res.status(401).json({ error: "جلسة الضيف غير صالحة أو انتهت." });
    try {
      const room = await databasePool().query("SELECT id FROM radio.group_rooms WHERE code=$1", [req.params.code.toUpperCase()]);
      if (!room.rowCount) return res.status(404).json({ error: "الغرفة غير موجودة." });
      await databasePool().query("UPDATE radio.talk_requests SET status='cancelled',finished_at=now() WHERE room_id=$1 AND session_id=$2 AND status='pending'", [room.rows[0].id,person.id]);
      return res.json({ cancelled:true });
    } catch (error) {
      console.error("talk cancel failed", error);
      return res.status(503).json({ error: "تعذر إلغاء طلب التحدث." });
    }
  });

  app.get("/api/group-rooms/:code/state", async (req, res) => {
    const person = await guest(req);
    if (!person) return res.status(401).json({ error: "جلسة الضيف غير صالحة أو انتهت." });
    try {
      await databasePool().query("UPDATE radio.group_members SET status='active',last_seen=now() WHERE session_id=$1 AND status='disconnected' AND room_id=(SELECT id FROM radio.group_rooms WHERE code=$2)", [person.id,req.params.code.toUpperCase()]);
      await databasePool().query("UPDATE radio.group_members SET last_seen=now() WHERE session_id=$1 AND status='active' AND room_id=(SELECT id FROM radio.group_rooms WHERE code=$2)", [person.id,req.params.code.toUpperCase()]);
      const result = await databasePool().query("SELECT r.code,r.name,r.visibility,r.max_participants,r.current_speaker_session_id,r.talk_lease_id,r.talk_expires_at,r.expires_at,m.role,(SELECT count(*)::int FROM radio.group_members x WHERE x.room_id=r.id AND x.status='active') AS participants,(SELECT json_agg(json_build_object('id',s.id,'displayName',s.display_name,'role',gm.role) ORDER BY gm.joined_at) FROM radio.group_members gm JOIN radio.guest_sessions s ON s.id=gm.session_id WHERE gm.room_id=r.id AND gm.status='active') AS members FROM radio.group_rooms r JOIN radio.group_members m ON m.room_id=r.id WHERE r.code=$1 AND m.session_id=$2 AND m.status='active' AND r.status='active'", [req.params.code.toUpperCase(),person.id]);
      if (!result.rowCount) return res.status(404).json({ error: "الغرفة أو العضوية غير موجودة." });
      return res.json({ room:result.rows[0] });
    } catch (error) {
      console.error("group room state failed", error);
      return res.status(503).json({ error: "تعذر تحميل حالة الغرفة." });
    }
  });

  app.post("/api/group-rooms/:code/leave", async (req, res) => {
    const person = await guest(req);
    if (!person) return res.status(401).json({ error: "جلسة الضيف غير صالحة أو انتهت." });
    const client = await databasePool().connect();
    let room: any = null;
    let wasSpeaker = false;
    try {
      await client.query("BEGIN");
      const found = await client.query("SELECT r.* FROM radio.group_rooms r JOIN radio.group_members m ON m.room_id=r.id WHERE r.code=$1 AND m.session_id=$2 AND m.status='active' FOR UPDATE OF r", [req.params.code.toUpperCase(),person.id]);
      if (!found.rowCount) { await client.query("ROLLBACK"); return res.status(404).json({ error: "أنت لست عضواً في هذه الغرفة." }); }
      room = found.rows[0];
      if (room.owner_session_id === person.id) { await client.query("ROLLBACK"); return res.status(409).json({ error: "مالك الغرفة يجب أن ينهي الغرفة قبل المغادرة." }); }
      wasSpeaker = room.current_speaker_session_id === person.id;
      await client.query("UPDATE radio.group_members SET status='left',last_seen=now() WHERE room_id=$1 AND session_id=$2", [room.id,person.id]);
      await client.query("UPDATE radio.talk_requests SET status='cancelled',finished_at=now() WHERE room_id=$1 AND session_id=$2 AND status='pending'", [room.id,person.id]);
      if (wasSpeaker) {
        await client.query("UPDATE radio.talk_requests SET status='released',finished_at=now() WHERE room_id=$1 AND lease_id=$2", [room.id,room.talk_lease_id]);
        await client.query("UPDATE radio.group_rooms SET current_speaker_session_id=NULL,talk_lease_id=NULL,talk_started_at=NULL,talk_expires_at=NULL WHERE id=$1", [room.id]);
      }
      await client.query("COMMIT");
      if (wasSpeaker) await grantNext(room,person.id);
      else await livekit().removeParticipant(room.livekit_room_name,person.id).catch(() => {});
      return res.json({ left:true });
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      console.error("group room leave failed", error);
      return res.status(503).json({ error: "تعذر مغادرة الغرفة." });
    } finally { client.release(); }
  });

  app.post("/api/group-rooms/:code/close", async (req, res) => {
    const person = await guest(req);
    if (!person) return res.status(401).json({ error: "جلسة الضيف غير صالحة أو انتهت." });
    try {
      const found = await databasePool().query("SELECT id,livekit_room_name FROM radio.group_rooms WHERE code=$1 AND owner_session_id=$2", [req.params.code.toUpperCase(),person.id]);
      if (!found.rowCount) return res.status(404).json({ error: "الغرفة غير موجودة أو لا تملك صلاحية إنهائها." });
      if (lkReady()) {
        try { await livekit().deleteRoom(found.rows[0].livekit_room_name); }
        catch (error) {
          const message = error instanceof Error ? error.message.toLowerCase() : "";
          if (!message.includes("not found") && !message.includes("does not exist")) throw error;
        }
      }
      await databasePool().query("DELETE FROM radio.group_rooms WHERE id=$1", [found.rows[0].id]);
      return res.json({ closed:true });
    } catch (error) {
      console.error("group room close failed", error);
      return res.status(503).json({ error: "تعذر إنهاء الغرفة." });
    }
  });
}
