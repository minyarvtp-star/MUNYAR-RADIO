import { nanoid } from "nanoid";
import { createHash, randomBytes } from "node:crypto";
import type { WebSocket } from "ws";
type Participant={id:string;tokenHash:string;ws?:WebSocket;lastSeen:number};
type Room={code:string;participants:Map<string,Participant>;createdAt:number;expiresAt:number};
const rooms=new Map<string,Room>();
const TTL=60*60*1000, GRACE=45*1000;
const hash=(s:string)=>createHash("sha256").update(s).digest("hex");
const makeCode=()=>"MR-"+nanoid(5).toUpperCase();
export function createRoom(){let code=makeCode();while(rooms.has(code))code=makeCode();const participantId=nanoid(16),token=randomBytes(32).toString("base64url"),now=Date.now();const p:Participant={id:participantId,tokenHash:hash(token),lastSeen:now};rooms.set(code,{code,participants:new Map([[participantId,p]]),createdAt:now,expiresAt:now+TTL});return{code,participantId,token};}
export function joinRoom(input:string){const code=input.trim().toUpperCase(),room=rooms.get(code);if(!room||room.expiresAt<Date.now()){rooms.delete(code);throw new Error("الموجة غير موجودة أو انتهت صلاحيتها");}if(room.participants.size>=2)throw new Error("هذه الموجة محجوزة بالفعل لشخصين");const participantId=nanoid(16),token=randomBytes(32).toString("base64url");room.participants.set(participantId,{id:participantId,tokenHash:hash(token),lastSeen:Date.now()});return{code,participantId,token};}
export function releaseRoom(code:string,token:string){const room=rooms.get(code.trim().toUpperCase());if(!room)return false;const tokenHash=hash(token);const authorized=[...room.participants.values()].some(p=>p.tokenHash===tokenHash);if(!authorized)return false;for(const p of room.participants.values())p.ws?.close(1000,"room-closed");rooms.delete(room.code);return true;}
export function authenticate(code:string,token:string){const room=rooms.get(code);if(!room||room.expiresAt<Date.now())return null;const p=[...room.participants.values()].find(x=>x.tokenHash===hash(token));if(!p)return null;p.lastSeen=Date.now();return{room,participant:p};}
export function disconnect(code:string,id:string){const room=rooms.get(code),p=room?.participants.get(id);if(!p)return;p.ws=undefined;p.lastSeen=Date.now();}
export function cleanup(){const now=Date.now();for(const [code,room] of rooms){if(room.expiresAt<=now){rooms.delete(code);continue;}for(const [id,p] of room.participants)if(!p.ws&&now-p.lastSeen>=GRACE)room.participants.delete(id);if(room.participants.size===0)rooms.delete(code);}}
setInterval(cleanup,10000).unref();