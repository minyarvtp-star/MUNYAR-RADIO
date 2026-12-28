import {useCallback,useEffect,useState} from "react";
import {Activity,AlertCircle,ArrowUpLeft,Clock3,DoorOpen,LogOut,RadioTower,RefreshCw,ShieldCheck,Users,Wifi} from "lucide-react";

type Room={code:string;participants:number;connected:number;expiresAt:number};
type Overview={activeRooms:number;participants:number;connectedParticipants:number;rooms:Room[]};
const formatDate=(value:number)=>new Intl.DateTimeFormat("ar",{dateStyle:"medium",timeStyle:"short"}).format(new Date(value));

export default function AdminApp(){
 const [identity,setIdentity]=useState("");
 const [username,setUsername]=useState("");
 const [email,setEmail]=useState("");
 const [password,setPassword]=useState("");
 const [configured,setConfigured]=useState<boolean|null>(null);
 const [setupAvailable,setSetupAvailable]=useState(false);
 const [setupKey,setSetupKey]=useState("");
 const [data,setData]=useState<Overview|null>(null);
 const [error,setError]=useState("");
 const [busy,setBusy]=useState(false);
 const [lastUpdated,setLastUpdated]=useState<number|null>(null);
 const [autoRefresh,setAutoRefresh]=useState(true);
 const [showPassword,setShowPassword]=useState(false);

 const load=useCallback(async()=>{
  setBusy(true);setError("");
  try{
   const response=await fetch("/api/admin/overview",{credentials:"same-origin",cache:"no-store"});
   const result=await response.json();
   if(!response.ok)throw new Error(result.error||"تعذر تحميل بيانات الإدارة");
   setData(result);setLastUpdated(Date.now());
  }catch(e){
   const message=e instanceof Error?e.message:"تعذر الاتصال بالخادم";
   setError(message);
   if(/مفتاح|غير صحيح|غير مفعّلة|401|503/i.test(message))setData(null);
  }finally{setBusy(false);}
 },[]);

 useEffect(()=>{
  void fetch("/api/admin/setup-status",{cache:"no-store"}).then(r=>r.json()).then(async v=>{setConfigured(!!v.configured);setSetupAvailable(!!v.setupAvailable);if(v.configured){const session=await fetch("/api/admin/session",{credentials:"same-origin",cache:"no-store"});if(session.ok)await load();}}).catch(()=>setError("تعذر الاتصال بالخادم."));
 },[]);

 useEffect(()=>{
  if(!data||!autoRefresh)return;
  const timer=window.setInterval(()=>void load(),15000);
  return()=>window.clearInterval(timer);
 },[data,autoRefresh,load]);

 const logout=async()=>{await fetch("/api/admin/logout",{method:"POST",credentials:"same-origin"});setData(null);setIdentity("");setPassword("");setError("");setLastUpdated(null);};
 const signIn=async(event:React.FormEvent)=>{event.preventDefault();setBusy(true);setError("");try{const response=await fetch(configured?"/api/admin/login":"/api/admin/setup",{method:"POST",headers:{"Content-Type":"application/json"},credentials:"same-origin",body:JSON.stringify(configured?{identity,password}:{username,email,password,setupKey})});const result=await response.json();if(!response.ok)throw new Error(result.error||"تعذر التحقق من الحساب");setConfigured(true);setPassword("");setSetupKey("");await load();}catch(e){setError(e instanceof Error?e.message:"تعذر الاتصال بالخادم");}finally{setBusy(false);}};

 return <main className="admin-shell">
  <header className="admin-topbar">
   <a className="admin-brand" href="/" aria-label="العودة إلى الموقع الرئيسي"><span className="brand-emblem"><RadioTower size={22}/></span><span><b>MUNYAR <i>WAVE</i></b><small>OPERATIONS CONSOLE</small></span></a>
   <div className="top-actions"><span className="secure-tag"><ShieldCheck size={14}/> مساحة إدارية منفصلة</span><a className="back-link" href="/"><ArrowUpLeft size={15}/> الموقع الرئيسي</a></div>
  </header>

  {!data?<section className="login-wrap">
   <div className="login-orbit"><div className="login-icon"><ShieldCheck size={30}/></div></div>
   <span className="eyebrow">SECURE ADMIN ACCESS</span>
   <h1>بوابة <em>المسؤولين</em></h1>
   <p>{configured===false?(setupAvailable?"أدخل رمز التهيئة الخاص بالمالك ثم أنشئ حساب المدير الأول. التسجيل متاح مرة واحدة فقط.":"تهيئة حساب المدير غير متاحة حالياً؛ يلزم تفعيل رمز التهيئة الآمن من إعدادات الخادم."):"سجّل الدخول إلى لوحة الإدارة بحسابك المحمي."}</p>
   <form className="login-card" onSubmit={signIn}>
    {configured===false&&setupAvailable&&<><label htmlFor="admin-setup-key">رمز التهيئة الأولية</label><input id="admin-setup-key" type="password" autoComplete="off" value={setupKey} onChange={e=>setSetupKey(e.target.value)} placeholder="أدخل رمز التهيئة الخاص بك" required/><label htmlFor="admin-username">اسم المدير</label><input id="admin-username" autoComplete="username" value={username} onChange={e=>setUsername(e.target.value)} placeholder="اسم المستخدم" minLength={3} maxLength={32} required/><label htmlFor="admin-email">البريد الإلكتروني</label><input id="admin-email" type="email" autoComplete="email" value={email} onChange={e=>setEmail(e.target.value)} placeholder="name@example.com" required/></>}
    {configured===true&&<><label htmlFor="admin-identity">اسم المستخدم أو البريد الإلكتروني</label><input id="admin-identity" autoComplete="username" value={identity} onChange={e=>setIdentity(e.target.value)} placeholder="اسم المستخدم أو البريد" required/></>}
    <label htmlFor="admin-password">كلمة المرور {configured===false?"(12 حرفاً على الأقل)":""}</label>
    <input id="admin-password" type={showPassword?"text":"password"} autoComplete={configured===false?"new-password":"current-password"} value={password} onChange={e=>setPassword(e.target.value)} placeholder="أدخل كلمة المرور" minLength={configured===false?12:1} maxLength={128} required/>
    <label className="show-key"><input type="checkbox" checked={showPassword} onChange={e=>setShowPassword(e.target.checked)}/> إظهار كلمة المرور أثناء الكتابة</label>
    <button className="primary-button" type="submit" disabled={busy||(configured===false?(!setupAvailable||!setupKey||!username||!email||password.length<12):(!identity||!password))}><ShieldCheck size={17}/>{busy?"جارٍ التحقق…":configured===false?"إنشاء حساب المدير الأول":"تسجيل الدخول إلى لوحة الإدارة"}</button>
    {error&&<div className="error-box" role="alert"><AlertCircle size={17}/>{error}</div>}
   </form>
   <div className="login-foot"><ShieldCheck size={14}/> اتصال مشفر • لا يتم حفظ مفتاحك في المتصفح</div>
  </section>:<section className="dashboard">
   <div className="dashboard-heading">
    <div><span className="eyebrow"><span className="live-indicator"/> LIVE OPERATIONS</span><h1>مركز <em>العمليات</em></h1><p>نظرة تشغيلية على القنوات النشطة وحالة الخدمة.</p></div>
    <div className="dashboard-actions"><button className="secondary-button" onClick={()=>void load()} disabled={busy}><RefreshCw size={15} className={busy?"spin":""}/> تحديث الآن</button><button className="logout-button" onClick={logout}><LogOut size={15}/> خروج</button></div>
   </div>
   <div className="refresh-line"><span><span className="live-indicator"/> {autoRefresh?"تحديث تلقائي كل 15 ثانية":"التحديث التلقائي متوقف"}</span><button onClick={()=>setAutoRefresh(v=>!v)}>{autoRefresh?"إيقاف التحديث":"تفعيل التحديث"}</button><small>{lastUpdated?"آخر تحديث: "+formatDate(lastUpdated):""}</small></div>
   {error&&<div className="error-box dashboard-error"><AlertCircle size={17}/>{error}</div>}
   <div className="metrics-grid">
    <article className="metric-card"><span className="metric-icon"><RadioTower size={19}/></span><small>القنوات النشطة</small><strong>{data.activeRooms}</strong><span className="metric-foot">قناة حالياً</span></article>
    <article className="metric-card"><span className="metric-icon"><Users size={19}/></span><small>المتصلون الآن</small><strong>{data.connectedParticipants}</strong><span className="metric-foot">اتصالات حية</span></article>
    <article className="metric-card"><span className="metric-icon"><Activity size={19}/></span><small>المشاركون بالقنوات</small><strong>{data.participants}</strong><span className="metric-foot">مقاعد محجوزة</span></article>
   </div>
   <section className="panel">
    <div className="panel-heading"><div><h2>القنوات النشطة</h2><p>معلومات تشغيلية مؤقتة للقنوات التي لم تنتهِ صلاحيتها.</p></div><span className="count-chip">{data.rooms.length} قناة</span></div>
    {data.rooms.length?<div className="room-list">{data.rooms.map(room=><article className="room-row" key={room.code}>
      <div className="room-main"><span className="room-symbol"><Wifi size={18}/></span><div><b>{room.code}</b><small>قناة مؤقتة</small></div></div>
      <div className="room-stat"><small>المتصلون</small><b>{room.connected} / {room.participants}</b></div>
      <div className="room-stat expiry"><small>موعد الانتهاء</small><b><Clock3 size={13}/>{formatDate(room.expiresAt)}</b></div>
      <span className={room.connected?"room-status online":"room-status"}>{room.connected?"نشطة":"بانتظار اتصال"}</span>
    </article>)}</div>:<div className="empty-state"><DoorOpen size={27}/><b>لا توجد قنوات نشطة حالياً</b><span>ستظهر القنوات هنا عند إنشائها.</span></div>}
   </section>
   <section className="privacy-panel"><ShieldCheck size={19}/><div><b>حدود الوصول والخصوصية</b><p>تعرض هذه اللوحة بيانات تشغيلية فقط. لا تعرض المحادثات الصوتية أو تسجلها، ولا تجمع الموقع الدقيق أو بيانات GPS. لا تعرض عناوين IP أو هوية الشبكة في هذه النسخة. بيانات القنوات مؤقتة وتخضع لانتهاء صلاحيتها.</p></div></section>
   <footer className="admin-footer">MUNYAR RADIO ADMIN • جلسة المسؤول محفوظة في الذاكرة المؤقتة لهذه الصفحة فقط.</footer>
  </section>}
 </main>;
}