export type PttRoom = { currentSpeakerId?: string | null };

export const PTT_LEASE_MS = 60_000;
type ExpiryCallback = (participantId: string) => void;
const leases = new WeakMap<object, ReturnType<typeof setTimeout>>();

/** Atomically claim the single-speaker floor with a hard maximum speaking lease. */
export function requestPtt(room: PttRoom, participantId: string, onExpire?: ExpiryCallback, onInterrupt?: ExpiryCallback): boolean {
  if (room.currentSpeakerId === participantId) return true;
  const previousSpeakerId = room.currentSpeakerId;
  const previous = leases.get(room as object);
  if (previous) clearTimeout(previous);
  leases.delete(room as object);
  room.currentSpeakerId = participantId;
  if (previousSpeakerId) onInterrupt?.(previousSpeakerId);
  const timer = setTimeout(() => {
    if (room.currentSpeakerId !== participantId) return;
    room.currentSpeakerId = null;
    leases.delete(room as object);
    onExpire?.(participantId);
  }, PTT_LEASE_MS);
  timer.unref?.();
  leases.set(room as object, timer);
  return true;
}

/** Only the current speaker can release the floor; release also cancels its lease. */
export function releasePtt(room: PttRoom, participantId: string): boolean {
  if (room.currentSpeakerId !== participantId) return false;
  room.currentSpeakerId = null;
  const timer = leases.get(room as object);
  if (timer) clearTimeout(timer);
  leases.delete(room as object);
  return true;
}
