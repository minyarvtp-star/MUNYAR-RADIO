import express from "express";
import cors from "cors";
import {createServer} from "node:http";
import {dirname,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {WebSocketServer,WebSocket} from "ws";
import {z} from "zod";
import {rateLimit} from "express-rate-limit";
import {authenticate,checkDatabaseHealth,createRoom,disconnect,getAdminSnapshot,initDatabase,joinRoom,releaseRoom} from "./rooms";
import {requestPtt,releasePtt} from "./ptt-floor";
import {issuePrivateLiveKitToken,isPrivateLiveKitConfigured,setPrivateLiveKitPublisher} from "./private-livekit";
import {adminSession,initAdminAuth,loginAdmin,logoutAdmin,requireAdmin,setupAdmin,setupStatus} from "./admin-auth";
import {expireGroupChannels,expireGroupPttLeases,initGroupChannels,createGroupChannel,listPublicChannels,joinGroupChannel,issueGroupLiveKitToken,acquireGroupPtt,renewGroupPtt,releaseGroupPtt,heartbeatGroupMember,getGroupChannelStatus,leaveGroupChannel} from "./group-channels";
const app=express();app.disable("x-powered-by");app.set("trust proxy",1);
const allowed=[...(process.env.APP_ORIGIN||"").split(",").map(x=>x.trim()).filter(Boolean),"https://localhost"];
app.use(cors({origin:(origin,cb)=>{if(!origin||allowed.includes(origin))return cb(null,true);return cb(new Error("Origin not allowed"));}}));
app.use(express.json({limit:"12kb"}));
app.use("/api",(_req,res,next)=>{res.setHeader("Cache-Control","no-store");next();});
app.use((_req,res,next)=>{res.setHeader("X-Content-Type-Options","nosniff");res.setHeader("X-Frame-Options","DENY");res.setHeader("Strict-Transport-Security","max-age=31536000; includeSubDomains");res.setHeader("Content-Security-Policy","default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; connect-src 'self' https: wss: stun: turn: turns:; media-src 'self' blob:; img-src 'self' data: blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'");res.setHeader("Referrer-Policy","no-referrer");res.setHeader("Permissions-Policy","camera=(), microphone=(self), geolocation=()");res.setHeader("Cross-Origin-Opener-Policy","same-origin");res.setHeader("Cross-Origin-Resource-Policy","same-origin");next();});
app.use("/api/rooms",rateLimit({windowMs:60_000,max:20,standardHeaders:true,legacyHeaders:false}));
app.use("/api/ice",rateLimit({windowMs:60_000,max:30,standardHeaders:true,legacyHeaders:false}));
app.use("/api/admin",rateLimit({windowMs:60_000,max:8,standardHeaders:true,legacyHeaders:false}));
app.use("/api/channels",rateLimit({windowMs:60_000,max:40,standardHeaders:true,legacyHeaders:false}));
app.get("/api/channels",async(_req,res)=>{try{return res.json({channels:await listPublicChannels()});}catch(e){console.error("channel directory failed",e);return res.status(503).json({error:"تعذر تحميل الموجات حالياً"});}});
app.post("/api/channels",async(req,res)=>{const v=z.object({name:z.string().trim().min(2).max(48).optional(),visibility:z.enum(["public","private"])}).safeParse(req.body);if(!v.success)return res.status(400).json({error:"بيانات الموجة غير صالحة"});try{return res.status(201).json(await createGroupChannel(v.data));}catch(e){console.error("group channel creation failed",e);return res.status(503).json({error:e instanceof Error?e.message:"تعذر إنشاء الموجة"});}});
app.post("/api/channels/join",async(req,res)=>{const v=z.object({channelId:z.string().min(5).max(32).optional(),inviteCode:z.string().min(6).max(24).optional()}).refine(x=>Boolean(x.channelId)||Boolean(x.inviteCode)).safeParse(req.body);if(!v.success)return res.status(400).json({error:"رمز الموجة غير صالح"});try{return res.json(await joinGroupChannel(v.data));}catch(e){return res.status(409).json({error:e instanceof Error?e.message:"تعذر الانضمام إلى الموجة"});}});
const memberCredentials=(req:any)=>({memberId:req.header("x-member-id")||"",memberToken:req.header("x-member-token")||""});
app.get("/api/channels/:id/status",async(req,res)=>{const {memberId,memberToken}=memberCredentials(req);if(!memberId||memberToken.length<32)return res.status(401).json({error:"بيانات العضوية غير صالحة"});try{return res.json(await getGroupChannelStatus(req.params.id,memberId,memberToken));}catch(e){return res.status(401).json({error:e instanceof Error?e.message:"تعذر تحميل حالة الموجة"});}});
app.post("/api/channels/:id/heartbeat",async(req,res)=>{const {memberId,memberToken}=memberCredentials(req);if(!memberId||memberToken.length<32)return res.status(401).json({error:"بيانات العضوية غير صالحة"});try{return res.json(await heartbeatGroupMember(req.params.id,memberId,memberToken));}catch(e){return res.status(401).json({error:e instanceof Error?e.message:"تعذر تجديد العضوية"});}});
app.post("/api/channels/:id/livekit-token",async(req,res)=>{const {memberId,memberToken}=memberCredentials(req);if(!memberId||memberToken.length<32)return res.status(401).json({error:"بيانات العضوية غير صالحة"});try{return res.setHeader("Cache-Control","no-store").json(await issueGroupLiveKitToken(req.params.id,memberId,memberToken));}catch(e){return res.status(401).json({error:e instanceof Error?e.message:"تعذر إصدار رمز الصوت"});}});
app.post("/api/channels/:id/ptt/acquire",async(req,res)=>{const {memberId,memberToken}=memberCredentials(req);if(!memberId||memberToken.length<32)return res.status(401).json({error:"بيانات العضوية غير صالحة"});try{return res.json(await acquireGroupPtt(req.params.id,memberId,memberToken));}catch(e){return res.status(409).json({error:e instanceof Error?e.message:"تعذر حجز حق الإرسال"});}});
app.post("/api/channels/:id/ptt/renew",async(req,res)=>{const {memberId,memberToken}=memberCredentials(req);if(!memberId||memberToken.length<32)return res.status(401).json({error:"بيانات العضوية غير صالحة"});try{return res.json(await renewGroupPtt(req.params.id,memberId,memberToken));}catch(e){return res.status(409).json({error:e instanceof Error?e.message:"تعذر تجديد حق الإرسال"});}});
app.post("/api/channels/:id/ptt/release",async(req,res)=>{const {memberId,memberToken}=memberCredentials(req);if(!memberId||memberToken.length<32)return res.status(401).json({error:"بيانات العضوية غير صالحة"});try{return res.json(await releaseGroupPtt(req.params.id,memberId,memberToken));}catch(e){return res.status(409).json({error:e instanceof Error?e.message:"تعذر تحرير حق الإرسال"});}});
app.delete("/api/channels/:id/membership",async(req,res)=>{const {memberId,memberToken}=memberCredentials(req);if(!memberId||memberToken.length<32)return res.status(401).json({error:"بيانات العضوية غير صالحة"});try{if(!await leaveGroupChannel(req.params.id,memberId,memberToken))return res.status(404).json({error:"العضوية غير موجودة"});return res.status(204).end();}catch(e){return res.status(503).json({error:"تعذر مغادرة الموجة"});}});

app.get("/api/health",async(_req,res)=>{try{const database=await checkDatabaseHealth();if(!database.ok)return res.status(503).json({ok:false,service:"munyar-radio",storage:database.mode,mode:"two-person-push-to-talk",voiceTransport:isPrivateLiveKitConfigured()?"livekit":"unavailable"});return res.json({ok:true,service:"munyar-radio",storage:database.mode,mode:"two-person-push-to-talk",voiceTransport:isPrivateLiveKitConfigured()?"livekit":"unavailable"});}catch(error){console.error("health database check failed",error);return res.status(503).json({ok:false,service:"munyar-radio",storage:"unavailable",mode:"two-person-push-to-talk",voiceTransport:isPrivateLiveKitConfigured()?"livekit":"unavailable"});}});
app.get("/api/admin/setup-status",setupStatus);
app.post("/api/admin/setup",setupAdmin);
app.post("/api/admin/login",loginAdmin);
app.post("/api/admin/logout",logoutAdmin);
app.get("/api/admin/session",requireAdmin,adminSession);
app.get("/api/admin/overview",requireAdmin,async(_req,res)=>{try{return res.setHeader("Cache-Control","no-store").json(await getAdminSnapshot());}catch(e){console.error("admin overview failed",e);return res.status(503).json({error:"تعذر تحميل بيانات التشغيل"});}});
app.get("/api/ice",async(_req,res)=>{const fallback:any[]=[{urls:["stun:stun.l.google.com:19302","stun:stun1.l.google.com:19302","stun:stun2.l.google.com:19302"]}];const urls=(process.env.TURN_URLS||"").split(",").map(x=>x.trim()).filter(Boolean);if(urls.length&&process.env.TURN_USERNAME&&process.env.TURN_CREDENTIAL)fallback.push({urls,username:process.env.TURN_USERNAME,credential:process.env.TURN_CREDENTIAL});try{const domain=(process.env.METERED_DOMAIN||"").trim().replace("https://","").replace("http://","").split("/")[0];const key=process.env.METERED_TURN_API_KEY;if(domain.endsWith(".metered.live")&&key){const response=await fetch("https://"+domain+"/api/v1/turn/credentials?apiKey="+encodeURIComponent(key),{signal:AbortSignal.timeout(5000)});if(response.ok){const data=await response.json();if(Array.isArray(data)&&data.length){const hasRelay=data.some((server:any)=>{const list=Array.isArray(server.urls)?server.urls:[server.urls];return list.some((url:any)=>typeof url==="string"&&/^turns?:/i.test(url));});res.setHeader("Cache-Control","no-store");return res.json({iceServers:data,relayAvailable:hasRelay});}}}}catch(e){console.error("TURN credentials unavailable; using STUN fallback",e);}const relayAvailable=fallback.some(server=>{const list=Array.isArray(server.urls)?server.urls:[server.urls];return list.some((url:any)=>typeof url==="string"&&/^turns?:/i.test(url));});res.setHeader("Cache-Control","no-store");return res.json({iceServers:fallback,relayAvailable});});
app.post("/api/rooms",async(_req,res)=>{try{res.status(201).json(await createRoom());}catch(e){console.error("create room failed",e);res.status(503).json({error:"تعذر إنشاء الموجة حالياً"});}});
app.delete("/api/rooms/:code",async(req,res)=>{const token=req.header("x-room-token")||"";if(token.length<32)return res.status(401).json({error:"رمز التفويض غير صالح"});try{if(!await releaseRoom(req.params.code,token))return res.status(404).json({error:"الموجة غير موجودة أو لا تملك صلاحية إنهائها"});return res.status(204).end();}catch(e){console.error("release room failed",e);return res.status(503).json({error:"تعذر إنهاء الموجة حالياً"});}});
app.post("/api/rooms/join",async(req,res)=>{const v=z.object({code:z.string().min(5).max(12)}).safeParse(req.body);if(!v.success)return res.status(400).json({error:"رمز الموجة غير صالح"});try{res.json(await joinRoom(v.data.code));}catch(e){res.status(e instanceof Error&&e.message.includes("غير موجودة")?404:409).json({error:e instanceof Error?e.message:"تعذر الانضمام"});}});
app.post("/api/rooms/:code/livekit-token",async(req,res)=>{const token=req.header("x-room-token")||"";if(token.length<32||token.length>128)return res.status(401).json({error:"رمز القناة غير صالح"});try{const data=await issuePrivateLiveKitToken(req.params.code,token);return res.setHeader("Cache-Control","no-store").json(data);}catch(error){console.error("private LiveKit token issue failed",error);return res.status(isPrivateLiveKitConfigured()?401:503).json({error:error instanceof Error?error.message:"تعذر تهيئة الاتصال الصوتي"});}});
app.use("/api",(_req,res)=>res.status(404).json({error:"API endpoint not found"}));

// Serve the compiled Vite frontend from the production build directory.
// This file runs from dist-server/, so ../dist is the generated browser app.
const webRoot=resolve(dirname(fileURLToPath(import.meta.url)),"../dist");
app.use(express.static(webRoot,{index:false,fallthrough:true,etag:true}));
app.get("/admin",(_req,res)=>{res.setHeader("Cache-Control","no-store");res.setHeader("X-Robots-Tag","noindex, nofollow");res.sendFile(resolve(webRoot,"admin.html"),err=>{if(err)res.status(404).send("Admin console is not built.");});});
app.get("/admin/*",(_req,res)=>res.status(404).setHeader("X-Robots-Tag","noindex, nofollow").send("Not found"));
app.get("*",(req,res,next)=>{
  if(req.path.startsWith("/api/")||req.path==="/signal")return next();
  res.sendFile(resolve(webRoot,"index.html"),err=>{if(err)next(err);});
});


const server=createServer(app),wss=new WebSocketServer({noServer:true,maxPayload:16384,perMessageDeflate:false});
server.requestTimeout=15_000;
server.headersTimeout=10_000;
server.keepAliveTimeout=5_000;
const ipAttempts=new Map<string,{count:number;reset:number}>();
server.on("upgrade",(req,socket,head)=>{
 const u=new URL(req.url||"/","http://localhost"),origin=req.headers.origin||"",ip=(req.headers["x-forwarded-for"]?.toString().split(",")[0]||req.socket.remoteAddress||"unknown").trim(),now=Date.now();
 if(u.pathname!=="/signal"||!origin||!allowed.includes(origin)){socket.write("HTTP/1.1 403 Forbidden\\r\
\\r\
");socket.destroy();return;}
 const attempt=ipAttempts.get(ip);
 if(attempt&&attempt.reset>now&&attempt.count>=30){socket.write("HTTP/1.1 429 Too Many Requests\\r\
\\r\
");socket.destroy();return;}
 if(!attempt||attempt.reset<=now)ipAttempts.set(ip,{count:1,reset:now+60_000});else attempt.count++;
 if(ipAttempts.size>5000){
  for(const [key,value] of ipAttempts)if(value.reset<=now)ipAttempts.delete(key);
  while(ipAttempts.size>5000){const oldest=ipAttempts.keys().next().value;if(oldest===undefined)break;ipAttempts.delete(oldest);}
 }
 wss.handleUpgrade(req,socket,head,ws=>wss.emit("connection",ws,req));
});
wss.on("connection",(ws:WebSocket)=>{
 let room:any,participant:any;
 let authenticated=false,authPending=false,signalCount=0,signalWindow=Date.now(),pttCount=0,pttWindow=Date.now();
 (ws as WebSocket & {isAlive?:boolean}).isAlive=true;ws.on("pong",()=>{(ws as WebSocket & {isAlive?:boolean}).isAlive=true;});
 const authTimer=setTimeout(()=>{if(!authenticated)ws.close(1008,"authentication-required");},5000);
 ws.on("message",raw=>{
  let message:any;
  try{message=JSON.parse(raw.toString());}catch{ws.close(1003,"invalid-json");return;}
  if(!authenticated){
   if(authPending){ws.close(1008,"auth-in-progress");return;}
   if(message?.type!=="auth"||typeof message.code!=="string"||typeof message.token!=="string"||message.code.length>12||message.token.length>128){ws.close(1008,"invalid-auth");return;}
   authPending=true;
   void authenticate(message.code,message.token).then(auth=>{
    if(!auth){ws.close(1008,"unauthorized");return;}
    room=auth.room;participant=auth.participant;authenticated=true;clearTimeout(authTimer);
    if(participant.ws&&participant.ws!==ws&&participant.ws.readyState===WebSocket.OPEN)participant.ws.close(4001,"replaced");
    participant.ws=ws;ws.send(JSON.stringify({type:"auth-ok"}));
    const peers=[...room.participants.values()].filter(x=>x.id!==participant!.id&&x.ws?.readyState===WebSocket.OPEN);
    if(peers.length){const offerer=peers[0].id<participant.id?peers[0].id:participant.id;ws.send(JSON.stringify({type:"peer-joined",offerer}));peers.forEach(x=>x.ws?.send(JSON.stringify({type:"peer-joined",offerer})));}if(room.currentSpeakerId)ws.send(JSON.stringify({type:"ptt-busy"}));
   }).catch(error=>{console.error("websocket authentication failed",error);ws.close(1011,"auth-error");});
   return;
  }
  if(message?.type==="ptt-request"){const now=Date.now();if(now-pttWindow>=10_000){pttWindow=now;pttCount=0;}if(++pttCount>20){ws.close(1008,"ptt-rate-limit");return;}const previousSpeakerId=room.currentSpeakerId as string|null|undefined;if(requestPtt(room,participant.id,expiredId=>{void (async()=>{await setPrivateLiveKitPublisher(room.code,expiredId,false).catch(error=>console.error("private LiveKit timeout revoke failed",error));const speaker=room.participants.get(expiredId);if(speaker?.ws?.readyState===WebSocket.OPEN)speaker.ws.send(JSON.stringify({type:"ptt-timeout"}));for(const peer of room.participants.values())if(peer.id!==expiredId&&peer.ws?.readyState===WebSocket.OPEN)peer.ws.send(JSON.stringify({type:"ptt-available"}));})();},interruptedId=>{const interrupted=room.participants.get(interruptedId);if(interrupted?.ws?.readyState===WebSocket.OPEN)interrupted.ws.send(JSON.stringify({type:"ptt-interrupted"}));})){void (async()=>{try{if(previousSpeakerId&&previousSpeakerId!==participant.id)await setPrivateLiveKitPublisher(room.code,previousSpeakerId,false);await setPrivateLiveKitPublisher(room.code,participant.id,true);if(ws.readyState!==WebSocket.OPEN){releasePtt(room,participant.id);await setPrivateLiveKitPublisher(room.code,participant.id,false).catch(()=>{});return;}ws.send(JSON.stringify({type:"ptt-granted"}));for(const peer of room.participants.values())if(peer.id!==participant.id&&peer.ws?.readyState===WebSocket.OPEN)peer.ws.send(JSON.stringify({type:"ptt-busy"}));}catch(error){console.error("private LiveKit publisher grant failed",error);if(releasePtt(room,participant.id)){for(const peer of room.participants.values())if(peer.id!==participant.id&&peer.ws?.readyState===WebSocket.OPEN)peer.ws.send(JSON.stringify({type:"ptt-available"}));}if(ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify({type:"ptt-denied"}));}})();}else ws.send(JSON.stringify({type:"ptt-denied"}));return;}
  if(message?.type==="ptt-release"){if(releasePtt(room,participant.id))void setPrivateLiveKitPublisher(room.code,participant.id,false).then(()=>{for(const peer of room.participants.values())if(peer.id!==participant.id&&peer.ws?.readyState===WebSocket.OPEN)peer.ws.send(JSON.stringify({type:"ptt-available"}));}).catch(error=>console.error("private LiveKit publisher release failed",error));return;}
  if(message?.type!=="signal"||!message.data||typeof message.data!=="object"||Array.isArray(message.data)){ws.close(1008,"invalid-signal");return;}
  const now=Date.now();if(now-signalWindow>=10_000){signalWindow=now;signalCount=0;}if(++signalCount>80){ws.close(1008,"signal-rate-limit");return;}
  const data=message.data;let safe:any;
  if(data.description&&["offer","answer"].includes(data.description.type)&&typeof data.description.sdp==="string"&&data.description.sdp.length<=10000){safe={description:{type:data.description.type,sdp:data.description.sdp}};}
  else if(data.candidate&&typeof data.candidate.candidate==="string"&&data.candidate.candidate.length<=2048){safe={candidate:{candidate:data.candidate.candidate,sdpMid:typeof data.candidate.sdpMid==="string"?data.candidate.sdpMid:null,sdpMLineIndex:Number.isInteger(data.candidate.sdpMLineIndex)?data.candidate.sdpMLineIndex:null,usernameFragment:typeof data.candidate.usernameFragment==="string"?data.candidate.usernameFragment:undefined}};}
  else {ws.close(1008,"invalid-signal-payload");return;}
  for(const peer of room!.participants.values())if(peer.id!==participant!.id&&peer.ws?.readyState===WebSocket.OPEN)peer.ws.send(JSON.stringify({type:"signal",data:safe}));
 });
 ws.on("close",()=>{clearTimeout(authTimer);if(authenticated&&room&&participant){void disconnect(room.code,participant.id,ws).then(disconnected=>{if(!disconnected)return;if(releasePtt(room,participant.id))void setPrivateLiveKitPublisher(room.code,participant.id,false).catch(error=>console.error("private LiveKit disconnect revoke failed",error));for(const peer of room.participants.values())if(peer.id!==participant.id&&peer.ws?.readyState===WebSocket.OPEN)peer.ws.send(JSON.stringify({type:"peer-left"}));}).catch(e=>console.error("disconnect failed",e));}});
 ws.on("error",e=>console.warn("websocket error",e));
});
const heartbeat=setInterval(()=>{for(const client of wss.clients){const socket=client as WebSocket & {isAlive?:boolean};if(socket.isAlive===false){socket.terminate();continue;}socket.isAlive=false;try{socket.ping();}catch{socket.terminate();}}},25_000);
heartbeat.unref();
const port=Number(process.env.PORT||8787);
initDatabase().then(initGroupChannels).then(initAdminAuth).then(()=>{const groupCleanup=setInterval(()=>{void expireGroupChannels().catch(e=>console.error("group channel cleanup failed",e));void expireGroupPttLeases().catch(e=>console.error("group PTT lease cleanup failed",e));},5_000);groupCleanup.unref();server.listen(port,"0.0.0.0",()=>console.log("MUNYAR RADIO listening on "+port));}).catch(e=>{console.error("MUNYAR RADIO database startup failed",e);process.exit(1);});
