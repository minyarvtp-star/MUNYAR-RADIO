import {describe,it,expect} from "vitest";
import {requestPtt,releasePtt} from "./ptt-floor";

describe("exclusive two-person Push-to-Talk floor",()=>{
 it("grants the floor to one participant only",()=>{
  const room:{currentSpeakerId?:string|null}={};
  expect(requestPtt(room,"alice")).toBe(true);
  expect(requestPtt(room,"bob")).toBe(false);
  expect(room.currentSpeakerId).toBe("alice");
 });
 it("allows the current speaker to renew their own claim",()=>{
  const room:{currentSpeakerId?:string|null}={};
  expect(requestPtt(room,"alice")).toBe(true);
  expect(requestPtt(room,"alice")).toBe(true);
 });
 it("does not allow another participant to release the floor",()=>{
  const room:{currentSpeakerId?:string|null}={};
  requestPtt(room,"alice");
  expect(releasePtt(room,"bob")).toBe(false);
  expect(room.currentSpeakerId).toBe("alice");
 });
 it("releases the floor for the next speaker",()=>{
  const room:{currentSpeakerId?:string|null}={};
  requestPtt(room,"alice");
  expect(releasePtt(room,"alice")).toBe(true);
  expect(requestPtt(room,"bob")).toBe(true);
  expect(room.currentSpeakerId).toBe("bob");
 });
});
