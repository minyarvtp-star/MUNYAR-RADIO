import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
export const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
export const randomSecret = (bytes = 32) => randomBytes(bytes).toString("base64url");
export const safeEqual = (a: string, b: string) => {
  const aa = Buffer.from(a); const bb = Buffer.from(b);
  return aa.length === bb.length && timingSafeEqual(aa, bb);
};
export const cleanName = (value: unknown) => String(value ?? "").trim().replace(/[<>\u0000-\u001f]/g, "").slice(0, 32);
