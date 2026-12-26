import {describe,it,expect} from "vitest";
import {createRoom,joinRoom} from "./rooms";
describe("two-person radio reservation",()=>{it("allows exactly two participants",()=>{const r=createRoom();expect(joinRoom(r.code).code).toBe(r.code);expect(()=>joinRoom(r.code)).toThrow(/محجوزة/);});it("rejects unknown code",()=>{expect(()=>joinRoom("MR-DOESNOTEXIST")).toThrow(/غير موجودة/);});});