import {describe,it,expect,vi} from "vitest";
import {requestPtt,releasePtt} from "./ptt-floor";

describe("exclusive two-person Push-to-Talk floor",()=>{
 it("allows a new speaker to interrupt and take the floor immediately",()=>{
  const room:{currentSpeakerId?:string|null}={};
  expect(requestPtt(room,"alice")).toBe(true);
  const interrupted=vi.fn();
  expect(requestPtt(room,"bob",undefined,interrupted)).toBe(true);
  expect(interrupted).toHaveBeenCalledWith("alice");
  expect(room.currentSpeakerId).toBe("bob");
 });
 it("cancels the interrupted speaker lease so it cannot release the new speaker",async()=>{
  vi.useFakeTimers();
  try{
   const room:{currentSpeakerId?:string|null}={};
   const expired=vi.fn(),interrupted=vi.fn();
   requestPtt(room,"alice",expired);
   requestPtt(room,"bob",undefined,interrupted);
   await vi.advanceTimersByTimeAsync(60_000);
   expect(interrupted).toHaveBeenCalledWith("alice");
   expect(expired).not.toHaveBeenCalled();
   expect(room.currentSpeakerId).toBeNull();
  }finally{vi.useRealTimers();}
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
 it("automatically releases a stuck speaker after the 60-second lease",async()=>{
  vi.useFakeTimers();
  try{
   const room:{currentSpeakerId?:string|null}={};
   const expired=vi.fn();
   expect(requestPtt(room,"alice",expired)).toBe(true);
   await vi.advanceTimersByTimeAsync(60_000);
   expect(room.currentSpeakerId).toBeNull();
   expect(expired).toHaveBeenCalledWith("alice");
   expect(requestPtt(room,"bob")).toBe(true);
  }finally{vi.useRealTimers();}
 });
 it("cancels the lease when the speaker releases early",async()=>{
  vi.useFakeTimers();
  try{
   const room:{currentSpeakerId?:string|null}={};
   const expired=vi.fn();
   requestPtt(room,"alice",expired);
   expect(releasePtt(room,"alice")).toBe(true);
   await vi.advanceTimersByTimeAsync(60_000);
   expect(expired).not.toHaveBeenCalled();
   expect(room.currentSpeakerId).toBeNull();
  }finally{vi.useRealTimers();}
 });

});
