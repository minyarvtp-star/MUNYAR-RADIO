import { useEffect, useRef, useState } from "react";
import type { Room as LiveKitRoom } from "livekit-client";
import { ArrowLeft, RadioTower, Users, LockKeyhole, Globe2, Mic, Share2, Copy, LogOut, Power, Hand, Signal, RefreshCw } from "lucide-react";
import "./group-radio.css";

type Guest = { sessionId: string; token: string; displayName: string };
type ActiveRoom = { id: string; code: string; name: string; visibility: "public" | "private"; maxParticipants: number; inviteCode?: string; livekitUrl: string; livekitToken: string };
type RoomState = { code: string; name: string; visibility: string; max_participants: number; current_speaker_session_id: string | null; talk_lease_id: string | null; talk_expires_at: string | null; participants: number; members: Array<{id:string;displayName:string;role:string}>; role: string };

async function api(path: string, method = "GET", body?: unknown, guestToken?: string) {
  const headers: Record<string,string> = { "Content-Type": "application/json" };
  if (guestToken) headers["x-guest-token"] = guestToken;
  const response = await fetch("/api" + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), cache: "no-store" });
  const raw = await response.text();
  let data: any = {};
  try { data = raw ? JSON.parse(raw) : {}; } catch { throw new Error("استجابة غير صالحة من الخادم."); }
  if (!response.ok) throw new Error(data.error || "تعذر إتمام العملية.");
  return data;
}

export default function GroupRadio({ onBack }: { onBack: () => void }) {
  const [guest, setGuest] = useState<Guest | null>(null);
  const [guestLoading, setGuestLoading] = useState(true);
  const [activeRoom, setActiveRoom] = useState<ActiveRoom | null>(null);
  const [roomState, setRoomState] = useState<RoomState | null>(null);
  const [publicRooms, setPublicRooms] = useState<any[]>([]);
  const [roomName, setRoomName] = useState("");
  const [visibility, setVisibility] = useState<"public"|"private">("public");
  const [joinCode, setJoinCode] = useState("");
  const [joinInvite, setJoinInvite] = useState("");
  const [queued, setQueued] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("جاهز للغرف الجماعية");
  const [activeSpeakers, setActiveSpeakers] = useState<string[]>([]);
  const liveRoom = useRef<LiveKitRoom | null>(null);
  const audioHost = useRef<HTMLDivElement>(null);
  const held = useRef(false);
  const queuedRef = useRef(false);
  const speakingRef = useRef(false);
  const lease = useRef<string | null>(null);
  const releasing = useRef(false);
  const requestInFlight = useRef<Promise<void> | null>(null);
  const guestRef = useRef<Guest | null>(null);
  const activeRef = useRef<ActiveRoom | null>(null);

  useEffect(() => { guestRef.current = guest; }, [guest]);
  useEffect(() => { activeRef.current = activeRoom; }, [activeRoom]);
  useEffect(() => { queuedRef.current = queued; }, [queued]);
  useEffect(() => { speakingRef.current = speaking; }, [speaking]);

  useEffect(() => {
    let alive = true;
    const saved = sessionStorage.getItem("munyar-radio-guest");
    if (saved) {
      try {
        const parsed = JSON.parse(saved) as Guest;
        if (parsed.sessionId && parsed.token) {
          setGuest(parsed);
          setGuestLoading(false);
          return () => { alive = false; };
        }
      } catch { sessionStorage.removeItem("munyar-radio-guest"); }
    }
    api("/guest/session", "POST", {}).then(data => {
      if (!alive) return;
      const next = { sessionId: data.sessionId, token: data.token, displayName: data.displayName };
      sessionStorage.setItem("munyar-radio-guest", JSON.stringify(next));
      setGuest(next);
      setGuestLoading(false);
    }).catch(e => { if (alive) { setError(e.message); setGuestLoading(false); } });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const code = params.get("group");
    const invite = params.get("invite");
    if (code) { setJoinCode(code.toUpperCase()); if (invite) setJoinInvite(invite); }
  }, []);

  async function loadPublicRooms() {
    try {
      const data = await api("/group-rooms/public");
      setPublicRooms(data.rooms || []);
    } catch (e) { setError(e instanceof Error ? e.message : "تعذر تحميل الغرف."); }
  }

  useEffect(() => { void loadPublicRooms(); const timer = window.setInterval(() => { void loadPublicRooms(); }, 12000); return () => window.clearInterval(timer); }, []);

  async function connectLiveKit(url: string, accessToken: string) {
    const { Room, RoomEvent, Track } = await import("livekit-client");
    const instance = new Room({ adaptiveStream: true, dynacast: false });
    instance.on(RoomEvent.TrackSubscribed, track => {
      if (track.kind !== Track.Kind.Audio) return;
      const element = track.attach();
      element.autoplay = true;
      element.setAttribute("playsinline", "true");
      audioHost.current?.appendChild(element);
    });
    instance.on(RoomEvent.TrackUnsubscribed, track => {
      track.detach().forEach(element => element.remove());
    });
    instance.on(RoomEvent.ActiveSpeakersChanged, participants => {
      setActiveSpeakers(participants.map(participant => participant.identity));
    });
    instance.on(RoomEvent.Reconnecting, () => {
      setStatus("انقطع المسار مؤقتاً — جارٍ إعادة الاتصال");
    });
    instance.on(RoomEvent.Reconnected, () => {
      setStatus("عاد اتصال الراديو");
    });
    instance.on(RoomEvent.Disconnected, () => {
      setStatus("انقطع اتصال الصوت");
      setSpeaking(false);
      lease.current = null;
    });
    await instance.connect(url, accessToken);
    await instance.localParticipant.setMicrophoneEnabled(false);
    liveRoom.current = instance;
    setStatus("تم الاتصال بالغرفة الصوتية");
  }

  async function createRoom() {
    if (!guest || roomName.trim().length < 2) return;
    setBusy(true); setError("");
    try {
      const data = await api("/group-rooms", "POST", { name: roomName.trim(), visibility, maxParticipants: 50 }, guest.token);
      const next: ActiveRoom = { id:data.room.id, code:data.room.code, name:data.room.name, visibility:data.room.visibility, maxParticipants:data.room.maxParticipants, inviteCode:data.inviteCode || undefined, livekitUrl:data.livekit.url, livekitToken:data.livekit.token };
      setActiveRoom(next);
      await connectLiveKit(next.livekitUrl, next.livekitToken);
      setRoomName("");
      setStatus("أنت مالك الغرفة — الراديو جاهز");
      await loadState(next, guest);
    } catch (e) { await liveRoom.current?.disconnect(); liveRoom.current=null; setError(e instanceof Error ? e.message : "تعذر إنشاء الغرفة."); setActiveRoom(null); }
    finally { setBusy(false); }
  }

  async function loadState(room = activeRef.current, person = guestRef.current) {
    if (!room || !person) return null;
    const data = await api("/group-rooms/" + encodeURIComponent(room.code) + "/state", "GET", undefined, person.token);
    setRoomState(data.room);
    return data.room as RoomState;
  }

  async function joinRoom(code = joinCode, invite = joinInvite) {
    if (!guest || !code.trim()) return;
    setBusy(true); setError("");
    try {
      const data = await api("/group-rooms/" + encodeURIComponent(code.trim().toUpperCase()) + "/join", "POST", { inviteCode: invite }, guest.token);
      const next: ActiveRoom = { id:data.room.id, code:data.room.code, name:data.room.name, visibility:data.room.visibility, maxParticipants:data.room.maxParticipants, livekitUrl:data.livekit.url, livekitToken:data.livekit.token };
      setActiveRoom(next);
      await connectLiveKit(next.livekitUrl, next.livekitToken);
      setJoinCode("");
      setStatus("انضممت إلى الغرفة");
      await loadState(next, guest);
      const url = new URL(location.href); url.searchParams.delete("group"); url.searchParams.delete("invite"); history.replaceState({}, "", url);
    } catch (e) { await liveRoom.current?.disconnect(); liveRoom.current=null; setActiveRoom(null); setError(e instanceof Error ? e.message : "تعذر الانضمام."); }
    finally { setBusy(false); }
  }

  useEffect(() => {
    if (!activeRoom || !guest) return;
    let alive = true;
    const poll = async () => {
      try {
        const state = await loadState(activeRoom, guest);
        if (!alive || !state) return;
        const isMine = state.current_speaker_session_id === guest.sessionId;
        if (isMine && state.talk_lease_id) {
          lease.current = state.talk_lease_id;
          if (held.current && !speakingRef.current) {
            await liveRoom.current?.localParticipant.setMicrophoneEnabled(true);
            if (alive) { setSpeaking(true); setQueued(false); setStatus("أنت على الهواء — اترك زر الإرسال عند الانتهاء"); }
          } else if (!held.current && !speakingRef.current) {
            await api("/group-rooms/" + activeRoom.code + "/talk/release", "POST", { leaseId:state.talk_lease_id }, guest.token).catch(() => {});
            lease.current = null;
          }
        } else if (speakingRef.current) {
          await liveRoom.current?.localParticipant.setMicrophoneEnabled(false).catch(() => {});
          lease.current = null;
          setSpeaking(false);
          setStatus("انتهى دور الإرسال");
        }
      } catch (e) {
        if (alive) setStatus(e instanceof Error ? e.message : "تعذر تحديث حالة الغرفة");
      }
    };
    void poll();
    const timer = window.setInterval(() => { void poll(); }, 1500);
    return () => { alive = false; window.clearInterval(timer); };
  }, [activeRoom, guest]);

  async function pressTalk() {
    if (!activeRoom || !guest || busy || held.current) return;
    held.current = true;
    setError("");
    const pending = (async () => {
      try {
        const data = await api("/group-rooms/" + activeRoom.code + "/talk/request", "POST", {}, guest.token);
        if (data.granted) {
          lease.current = data.leaseId;
          if (held.current) {
            await liveRoom.current?.localParticipant.setMicrophoneEnabled(true);
            setSpeaking(true); setQueued(false); setStatus("أنت على الهواء");
          } else {
            await api("/group-rooms/" + activeRoom.code + "/talk/release", "POST", { leaseId:data.leaseId }, guest.token);
          }
        } else {
          setQueued(true);
          setStatus("طلبك في قائمة انتظار التحدث");
        }
      } catch (e) { held.current = false; setError(e instanceof Error ? e.message : "تعذر طلب التحدث."); }
    })();
    requestInFlight.current = pending;
    try { await pending; } finally { if (requestInFlight.current === pending) requestInFlight.current = null; }
  }

  async function releaseTalk() {
    if (releasing.current) return;
    releasing.current = true;
    held.current = false;
    if (requestInFlight.current) await requestInFlight.current.catch(() => {});
    const room = activeRef.current;
    const person = guestRef.current;
    if (!room || !person) { releasing.current = false; return; }
    try {
      const state = await loadState(room, person);
      if (state?.current_speaker_session_id === person.sessionId && state.talk_lease_id) {
        await liveRoom.current?.localParticipant.setMicrophoneEnabled(false);
        await api("/group-rooms/" + room.code + "/talk/release", "POST", { leaseId:state.talk_lease_id }, person.token);
      } else {
        await api("/group-rooms/" + room.code + "/talk/cancel", "POST", {}, person.token);
      }
    } catch { /* connection may have dropped while the finger was released */ }
    lease.current = null;
    setSpeaking(false); setQueued(false);
    releasing.current = false;
  }

  async function leaveRoom() {
    const room = activeRoom, person = guest;
    if (!room || !person) return;
    setBusy(true);
    try {
      if (roomState?.role === "owner") await api("/group-rooms/" + room.code + "/close", "POST", {}, person.token);
      else await api("/group-rooms/" + room.code + "/leave", "POST", {}, person.token);
    } catch (e) { setError(e instanceof Error ? e.message : "تعذر إنهاء الاتصال."); }
    finally {
      await liveRoom.current?.disconnect();
      liveRoom.current = null;
      setActiveRoom(null); setRoomState(null); setSpeaking(false); setQueued(false); lease.current = null;
      setBusy(false); setStatus("غادرت الغرفة");
      void loadPublicRooms();
    }
  }

  async function shareInvite() {
    if (!activeRoom) return;
    const invite = activeRoom.inviteCode ? "&invite=" + encodeURIComponent(activeRoom.inviteCode) : "";
    const url = location.origin + "/?group=" + encodeURIComponent(activeRoom.code) + invite;
    try {
      if (navigator.share) await navigator.share({ title:"دعوة MUNYAR RADIO", text:"انضم إلى غرفة الراديو", url });
      else { await navigator.clipboard.writeText(url); setStatus("تم نسخ رابط الدعوة"); }
    } catch { try { await navigator.clipboard.writeText(url); setStatus("تم نسخ رابط الدعوة"); } catch { setError("تعذر مشاركة الرابط."); } }
  }

  async function copyCode() {
    if (!activeRoom) return;
    try { await navigator.clipboard.writeText(activeRoom.code); setStatus("تم نسخ رمز الغرفة"); }
    catch { setStatus("رمز الغرفة: " + activeRoom.code); }
  }

  useEffect(() => () => {
    held.current = false;
    void liveRoom.current?.localParticipant.setMicrophoneEnabled(false).catch(() => {});
    void liveRoom.current?.disconnect();
    liveRoom.current = null;
  }, []);

  if (guestLoading) return <main className="group-shell"><div className="group-loading">جارٍ تجهيز جلسة الضيف…</div></main>;

  return <main className="group-shell" dir="rtl">
    <header className="group-header">
      <button className="group-back" onClick={onBack}><ArrowLeft size={18}/> العودة للراديو الخاص</button>
      <div className="group-brand"><span><RadioTower size={22}/></span><div><b>MUNYAR <i>RADIO</i></b><small>GROUP FREQUENCY</small></div></div>
      <div className="guest-label"><span className="guest-dot"/>{guest?.displayName || "ضيف"}</div>
    </header>

    {!activeRoom ? <>
      <section className="group-hero">
        <div className="group-eyebrow"><span/> شبكة الراديو الجماعي</div>
        <h1>افتح ترددك.<br/><em>واجمع فريقك.</em></h1>
        <p>غرف صوتية مباشرة حتى 50 مشاركاً. شخص واحد يتحدث في كل مرة، والبقية يستمعون.</p>
      </section>

      <section className="group-create-card">
        <div className="group-card-title"><RadioTower size={19}/><div><b>إنشاء غرفة جديدة</b><small>ابدأ موجة عامة أو خاصة</small></div></div>
        <label>اسم الغرفة</label>
        <input value={roomName} onChange={e=>setRoomName(e.target.value)} maxLength={48} placeholder="مثلاً: تردد الأصدقاء"/>
        <div className="group-visibility">
          <button className={visibility==="public"?"selected":""} onClick={()=>setVisibility("public")}><Globe2 size={17}/><span>عامة<small>تظهر في دليل الغرف</small></span></button>
          <button className={visibility==="private"?"selected":""} onClick={()=>setVisibility("private")}><LockKeyhole size={17}/><span>خاصة<small>الدخول برمز دعوة</small></span></button>
        </div>
        <button className="group-primary" disabled={busy||roomName.trim().length<2||!guest} onClick={()=>void createRoom()}>{busy?"جارٍ إنشاء الغرفة…":"إنشاء غرفة الراديو"} <ArrowLeft size={17}/></button>
        <small className="group-footnote">الحد الأقصى 50 مشاركاً • حق التحدث 60 ثانية • غرفة مؤقتة</small>
      </section>

      <section className="group-join-card">
        <div className="group-card-title"><Hand size={19}/><div><b>الانضمام إلى تردد</b><small>أدخل رمز الغرفة والدعوة عند الحاجة</small></div></div>
        <div className="group-join-row"><input value={joinCode} onChange={e=>setJoinCode(e.target.value.toUpperCase())} placeholder="MR-XXXXXXXX" maxLength={16}/><button disabled={busy||joinCode.trim().length<5} onClick={()=>void joinRoom()}>دخول</button></div>
        {joinInvite&&<small className="group-invite-ready">تم العثور على رمز دعوة خاص في الرابط.</small>}
      </section>

      <section className="group-directory">
        <div className="group-section-heading"><div><b>الترددات العامة</b><small>غرف متاحة للانضمام الآن</small></div><button onClick={()=>void loadPublicRooms()}><RefreshCw size={15}/> تحديث</button></div>
        {publicRooms.length===0?<div className="group-empty">لا توجد غرف عامة حالياً. كن أول من ينشئ تردداً.</div>:publicRooms.map(item=><button className="group-room-row" key={item.code} onClick={()=>{setJoinCode(item.code);void joinRoom(item.code,"");}}><span className="room-row-icon"><RadioTower size={19}/></span><span className="room-row-main"><b>{item.name}</b><small>{item.code} • {item.has_speaker?"على الهواء":"جاهزة للاستقبال"}</small></span><span className="room-row-count"><Users size={14}/>{item.participants}/{item.max_participants}</span><ArrowLeft size={16}/></button>)}
      </section>
    </> : <>
      <section className="group-room-hero">
        <div className="group-room-overline"><span className="group-live-dot"/> اتصال جماعي مباشر <span className="group-room-type">{activeRoom.visibility==="private"?"خاص":"عام"}</span></div>
        <h1>{activeRoom.name}</h1>
        <div className="group-room-code">{activeRoom.code} <button onClick={()=>void copyCode()}><Copy size={14}/></button></div>
        <div className="group-room-stats"><span><Users size={16}/>{roomState?.participants ?? 1} / {activeRoom.maxParticipants}</span><span><Signal size={16}/>LiveKit صوت مباشر</span></div>
      </section>

      <section className="group-speaker-panel">
        <div className="group-speaker-label">المتحدث الحالي</div>
        <div className="group-speaker-name">{roomState?.members?.find(member=>member.id===roomState?.current_speaker_session_id)?.displayName || "القناة مفتوحة للاستماع"}</div>
        <div className="group-speaker-state">{roomState?.current_speaker_session_id ? "يتم إرسال الصوت الآن" : "لا يوجد إرسال حالياً"}</div>
        <div className="group-audio-wave">{Array.from({length:22},(_,i)=><i key={i} className={roomState?.current_speaker_session_id?"wave-active":""}/>)}</div>
        <button className={"group-ptt "+(speaking?"is-speaking":queued?"is-queued":"")} disabled={!liveRoom.current||busy} onPointerDown={e=>{e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);void pressTalk();}} onPointerUp={()=>void releaseTalk()} onPointerCancel={()=>void releaseTalk()} onLostPointerCapture={()=>void releaseTalk()} onContextMenu={e=>e.preventDefault()}>
          <span>{speaking?<Mic size={30}/>:queued?<Hand size={30}/>:<Mic size={30}/>}</span>
          <b>{speaking?"أنت على الهواء":queued?"طلبك في الانتظار":"اضغط مطولاً لطلب التحدث"}</b>
          <small>{speaking?"اترك الزر لتحرير التردد":queued?"سيصلك الدور عند توفر الإرسال":"شخص واحد يتحدث في كل مرة"}</small>
        </button>
        {queued&&<button className="group-cancel-queue" onClick={()=>void releaseTalk()}>إلغاء طلب التحدث</button>}
      </section>

      <section className="group-members-card">
        <div className="group-section-heading"><div><b>المشاركون</b><small>المستمعون على هذا التردد</small></div><span>{roomState?.participants ?? 1} متصل</span></div>
        {(roomState?.members||[]).map(member=><div className="group-member" key={member.id}><span className={"member-avatar "+(member.id===roomState?.current_speaker_session_id?"member-speaking":"")}>{member.displayName.slice(0,1)}</span><span className="member-name"><b>{member.displayName}</b><small>{member.role==="owner"?"مالك الغرفة":member.role==="moderator"?"مشرف":"مشارك"}</small></span>{activeSpeakers.includes(member.id)&&<span className="member-onair">يتحدث</span>}</div>)}
      </section>

      <div className="group-room-actions"><button onClick={()=>void shareInvite()}><Share2 size={17}/> مشاركة الدعوة</button><button className="group-exit" onClick={()=>void leaveRoom()} disabled={busy}>{roomState?.role==="owner"?<Power size={17}/>:<LogOut size={17}/>} {roomState?.role==="owner"?"إنهاء الغرفة":"مغادرة الغرفة"}</button></div>
    </>}

    {error&&<div className="group-error" role="alert">{error}<button onClick={()=>setError("")}>إغلاق</button></div>}
    <div className="group-status"><span className={speaking?"status-speaking":""}/>{status}</div>
    <footer className="group-footer">MUNYAR RADIO <i>•</i> PRIVATE BY DESIGN</footer>
    <div ref={audioHost} className="group-audio-host" aria-hidden="true"/>
  </main>;
}
