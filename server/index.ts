import express from "express";
import cors from "cors";
import {createServer} from "node:http";
import {WebSocketServer,WebSocket} from "ws";
import {z} from "zod";
import {authenticate,createRoom,disconnect,joinRoom} from "./rooms";
const app=express();app.disable("x-powered-by");
const allowed=(process.env.APP_ORIGIN||"").split(",").map(x=>x.trim()).filter(Boolean);
app.use(cors({origin:(origin,cb)=>{if(!origin||allowed.includes(origin))return cb(null,true);return cb(new Error("Origin not allowed"));}}));
app.use(express.json({limit:"12kb"}));
app.get("/api/health",(_req,res)=>res.json({ok:true,service:"munyar-radio"}));
app.post("/api/rooms",(_req,res)=>{try{res.status(201).json(createRoom());}catch{res.status(500).json({error:"تعذر إنشاء الموجة"});}});
app.post("/api/rooms/join",(req,res)=>{const v=z.object({code:z.string().min(5).max(12)}).safeParse(req.body);if(!v.success)return res.status(400).json({error:"رمز الموجة غير صالح"});try{res.json(joinRoom(v.data.code));}catch(e){res.status(409).json({error:e instanceof Error?e.message:"تعذر الانضمام"});}});
const server=createServer(app),wss=new WebSocketServer({noServer:true,maxPayload:16384});
server.on("upgrade",(req,socket,head)=>{const u=new URL(req.url||"/","http://localhost");if(u.pathname!=="/signal"){socket.destroy();return;}wss.handleUpgrade(req,socket,head,ws=>wss.emit("connection",ws,req));});
wss.on("connection",(ws:WebSocket,req)=>{const u=new URL(req.url||"/","http://localhost"),code=u.searchParams.get("code")||"",token=u.searchParams.get("token")||"",auth=authenticate(code,token);if(!auth){ws.close(1008,"unauthorized");return;}const room=auth.room,p=auth.participant;if(p.ws?.readyState===WebSocket.OPEN)p.ws.close(4001,"replaced");p.ws=ws;const peers=[...room.participants.values()].filter(x=>x.id!==p.id);if(peers.length){const offerer=peers[0].id<p.id?peers[0].id:p.id;ws.send(JSON.stringify({type:"peer-joined",offerer}));peers.forEach(x=>x.ws?.send(JSON.stringify({type:"peer-joined",offerer})));}
ws.on("message",raw=>{let m:any;try{m=JSON.parse(raw.toString());}catch{ws.close(1003,"invalid json");return;}if(m?.type!=="signal"||!m.data||typeof m.data!=="object"||JSON.stringify(m.data).length>12000)return;for(const peer of room.participants.values())if(peer.id!==p.id&&peer.ws?.readyState===WebSocket.OPEN)peer.ws.send(JSON.stringify({type:"signal",data:m.data}));});
ws.on("close",()=>{if(p.ws===ws)p.ws=undefined;disconnect(code,p.id);for(const peer of room.participants.values())if(peer.id!==p.id&&peer.ws?.readyState===WebSocket.OPEN)peer.ws.send(JSON.stringify({type:"peer-left"}));});});
const port=Number(process.env.PORT||8787);server.listen(port,"0.0.0.0",()=>console.log("MUNYAR RADIO listening on "+port));