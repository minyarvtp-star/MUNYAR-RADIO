import {describe,expect,it} from "vitest";
import {summarizeConnectionStats} from "./connection-quality";

function report(rows: Record<string, unknown>[]) {
  const map = new Map(rows.map((row, index) => [String(index), row]));
  return {forEach: (callback: (value: RTCStats) => void) => map.forEach(value => callback(value as unknown as RTCStats))} as unknown as RTCStatsReport;
}

describe("local WebRTC connection quality", () => {
  it("classifies a clean low-latency audio path", () => {
    const result = summarizeConnectionStats(report([
      {type:"candidate-pair", selected:true, currentRoundTripTime:0.045},
      {type:"inbound-rtp", kind:"audio", packetsReceived:999, packetsLost:1, jitter:0.012}
    ]));
    expect(result.quality).toBe("excellent");
    expect(result.latencyMs).toBe(45);
    expect(result.packetLossPercent).toBe(0.1);
    expect(result.jitterMs).toBe(12);
  });

  it("flags high loss and latency as poor", () => {
    const result = summarizeConnectionStats(report([
      {type:"candidate-pair", selected:true, currentRoundTripTime:0.42},
      {type:"inbound-rtp", mediaType:"audio", packetsReceived:90, packetsLost:10, jitter:0.08}
    ]));
    expect(result.quality).toBe("poor");
    expect(result.packetLossPercent).toBe(10);
  });

  it("returns unknown when the browser has no audio stats yet", () => {
    expect(summarizeConnectionStats(report([]))).toEqual({
      quality:"unknown", latencyMs:null, packetLossPercent:null, jitterMs:null
    });
  });
});
