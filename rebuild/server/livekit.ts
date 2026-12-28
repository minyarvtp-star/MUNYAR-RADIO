import { AccessToken, RoomServiceClient } from "livekit-server-sdk";
import { config, liveKitConfigured } from "./config.js";
export function liveKitServices() {
  if (!liveKitConfigured || !config.LIVEKIT_URL || !config.LIVEKIT_API_KEY || !config.LIVEKIT_API_SECRET) throw new Error("LiveKit is not configured");
  const service = new RoomServiceClient(config.LIVEKIT_URL, config.LIVEKIT_API_KEY, config.LIVEKIT_API_SECRET);
  return { service, url: config.LIVEKIT_URL };
}
export async function issueParticipantToken(room: string, identity: string, canPublish: boolean) {
  if (!liveKitConfigured) throw new Error("LiveKit is not configured");
  const token = new AccessToken(config.LIVEKIT_API_KEY!, config.LIVEKIT_API_SECRET!, { identity, ttl: "10m" });
  token.addGrant({ roomJoin: true, room, canSubscribe: true, canPublish, canPublishData: false });
  return token.toJwt();
}
