import { nanoid } from "nanoid";
import { createHash, randomBytes } from "node:crypto";
import { Pool } from "pg";
import type { WebSocket } from "ws";

type Participant={id:string;tokenHash:string;ws?:WebSocket;lastSeen:number;everConnected?:boolean};
type Room={code:string;ownerId:string;participants:Map<string,Participant>;createdAt:number;expiresAt:number};
const TTL=60*60*1000, GRACE=45*1000;
const hash=(s:string)=>createHash("sha256").update(s).digest("hex");
const makeCode=()=>"MR-"+nanoid(9).toUpperCase();
const testMode=process.env.NODE_ENV==="test";
const memoryMode=!process.env.DATABASE_URL||process.env.ROOMS_TEST_MEMORY==="1";
const testRooms=new Map<string,Room>();
const localRooms=new Map<string,Room>();
let pool:Pool|undefined;
const getPool=()=>{if(!pool)throw new Error("DATABASE_URL غير مضبوط");return pool;};
export const databasePool=()=>getPool();
export const hasPersistentDatabase=()=>!memoryMode;
export async function checkDatabaseHealth(){if(memoryMode)return {ok:false,mode:"ephemeral" as const};await getPool().query("SELECT 1");return {ok:true,mode:"postgres" as const};}
const tokenFor=()=>randomBytes(32).toString("base64url");
const newParticipant=(id:string,token:string):Participant=>({id,tokenHash:hash(token),lastSeen:Date.now()});

export async function initDatabase(){
 if(memoryMode)return;
 const connectionString=process.env.DATABASE_URL;
 if(!connectionString)throw new Error("DATABASE_URL مطلوب لتشغيل MUNYAR RADIO");
 pool=new Pool({connectionString,max:10,idleTimeoutMillis:30000,connectionTimeoutMillis:10000});
 await pool.query("CREATE SCHEMA IF NOT EXISTS radio");
 await pool.query(`CREATE TABLE IF NOT EXISTS radio.rooms(
  code text PRIMARY KEY,
  owner_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
 )`);
 await pool.query(`CREATE TABLE IF NOT EXISTS radio.participants(
  id text PRIMARY KEY,
  room_code text NOT NULL REFERENCES radio.rooms(code) ON DELETE CASCADE,
  token_hash char(64) NOT NULL,
  last_seen timestamptz NOT NULL DEFAULT now(),
  connected boolean NOT NULL DEFAULT false,
  ever_connected boolean NOT NULL DEFAULT false
 )`);
 await pool.query("ALTER TABLE radio.rooms ADD COLUMN IF NOT EXISTS owner_id text");
 await pool.query("ALTER TABLE radio.participants ADD COLUMN IF NOT EXISTS ever_connected boolean NOT NULL DEFAULT false");
 await pool.query("CREATE INDEX IF NOT EXISTS radio_participants_room_idx ON radio.participants(room_code)");
 await pool.query("CREATE INDEX IF NOT EXISTS radio_rooms_expiry_idx ON radio.rooms(expires_at)");
 // After a process restart, old sockets no longer exist. Give participants a short reconnect window.
 if(!testMode){await pool.query("UPDATE radio.participants SET connected=false,last_seen=now()");const timer=setInterval(()=>{void cleanup().catch(e=>console.error("radio cleanup failed",e));},10000);timer.unref();}
}

export async function createRoom(){
 const participantId=nanoid(16),token=tokenFor(),now=Date.now();
 if(memoryMode){let code=makeCode();while(testRooms.has(code))code=makeCode();const p=newParticipant(participantId,token);testRooms.set(code,{code,ownerId:participantId,participants:new Map([[participantId,p]]),createdAt:now,expiresAt:now+TTL});return{code,participantId,token};}
 const db=getPool();
 for(let attempt=0;attempt<5;attempt++){
  const code=makeCode(),client=await db.connect();
  try{await client.query("BEGIN");
   await client.query("INSERT INTO radio.rooms(code,owner_id,created_at,expires_at) VALUES($1,$2,now(),now()+interval '1 hour')",[code,participantId]);
   await client.query("INSERT INTO radio.participants(id,room_code,token_hash,last_seen,connected) VALUES($1,$2,$3,now(),false)",[participantId,code,hash(token)]);
   await client.query("COMMIT");
   const p=newParticipant(participantId,token);localRooms.set(code,{code,ownerId:participantId,participants:new Map([[participantId,p]]),createdAt:now,expiresAt:now+TTL});
   return{code,participantId,token};
  }catch(e){await client.query("ROLLBACK").catch(()=>{});if(attempt===4)throw e;}
  finally{client.release();}
 }
 throw new Error("تعذر إنشاء الموجة");
}

export async function joinRoom(input:string){
 const code=input.trim().toUpperCase(),participantId=nanoid(16),token=tokenFor(),now=Date.now();
 if(memoryMode){const room=testRooms.get(code);if(!room||room.expiresAt<now){testRooms.delete(code);throw new Error("الموجة غير موجودة أو انتهت صلاحيتها");}for(const [id,p] of room.participants)if(p.everConnected&&!p.ws&&now-p.lastSeen>=GRACE)room.participants.delete(id);if(room.participants.size>=2)throw new Error("هذه الموجة محجوزة بالفعل لشخصين");room.participants.set(participantId,newParticipant(participantId,token));return{code,participantId,token};}
 const client=await getPool().connect();
 try{await client.query("BEGIN");
  const room=await client.query("SELECT code,owner_id,created_at,expires_at FROM radio.rooms WHERE code=$1 AND expires_at>now() FOR UPDATE",[code]);
  if(!room.rowCount){await client.query("ROLLBACK");throw new Error("الموجة غير موجودة أو انتهت صلاحيتها");}
  await client.query("DELETE FROM radio.participants WHERE room_code=$1 AND connected=false AND ever_connected=true AND last_seen<now()-interval '45 seconds'",[code]);
  const count=await client.query("SELECT count(*)::int AS n FROM radio.participants WHERE room_code=$1",[code]);
  if(count.rows[0].n>=2){await client.query("ROLLBACK");throw new Error("هذه الموجة محجوزة بالفعل لشخصين");}
  await client.query("INSERT INTO radio.participants(id,room_code,token_hash,last_seen,connected) VALUES($1,$2,$3,now(),false)",[participantId,code,hash(token)]);
  await client.query("COMMIT");
  const p=newParticipant(participantId,token),local=localRooms.get(code);
  if(local)local.participants.set(participantId,p);
  else localRooms.set(code,{code,ownerId:room.rows[0].owner_id,participants:new Map([[participantId,p]]),createdAt:Date.parse(room.rows[0].created_at),expiresAt:Date.parse(room.rows[0].expires_at)});
  return{code,participantId,token};
 }catch(e){await client.query("ROLLBACK").catch(()=>{});throw e;}finally{client.release();}
}

export async function authenticate(code:string,token:string){
 const normalized=code.trim().toUpperCase();
 if(memoryMode){const room=testRooms.get(normalized);if(!room||room.expiresAt<Date.now())return null;const p=[...room.participants.values()].find(x=>x.tokenHash===hash(token));if(!p)return null;p.lastSeen=Date.now();p.everConnected=true;return{room,participant:p};}
 const result=await getPool().query(`SELECT p.id,p.token_hash,r.owner_id,r.created_at,r.expires_at
  FROM radio.participants p JOIN radio.rooms r ON r.code=p.room_code
  WHERE p.room_code=$1 AND p.token_hash=$2 AND r.expires_at>now()`,[normalized,hash(token)]);
 if(!result.rowCount)return null;
 await getPool().query("UPDATE radio.participants SET connected=true,ever_connected=true,last_seen=now() WHERE id=$1",[result.rows[0].id]);
 const row=result.rows[0],room=localRooms.get(normalized)||{code:normalized,ownerId:row.owner_id,participants:new Map<string,Participant>(),createdAt:Date.parse(row.created_at),expiresAt:Date.parse(row.expires_at)};
 const dbPeers=await getPool().query("SELECT id,token_hash,last_seen,ever_connected FROM radio.participants WHERE room_code=$1",[normalized]);
 const ids=new Set<string>();
 for(const peer of dbPeers.rows){ids.add(peer.id);const existing=room.participants.get(peer.id);if(existing){existing.tokenHash=peer.token_hash;existing.lastSeen=Date.parse(peer.last_seen);}else room.participants.set(peer.id,{id:peer.id,tokenHash:peer.token_hash,lastSeen:Date.parse(peer.last_seen),everConnected:peer.ever_connected});}
 for(const id of room.participants.keys())if(!ids.has(id))room.participants.delete(id);
 localRooms.set(normalized,room);
 const participant=room.participants.get(row.id)!;participant.lastSeen=Date.now();
 return{room,participant};
}

/** Disconnect only the socket that is still the participant's active socket.
 * A delayed close event from a replaced socket must never tear down a newer connection.
 */
export async function disconnect(code:string,id:string,expectedSocket?:WebSocket):Promise<boolean>{
 const room=localRooms.get(code)||testRooms.get(code),p=room?.participants.get(id);
 if(!p)return false;
 if(expectedSocket&&p.ws!==expectedSocket)return false;
 p.ws=undefined;p.lastSeen=Date.now();
 if(!memoryMode)await getPool().query("UPDATE radio.participants SET connected=false,last_seen=now() WHERE room_code=$1 AND id=$2",[code,id]);
 return true;
}

export async function releaseRoom(code:string,token:string){
 const normalized=code.trim().toUpperCase(),tokenHash=hash(token);
 if(memoryMode){const room=testRooms.get(normalized);if(!room)return false;const owner=room.participants.get(room.ownerId);if(!owner||owner.tokenHash!==tokenHash)return false;for(const p of room.participants.values())p.ws?.close(1000,"room-closed");testRooms.delete(normalized);return true;}
 const client=await getPool().connect();
 try{await client.query("BEGIN");const auth=await client.query("SELECT p.id FROM radio.participants p JOIN radio.rooms r ON r.code=p.room_code WHERE p.room_code=$1 AND p.token_hash=$2 AND (r.owner_id IS NULL OR r.owner_id=p.id) FOR UPDATE OF p",[normalized,tokenHash]);if(!auth.rowCount){await client.query("ROLLBACK");return false;}await client.query("DELETE FROM radio.rooms WHERE code=$1",[normalized]);await client.query("COMMIT");const room=localRooms.get(normalized);for(const p of room?.participants.values()||[])p.ws?.close(1000,"room-closed");localRooms.delete(normalized);return true;}
 catch(e){await client.query("ROLLBACK").catch(()=>{});throw e;}finally{client.release();}
}

export async function cleanup(){
 if(memoryMode){const now=Date.now();for(const [code,room] of testRooms){if(room.expiresAt<=now){testRooms.delete(code);continue;}for(const [id,p] of room.participants)if(p.everConnected&&!p.ws&&now-p.lastSeen>=GRACE)room.participants.delete(id);if(room.participants.size===0)testRooms.delete(code);}return;}
 const db=getPool();
 await db.query("DELETE FROM radio.rooms WHERE expires_at<=now()");
 await db.query("DELETE FROM radio.participants WHERE connected=false AND ever_connected=true AND last_seen<now()-interval '45 seconds'");
 await db.query("DELETE FROM radio.rooms r WHERE NOT EXISTS(SELECT 1 FROM radio.participants p WHERE p.room_code=r.code)");
 for(const [code,room] of localRooms){const alive=await db.query("SELECT id FROM radio.participants WHERE room_code=$1",[code]);const ids=new Set(alive.rows.map((x:any)=>x.id));for(const id of room.participants.keys())if(!ids.has(id))room.participants.delete(id);if(!ids.size)localRooms.delete(code);}
}

export async function closeDatabase(){if(pool){await pool.end();pool=undefined;}}


/** Privacy-minimized operational snapshot for authenticated administrators. */
export async function getAdminSnapshot(){
 if(memoryMode){const rooms=[...testRooms.values()].filter(r=>r.expiresAt>Date.now()).map(r=>({code:r.code,participants:r.participants.size,connected:[...r.participants.values()].filter(p=>!!p.ws&&p.ws.readyState===1).length,expiresAt:r.expiresAt}));return{activeRooms:rooms.length,participants:rooms.reduce((n,r)=>n+r.participants,0),connectedParticipants:rooms.reduce((n,r)=>n+r.connected,0),rooms};}
 const result=await getPool().query(`SELECT r.code,r.expires_at,COUNT(p.id)::int AS participants,COUNT(p.id) FILTER (WHERE p.connected=true)::int AS connected FROM radio.rooms r LEFT JOIN radio.participants p ON p.room_code=r.code WHERE r.expires_at>now() GROUP BY r.code,r.expires_at ORDER BY r.expires_at ASC LIMIT 100`);
 const rooms=result.rows.map(r=>({code:r.code,participants:r.participants,connected:r.connected,expiresAt:new Date(r.expires_at).getTime()}));
 return{activeRooms:rooms.length,participants:rooms.reduce((n,r)=>n+r.participants,0),connectedParticipants:rooms.reduce((n,r)=>n+r.connected,0),rooms};
}
