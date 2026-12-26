import express from "express";
import cors from "cors";
import {createServer} from "node:http";
import {dirname,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {WebSocketServer,WebSocket} from "ws";
import {z} from "zod";
import {rateLimit} from "express-rate-limit";
import {authenticate,createRoom,disconnect,initDatabase,joinRoom,releaseRoom} from "./rooms";
const app=express();app.disable("x-powered-by");app.set("trust proxy",1);
const allowed=(process.env.APP_ORIGIN||"").split(",").map(x=>x.trim()).filter(Boolean);
app.use(cors({origin:(origin,cb)=>{if(!origin||allowed.includes(origin))return cb(null,true);return cb(new Error("Origin not allowed"));}}));
app.use(express.json({limit:"12kb"}));
app.use("/api/rooms",rateLimit({windowMs:60_000,max:20,standardHeaders:true,legacyHeaders:false}));
app.get("/api/health",(_req,res)=>res.json({ok:true,service:"munyar-radio",storage:process.env.DATABASE_URL?"postgres":"ephemeral"}));
app.get("/api/ice",async(_req,res)=>{const fallback:any[]=[{urls:"stun:stun.l.google.com:19302"}];const urls=(process.env.TURN_URLS||"").split(",").map(x=>x.trim()).filter(Boolean);if(urls.length&&process.env.TURN_USERNAME&&process.env.TURN_CREDENTIAL)fallback.push({urls,username:process.env.TURN_USERNAME,credential:process.env.TURN_CREDENTIAL});try{const domain=(process.env.METERED_DOMAIN||"").trim().replace("https://","").replace("http://","").split("/")[0];const key=process.env.METERED_TURN_API_KEY;if(domain.endsWith(".metered.live")&&key){const response=await fetch("https://"+domain+"/api/v1/turn/credentials?apiKey="+encodeURIComponent(key),{signal:AbortSignal.timeout(5000)});if(response.ok){const data=await response.json();if(Array.isArray(data)&&data.length){res.setHeader("Cache-Control","no-store");return res.json({iceServers:data});}}}}catch(e){console.error("TURN credentials unavailable; using STUN fallback",e);}res.setHeader("Cache-Control","no-store");return res.json({iceServers:fallback});});
app.post("/api/rooms",async(_req,res)=>{try{res.status(201).json(await createRoom());}catch(e){console.error("create room failed",e);res.status(503).json({error:"تعذر إنشاء الموجة حالياً"});}});
app.delete("/api/rooms/:code",async(req,res)=>{const token=req.header("x-room-token")||"";if(token.length<32)return res.status(401).json({error:"رمز التفويض غير صالح"});try{if(!await releaseRoom(req.params.code,token))return res.status(404).json({error:"الموجة غير موجودة أو لا تملك صلاحية إنهائها"});return res.status(204).end();}catch(e){console.error("release room failed",e);return res.status(503).json({error:"تعذر إنهاء الموجة حالياً"});}});
app.post("/api/rooms/join",async(req,res)=>{const v=z.object({code:z.string().min(5).max(12)}).safeParse(req.body);if(!v.success)return res.status(400).json({error:"رمز الموجة غير صالح"});try{res.json(await joinRoom(v.data.code));}catch(e){res.status(e instanceof Error&&e.message.includes("غير موجودة")?404:409).json({error:e instanceof Error?e.message:"تعذر الانضمام"});}});
// Serve the compiled Vite frontend from the production build directory.
// This file runs from dist-server/, so ../dist is the generated browser app.
const webRoot=resolve(dirname(fileURLToPath(import.meta.url)),"../dist");
app.use(express.static(webRoot,{index:false,fallthrough:true}));
app.get("*",(req,res,next)=>{
  if(req.path.startsWith("/api/")||req.path==="/signal")return next();
  res.sendFile(resolve(webRoot,"index.html"),err=>{if(err)next(err);});
});

const server=createServer(app),wss=new WebSocketServer({noServer:true,maxPayload:16384});
server.on("upgrade",(req,socket,head)=>{const u=new URL(req.url||"/","http://localhost");if(u.pathname!=="/signal"){socket.destroy();return;}const origin=req.headers.origin;if(origin&&!allowed.includes(origin)){socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");socket.destroy();return;}wss.handleUpgrade(req,socket,head,ws=>wss.emit("connection",ws,req));});
wss.on("connection",(ws:WebSocket,req)=>{void(async()=>{const u=new URL(req.url||"/","http://localhost"),code=u.searchParams.get("code")||"",token=u.searchParams.get("token")||"",auth=await authenticate(code,token);if(!auth){ws.close(1008,"unauthorized");return;}const room=auth.room,p=auth.participant;if(p.ws?.readyState===WebSocket.OPEN)p.ws.close(4001,"replaced");p.ws=ws;const peers=[...room.participants.values()].filter(x=>x.id!==p.id);if(peers.length){const offerer=peers[0].id<p.id?peers[0].id:p.id;ws.send(JSON.stringify({type:"peer-joined",offerer}));peers.forEach(x=>x.ws?.send(JSON.stringify({type:"peer-joined",offerer})));} 
 ws.on("message",raw=>{let m:any;try{m=JSON.parse(raw.toString());}catch{ws.close(1003,"invalid json");return;}if(m?.type!=="signal"||!m.data||typeof m.data!=="object"||JSON.stringify(m.data).length>12000)return;for(const peer of room.participants.values())if(peer.id!==p.id&&peer.ws?.readyState===WebSocket.OPEN)peer.ws.send(JSON.stringify({type:"signal",data:m.data}));});
 ws.on("close",()=>{if(p.ws===ws)p.ws=undefined;void disconnect(code,p.id).catch(e=>console.error("disconnect failed",e));for(const peer of room.participants.values())if(peer.id!==p.id&&peer.ws?.readyState===WebSocket.OPEN)peer.ws.send(JSON.stringify({type:"peer-left"}));});
 })().catch(e=>{console.error("websocket setup failed",e);ws.close(1011,"server-error");});});
const port=Number(process.env.PORT||8787);
initDatabase().then(()=>server.listen(port,"0.0.0.0",()=>console.log("MUNYAR RADIO listening on "+port))).catch(e=>{console.error("MUNYAR RADIO database startup failed",e);process.exit(1);});
