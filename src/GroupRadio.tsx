import { useCallback, useEffect, useRef, useState } from "react";
import { Activity, LockKeyhole, Mic, MicOff, Plus, RadioTower, RefreshCw, Users, Volume2, Waves, X } from "lucide-react";
import { Room, RoomEvent, Track } from "livekit-client";
import "./group-radio.css";

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\\/$/, "") ?? "";
const apiUrl = (path: string) => API_BASE_URL + path;

type Channel = { id:string; name:string; participants:number; maxParticipants:number; busy:boolean; expiresAt:string };
type Membership = { id:string; name:string; visibility:"public"|"private"; memberId:string; memberToken:string; maxParticipants:number; expiresAt:string; inviteCode?:string|null };
const request = async <T,>(path:string, options:RequestInit = {}, credentials?:{memberId:string;memberToken:string}):Promise<T> => {
  const headers = new Headers(options.headers);
  headers.set("Content-Type","application/json");
  if(credentials){headers.set("x-member-id",credentials.memberId);headers.set("x-member-token",credentials.memberToken);}
  const response = await fetch(apiUrl("/api"+path),{...options,headers});
  if(response.status===204)return undefined as T;
  const data = await response.json();
  if(!response.ok)throw new Error(data.error||"تعذر إتمام العملية");
  return data as T;
};

export default function GroupRadio(){
  const [channels,setChannels]=useState<Channel[]>([]);
  const [membership,setMembership]=useState<Membership|null>(null);
  const [busy,setBusy]=useState(false);
  const [transmitting,setTransmitting]=useState(false);
  const [speakerBusy,setSpeakerBusy]=useState(false);
  const [participantCount,setParticipantCount]=useState(0);
  const [status,setStatus]=useState("اختر موجة للانضمام أو أنشئ موجتك");
  const [error,setError]=useState("");
  const [name,setName]=useState("موجة جديدة");
  const [visibility,setVisibility]=useState<"public"|"private">("public");
  const [invite,setInvite]=useState("");
  const [showCreate,setShowCreate]=useState(false);
  const [privateCode,setPrivateCode]=useState("");
  const roomRef=useRef<Room|null>(null);
  const membershipRef=useRef<Membership|null>(null);
  const audioRef=useRef<HTMLDivElement>(null);
  const held=useRef(false);
  const renewTimer=useRef<number|null>(null);
  const heartbeatTimer=useRef<number|null>(null);

  const refresh=useCallback(async()=>{
    try{const data=await request<{channels:Channel[]}>("/channels");setChannels(data.channels);}
    catch(e){setError(e instanceof Error?e.message:"تعذر تحميل الموجات");}
  },[]);

  const release=useCallback(async()=>{
    const current=membershipRef.current;
    held.current=false;
    setTransmitting(false);
    if(renewTimer.current!==null){window.clearInterval(renewTimer.current);renewTimer.current=null;}
    await roomRef.current?.localParticipant.setMicrophoneEnabled(false).catch(()=>{});
    if(current)await request("/channels/"+encodeURIComponent(current.id)+"/ptt/release",{method:"POST"},current).catch(()=>{});
  },[]);

  const leave=useCallback(async()=>{
    const current=membershipRef.current;
    await release();
    if(heartbeatTimer.current!==null){window.clearInterval(heartbeatTimer.current);heartbeatTimer.current=null;}
    await roomRef.current?.disconnect();
    roomRef.current=null;
    if(current)await request("/channels/"+encodeURIComponent(current.id)+"/membership",{method:"DELETE"},current).catch(()=>{});
    membershipRef.current=null;setMembership(null);setSpeakerBusy(false);setStatus("اختر موجة للانضمام أو أنشئ موجتك");
    await refresh();
  },[refresh,release]);

  const connectMembership=useCallback(async(current:Membership)=>{
    setBusy(true);setError("");setStatus("جارٍ الاتصال بالموجة…");
    try{
      const data=await request<{url:string;token:string}>("/channels/"+encodeURIComponent(current.id)+"/livekit-token",{method:"POST"},current);
      const room=new Room({adaptiveStream:true,dynacast:true});
      room.on(RoomEvent.TrackSubscribed,(track)=>{if(track.kind===Track.Kind.Audio&&audioRef.current){const element=track.attach();element.autoplay=true;element.setAttribute("playsinline","");audioRef.current.appendChild(element);}});
      room.on(RoomEvent.TrackUnsubscribed,(track)=>{track.detach().forEach(element=>element.remove());});
      room.on(RoomEvent.Disconnected,()=>{held.current=false;setTransmitting(false);setStatus("انقطع الاتصال الصوتي");});
      await room.connect(data.url,data.token);
      await room.localParticipant.setMicrophoneEnabled(false);
      roomRef.current=room;membershipRef.current=current;setMembership(current);
      setStatus("متصل — الاستماع مفتوح والإرسال مغلق");
      heartbeatTimer.current=window.setInterval(()=>{void request("/channels/"+encodeURIComponent(current.id)+"/heartbeat",{method:"POST"},current).catch(()=>{setStatus("تعذر تجديد الاتصال بالموجة");});},30000);
      await refresh();
    }catch(e){await roomRef.current?.disconnect().catch(()=>{});roomRef.current=null;throw e;}
    finally{setBusy(false);}
  },[refresh]);

  const create=async()=>{
    setBusy(true);setError("");
    try{
      const data=await request<Membership>("/channels",{method:"POST",body:JSON.stringify({name,visibility})});
      if(data.inviteCode)setPrivateCode(data.inviteCode);
      setShowCreate(false);
      await connectMembership(data);
    }catch(e){setError(e instanceof Error?e.message:"تعذر إنشاء الموجة");setBusy(false);}
  };

  const join=async(channelId?:string,inviteCode?:string)=>{
    setBusy(true);setError("");
    try{
      const data=await request<Membership>("/channels/join",{method:"POST",body:JSON.stringify(channelId?{channelId}:{inviteCode})});
      await connectMembership(data);
    }catch(e){setError(e instanceof Error?e.message:"تعذر الانضمام");setBusy(false);}
  };

  const press=async()=>{
    const current=membershipRef.current;
    if(!current||held.current||!roomRef.current)return;
    held.current=true;setStatus("جارٍ حجز حق الإرسال…");
    try{
      await request("/channels/"+encodeURIComponent(current.id)+"/ptt/acquire",{method:"POST"},current);
      if(!held.current){await request("/channels/"+encodeURIComponent(current.id)+"/ptt/release",{method:"POST"},current).catch(()=>{});return;}
      await roomRef.current.localParticipant.setMicrophoneEnabled(true);
      if(!held.current){await roomRef.current.localParticipant.setMicrophoneEnabled(false).catch(()=>{});await request("/channels/"+encodeURIComponent(current.id)+"/ptt/release",{method:"POST"},current).catch(()=>{});return;}
      setTransmitting(true);setSpeakerBusy(false);setStatus("أنت على الهواء — اضغط مطولاً للتحدث");
      renewTimer.current=window.setInterval(()=>{void request("/channels/"+encodeURIComponent(current.id)+"/ptt/renew",{method:"POST"},current).catch(async()=>{await release();setStatus("انتهت مهلة الإرسال");});},20000);
    }catch(e){await release();setTransmitting(false);setSpeakerBusy(true);setStatus(e instanceof Error?e.message:"الموجة مشغولة حالياً");}
  };

  useEffect(()=>{void refresh();const timer=window.setInterval(()=>{void refresh();},8000);return()=>window.clearInterval(timer);},[refresh]);
  useEffect(()=>{
    if(!membership)return;
    const poll=async()=>{try{const state=await request<{participants:number;busy:boolean;isYouTalking:boolean}>("/channels/"+encodeURIComponent(membership.id)+"/status",{},membership);setParticipantCount(state.participants);setSpeakerBusy(state.busy&&!state.isYouTalking);}catch{/* A transient poll failure must not interrupt the active audio session. */}};
    void poll();const timer=window.setInterval(()=>{void poll();},2500);return()=>window.clearInterval(timer);
  },[membership]);
  useEffect(()=>()=>{if(heartbeatTimer.current!==null)window.clearInterval(heartbeatTimer.current);if(renewTimer.current!==null)window.clearInterval(renewTimer.current);void roomRef.current?.localParticipant.setMicrophoneEnabled(false).catch(()=>{});void roomRef.current?.disconnect();},[]);
  useEffect(()=>{const onHide=()=>{if(document.visibilityState!=="visible"&&held.current)void release();};document.addEventListener("visibilitychange",onHide);window.addEventListener("blur",onHide);return()=>{document.removeEventListener("visibilitychange",onHide);window.removeEventListener("blur",onHide);};},[release]);

  return <div className="group-radio">
    <header className="group-header"><div className="group-brand"><span><RadioTower size={22}/></span><div><b>MUNYAR <i>RADIO</i></b><small>GROUP FREQUENCIES</small></div></div><button className="group-refresh" onClick={()=>void refresh()} aria-label="تحديث الموجات"><RefreshCw size={17}/></button></header>
    {!membership?<><section className="group-hero"><span><span className="group-live-dot"/> شبكة الموجات الرقمية</span><h1>اختر موجتك،<em> وابقَ على الاتصال.</em></h1><p>استمع إلى المشاركين واضغط مطولاً للتحدث. متحدث واحد فقط في كل موجة.</p></section>
      <section className="group-actions"><button onClick={()=>setShowCreate(true)} disabled={busy}><Plus size={18}/> إنشاء موجة</button><div className="group-private-join"><input value={invite} onChange={e=>setInvite(e.target.value.toUpperCase())} placeholder="رمز الموجة الخاصة" maxLength={24}/><button disabled={busy||invite.trim().length<6} onClick={()=>void join(undefined,invite.trim())}>انضمام</button></div></section>
      <section className="group-directory"><div className="group-section-title"><div><b>الموجات العامة</b><small>موجات متاحة للانضمام</small></div><span>{channels.length} موجة</span></div>
      {channels.length===0?<div className="group-empty"><Waves size={25}/><b>لا توجد موجات عامة حالياً</b><small>أنشئ موجة جديدة وابدأ البث مع أصدقائك.</small></div>:channels.map(channel=><article className="group-channel" key={channel.id}><div className="group-channel-icon"><RadioTower size={20}/></div><div className="group-channel-info"><b>{channel.name}</b><small>{channel.participants}/{channel.maxParticipants} مشاركاً • {channel.busy?"على الهواء":"متاحة للتحدث"}</small></div><button disabled={busy||channel.participants>=channel.maxParticipants} onClick={()=>void join(channel.id)}>{channel.participants>=channel.maxParticipants?"مكتملة":"دخول"}</button></article>)}
      </section></>:<section className="group-active">
      <div className="group-active-top"><span className="group-state-dot"/> متصل بالموجة</div>
      <div className="group-frequency"><small>{membership.visibility==="private"?"PRIVATE CHANNEL":"PUBLIC CHANNEL"}</small><strong>{membership.name}</strong><span><Users size={15}/> {participantCount}/{membership.maxParticipants} مشاركاً</span></div>
      <div className="group-speaker-state"><Activity size={17}/>{transmitting?"أنت تتحدث الآن":speakerBusy?"الموجة مشغولة — حاول لاحقاً":"أنت في وضع الاستماع"}</div>
      <button className={"group-ptt "+(transmitting?"active":"")} disabled={busy} onPointerDown={e=>{e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);void press();}} onPointerUp={()=>void release()} onPointerCancel={()=>void release()} onLostPointerCapture={()=>{if(held.current)void release();}} onContextMenu={e=>e.preventDefault()}><Mic size={30}/><b>{transmitting?"تتحدث الآن":"اضغط مطولاً للتحدث"}</b><small>حرر الزر للعودة إلى الاستماع</small></button>
      <div className="group-status">{status}</div>
      {membership.inviteCode&&<div className="group-invite-result"><LockKeyhole size={17}/><span>رمز الموجة الخاصة: <b>{membership.inviteCode}</b></span><button onClick={()=>void navigator.clipboard.writeText(membership.inviteCode!)}>نسخ</button></div>}
      <button className="group-leave" onClick={()=>void leave()}><X size={16}/> مغادرة الموجة</button>
      </section>}
    {showCreate&&<div className="group-modal-backdrop" onClick={()=>setShowCreate(false)}><section className="group-modal" onClick={e=>e.stopPropagation()}><div className="group-modal-title"><b>إنشاء موجة جديدة</b><button onClick={()=>setShowCreate(false)}><X size={18}/></button></div><label>اسم الموجة</label><input value={name} onChange={e=>setName(e.target.value)} maxLength={48}/><label>نوع الموجة</label><div className="group-visibility"><button className={visibility==="public"?"selected":""} onClick={()=>setVisibility("public")}><Waves size={16}/> عامة</button><button className={visibility==="private"?"selected":""} onClick={()=>setVisibility("private")}><LockKeyhole size={16}/> خاصة</button></div><button className="group-create-submit" disabled={busy||name.trim().length<2} onClick={()=>void create()}>{busy?"جارٍ الإنشاء…":"إنشاء والاتصال"}</button></section></div>}
    {privateCode&&membership&&<div className="group-private-code">رمز دعوتك الخاصة: <b>{privateCode}</b><button onClick={()=>setPrivateCode("")}>إخفاء</button></div>}
    {error&&<div className="group-error" role="alert">{error}<button onClick={()=>setError("")}>إغلاق</button></div>}
    <div className="group-audio-host" ref={audioRef} aria-hidden="true"/>
    <footer className="group-footer"><span><MicOff size={13}/> الميكروفون مغلق افتراضياً</span><span><Volume2 size={13}/> صوت مباشر عبر LiveKit</span></footer>
  </div>;
}
