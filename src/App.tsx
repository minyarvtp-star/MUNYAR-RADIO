import {useEffect,useRef,useState} from "react";
import {RadioTower,Mic,MicOff,Copy,Power,LockKeyhole,Waves,Volume2,VolumeX,ShieldCheck,Share2,Users,Info,Shield,Activity,Headphones,SlidersHorizontal,UserPlus,} from "lucide-react";
import {summarizeConnectionStats} from "./lib/connection-quality";
async function api(path:string,body?:unknown){const r=await fetch("/api"+path,{method:body?"POST":"GET",headers:{"Content-Type":"application/json"},body:body?JSON.stringify(body):undefined});const d=await r.json();if(!r.ok)throw new Error(d.error||"تعذر إتمام العملية");return d;}
export default function App(){
 const allowedPages=["radio","channels","about","policy"];
 const readPage=()=>{const requested=location.hash.replace("#","");return allowedPages.includes(requested)?requested:"radio";};
 const[page,setPage]=useState(readPage);
 const go=(next:string)=>{setPage(next);history.replaceState(null,"","#"+next);};
 useEffect(()=>{const sync=()=>setPage(readPage());window.addEventListener("hashchange",sync);return()=>window.removeEventListener("hashchange",sync);},[]);
 const[code,setCode]=useState(""),[room,setRoom]=useState<{code:string;participantId:string;token:string}|null>(null),[busy,setBusy]=useState(false),[transmitting,setTransmitting]=useState(false),[peerTalking,setPeerTalking]=useState(false),[status,setStatus]=useState("جاهز للاتصال"),[error,setError]=useState(""),[peer,setPeer]=useState(false),[rtcConnected,setRtcConnected]=useState(false);
 const ws=useRef<WebSocket|null>(null),pc=useRef<RTCPeerConnection|null>(null),audioSender=useRef<RTCRtpSender|null>(null),stream=useRef<MediaStream|null>(null),remoteAudio=useRef<MediaStream|null>(null),playbackUnlocked=useRef(false),inviteHandled=useRef(false),audio=useRef<HTMLAudioElement>(null),offerBusy=useRef(false),pendingIce=useRef<RTCIceCandidateInit[]>([]),rtcReady=useRef(false),pttHeld=useRef(false),reconnectTimer=useRef<number|null>(null),iceRestartTimer=useRef<number|null>(null),reconnectAttempts=useRef(0),intentionalStop=useRef(false);
 const readVolume=()=>{try{const value=Number(localStorage.getItem("munyar-radio-volume"));return Number.isFinite(value)&&value>=0&&value<=1?value:0.85;}catch{return 0.85;}};
 const readMuted=()=>{try{return localStorage.getItem("munyar-radio-muted")==="1";}catch{return false;}};
 const readVibration=()=>{try{return localStorage.getItem("munyar-radio-vibration")!=="0";}catch{return true;}};
 const[volume,setVolume]=useState(readVolume),[muted,setMuted]=useState(readMuted),[vibrationEnabled,setVibrationEnabled]=useState(readVibration),[settingsOpen,setSettingsOpen]=useState(false),[audioEnabled,setAudioEnabled]=useState(false),[relayAvailable,setRelayAvailable]=useState(false),[iceState,setIceState]=useState("new"),[networkStats,setNetworkStats]=useState<ReturnType<typeof summarizeConnectionStats>|null>(null);
 const vibrate=(duration:number)=>{if(!vibrationEnabled)return;try{navigator.vibrate?.(duration);}catch{/* Haptics are optional. */}};
 useEffect(()=>{
  const releaseForBackground=()=>{
   const wasHeld=pttHeld.current;
   pttHeld.current=false;
   stream.current?.getAudioTracks().forEach(track=>{track.enabled=false;});
   if(ws.current?.readyState===WebSocket.OPEN){
    try{ws.current.send(JSON.stringify({type:"ptt-release"}));}catch{/* The socket may close while the page is backgrounding. */}
   }
   if(wasHeld)setTransmitting(false);
  };
  const onVisibilityChange=()=>{if(document.visibilityState!=="visible")releaseForBackground();};
  window.addEventListener("blur",releaseForBackground);
  window.addEventListener("pagehide",releaseForBackground);
  document.addEventListener("visibilitychange",onVisibilityChange);
  return()=>{
   window.removeEventListener("blur",releaseForBackground);
   window.removeEventListener("pagehide",releaseForBackground);
   document.removeEventListener("visibilitychange",onVisibilityChange);
  };
 },[]);
 useEffect(()=>{try{localStorage.setItem("munyar-radio-volume",String(volume));localStorage.setItem("munyar-radio-muted",muted?"1":"0");localStorage.setItem("munyar-radio-vibration",vibrationEnabled?"1":"0");}catch{/* Private browsing may disable local storage. */}},[volume,muted,vibrationEnabled]);
 useEffect(()=>{if(!settingsOpen)return;const close=(event:KeyboardEvent)=>{if(event.key==="Escape")setSettingsOpen(false);};window.addEventListener("keydown",close);return()=>window.removeEventListener("keydown",close);},[settingsOpen]);
 useEffect(()=>{if(audio.current){audio.current.volume=volume;audio.current.muted=muted;}},[volume,muted]);
 useEffect(()=>{
  if(!room||!("wakeLock" in navigator))return;
  let lock:WakeLockSentinel|null=null,disposed=false;
  const acquire=async()=>{if(disposed||document.visibilityState!=="visible"||lock)return;try{lock=await navigator.wakeLock.request("screen");lock.addEventListener("release",()=>{lock=null;});}catch{/* Screen wake lock is optional on unsupported Android browsers. */}};
  const visible=()=>{if(document.visibilityState==="visible")void acquire();};
  void acquire();document.addEventListener("visibilitychange",visible);
  return()=>{disposed=true;document.removeEventListener("visibilitychange",visible);if(lock)void lock.release().catch(()=>{});};
 },[room?.code]);
 useEffect(()=>{let active=true;const timer=window.setInterval(async()=>{const connection=pc.current;if(!connection||connection.connectionState!=="connected"){if(active)setNetworkStats(null);return;}try{const stats=summarizeConnectionStats(await connection.getStats());if(active)setNetworkStats(stats);}catch{/* Connection stats are diagnostic only; never interrupt audio. */}},3000);return()=>{active=false;window.clearInterval(timer);};},[]);
 useEffect(()=>{const invited=new URLSearchParams(location.search).get("join");if(invited)setCode(invited.toUpperCase());return()=>{intentionalStop.current=true;if(reconnectTimer.current!==null)window.clearTimeout(reconnectTimer.current);if(iceRestartTimer.current!==null)window.clearTimeout(iceRestartTimer.current);ws.current?.close();pc.current?.close();audioSender.current=null;stream.current?.getTracks().forEach(t=>t.stop());};},[]);
 const unlockAudio=()=>{playbackUnlocked.current=true;const element=audio.current;if(!element)return;element.muted=muted;element.volume=volume;void element.play().then(()=>{setAudioEnabled(true);setStatus("صوت الاستقبال مفعّل");}).catch(()=>{setAudioEnabled(false);setStatus("تم طلب تفعيل الصوت — سيبدأ عند وصول صوت الطرف الآخر");});};
 const stop=()=>{intentionalStop.current=true;playbackUnlocked.current=false;remoteAudio.current=null;setAudioEnabled(false);setRelayAvailable(false);setIceState("new");if(reconnectTimer.current!==null)window.clearTimeout(reconnectTimer.current);if(iceRestartTimer.current!==null)window.clearTimeout(iceRestartTimer.current);reconnectAttempts.current=0;pttHeld.current=false;stream.current?.getAudioTracks().forEach(t=>t.enabled=false);if(ws.current?.readyState===WebSocket.OPEN)ws.current.send(JSON.stringify({type:"ptt-release"}));if(room)void fetch("/api/rooms/"+encodeURIComponent(room.code),{method:"DELETE",headers:{"x-room-token":room.token}}).catch(()=>{});ws.current?.close();ws.current=null;pc.current?.close();pc.current=null;audioSender.current=null;pendingIce.current=[];stream.current?.getTracks().forEach(t=>t.stop());stream.current=null;setRoom(null);setPeer(false);setPeerTalking(false);rtcReady.current=false;setRtcConnected(false);setTransmitting(false);setStatus("تم إنهاء الاتصال");};
 const makeOffer=async(iceRestart=false)=>{if(!pc.current||offerBusy.current||ws.current?.readyState!==WebSocket.OPEN)return;offerBusy.current=true;try{const o=await pc.current.createOffer(iceRestart?{iceRestart:true}:undefined);await pc.current.setLocalDescription(o);ws.current?.send(JSON.stringify({type:"signal",data:{description:pc.current.localDescription}}));}finally{offerBusy.current=false;}};
 const connect=async(input:string,create:boolean)=>{let allocated:{code:string;token:string}|null=null;setBusy(true);setError("");try{
  intentionalStop.current=false;reconnectAttempts.current=0;const d=await api(create?"/rooms":"/rooms/join",create?{}:{code:input.trim().toUpperCase()});allocated={code:d.code,token:d.token};const active={code:d.code,participantId:d.participantId,token:d.token};setRoom(active);setStatus("تم حجز القناة — بانتظار الطرف الآخر");
  let iceServers:RTCIceServer[]=[{urls:["stun:stun.l.google.com:19302","stun:stun1.l.google.com:19302","stun:stun2.l.google.com:19302"]}];let relayReady=false;try{const ir=await fetch("/api/ice",{cache:"no-store"});if(ir.ok){const id=await ir.json();if(Array.isArray(id.iceServers)&&id.iceServers.length)iceServers=id.iceServers;relayReady=id.relayAvailable===true;setRelayAvailable(relayReady);}}catch{relayReady=false;setRelayAvailable(false);}
  setIceState("new");remoteAudio.current=null;setAudioEnabled(false);
  const connection=new RTCPeerConnection({iceServers,iceCandidatePoolSize:4});pc.current=connection;audioSender.current=connection.addTransceiver("audio",{direction:"sendrecv"}).sender;
  connection.oniceconnectionstatechange=()=>{setIceState(connection.iceConnectionState);if(connection.iceConnectionState==="connected"||connection.iceConnectionState==="completed"){if(iceRestartTimer.current!==null)window.clearTimeout(iceRestartTimer.current);iceRestartTimer.current=null;}else if(connection.iceConnectionState==="failed"||connection.iceConnectionState==="disconnected"){if(connection.iceConnectionState==="failed"&&!relayReady)setStatus("تعذر عبور الشبكة المباشر — يلزم تفعيل TURN لهذه الشبكة");if(iceRestartTimer.current!==null)window.clearTimeout(iceRestartTimer.current);iceRestartTimer.current=window.setTimeout(()=>{if(pc.current===connection&&ws.current?.readyState===WebSocket.OPEN){void makeOffer(true).catch(()=>setStatus("تعذرت إعادة تهيئة الاتصال الصوتي"));}},2500);}};
  connection.onicecandidateerror=e=>{console.warn("ICE candidate error",e.errorCode,e.errorText);};
  connection.ontrack=e=>{if(!audio.current)return;let incoming=e.streams?.[0];if(!incoming){incoming=remoteAudio.current??new MediaStream();remoteAudio.current=incoming;if(!incoming.getTracks().some(track=>track.id===e.track.id))incoming.addTrack(e.track);}else remoteAudio.current=incoming;audio.current.srcObject=incoming;audio.current.volume=volume;audio.current.muted=muted;const play=()=>{if(!playbackUnlocked.current||audio.current?.srcObject!==incoming)return;void audio.current.play().then(()=>setAudioEnabled(true)).catch(()=>{setAudioEnabled(false);setStatus("اضغط «تفعيل صوت الاستقبال» للسماح بتشغيل الصوت");});};e.track.addEventListener("unmute",play);e.track.addEventListener("ended",()=>{if(remoteAudio.current===incoming)setAudioEnabled(false);},{once:true});if(!e.track.muted)play();};
  connection.onicecandidate=e=>{if(e.candidate&&ws.current?.readyState===WebSocket.OPEN)ws.current.send(JSON.stringify({type:"signal",data:{candidate:e.candidate}}));};
  connection.onconnectionstatechange=()=>{const connected=connection.connectionState==="connected";rtcReady.current=connected;setRtcConnected(connected);if(!connected){pttHeld.current=false;if(ws.current?.readyState===WebSocket.OPEN)ws.current.send(JSON.stringify({type:"ptt-release"}));stream.current?.getAudioTracks().forEach(t=>t.enabled=false);setTransmitting(false);setNetworkStats(null);}setStatus(connected?"اتصال صوتي مباشر":connection.connectionState==="failed"?"تعذر الاتصال — تحقق من الشبكة":"جارٍ إنشاء الاتصال");};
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
   if(m.type==="ptt-interrupted"){pttHeld.current=false;stream.current?.getAudioTracks().forEach(t=>t.enabled=false);setTransmitting(false);setPeerTalking(true);setStatus("تمت مقاطعتك — الطرف الآخر بدأ التحدث");}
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
 }catch(e){intentionalStop.current=true;if(reconnectTimer.current!==null)window.clearTimeout(reconnectTimer.current);if(allocated){void fetch("/api/rooms/"+encodeURIComponent(allocated.code),{method:"DELETE",headers:{"x-room-token":allocated.token}}).catch(()=>{});ws.current?.close();pc.current?.close();audioSender.current=null;stream.current?.getTracks().forEach(t=>t.stop());ws.current=null;pc.current=null;stream.current=null;pendingIce.current=[];setRoom(null);setPeer(false);setRtcConnected(false);setTransmitting(false);}setError(e instanceof Error?e.message:"حدث خطأ غير متوقع");}finally{setBusy(false);}};
 useEffect(()=>{if(inviteHandled.current)return;const invited=new URLSearchParams(location.search).get("join");if(!invited)return;const normalized=invited.trim().toUpperCase();if(!normalized)return;inviteHandled.current=true;setCode(normalized);history.replaceState(null,"",location.pathname+location.hash);void connect(normalized,false);},[]);
 const requestTransmit=async()=>{if(!room||!rtcReady.current||ws.current?.readyState!==WebSocket.OPEN||pttHeld.current)return;vibrate(12);pttHeld.current=true;const activeConnection=pc.current;setStatus(stream.current?"جارٍ حجز حق الإرسال…":"يرجى السماح بالميكروفون لبدء التحدث");try{if(!stream.current){const media=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:false});if(pc.current!==activeConnection||!room){media.getTracks().forEach(t=>t.stop());return;}const track=media.getAudioTracks()[0];if(!track||!audioSender.current)throw new Error("تعذر تهيئة الميكروفون");track.enabled=false;await audioSender.current.replaceTrack(track);stream.current=media;}if(!pttHeld.current||ws.current?.readyState!==WebSocket.OPEN)return;setStatus("جارٍ حجز حق الإرسال…");ws.current.send(JSON.stringify({type:"ptt-request"}));}catch(e){pttHeld.current=false;stream.current?.getTracks().forEach(t=>t.stop());stream.current=null;setError(e instanceof Error&&e.name==="NotAllowedError"?"لم تسمح باستخدام الميكروفون. يمكنك السماح به من إعدادات المتصفح ثم المحاولة مجدداً.":e instanceof Error?e.message:"تعذر تشغيل الميكروفون");setStatus("وضع الاستماع — الميكروفون غير مفعّل");}};
 const releaseTransmit=()=>{vibrate(6);pttHeld.current=false;stream.current?.getAudioTracks().forEach(t=>t.enabled=false);setTransmitting(false);if(ws.current?.readyState===WebSocket.OPEN)ws.current.send(JSON.stringify({type:"ptt-release"}));};
 const copy=async()=>{if(!room)return;const invite=location.origin+"/?join="+encodeURIComponent(room.code);try{await navigator.clipboard.writeText(invite);setStatus("تم نسخ رابط الدعوة");}catch{setStatus("تعذر النسخ — انسخ الرمز يدوياً");}};
 const share=async()=>{if(!room)return;const url=location.origin+"/?join="+encodeURIComponent(room.code);if(navigator.share){try{await navigator.share({title:"دعوة إلى MUNYAR RADIO",text:"انضم إلى موجتي الخاصة في MUNYAR RADIO",url});}catch{}}else await copy();};
 return <main className={"app-shell page-"+page}>
  <header className="topbar"><div className="brand"><span className="brand-mark"><RadioTower size={22}/></span><div><b>MUNYAR <i>RADIO</i></b><small>DIGITAL PUSH-TO-TALK RADIO</small></div></div><div className="topbar-actions"><span className="privacy-pill"><LockKeyhole size={13}/> اتصال خاص ومؤقت</span></div></header>
  <nav className="main-nav" aria-label="التنقل الرئيسي">{[{id:"radio",label:"الراديو",icon:RadioTower},{id:"channels",label:"القنوات",icon:Waves},{id:"about",label:"عن الخدمة",icon:Info},{id:"policy",label:"السياسات",icon:Shield}].map(item=><button key={item.id} className={page===item.id?"active":""} onClick={()=>go(item.id)}><item.icon size={15}/>{item.label}</button>)}</nav>
  {page==="radio"&&<section className="intro"><div className="eyebrow"><span className="live-dot"/> نظام اتصال فوري عبر الإنترنت</div><h1>ابقَ على <em>التردد.</em></h1><p>جهازك اللاسلكي الشخصي. أنشئ قناة، شارك رمزها، وتحدث بلمسة واحدة.</p></section>}
  {page==="channels"&&<section className="page-heading"><span className="eyebrow"><span className="live-dot"/> مركز القنوات</span><h2>أنشئ موجتك أو <em>انضم لقناة</em></h2><p>قنوات مؤقتة وخاصة بين جهازين، دون دليل عام أو حفظ لسجل المحادثات.</p></section>}
  <section className="radio-device">
   <div className="reference-toolbar">
    <button type="button" className="hardware-icon power-icon" aria-label="إنهاء الاتصال" onClick={()=>room?stop():setStatus("الراديو في وضع الاستعداد")}><Power size={24}/></button>
    <div className="mode-switch" aria-label="قناة خاصة لشخصين"><span className="mode-active">PRIVATE</span><span>2 USERS</span></div>
    <div className="hardware-actions">
     <button type="button" className="hardware-icon" aria-label="فتح إعدادات الراديو" aria-expanded={settingsOpen} aria-controls="radio-settings" onClick={()=>setSettingsOpen(true)}><SlidersHorizontal size={23}/></button>
     <button type="button" className="hardware-icon" aria-label="دعوة مستخدم" onClick={()=>room?void share():go("channels") }><UserPlus size={23}/></button>
    </div>
   </div>
   
   
   <div className="radio-welcome"><span className="welcome-kicker">MUNYAR RADIO <i/> PRIVATE CONNECTION</span><h1>تواصل <em>بلمسة واحدة</em></h1><p>قناتك الخاصة جاهزة عندما تحتاجها.</p></div>
   <div className="lcd">
    <div className="lcd-head"><span className="standby-label"><i className={rtcConnected?"lcd-led active": "lcd-led"}/>{transmitting?"TRANSMITTING":rtcConnected?"CONNECTED":"STANDBY"}</span><span className="lcd-channel">MUNYAR RADIO</span></div>
    <strong>CH <em>{room?room.code:"F1"}</em></strong>
    <div className="lcd-foot"><span>PRIVATE • 2 USERS</span><span className={"signal-bars "+(rtcConnected?"signal-active":"")} aria-label={rtcConnected?"الرابط الصوتي متصل":"لا يوجد اتصال صوتي"} title={networkStats?JSON.stringify(networkStats):"بانتظار قياس جودة الاتصال"}><i/><i/><i/><i/></span></div>
   </div>
   
   <div className="speaker-row"><div className="speaker-grill" aria-label="شبكة مكبر الصوت">{Array.from({length:5},(_,i)=><span key={i}/>)}</div><div className="volume-control"><button type="button" onClick={()=>setMuted(v=>!v)} aria-label={muted?"إلغاء كتم صوت الاستقبال":"كتم صوت الاستقبال"}>{muted?<VolumeX size={16}/>:<Volume2 size={16}/>}</button><input id="radio-volume" aria-label="مستوى صوت الاستقبال" type="range" min="0" max="1" step="0.05" value={volume} onChange={e=>setVolume(Number(e.target.value))}/><small>VOL</small><button type="button" onClick={unlockAudio} aria-label="تفعيل صوت الاستقبال">{audioEnabled?"الصوت مفعّل":"تفعيل الصوت"}</button></div></div>
   <div className="device-divider"/>
   <div className="onair-line"><span className={transmitting?"onair-active":""}/><b>{transmitting?"ON AIR — أنت تتحدث":peerTalking?"ON AIR — الطرف الآخر يتحدث":rtcConnected?"القناة متصلة وجاهزة":"وضع الاستعداد"}</b><small><Users size={13}/> {room?(peer?"2 / 2":"1 / 2"):"0 / 2"}</small></div>
   <button aria-label={peerTalking?"اضغط مطولاً لمقاطعة الطرف الآخر والتحدث":"اضغط مطولاً للتحدث"} className={"ptt-button "+(transmitting?"is-transmitting":"")} disabled={!room||!rtcConnected} onPointerDown={e=>{e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);unlockAudio();requestTransmit();}} onPointerUp={releaseTransmit} onPointerCancel={releaseTransmit} onLostPointerCapture={releaseTransmit} onContextMenu={e=>e.preventDefault()}><span className="ptt-ring"><Mic size={27}/></span><b>{transmitting?"TALK":peerTalking?"INTERRUPT":"TALK"}</b><small>{peerTalking?"اضغط مطولاً لمقاطعة المتحدث وأخذ الدور":rtcConnected?(stream.current?"اضغط مطولاً للتحدث":"أول ضغطة تطلب إذن الميكروفون"):"أنشئ قناة أو انضم إلى قناة"}</small></button>
   <div className="device-message"><span className={rtcConnected?"message-ok":""}/>{status}</div>
   {room&&<div className="room-actions"><button onClick={()=>void share()}><Share2 size={16}/> مشاركة الدعوة</button><button onClick={()=>void copy()}><Copy size={16}/> نسخ الرابط</button><button className="disconnect" onClick={stop}><Power size={16}/> إنهاء</button></div>}
  </section>
  {page==="radio"&&!room?<section className="connect-grid"><button className="create-card" disabled={busy} onClick={()=>void connect("",true)}><span className="action-icon"><RadioTower size={21}/></span><b>إنشاء قناة جديدة</b><small>أنشئ تردداً خاصاً بك وادعُ شخصاً واحداً.</small><strong>{busy?"جارٍ تجهيز الجهاز…":"إنشاء قناة  ↗"}</strong></button><div className="join-card"><span className="action-icon"><Waves size={21}/></span><b>الانضمام إلى قناة</b><small>أدخل رمز الدعوة الذي وصلك.</small><div className="join-input"><input value={code} onChange={e=>setCode(e.target.value.toUpperCase())} placeholder="MR-XXXXXXXXX" inputMode="text" autoCapitalize="characters" spellCheck={false} maxLength={12}/><button disabled={busy||code.trim().length<5} onClick={()=>void connect(code,false)}>اتصال</button></div></div></section>:page==="radio"&&room?<section className="private-note"><ShieldCheck size={21}/><div><b>اتصال خاص بين جهازين</b><small>القناة محجوزة لك ولشخص واحد فقط.</small></div></section>:null}
  {page==="channels"&&<section className="connect-grid channel-connect"><button className="create-card" disabled={busy||!!room} onClick={()=>void connect("",true)}><span className="action-icon"><RadioTower size={21}/></span><b>إنشاء قناة مؤقتة</b><small>احصل على رمز خاص وشاركه مع الشخص الذي تريد التواصل معه.</small><strong>{busy?"جارٍ الإنشاء…":"إنشاء قناة ↗"}</strong></button><div className="join-card"><span className="action-icon"><Waves size={21}/></span><b>الانضمام إلى قناة</b><small>أدخل رمز القناة التي تمت دعوتك إليها.</small><div className="join-input"><input value={code} onChange={e=>setCode(e.target.value.toUpperCase())} placeholder="MR-XXXXXXXXX" maxLength={12}/><button disabled={busy||code.trim().length<5||!!room} onClick={()=>void connect(code,false)}>اتصال</button></div></div></section>}
  {page==="about"&&<section className="content-page"><div className="page-icon"><Headphones size={24}/></div><h2>اتصال مباشر. <em>ببساطة.</em></h2><p>MUNYAR RADIO خدمة اتصال لاسلكي عبر الإنترنت تمنح شخصين قناة مؤقتة للتحدث بنظام اضغط للتحدث (Push-to-Talk)، دون الحاجة إلى مكالمة هاتفية تقليدية.</p><div className="info-grid"><article><RadioTower/><b>قنوات مؤقتة</b><small>تنشأ عند الحاجة وتنتهي بعد إغلاقها أو انتهاء صلاحيتها.</small></article><article><Mic/><b>اضغط للتحدث</b><small>متحدث واحد في كل مرة، والميكروفون مغلق خارج الإرسال.</small></article><article><LockKeyhole/><b>خصوصية الاتصال</b><small>لا يسجل التطبيق الصوت ولا يحتفظ بأرشيف للمحادثات.</small></article><article><Activity/><b>حالة الاتصال</b><small>مؤشرات لحظية لجودة الشبكة والاتصال الصوتي.</small></article></div><h3>كيف تستخدم الخدمة؟</h3><ol><li>أنشئ قناة جديدة من صفحة القنوات.</li><li>شارك رمز الدعوة مع شخص واحد تثق به.</li><li>انتظر اتصال الطرف الآخر ثم اضغط مطولاً للتحدث.</li><li>اترك زر الإرسال للاستماع، وأنهِ القناة عند الانتهاء.</li></ol></section>}
  {page==="policy"&&<section className="content-page"><div className="page-icon"><Shield size={24}/></div><h2>الخصوصية <em>والاستخدام</em></h2><p>هدفنا توفير اتصال بسيط وآمن مع احترام خصوصية جميع المشاركين.</p><h3>سياسة الخصوصية</h3><ul><li>لا يسجل MUNYAR RADIO المحادثات الصوتية ولا ينشئ أرشيفاً لها.</li><li>يطلب المتصفح إذن الميكروفون، ولا يُفعّل الإرسال إلا أثناء الضغط على زر التحدث وبعد منح القناة حق الإرسال.</li><li>قد تعالج الخوادم بيانات تقنية لازمة لتشغيل الخدمة وحمايتها، مثل عنوان IP وسجلات الاتصال لفترة تشغيلية محدودة وفق إعدادات الاستضافة.</li><li>لا تعرض لوحة الإدارة محتوى المحادثات ولا تتيح تنصتاً خفياً أو تسجيلات سرية.</li><li>قد تمر حزم صوت مشفرة عبر خادم ترحيل عند تعذر الاتصال المباشر؛ ولا يعني ذلك تسجيل الصوت.</li></ul><h3>شروط الاستخدام</h3><ul><li>يُمنع استخدام الخدمة للتهديد أو المضايقة أو الاحتيال أو أي نشاط مخالف للقانون.</li><li>لا تشارك رمز القناة مع أشخاص غير مقصودين.</li><li>احصل على موافقة الطرف الآخر قبل أي تسجيل خارجي أو مشاركة لمحتوى المحادثة.</li><li>يجوز إيقاف الوصول عند إساءة الاستخدام أو تهديد سلامة الخدمة.</li></ul><h3>حدود الخدمة</h3><p>الخدمة الحالية مخصصة لاتصال شخصين فقط. توفر الاتصال يعتمد على جودة الإنترنت وإعدادات الشبكة والجهاز، ولا نضمن اتصالاً متاحاً دون انقطاع.</p><p className="policy-note">هذه صياغة تشغيلية أولية، ويجب مراجعتها قانونياً وتحديثها ببيانات الجهة المالكة ووسائل التواصل قبل الإطلاق العام.</p></section>}
  {settingsOpen&&<div className="settings-backdrop" onClick={()=>setSettingsOpen(false)}>
   <section id="radio-settings" className="radio-settings" role="dialog" aria-modal="true" aria-labelledby="radio-settings-title" onClick={e=>e.stopPropagation()}>
    <div className="settings-heading"><div><span className="settings-kicker">DEVICE CONTROL</span><h2 id="radio-settings-title">إعدادات الراديو</h2></div><button type="button" className="settings-close" aria-label="إغلاق الإعدادات" onClick={()=>setSettingsOpen(false)}>×</button></div>
    <div className="settings-group"><label htmlFor="settings-volume">مستوى صوت الاستقبال <b>{Math.round(volume*100)}%</b></label><input id="settings-volume" type="range" min="0" max="1" step="0.05" value={volume} onChange={e=>setVolume(Number(e.target.value))}/><button type="button" className="settings-toggle" onClick={()=>setMuted(v=>!v)}><span>{muted?"إلغاء كتم الاستقبال":"كتم صوت الاستقبال"}</span><b>{muted?"مكتوم":"مفتوح"}</b></button></div>
    <div className="settings-group"><button type="button" className="settings-toggle" onClick={()=>setVibrationEnabled(v=>!v)}><span>الاهتزاز اللمسي</span><b>{vibrationEnabled?"مفعّل":"متوقف"}</b></button><p>يعمل حسب دعم الهاتف وإعدادات المتصفح.</p></div>
    <div className="settings-group diagnostics"><div className="diagnostics-title"><Activity size={17}/> تشخيص الاتصال</div><div className="diagnostics-row"><span>حالة الصوت</span><b>{rtcConnected?"متصل":room?"بانتظار الطرف الآخر":"غير متصل"}</b></div><div className="diagnostics-row"><span>ICE</span><b>{iceState}</b></div><div className="diagnostics-row"><span>ترحيل TURN</span><b>{relayAvailable?"متاح":"غير مهيأ — STUN فقط"}</b></div><div className="diagnostics-row"><span>تشغيل الاستقبال</span><b>{audioEnabled?"مفعّل":"بانتظار التفعيل"}</b></div><div className="diagnostics-row"><span>زمن الاستجابة</span><b>{networkStats?.latencyMs!=null?networkStats.latencyMs+" ms":"—"}</b></div><div className="diagnostics-row"><span>فقدان الحزم</span><b>{networkStats?.packetLossPercent!=null?networkStats.packetLossPercent+"%":"—"}</b></div><div className="diagnostics-row"><span>جودة الاتصال</span><b>{networkStats?.quality==="excellent"?"ممتازة":networkStats?.quality==="good"?"جيدة":networkStats?.quality==="poor"?"ضعيفة":"غير متاحة"}</b></div></div>
    <p className="settings-privacy"><LockKeyhole size={14}/> تفضيلاتك محفوظة على هذا الجهاز فقط. لا تُرسل إلى الخادم.</p>
   </section>
  </div>}
  {error&&page==="radio"&&<div className="error-banner" role="alert">{error}<button onClick={()=>setError("")}>إغلاق</button></div>}
  {page==="radio"&&<div className="feature-strip"><span><LockKeyhole size={14}/> خصوصية القناة</span><span><MicOff size={14}/> دون تسجيل صوت</span><span><Volume2 size={14}/> صوت مباشر</span></div>}
  <footer>© 2026 MUNYAR RADIO <i>•</i> DIGITAL PUSH-TO-TALK RADIO <span className="footer-links"><button onClick={()=>go("policy")}>الخصوصية والشروط</button><button onClick={()=>go("about")}>عن الخدمة</button></span></footer><audio ref={audio} autoPlay playsInline preload="none"/>
 </main>;
}