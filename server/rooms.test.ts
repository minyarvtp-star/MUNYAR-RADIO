import {afterAll,beforeAll,describe,it,expect} from "vitest";
import {authenticate,closeDatabase,createRoom,initDatabase,joinRoom,releaseRoom} from "./rooms";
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
 it("rejects unknown code",async()=>{await expect(joinRoom("MR-DOESNOTEXIST")).rejects.toThrow(/غير موجودة/);});
});