import express from "express";
import cors from "cors";
import rateLimit from "express-rate-limit";
import { nanoid } from "nanoid";
import { config, liveKitConfigured } from "./config.js";
import { pool, dbReady } from "./db.js";
import { cleanName, randomSecret, safeEqual, sha256 } from "./security.js";
import { issueParticipantToken, liveKitServices } from "./livekit.js";

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "16kb" }));
const origins = config.APP_ORIGIN.split(",").map(v => v.trim()).filter(Boolean);
app.use(cors({ origin(origin, cb) { if (!origin || origins.includes(origin)) return cb(null, true); cb(new Error("Origin not allowed")); }, methods: ["GET","POST","DELETE","OPTIONS"], allowedHeaders: ["Content-Type","Authorization"] }));
app.use("/api", rateLimit({ windowMs: 60_000, limit: 90, standardHeaders: "draft-8", legacyHeaders: false }));
app.get("/api/health", async (_req, res) => {
  try {
    const database = await dbReady();
    res.status(database && liveKitConfigured ? 200 : 503).json({ ok: database && liveKitConfigured, database: database ? "connected" : "unavailable", livekit: liveKitConfigured ? "configured" : "unconfigured", version: "2.0.0" });
  } catch { res.status(503).json({ ok: false, database: "unavailable", livekit: liveKitConfigured ? "configured" : "unconfigured" }); }
});
app.post("/api/rooms", rateLimit({ windowMs: 60_000, limit: 8, standardHeaders: "draft-8", legacyHeaders: false }), async (req, res) => {
  if (!pool) return res.status(503).json({ error: "Persistent storage is not configured" });
  if (!liveKitConfigured) return res.status(503).json({ error: "Secure audio service is not configured" });
  const displayName = cleanName(req.body?.displayName);
  if (displayName.length < 2) return res.status(400).json({ error: "Enter a display name of at least 2 characters" });
  const roomCode = nanoid(7).toUpperCase().replace(/[-_]/g,"X");
  const roomName = "mr2-" + nanoid(18);
  const creatorToken = randomSecret();
  const participantToken = randomSecret();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const created = await client.query(
      "INSERT INTO munyar_radio.rooms(room_code,livekit_room,creator_token_hash,expires_at) VALUES($1,$2,$3,now()+($4 * interval '1 second')) RETURNING id,room_code,livekit_room,expires_at",
      [roomCode, roomName, sha256(creatorToken), config.ROOM_TTL_SECONDS]
    );
    const room = created.rows[0];
    await client.query("INSERT INTO munyar_radio.participants(room_id,participant_token_hash,display_name) VALUES($1,$2,$3)",[room.id,sha256(participantToken),displayName]);
    await client.query("COMMIT");
    const identity = "p-" + nanoid(12);
    const token = await issueParticipantToken(roomName, identity, false);
    res.status(201).json({ roomCode: room.room_code, participantToken, creatorToken, livekitUrl: config.LIVEKIT_URL, livekitToken: token, expiresAt: room.expires_at, identity });
  } catch (error) { await client.query("ROLLBACK"); console.error("room_create_failed", error); res.status(500).json({ error: "Could not create room" }); }
  finally { client.release(); }
});
app.post("/api/rooms/:code/join", rateLimit({ windowMs: 60_000, limit: 15, standardHeaders: "draft-8", legacyHeaders: false }), async (req,res) => {
  if (!pool || !liveKitConfigured) return res.status(503).json({ error: "Radio service unavailable" });
  const displayName = cleanName(req.body?.displayName);
  if (displayName.length < 2) return res.status(400).json({ error: "Enter a display name of at least 2 characters" });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const found = await client.query("SELECT id,livekit_room,expires_at FROM munyar_radio.rooms WHERE room_code=$1 AND status='active' AND expires_at>now() FOR UPDATE", [String(req.params.code).toUpperCase()]);
    if (!found.rowCount) { await client.query("ROLLBACK"); return res.status(404).json({ error: "Room not found or expired" }); }
    const room = found.rows[0];
    const active = await client.query("SELECT count(*)::int AS count FROM munyar_radio.participants WHERE room_id=$1 AND left_at IS NULL", [room.id]);
    if (active.rows[0].count >= config.MAX_ROOM_PARTICIPANTS) { await client.query("ROLLBACK"); return res.status(409).json({ error: "Room is full" }); }
    const participantToken = randomSecret();
    await client.query("INSERT INTO munyar_radio.participants(room_id,participant_token_hash,display_name) VALUES($1,$2,$3)",[room.id,sha256(participantToken),displayName]);
    await client.query("COMMIT");
    const identity = "p-" + nanoid(12);
    const token = await issueParticipantToken(room.livekit_room, identity, false);
    res.json({ roomCode: req.params.code.toUpperCase(), participantToken, livekitUrl: config.LIVEKIT_URL, livekitToken: token, expiresAt: room.expires_at, identity });
  } catch (error) { await client.query("ROLLBACK"); console.error("room_join_failed", error); res.status(500).json({ error: "Could not join room" }); }
  finally { client.release(); }
});
app.post("/api/admin/auth", rateLimit({ windowMs: 60_000, limit: 5, standardHeaders: "draft-8", legacyHeaders: false }), (req,res) => {
  const key = String(req.body?.key ?? "");
  if (!config.ADMIN_ACCESS_KEY || !safeEqual(key, config.ADMIN_ACCESS_KEY)) return res.status(401).json({ error: "Invalid credentials" });
  res.json({ ok: true });
});
app.get("/api/admin/overview", async (req,res) => {
  const key = String(req.header("authorization") ?? "").replace(/^Bearer\s+/i,"");
  if (!config.ADMIN_ACCESS_KEY || !safeEqual(key,config.ADMIN_ACCESS_KEY)) return res.status(401).json({ error: "Unauthorized" });
  if (!pool) return res.status(503).json({ error: "Database unavailable" });
  const [rooms,participants] = await Promise.all([
    pool.query("SELECT count(*)::int AS active_rooms FROM munyar_radio.rooms WHERE status='active' AND expires_at>now()"),
    pool.query("SELECT count(*)::int AS active_participants FROM munyar_radio.participants p JOIN munyar_radio.rooms r ON r.id=p.room_id WHERE p.left_at IS NULL AND r.status='active' AND r.expires_at>now()")
  ]);
  res.json({ activeRooms: rooms.rows[0].active_rooms, activeParticipants: participants.rows[0].active_participants, livekitConfigured });
});
app.use(express.static(new URL("../dist", import.meta.url).pathname));
app.get("*", (_req,res) => res.sendFile(new URL("../dist/index.html", import.meta.url).pathname));
const server = app.listen(config.PORT, "0.0.0.0", () => console.log("MUNYAR RADIO v2 listening", config.PORT));
async function shutdown() { server.close(); await pool?.end(); process.exit(0); }
process.on("SIGTERM", shutdown); process.on("SIGINT", shutdown);
