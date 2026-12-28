import { z } from "zod";
const schema = z.object({
  NODE_ENV: z.string().default("development"),
  PORT: z.coerce.number().int().positive().default(8787),
  APP_ORIGIN: z.string().default("http://localhost:5173"),
  DATABASE_URL: z.string().optional(),
  LIVEKIT_URL: z.string().url().optional(),
  LIVEKIT_API_KEY: z.string().optional(),
  LIVEKIT_API_SECRET: z.string().optional(),
  ADMIN_ACCESS_KEY: z.string().optional(),
  ROOM_TTL_SECONDS: z.coerce.number().int().min(300).max(86400).default(3600),
  MAX_ROOM_PARTICIPANTS: z.coerce.number().int().min(2).max(2).default(2),
  PTT_MAX_SECONDS: z.coerce.number().int().min(5).max(60).default(60)
});
export const config = schema.parse(process.env);
export const liveKitConfigured = Boolean(config.LIVEKIT_URL && config.LIVEKIT_API_KEY && config.LIVEKIT_API_SECRET);
if (config.LIVEKIT_URL && !/^wss:\/\//i.test(config.LIVEKIT_URL)) throw new Error("LIVEKIT_URL must be a wss:// WebSocket endpoint");
if (config.NODE_ENV === "production" && (!config.DATABASE_URL || !liveKitConfigured || !config.ADMIN_ACCESS_KEY)) {
  throw new Error("Production requires DATABASE_URL, complete LiveKit credentials, and ADMIN_ACCESS_KEY");
}
