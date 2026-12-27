export type PttRoom = { currentSpeakerId?: string | null };

/** Atomically claim the single-speaker floor for this in-memory room object. */
export function requestPtt(room: PttRoom, participantId: string): boolean {
  if (room.currentSpeakerId && room.currentSpeakerId !== participantId) return false;
  room.currentSpeakerId = participantId;
  return true;
}

/** Only the current speaker can release the floor. */
export function releasePtt(room: PttRoom, participantId: string): boolean {
  if (room.currentSpeakerId !== participantId) return false;
  room.currentSpeakerId = null;
  return true;
}
