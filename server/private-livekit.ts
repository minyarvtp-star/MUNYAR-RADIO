import { AccessToken, RoomServiceClient, TrackSource } from "livekit-server-sdk";
import { authenticate } from "./rooms";

const livekitHost = () => (process.env.LIVEKIT_URL || "")
  .trim()
  .replace(/^wss:/i, "https:")
  .replace(/^ws:/i, "http:")
  .replace(/\/+$/, "");
const livekitClientUrl = () => livekitHost()
  .replace(/^https:/i, "wss:")
  .replace(/^http:/i, "ws:");

export function isPrivateLiveKitConfigured() {
  return Boolean(livekitHost() && process.env.LIVEKIT_API_KEY && process.env.LIVEKIT_API_SECRET);
}

let roomService: RoomServiceClient | undefined;
function service() {
  if (!isPrivateLiveKitConfigured()) throw new Error("LiveKit voice transport is not configured");
  return roomService ||= new RoomServiceClient(
    livekitHost(),
    process.env.LIVEKIT_API_KEY!,
    process.env.LIVEKIT_API_SECRET!
  );
}

export async function issuePrivateLiveKitToken(code: string, rawRoomToken: string) {
  if (!isPrivateLiveKitConfigured()) throw new Error("خدمة الصوت الآمن غير مهيأة على الخادم");
  const auth = await authenticate(code, rawRoomToken);
  if (!auth) throw new Error("رمز القناة غير صالح أو انتهت صلاحيتها");
  const access = new AccessToken(process.env.LIVEKIT_API_KEY!, process.env.LIVEKIT_API_SECRET!, {
    identity: auth.participant.id,
    name: "MUNYAR RADIO",
    ttl: "1h"
  });
  access.addGrant({
    roomJoin: true,
    room: code,
    canPublish: false,
    canPublishSources: [TrackSource.MICROPHONE],
    canSubscribe: true,
    canPublishData: false
  });
  return { url: livekitClientUrl(), token: await access.toJwt() };
}

export async function setPrivateLiveKitPublisher(roomName: string, identity: string, enabled: boolean) {
  try {
    await service().updateParticipant(roomName, identity, {
      permission: {
        canPublish: enabled,
        canPublishSources: [TrackSource.MICROPHONE],
        canSubscribe: true,
        canPublishData: false
      }
    });
  } catch (error) {
    const message = error instanceof Error ? error.message.toLowerCase() : "";
    if (message.includes("participant") && (message.includes("not found") || message.includes("does not exist"))) return;
    throw error;
  }
}
