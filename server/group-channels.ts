import { createHash, randomBytes } from "node:crypto";
import { nanoid } from "nanoid";
import { AccessToken, RoomServiceClient, TrackSource } from "livekit-server-sdk";
import { databasePool, hasPersistentDatabase } from "./rooms";

const MAX_PARTICIPANTS = 25;
const CHANNEL_TTL_HOURS = 1;
const PTT_LEASE_SECONDS = 60;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const inviteCode = () => randomBytes(6).toString("base64url").toUpperCase();
const livekitHost = () => (process.env.LIVEKIT_URL || "").trim().replace(/^wss:/i, "https:").replace(/^ws:/i, "http:").replace(/\/+$/, "");
const livekitClientUrl = () => livekitHost().replace(/^https:/i, "wss:").replace(/^http:/i, "ws:");

let roomService: RoomServiceClient | undefined;
function livekit() {
  if (!livekitHost() || !process.env.LIVEKIT_API_KEY || !process.env.LIVEKIT_API_SECRET) {
    throw new Error("خدمة الصوت LiveKit غير مهيأة على الخادم");
  }
  return roomService ||= new RoomServiceClient(livekitHost(), process.env.LIVEKIT_API_KEY!, process.env.LIVEKIT_API_SECRET!);
}
function database() {
  if (!hasPersistentDatabase()) throw new Error("قاعدة البيانات الدائمة مطلوبة للموجات الجماعية");
  return databasePool();
}

export async function initGroupChannels() {
  if (!hasPersistentDatabase()) return;
  const db = database();
  await db.query(`CREATE TABLE IF NOT EXISTS radio.channels (
    id text PRIMARY KEY,
    name varchar(48) NOT NULL,
    visibility text NOT NULL CHECK (visibility IN ('public','private')),
    invite_hash char(64),
    owner_member_id text NOT NULL,
    livekit_room text NOT NULL UNIQUE,
    max_participants smallint NOT NULL DEFAULT 25 CHECK (max_participants = 25),
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL
  )`);
  await db.query(`CREATE TABLE IF NOT EXISTS radio.channel_members (
    id text PRIMARY KEY,
    channel_id text NOT NULL REFERENCES radio.channels(id) ON DELETE CASCADE,
    token_hash char(64) NOT NULL,
    role text NOT NULL DEFAULT 'member' CHECK (role IN ('owner','member')),
    joined_at timestamptz NOT NULL DEFAULT now(),
    last_seen timestamptz NOT NULL DEFAULT now(),
    UNIQUE(channel_id,id)
  )`);
  await db.query(`CREATE TABLE IF NOT EXISTS radio.ptt_floor (
    channel_id text PRIMARY KEY REFERENCES radio.channels(id) ON DELETE CASCADE,
    speaker_id text,
    lease_until timestamptz
  )`);
  await db.query("CREATE INDEX IF NOT EXISTS radio_channels_directory_idx ON radio.channels(visibility,expires_at)");
  await db.query("CREATE INDEX IF NOT EXISTS radio_channel_members_channel_idx ON radio.channel_members(channel_id)");
}

export async function createGroupChannel(input: { name?: string; visibility: "public" | "private" }) {
  const db = database();
  const name = (input.name || "موجة جديدة").trim().slice(0,48) || "موجة جديدة";
  const id = "CH-" + nanoid(10).toUpperCase();
  const ownerId = nanoid(18);
  const memberToken = randomBytes(32).toString("base64url");
  const privateCode = input.visibility === "private" ? inviteCode() : null;
  const roomName = "munyar_" + nanoid(18).toLowerCase();
  const expiresAt = new Date(Date.now() + CHANNEL_TTL_HOURS * 60 * 60 * 1000);
  await livekit().createRoom({ name: roomName, maxParticipants: MAX_PARTICIPANTS, emptyTimeout: 600 });
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "INSERT INTO radio.channels(id,name,visibility,invite_hash,owner_member_id,livekit_room,max_participants,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",
      [id,name,input.visibility,privateCode ? hash(privateCode) : null,ownerId,roomName,MAX_PARTICIPANTS,expiresAt]
    );
    await client.query(
      "INSERT INTO radio.channel_members(id,channel_id,token_hash,role) VALUES($1,$2,$3,'owner')",
      [ownerId,id,hash(memberToken)]
    );
    await client.query("INSERT INTO radio.ptt_floor(channel_id,speaker_id,lease_until) VALUES($1,NULL,NULL)",[id]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    await livekit().deleteRoom(roomName).catch(() => {});
    throw error;
  } finally {
    client.release();
  }
  return { id, name, visibility: input.visibility, maxParticipants: MAX_PARTICIPANTS, memberId: ownerId, memberToken, inviteCode: privateCode, expiresAt: expiresAt.toISOString() };
}

export async function listPublicChannels() {
  const result = await database().query(`
    SELECT c.id,c.name,c.max_participants,c.expires_at,COUNT(m.id) FILTER (WHERE m.last_seen > now()-interval '90 seconds')::int AS participants,
      (f.speaker_id IS NOT NULL AND f.lease_until > now()) AS busy
    FROM radio.channels c
    LEFT JOIN radio.channel_members m ON m.channel_id=c.id
    LEFT JOIN radio.ptt_floor f ON f.channel_id=c.id
    WHERE c.visibility='public' AND c.expires_at>now()
    GROUP BY c.id,f.speaker_id,f.lease_until
    ORDER BY c.created_at DESC LIMIT 100
  `);
  return result.rows.map(row => ({ id: row.id, name: row.name, participants: row.participants, maxParticipants: row.max_participants, busy: row.busy, expiresAt: new Date(row.expires_at).toISOString() }));
}

export async function joinGroupChannel(input: { channelId?: string; inviteCode?: string }) {
  const db = database();
  const memberId = nanoid(18);
  const memberToken = randomBytes(32).toString("base64url");
  const client = await db.connect();
  let channel: any;
  try {
    await client.query("BEGIN");
    const selector = input.inviteCode
      ? await client.query("SELECT * FROM radio.channels WHERE invite_hash=$1 AND visibility='private' AND expires_at>now() FOR UPDATE",[hash(input.inviteCode.trim().toUpperCase())])
      : await client.query("SELECT * FROM radio.channels WHERE id=$1 AND visibility='public' AND expires_at>now() FOR UPDATE",[input.channelId]);
    if (!selector.rowCount) throw new Error("الموجة غير موجودة أو انتهت صلاحيتها");
    channel = selector.rows[0];
    await client.query("DELETE FROM radio.channel_members WHERE channel_id=$1 AND last_seen<now()-interval '90 seconds'",[channel.id]);
    const count = await client.query("SELECT COUNT(*)::int AS n FROM radio.channel_members WHERE channel_id=$1",[channel.id]);
    if (count.rows[0].n >= MAX_PARTICIPANTS) throw new Error("الموجة مكتملة؛ الحد الأقصى 25 مشاركاً");
    await client.query("INSERT INTO radio.channel_members(id,channel_id,token_hash,role) VALUES($1,$2,$3,'member')",[memberId,channel.id,hash(memberToken)]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
  return { id: channel.id, name: channel.name, visibility: channel.visibility, maxParticipants: MAX_PARTICIPANTS, memberId, memberToken, expiresAt: new Date(channel.expires_at).toISOString() };
}

export async function getGroupChannelStatus(channelId: string, memberId: string, memberToken: string) {
  const result = await database().query(
    `SELECT c.max_participants,c.expires_at,
      (SELECT COUNT(*)::int FROM radio.channel_members active
       WHERE active.channel_id=c.id AND active.last_seen>now()-interval '90 seconds') AS participants,
      (f.speaker_id IS NOT NULL AND f.lease_until>now()) AS busy,
      (f.speaker_id=$2 AND f.lease_until>now()) AS is_you_talking
     FROM radio.channels c
     JOIN radio.channel_members m ON m.channel_id=c.id
     LEFT JOIN radio.ptt_floor f ON f.channel_id=c.id
     WHERE c.id=$1 AND m.id=$2 AND m.token_hash=$3 AND c.expires_at>now()`,
    [channelId,memberId,hash(memberToken)]
  );
  if (!result.rowCount) throw new Error("انتهت صلاحية عضوية الموجة");
  const row=result.rows[0];
  return { participants: row.participants, maxParticipants: row.max_participants, busy: row.busy, isYouTalking: row.is_you_talking, expiresAt: new Date(row.expires_at).toISOString() };
}

export async function heartbeatGroupMember(channelId: string, memberId: string, memberToken: string) {
  const result = await database().query(
    `UPDATE radio.channel_members m SET last_seen=now()
     FROM radio.channels c
     WHERE m.channel_id=$1 AND m.id=$2 AND m.token_hash=$3 AND c.id=$1 AND c.expires_at>now()
     RETURNING m.id`,
    [channelId,memberId,hash(memberToken)]
  );
  if (!result.rowCount) throw new Error("انتهت صلاحية عضوية الموجة");
  return { alive: true };
}

export async function issueGroupLiveKitToken(channelId: string, memberId: string, memberToken: string) {
  const result = await database().query(
    "SELECT c.livekit_room,c.expires_at FROM radio.channels c JOIN radio.channel_members m ON m.channel_id=c.id WHERE c.id=$1 AND m.id=$2 AND m.token_hash=$3 AND c.expires_at>now()",
    [channelId,memberId,hash(memberToken)]
  );
  if (!result.rowCount) throw new Error("بيانات العضوية غير صالحة أو انتهت الموجة");
  const row = result.rows[0];
  const access = new AccessToken(process.env.LIVEKIT_API_KEY!,process.env.LIVEKIT_API_SECRET!,{identity:memberId,name:"MUNYAR RADIO",ttl:"1h"});
  access.addGrant({roomJoin:true,room:row.livekit_room,canPublish:false,canPublishSources:[TrackSource.MICROPHONE],canSubscribe:true,canPublishData:false});
  return { url: livekitClientUrl(), token: await access.toJwt() };
}

export async function acquireGroupPtt(channelId: string, memberId: string, memberToken: string) {
  const db = database();
  const client = await db.connect();
  let roomName = "";
  let previousSpeakerId: string | null = null;
  try {
    await client.query("BEGIN");
    const channel = await client.query(
      "SELECT c.livekit_room FROM radio.channels c JOIN radio.channel_members m ON m.channel_id=c.id WHERE c.id=$1 AND m.id=$2 AND m.token_hash=$3 AND c.expires_at>now() FOR UPDATE OF c",
      [channelId,memberId,hash(memberToken)]
    );
    if (!channel.rowCount) throw new Error("لا تملك صلاحية الإرسال في هذه الموجة");
    roomName = channel.rows[0].livekit_room;
    const floor = await client.query("SELECT speaker_id,lease_until FROM radio.ptt_floor WHERE channel_id=$1 FOR UPDATE",[channelId]);
    if (!floor.rowCount) throw new Error("نظام الإرسال غير مهيأ لهذه الموجة");
    const current = floor.rows[0];
    if (current.speaker_id && current.speaker_id !== memberId && current.lease_until && new Date(current.lease_until).getTime() > Date.now()) {
      throw new Error("هناك مستخدم آخر يتحدث حالياً");
    }
    previousSpeakerId = current.speaker_id && current.speaker_id !== memberId ? current.speaker_id : null;
    await client.query("UPDATE radio.ptt_floor SET speaker_id=$2,lease_until=now()+($3 * interval '1 second') WHERE channel_id=$1",[channelId,memberId,PTT_LEASE_SECONDS]);
    await client.query("UPDATE radio.channel_members SET last_seen=now() WHERE channel_id=$1 AND id=$2",[channelId,memberId]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
  try {
    if (previousSpeakerId) await livekit().updateParticipant(roomName,previousSpeakerId,{permission:{canPublish:false,canPublishSources:[TrackSource.MICROPHONE],canSubscribe:true,canPublishData:false}}).catch(() => {});
    await livekit().updateParticipant(roomName,memberId,{permission:{canPublish:true,canPublishSources:[TrackSource.MICROPHONE],canSubscribe:true,canPublishData:false}});
  } catch (error) {
    await releaseGroupPtt(channelId,memberId,memberToken).catch(() => {});
    throw error;
  }
  return { granted: true, leaseSeconds: PTT_LEASE_SECONDS };
}

export async function renewGroupPtt(channelId: string, memberId: string, memberToken: string) {
  const result = await database().query(
    `UPDATE radio.ptt_floor f SET lease_until=now()+($4 * interval '1 second')
     FROM radio.channel_members m, radio.channels c
     WHERE f.channel_id=$1 AND f.speaker_id=$2 AND m.channel_id=$1 AND m.id=$2
       AND m.token_hash=$3 AND c.id=$1 AND c.expires_at>now()
     RETURNING f.lease_until`,
    [channelId,memberId,hash(memberToken),PTT_LEASE_SECONDS]
  );
  if (!result.rowCount) throw new Error("انتهت صلاحية الإرسال أو لم تعد تملك الدور");
  return { renewed: true, leaseSeconds: PTT_LEASE_SECONDS };
}

export async function expireGroupPttLeases() {
  if (!hasPersistentDatabase()) return;
  const db = database();
  const expired = await db.query(
    "UPDATE radio.ptt_floor SET speaker_id=NULL,lease_until=NULL WHERE speaker_id IS NOT NULL AND lease_until<=now() RETURNING channel_id,speaker_id"
  );
  if (!expired.rowCount) return;
  for (const row of expired.rows) {
    const channel = await db.query("SELECT livekit_room FROM radio.channels WHERE id=$1",[row.channel_id]);
    if (channel.rowCount) {
      await livekit().updateParticipant(channel.rows[0].livekit_room,row.speaker_id,{permission:{canPublish:false,canPublishSources:[TrackSource.MICROPHONE],canSubscribe:true,canPublishData:false}}).catch(() => {});
    }
  }
}

export async function releaseGroupPtt(channelId: string, memberId: string, memberToken: string) {
  const db = database();
  const client = await db.connect();
  let roomName = "";
  let released = false;
  try {
    await client.query("BEGIN");
    const auth = await client.query(
      "SELECT c.livekit_room FROM radio.channels c JOIN radio.channel_members m ON m.channel_id=c.id WHERE c.id=$1 AND m.id=$2 AND m.token_hash=$3 FOR UPDATE OF c",
      [channelId,memberId,hash(memberToken)]
    );
    if (!auth.rowCount) throw new Error("عضوية الموجة غير صالحة");
    roomName = auth.rows[0].livekit_room;
    const floor = await client.query("SELECT speaker_id FROM radio.ptt_floor WHERE channel_id=$1 FOR UPDATE",[channelId]);
    if (floor.rows[0]?.speaker_id === memberId) {
      await client.query("UPDATE radio.ptt_floor SET speaker_id=NULL,lease_until=NULL WHERE channel_id=$1",[channelId]);
      released = true;
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
  if (released) {
    await livekit().updateParticipant(roomName,memberId,{permission:{canPublish:false,canPublishSources:[TrackSource.MICROPHONE],canSubscribe:true,canPublishData:false}}).catch(() => {});
  }
  return { released };
}

export async function leaveGroupChannel(channelId: string, memberId: string, memberToken: string) {
  const db = database();
  const client = await db.connect();
  let roomName = "";
  try {
    await client.query("BEGIN");
    const auth = await client.query(
      "SELECT c.livekit_room FROM radio.channels c JOIN radio.channel_members m ON m.channel_id=c.id WHERE c.id=$1 AND m.id=$2 AND m.token_hash=$3 FOR UPDATE OF c",
      [channelId,memberId,hash(memberToken)]
    );
    if (!auth.rowCount) { await client.query("ROLLBACK"); return false; }
    roomName = auth.rows[0].livekit_room;
    await client.query("UPDATE radio.ptt_floor SET speaker_id=NULL,lease_until=NULL WHERE channel_id=$1 AND speaker_id=$2",[channelId,memberId]);
    await client.query("DELETE FROM radio.channel_members WHERE channel_id=$1 AND id=$2",[channelId,memberId]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
  await livekit().removeParticipant(roomName,memberId).catch(() => {});
  return true;
}

export async function expireGroupChannels() {
  if (!hasPersistentDatabase()) return;
  const db = database();
  const expired = await db.query("DELETE FROM radio.channels WHERE expires_at<=now() RETURNING livekit_room");
  for (const row of expired.rows) await livekit().deleteRoom(row.livekit_room).catch(() => {});
}
