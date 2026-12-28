import { useState } from "react";
import { Radio, Mic, MicOff, Plus, LogIn, ShieldCheck, Signal, Copy, Headphones } from "lucide-react";
type Session = { roomCode:string; participantToken:string; livekitUrl:string; livekitToken:string; expiresAt:string; identity:string; creatorToken?:string };
export default function App() {
  const [name,setName]=useState(""); const [code,setCode]=useState(""); const [session,setSession]=useState<Session|null>(null);
  const [busy,setBusy]=useState(false); const [error,setError]=useState(""); const [admin,setAdmin]=useState(false);
  async function request(path:string,body:unknown) { const r=await fetch("/api"+path,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)}); const data=await r.json(); if(!r.ok) throw new Error(data.error||"حدث خطأ"); return data; }
  async function create(){setBusy(true);setError("");try{setSession(await request("/rooms",{displayName:name}) as Session);}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
  async function join(){setBusy(true);setError("");try{setSession(await request("/rooms/"+encodeURIComponent(code)+"/join",{displayName:name}) as Session);}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
  async function copy(){if(session) await navigator.clipboard.writeText(session.roomCode);}
  return <main className="shell">
    <header><div className="brand"><span className="brand-icon"><Radio/></span><div><b>MUNYAR <i>RADIO</i></b><small>PRIVATE PUSH-TO-TALK</small></div></div><button className="admin-link" onClick={()=>setAdmin(v=>!v)}><ShieldCheck size={16}/> الإدارة</button></header>
    <section className="hero"><div className="eyebrow"><span/> اتصال خاص • بدون تسجيل</div><h1>صوتك، أقرب.<br/><em>بضغطة واحدة.</em></h1><p>أنشئ قناة راديو خاصة وادعُ شخصاً واحداً. استمع وتحدث عندما تضغط زر الإرسال.</p><div className="signal"><Signal size={15}/> اتصال صوتي مباشر عبر LiveKit</div></section>
    {!session ? <section className="panel"><label>اسمك داخل القناة</label><input value={name} onChange={e=>setName(e.target.value)} maxLength={32} placeholder="اكتب اسماً مستعاراً"/>
      <div className="actions"><button disabled={busy||name.trim().length<2} onClick={create} className="primary"><Plus size={18}/> إنشاء قناة</button><div className="join"><input value={code} onChange={e=>setCode(e.target.value.toUpperCase())} maxLength={12} placeholder="رمز الدعوة"/><button disabled={busy||name.trim().length<2||code.trim().length<4} onClick={join}><LogIn size={18}/> دخول</button></div></div>
      {error&&<p className="error">{error}</p>}<small className="privacy"><ShieldCheck size={14}/> لا نسجل الصوت ولا نحفظ المحادثات.</small></section> :
      <section className="panel connected"><div className="connected-title"><span className="live-dot"/> قناتك جاهزة</div><div className="room-code">{session.roomCode}</div><p>شارك الرمز مع شخص واحد للانضمام.</p><button className="secondary" onClick={copy}><Copy size={16}/> نسخ رمز القناة</button><div className="audio-placeholder"><Headphones size={23}/><b>تم إصدار تصريح الصوت</b><small>واجهة الصوت التفاعلية قيد استكمال التكامل والاختبارات.</small></div></section>}
    {admin&&<section className="panel admin-note"><b>منطقة الإدارة المنفصلة</b><p>لوحة الإدارة v2 تُبنى كواجهة مستقلة مع صلاحية خادم محمية. لا تستخدم كلمة مرور الإدارة هنا حتى تكتمل واجهة المصادقة.</p></section>}
    <footer><span>© 2026 MUNYAR RADIO</span><span>خصوصية أولاً · قنوات مؤقتة</span></footer>
  </main>;
}
