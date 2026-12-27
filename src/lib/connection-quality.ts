export type ConnectionQuality = "excellent" | "good" | "poor" | "unknown";
export type ConnectionMetrics = {
  quality: ConnectionQuality;
  latencyMs: number | null;
  packetLossPercent: number | null;
  jitterMs: number | null;
};

/** Summarize WebRTC getStats() locally. No metrics are transmitted or persisted. */
export function summarizeConnectionStats(report: RTCStatsReport): ConnectionMetrics {
  let latencyMs: number | null = null;
  let packetLossPercent: number | null = null;
  let jitterMs: number | null = null;
  let received = 0;
  let lost = 0;

  report.forEach((raw: RTCStats) => {
    const stat = raw as RTCStats & Record<string, unknown>;
    if (stat.type === "candidate-pair" && (stat.selected === true || (stat.nominated === true && stat.state === "succeeded"))) {
      const rtt = stat.currentRoundTripTime;
      if (typeof rtt === "number" && Number.isFinite(rtt)) latencyMs = Math.round(rtt * 1000);
    }
    if (stat.type === "remote-inbound-rtp" && stat.kind === "audio") {
      const rtt = stat.roundTripTime;
      if (typeof rtt === "number" && Number.isFinite(rtt)) latencyMs = Math.round(rtt * 1000);
    }
    if (stat.type === "inbound-rtp" && (stat.kind === "audio" || stat.mediaType === "audio")) {
      if (typeof stat.packetsReceived === "number") received += stat.packetsReceived;
      if (typeof stat.packetsLost === "number") lost += Math.max(0, stat.packetsLost);
      if (typeof stat.jitter === "number" && Number.isFinite(stat.jitter)) jitterMs = Math.round(stat.jitter * 1000);
    }
  });

  if (received + lost > 0) packetLossPercent = Math.round((lost / (received + lost)) * 1000) / 10;
  if (latencyMs === null && packetLossPercent === null && jitterMs === null) {
    return { quality: "unknown", latencyMs, packetLossPercent, jitterMs };
  }

  const loss = packetLossPercent ?? 0;
  const jitter = jitterMs ?? 0;
  const rtt = latencyMs ?? 0;
  const quality: ConnectionQuality =
    rtt < 150 && loss < 1 && jitter < 30 ? "excellent" :
    rtt < 300 && loss < 3 && jitter < 60 ? "good" : "poor";
  return { quality, latencyMs, packetLossPercent, jitterMs };
}
