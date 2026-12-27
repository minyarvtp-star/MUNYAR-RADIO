import {useEffect,useRef,useState} from "react";
import {RadioTower,Signal,Mic,MicOff,Copy,Power,LockKeyhole,Waves,Volume2,VolumeX,ShieldCheck,Share2,Users,Wifi} from "lucide-react";
import {summarizeConnectionStats} from "./lib/connection-quality";
async function api(path:string,body?:unknown){const r=await fetch("/api"+path,{method:body?"POST":"GET",headers:{"Content-Type":"application/json"},body:body?JSON.stringify(body):undefined});const d=await r.json();if(!r.ok)throw new Error(d.error||"تعذر إتمام العملية");return d;}
export default function App(){
 const[code,setCode]=useState(""),[room,setRoom]=useState<{code:string;participantId:string;token:string}|null>(null),[busy,setBusy]=useState(false),[transmitting,setTransmitting]=useState(false),[peerTalking,setPeerTalking]=useState(false),[status,setStatus]=useState("جاهز للاتصال"),[error,setError]=useState(""),[peer,setPeer]=useState(false),[rtcConnected,setRtcConnected]=useState(false);
 const ws=useRef<WebSocket|null>(null),pc=useRef<RTCPeerConnection|null>(null),stream=useRef<MediaStream|null>(null),audio=useRef<HTMLAudioElement>(null),offerBusy=useRef(false),pendingIce=useRef<RTCIceCandidateInit[]>([]),rtcReady=useRef(false),pttHeld=useRef(false),reconnectTimer=useRef<number|null>(null),iceRestartTimer=useRef<number|null>(null),reconnectAttempts=useRef(0),intentionalStop=useRef(false);
 const[volume,setVolume]=useState(0.85),[muted,setMuted]=useState(false),[networkStats,setNetworkStats]=useState<ReturnType<typeof summarizeConnectionStats>|null>(null);
 useEffect(()=>{if(audio.current){audio.current.volume=volume;audio.current.muted=muted;}},[volume,muted]);
 useEffect(()=>{let active=true;const timer=window.setInterval(async()=>{const connection=pc.current;if(!connection||connection.connectionState!=="connected"){if(active)setNetworkStats(null);return;}try{const stats=summarizeConnectionStats(await connection.getStats());if(active)setNetworkStats(stats);}catch{/* Connection stats are diagnostic only; never interrupt audio. */}},3000);return()=>{active=false;window.clearInterval(timer);};},[]);
 useEffect(()=>{const invited=new URLSearchParams(location.search).get("join");if(invited)setCode(invited.toUpperCase());return()=>{intentionalStop.current=true;if(reconnectTimer.current!==null)window.clearTimeout(reconnectTimer.current);if(iceRestartTimer.current!==null)window.clearTimeout(iceRestartTimer.current);ws.current?.close();pc.current?.close();stream.current?.getTracks().forEach(t=>t.stop());};},[]);
 const stop=()=>{intentionalStop.current=true;if(reconnectTimer.current!==null)window.clearTimeout(reconnectTimer.current);if(iceRestartTimer.current!==null)window.clearTimeout(iceRestartTimer.current);reconnectAttempts.current=0;pttHeld.current=false;stream.current?.getAudioTracks().forEach(t=>t.enabled=false);if(ws.current?.readyState===WebSocket.OPEN)ws.current.send(JSON.stringify({type:"ptt-release"}));if(room)void fetch("/api/rooms/"+encodeURIComponent(room.code),{method:"DELETE",headers:{"x-room-token":room.token}}).catch(()=>{});ws.current?.close();ws.current=null;pc.current?.close();pc.current=null;pendingIce.current=[];stream.current?.getTracks().forEach(t=>t.stop());stream.current=null;setRoom(null);setPeer(false);setPeerTalking(false);rtcReady.current=false;setRtcConnected(false);setTransmitting(false);setStatus("تم إنهاء الاتصال");};
 const makeOffer=async(iceRestart=false)=>{if(!pc.current||offerBusy.current||ws.current?.readyState!==WebSocket.OPEN)return;offerBusy.current=true;try{const o=await pc.current.createOffer(iceRestart?{iceRestart:true}:undefined);await pc.current.setLocalDescription(o);ws.current?.send(JSON.stringify({type:"signal",data:{description:pc.current.localDescription}}));}finally{offerBusy.current=false;}};
 const connect=async(input:string,create:boolean)=>{let allocated:{code:string;token:string}|null=null;setBusy(true);setError("");try{
  intentionalStop.current=false;reconnectAttempts.current=0;const d=await api(create?"/rooms":"/rooms/join",create?{}:{code:input.trim().toUpperCase()});allocated={code:d.code,token:d.token};const active={code:d.code,participantId:d.participantId,token:d.token};setRoom(active);setStatus("تم حجز القناة — بانتظار الطرف الآخر");
  const media=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:false});stream.current=media;media.getAudioTracks().forEach(t=>t.enabled=false);
  let iceServers:RTCIceServer[]=[{urls:"stun:stun.l.google.com:19302"}];try{const ir=await fetch("/api/ice",{cache:"no-store"});if(ir.ok){const id=await ir.json();if(Array.isArray(id.iceServers))iceServers=id.iceServers;}}catch{}
  const connection=new RTCPeerConnection({iceServers});pc.current=connection;media.getTracks().forEach(t=>connection.addTrack(t,media));
  connection.oniceconnectionstatechange=()=>{if(connection.iceConnectionState==="connected"||connection.iceConnectionState==="completed"){if(iceRestartTimer.current!==null)window.clearTimeout(iceRestartTimer.current);iceRestartTimer.current=null;}else if(connection.iceConnectionState==="failed"||connection.iceConnectionState==="disconnected"){if(iceRestartTimer.current!==null)window.clearTimeout(iceRestartTimer.current);iceRestartTimer.current=window.setTimeout(()=>{if(pc.current===connection&&ws.current?.readyState===WebSocket.OPEN){void makeOffer(true).catch(()=>setStatus("تعذرت إعادة تهيئة الاتصال الصوتي"));}},2500);}};
  connection.ontrack=e=>{if(audio.current){audio.current.srcObject=e.streams[0];void audio.current.play().catch(()=>setStatus("اضغط على الشاشة لتفعيل صوت الاستقبال"));}};
  connection.onicecandidate=e=>{if(e.candidate&&ws.current?.readyState===WebSocket.OPEN)ws.current.send(JSON.stringify({type:"signal",data:{candidate:e.candidate}}));};
  connection.onconnectionstatechange=()=>{const connected=connection.connectionState==="connected";rtcReady.current=connected;setRtcConnected(connected);if(!connected){pttHeld.current=false;if(ws.current?.readyState===WebSocket.OPEN)ws.current.send(JSON.stringify({type:"ptt-release"}));media.getAudioTracks().forEach(t=>t.enabled=false);setTransmitting(false);setNetworkStats(null);}setStatus(connected?"اتصال صوتي مباشر":connection.connectionState==="failed"?"تعذر الاتصال — تحقق من الشبكة":"جارٍ إنشاء الاتصال");};
 const openSignal=(active:{code:string;participantId:string;token:string})=>{
  const protocol=location.protocol==="https:"?"wss":"ws";
  const socket=new WebSocket(protocol+"://"+location.host+"/signal");
  ws.current=socket;
  socket.onmessage=async ev=>{
   let m:any;try{m=JSON.parse(ev.data);}catch{return;}
   if(m.type==="auth-ok"){reconnectAttempts.current=0;const live=pc.current?.connectionState==="connected";rtcReady.current=live;setRtcConnected(live);setStatus(live?"اتصال الإشارة عاد — الراديو جاهز":"الراديو جاهز — بانتظار الطرف الآخر");}
   if(m.type==="peer-joined"){setPeer(true);setStatus("تم رصد جهاز آخر");if(active.participantId===m.offerer)await makeOffer(pc.current?.remoteDescription!==null||pc.current?.iceConnectionState==="failed"||pc.current?.iceConnectionState==="disconnected");}
   if(m.type==="peer-left"){setPeer(false);setPeerTalking(false);pttHeld.current=false;rtcReady.current=false;setRtcConnected(false);stream.current?.getAudioTracks().forEach(t=>t.enabled=false);setTransmitting(false);setStatus("انقطع الطرف الآخر — القناة محفوظة مؤقتاً");}
   if(m.type==="ptt-busy"){setPeerTalking(true);setStatus("الطرف الآخر يتحدث الآن");}
   if(m.type==="ptt-available"){setPeerTalking(false);setStatus("القناة جاهزة — يمكنك التحدث");}
   if(m.type==="ptt-timeout"){pttHeld.current=false;stream.current?.getAudioTracks().forEach(t=>t.enabled=false);setTransmitting(false);setStatus("انتهت مهلة الإرسال — اضغط مجدداً للتحدث");}
   if(m.type==="ptt-denied"){pttHeld.current=false;setPeerTalking(true);setStatus("الطرف الآخر يتحدث الآن — انتظر حتى ينتهي");}
   if(m.type==="ptt-granted"){
    if(pttHeld.current&&rtcReady.current&&stream.current){stream.current.getAudioTracks().forEach(t=>t.enabled=true);setTransmitting(true);setStatus("أنت على الهواء");}
    else socket.send(JSON.stringify({type:"ptt-release"}));
   }
   if(m.type==="signal"&&pc.current){
    const data=m.data;
    if(data.description){
     await pc.current.setRemoteDescription(data.description);
     for(const candidate of pendingIce.current.splice(0)){try{await pc.current.addIceCandidate(candidate);}catch(e){console.warn("Queued ICE candidate rejected",e);}}
     if(data.description.type==="offer"){const answer=await pc.current.createAnswer();await pc.current.setLocalDescription(answer);socket.send(JSON.stringify({type:"signal",data:{description:pc.current.localDescription}}));}
    }else if(data.candidate){if(!pc.current.remoteDescription)pendingIce.current.push(data.candidate);else try{await pc.current.addIceCandidate(data.candidate);}catch(e){console.warn(e);}}
   }
  };
  socket.onopen=()=>{socket.send(JSON.stringify({type:"auth",code:active.code,token:active.token}));setStatus("جارٍ تأمين الاتصال…");};
  socket.onclose=()=>{
   if(ws.current!==socket||intentionalStop.current)return;
   ws.current=null;pttHeld.current=false;stream.current?.getAudioTracks().forEach(track=>track.enabled=false);setTransmitting(false);rtcReady.current=false;setRtcConnected(false);setNetworkStats(null);setStatus("انقطع اتصال الإشارة — جارٍ إعادة الاتصال");
   if(reconnectAttempts.current>=5){setStatus("تعذر استعادة الإشارة تلقائياً — أعد المحاولة يدوياً");return;}
   const delay=Math.min(1000*Math.pow(2,reconnectAttempts.current),15000);
   reconnectAttempts.current++;
   reconnectTimer.current=window.setTimeout(()=>{if(!intentionalStop.current)openSignal(active);},delay);
  };
 };
  openSignal(active);
 }catch(e){intentionalStop.current=true;if(reconnectTimer.current!==null)window.clearTimeout(reconnectTimer.current);if(allocated){void fetch("/api/rooms/"+encodeURIComponent(allocated.code),{method:"DELETE",headers:{"x-room-token":allocated.token}}).catch(()=>{});ws.current?.close();pc.current?.close();stream.current?.getTracks().forEach(t=>t.stop());ws.current=null;pc.current=null;stream.current=null;pendingIce.current=[];setRoom(null);setPeer(false);setRtcConnected(false);setTransmitting(false);}setError(e instanceof Error?e.message:"حدث خطأ غير متوقع");}finally{setBusy(false);}};
 const requestTransmit=()=>{if(!stream.current||!room||!rtcReady.current||peerTalking||ws.current?.readyState!==WebSocket.OPEN)return;pttHeld.current=true;setStatus("جارٍ حجز حق الإرسال…");ws.current.send(JSON.stringify({type:"ptt-request"}));};
 const releaseTransmit=()=>{pttHeld.current=false;stream.current?.getAudioTracks().forEach(t=>t.enabled=false);setTransmitting(false);if(ws.current?.readyState===WebSocket.OPEN)ws.current.send(JSON.stringify({type:"ptt-release"}));};
 const copy=async()=>{if(!room)return;const invite=location.origin+"/?join="+encodeURIComponent(room.code);try{await navigator.clipboard.writeText(invite);setStatus("تم نسخ رابط الدعوة");}catch{setStatus("تعذر النسخ — انسخ الرمز يدوياً");}};
 const share=async()=>{if(!room)return;const url=location.origin+"/?join="+encodeURIComponent(room.code);if(navigator.share){try{await navigator.share({title:"دعوة إلى MUNYAR RADIO",text:"انضم إلى موجتي الخاصة",url});}catch{}}else await copy();};
 return <main className="app-shell">
  <header className="topbar"><div className="brand"><span className="brand-mark"><RadioTower size={22}/></span><div><b>MUNYAR <i>RADIO</i></b><small>PERSONAL RADIO SYSTEM</small></div></div><div className="topbar-actions"><span className="privacy-pill"><LockKeyhole size={13}/> قناة ثنائية خاصة</span></div></header>
  <section className="intro"><div className="eyebrow"><span className="live-dot"/> نظام اتصال فوري عبر الإنترنت</div><h1>ابقَ على <em>التردد.</em></h1><p>جهازك اللاسلكي الشخصي. أنشئ قناة، شارك رمزها، وتحدث بلمسة واحدة.</p></section>
  <section className="radio-device">
   <div className="device-top"><div className="device-label"><span className="mini-led"/><b>MR–01</b><small>DUAL BAND DIGITAL</small></div><div className="device-status"><span className={rtcConnected?"led-on":""}/>{rtcConnected?"CONNECTED":room?"STANDBY":"POWER READY"}</div></div>
   <div className="antenna-line"><span/><span/><span/></div>
   <div className="lcd"><div className="lcd-head"><span><Wifi size={13}/> SECURE FREQUENCY</span><span>CH 02</span></div><strong>{room?room.code:"MR • • • •"}</strong><div className="lcd-foot"><span><Signal size={14}/>{rtcConnected?(networkStats?`${networkStats.quality==="excellent"?"إشارة ممتازة":networkStats.quality==="good"?"إشارة جيدة":networkStats.quality==="poor"?"إشارة ضعيفة":"قياس الإشارة"}${networkStats.latencyMs===null?"":` • ${networkStats.latencyMs}ms`}`:"جارٍ قياس الجودة"):peer?"تم رصد الطرف الآخر":"بانتظار الاتصال"}</span><span className={"signal-bars "+(rtcConnected?"signal-active":"")} aria-label={rtcConnected?"الرابط الصوتي متصل":"لا يوجد اتصال صوتي"}><i/><i/><i/><i/></span></div></div>
   <div className="speaker-row"><div className="speaker-grill" aria-label="شبكة مكبر الصوت">{Array.from({length:5},(_,i)=><span key={i}/>)}</div><div className="volume-control"><button type="button" onClick={()=>setMuted(v=>!v)} aria-label={muted?"إلغاء كتم صوت الاستقبال":"كتم صوت الاستقبال"}>{muted?<VolumeX size={16}/>:<Volume2 size={16}/>}</button><input aria-label="مستوى صوت الاستقبال" type="range" min="0" max="1" step="0.05" value={volume} onChange={e=>setVolume(Number(e.target.value))}/><small>VOL</small></div></div>
   <div className="device-divider"/>
   <div className="onair-line"><span className={transmitting?"onair-active":""}/><b>{transmitting?"ON AIR — أنت تتحدث":peerTalking?"ON AIR — الطرف الآخر يتحدث":rtcConnected?"القناة متصلة وجاهزة":"وضع الاستعداد"}</b><small><Users size={13}/> {room?(peer?"2 / 2":"1 / 2"):"0 / 2"}</small></div>
   <button className={"ptt-button "+(transmitting?"is-transmitting":"")} disabled={!room||!rtcConnected||peerTalking} onPointerDown={e=>{e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);requestTransmit();}} onPointerUp={releaseTransmit} onPointerCancel={releaseTransmit} onLostPointerCapture={releaseTransmit} onContextMenu={e=>e.preventDefault()}><span className="ptt-ring"><Mic size={27}/></span><b>{transmitting?"أنت على الهواء":peerTalking?"الطرف الآخر يتحدث":"اضغط مطولاً للتحدث"}</b><small>{peerTalking?"انتظر حتى ينتهي الطرف الآخر":rtcConnected?"اترك الزر للعودة إلى الاستماع":"يتفعّل زر الإرسال بعد اتصال الطرفين"}</small></button>
   <div className="device-message"><span className={rtcConnected?"message-ok":""}/>{status}</div>
   {room&&<div className="room-actions"><button onClick={()=>void share()}><Share2 size={16}/> مشاركة الدعوة</button><button onClick={()=>void copy()}><Copy size={16}/> نسخ الرابط</button><button className="disconnect" onClick={stop}><Power size={16}/> إنهاء</button></div>}
  </section>
  {!room?<section className="connect-grid"><button className="create-card" disabled={busy} onClick={()=>void connect("",true)}><span className="action-icon"><RadioTower size={21}/></span><b>إنشاء قناة جديدة</b><small>أنشئ تردداً خاصاً بك وادعُ شخصاً واحداً.</small><strong>{busy?"جارٍ تجهيز الجهاز…":"إنشاء قناة  ↗"}</strong></button><div className="join-card"><span className="action-icon"><Waves size={21}/></span><b>الانضمام إلى قناة</b><small>أدخل رمز الدعوة الذي وصلك.</small><div className="join-input"><input value={code} onChange={e=>setCode(e.target.value.toUpperCase())} placeholder="MR-XXXXXXXXX" maxLength={12}/><button disabled={busy||code.trim().length<5} onClick={()=>void connect(code,false)}>اتصال</button></div></div></section>:<section className="private-note"><ShieldCheck size={21}/><div><b>اتصال خاص بين جهازين</b><small>القناة محجوزة لك ولشخص واحد فقط.</small></div></section>}
  {error&&<div className="error-banner" role="alert">{error}<button onClick={()=>setError("")}>إغلاق</button></div>}
  <div className="feature-strip"><span><LockKeyhole size={14}/> خصوصية القناة</span><span><MicOff size={14}/> دون تسجيل صوت</span><span><Volume2 size={14}/> صوت مباشر</span></div>
  <footer>© 2026 MUNYAR RADIO <i>•</i> TWO DEVICES. ONE PRIVATE FREQUENCY.</footer><audio ref={audio} autoPlay playsInline/>
 </main>;
}