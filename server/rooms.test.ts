import {afterAll,beforeAll,describe,it,expect} from "vitest";
import {authenticate,closeDatabase,createRoom,initDatabase,joinRoom,releaseRoom,resumeRoom} from "./rooms";
beforeAll(async()=>{await initDatabase();});
afterAll(async()=>{await closeDatabase();});
describe("two-person radio reservation",()=>{
 it("allows only two people, even with simultaneous joins",async()=>{
  const r=await createRoom();
  try{const results=await Promise.allSettled([joinRoom(r.code),joinRoom(r.code)]);expect(results.filter(x=>x.status==="fulfilled")).toHaveLength(1);expect(results.filter(x=>x.status==="rejected")).toHaveLength(1);}
  finally{await releaseRoom(r.code,r.token);}
 });
 it("allows only the room creator to end a room",async()=>{
  const r=await createRoom(),member=await joinRoom(r.code);
  try{expect(await releaseRoom(r.code,"wrong-token")).toBe(false);expect(await authenticate(r.code,r.token)).not.toBeNull();expect(await releaseRoom(r.code,member.token)).toBe(false);expect(await releaseRoom(r.code,r.token)).toBe(true);expect(await authenticate(r.code,r.token)).toBeNull();}
  finally{await releaseRoom(r.code,r.token);}
 });
 it("restores the same participant session without reserving a new slot",async()=>{const r=await createRoom();try{const restored=await resumeRoom(r.code,r.token);expect(restored).not.toBeNull();expect(restored?.participantId).toBe(r.participantId);expect(restored?.token).toBe(r.token);const member=await joinRoom(r.code);await expect(joinRoom(r.code)).rejects.toThrow(/محجوزة/);expect(await resumeRoom(r.code,member.token)).not.toBeNull();}finally{await releaseRoom(r.code,r.token);}});\n it("rejects unknown code",async()=>{await expect(joinRoom("MR-DOESNOTEXIST")).rejects.toThrow(/غير موجودة/);});
});