import { describe, expect, it } from "vitest";
import { cleanName, randomSecret, safeEqual, sha256 } from "../server/security";

describe("radio security utilities", () => {
  it("hashes the same input deterministically", () => {
    expect(sha256("munyar-radio")).toBe(sha256("munyar-radio"));
    expect(sha256("munyar-radio")).not.toBe(sha256("other"));
  });

  it("compares secrets safely and rejects different values", () => {
    expect(safeEqual("room-secret", "room-secret")).toBe(true);
    expect(safeEqual("room-secret", "wrong-secret")).toBe(false);
    expect(safeEqual("short", "longer")).toBe(false);
  });

  it("creates URL-safe random secrets", () => {
    const secret = randomSecret();
    expect(secret).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(secret.length).toBeGreaterThan(20);
    expect(randomSecret()).not.toBe(secret);
  });

  it("sanitizes and limits display names", () => {
    expect(cleanName("  <MUNYAR>\u0000 Radio  ")).toBe("MUNYAR Radio");
    expect(cleanName("x".repeat(40))).toHaveLength(32);
    expect(cleanName(null)).toBe("");
  });
});
