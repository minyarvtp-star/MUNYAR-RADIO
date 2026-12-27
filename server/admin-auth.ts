import {createHash,randomBytes,scrypt as scryptCallback,timingSafeEqual} from "node:crypto";
import {promisify} from "node:util";
import type {Request,Response,NextFunction} from "express";
import {databasePool} from "./rooms";
const scrypt=promisify(scryptCallback);
const COOKIE="munyar_admin_session";
const SESSION_MS=12*60*60*1000; // Twelve-hour administrator sessions.
const digest=(value:string)=>createHash("sha256").update(value).digest("hex");
const readCookie=(req:Request)=>{const raw=req.headers.cookie||"";const item=raw.split(";").map(x=>x.trim()).find(x=>x.startsWith(COOKIE+"="));return item?decodeURIComponent(item.slice(COOKIE.length+1)):"";};
const cookieOptions={httpOnly:true,secure:process.env.NODE_ENV==="production",sameSite:"strict" as const,path:"/",maxAge:SESSION_MS};
export async function initAdminAuth(){
 const db=databasePool();
 await db.query(`CREATE TABLE IF NOT EXISTS radio.admin_account(
  singleton smallint PRIMARY KEY CHECK(singleton=1),
  username text NOT NULL UNIQUE,
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
 )`);
 await db.query(`CREATE TABLE IF NOT EXISTS radio.admin_sessions(
  token_hash char(64) PRIMARY KEY,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
 )`);
 await db.query("CREATE INDEX IF NOT EXISTS radio_admin_sessions_expiry_idx ON radio.admin_sessions(expires_at)");
}
export async function setupStatus(_req:Request,res:Response){
 try{const q=await databasePool().query("SELECT EXISTS(SELECT 1 FROM radio.admin_account WHERE singleton=1) AS configured");res.setHeader("Cache-Control","no-store").json({configured:q.rows[0].configured,setupAvailable:!!process.env.ADMIN_SETUP_KEY&&process.env.ADMIN_SETUP_KEY.length>=32});}
 catch{res.status(503).json({error:"تعذر التحقق من إعداد حساب الإدارة"});}
}
export async function setupAdmin(req:Request,res:Response){
 const username=typeof req.body?.username==="string"?req.body.username.trim():"";
 const email=typeof req.body?.email==="string"?req.body.email.trim().toLowerCase():"";
 const password=typeof req.body?.password==="string"?req.body.password:"";
 const setupKey=typeof req.body?.setupKey==="string"?req.body.setupKey:"";
 const expectedSetupKey=process.env.ADMIN_SETUP_KEY||"";
 const providedSetupKey=Buffer.from(setupKey),expectedSetup=Buffer.from(expectedSetupKey);
 if(expectedSetup.length<32||providedSetupKey.length!==expectedSetup.length||!timingSafeEqual(providedSetupKey,expectedSetup))return res.status(403).json({error:"رمز التهيئة الأولية غير صحيح أو غير مفعّل. لا يمكن إنشاء حساب المدير دون تفويض."});
 if(!/^[\p{L}\p{N}_.-]{3,32}$/u.test(username)||!/^\S+@\S+\.\S+$/.test(email)||password.length<12||password.length>128)return res.status(400).json({error:"تحقق من الاسم والبريد، واجعل كلمة المرور 12 حرفاً على الأقل."});
 try{
  const db=databasePool(),salt=randomBytes(16).toString("hex");
  const derived=await scrypt(password,salt,64) as Buffer,passwordHash=salt+":"+derived.toString("hex");
  const client=await db.connect();
  try{
   await client.query("BEGIN");
   await client.query("SELECT pg_advisory_xact_lock(71930421)");
   const existing=await client.query("SELECT 1 FROM radio.admin_account WHERE singleton=1");
   if(existing.rowCount){await client.query("ROLLBACK");return res.status(409).json({error:"تم إعداد حساب المدير مسبقاً. التسجيل الأول مغلق."});}
   await client.query("INSERT INTO radio.admin_account(singleton,username,email,password_hash) VALUES(1,$1,$2,$3)",[username,email,passwordHash]);
   await client.query("COMMIT");
  }catch(error){await client.query("ROLLBACK").catch(()=>{});throw error;}finally{client.release();}
  return await issueSession(res);
 }catch(error){console.error("admin setup failed",error);return res.status(503).json({error:"تعذر إنشاء حساب المدير. قد يكون الاسم أو البريد مستخدماً."});}
}
async function issueSession(res:Response){
 const token=randomBytes(32).toString("base64url");
 await databasePool().query("INSERT INTO radio.admin_sessions(token_hash,expires_at) VALUES($1,now()+interval '12 hours')",[digest(token)]);
 res.cookie(COOKIE,token,cookieOptions);
 return res.json({ok:true});
}
export async function loginAdmin(req:Request,res:Response){
 const identity=typeof req.body?.identity==="string"?req.body.identity.trim():"";
 const password=typeof req.body?.password==="string"?req.body.password:"";
 if(!identity||!password||password.length>128)return res.status(400).json({error:"أدخل اسم المستخدم أو البريد وكلمة المرور."});
 try{
  const q=await databasePool().query("SELECT password_hash FROM radio.admin_account WHERE singleton=1 AND (lower(username)=lower($1) OR email=lower($1))",[identity]);
  if(!q.rowCount)return res.status(401).json({error:"بيانات الدخول غير صحيحة."});
  const [salt,stored]=String(q.rows[0].password_hash).split(":");
  const actual=await scrypt(password,salt,64) as Buffer,expected=Buffer.from(stored,"hex");
  if(actual.length!==expected.length||!timingSafeEqual(actual,expected))return res.status(401).json({error:"بيانات الدخول غير صحيحة."});
  await databasePool().query("DELETE FROM radio.admin_sessions WHERE expires_at<=now()");
  return await issueSession(res);
 }catch(error){console.error("admin login failed",error);return res.status(503).json({error:"تعذر تسجيل الدخول حالياً."});}
}
export async function logoutAdmin(req:Request,res:Response){
 const token=readCookie(req);
 if(token)await databasePool().query("DELETE FROM radio.admin_sessions WHERE token_hash=$1",[digest(token)]).catch(()=>{});
 res.clearCookie(COOKIE,{httpOnly:true,secure:process.env.NODE_ENV==="production",sameSite:"strict",path:"/"}).status(204).end();
}
export async function requireAdmin(req:Request,res:Response,next:NextFunction){
 const token=readCookie(req);
 if(!token||token.length>128)return res.status(401).json({error:"يرجى تسجيل الدخول."});
 try{
  const q=await databasePool().query("SELECT 1 FROM radio.admin_sessions WHERE token_hash=$1 AND expires_at>now()",[digest(token)]);
  if(!q.rowCount)return res.status(401).json({error:"انتهت الجلسة. سجّل الدخول مجدداً."});
  next();
 }catch{res.status(503).json({error:"تعذر التحقق من الجلسة."});}
}
export async function adminSession(_req:Request,res:Response){
 res.setHeader("Cache-Control","no-store").json({authenticated:true});
}
