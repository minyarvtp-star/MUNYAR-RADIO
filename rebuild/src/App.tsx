import { useState } from "react";
import { Radio, Plus, LogIn, ShieldCheck, Signal, Copy, Headphones } from "lucide-react";

type Session = {
  roomCode: string;
  participantToken: string;
  livekitUrl: string;
  livekitToken: string;
  expiresAt: string;
  identity: string;
  creatorToken?: string;
};

export default function App() {
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [session, setSession] = useState<Session | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function request(path: string, body: unknown): Promise<Session> {
    const response = await fetch("/api" + path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body)
    });
    const data: unknown = await response.json().catch(() => ({}));
    if (!response.ok) {
      const message =
        typeof data === "object" && data !== null && "error" in data && typeof data.error === "string"
          ? data.error
          : "تعذر إكمال الطلب. حاول مرة أخرى.";
      throw new Error(message);
    }
    return data as Session;
  }

  async function create() {
    setBusy(true);
    setError("");
    try {
      setSession(await request("/rooms", { displayName: name.trim() }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "حدث خطأ غير متوقع");
    } finally {
      setBusy(false);
    }
  }

  async function join() {
    setBusy(true);
    setError("");
    try {
      const roomCode = code.trim().toUpperCase();
      setSession(await request("/rooms/" + encodeURIComponent(roomCode) + "/join", { displayName: name.trim() }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "حدث خطأ غير متوقع");
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (!session) return;
    try {
      await navigator.clipboard.writeText(session.roomCode);
    } catch {
      setError("تعذر نسخ الرمز. انسخه يدوياً من الشاشة.");
    }
  }

  return (
    <main className="shell">
      <header>
        <div className="brand">
          <span className="brand-icon"><Radio /></span>
          <div><b>MUNYAR <i>RADIO</i></b><small>PRIVATE PUSH-TO-TALK</small></div>
        </div>
        <span className="privacy-mark"><ShieldCheck size={16} /> خصوصية أولاً</span>
      </header>
      <section className="hero">
        <div className="eyebrow"><span /> اتصال خاص • بدون تسجيل</div>
        <h1>صوتك، أقرب.<br /><em>بضغطة واحدة.</em></h1>
        <p>أنشئ قناة راديو خاصة وادعُ شخصاً واحداً. استمع وتحدث عندما تضغط زر الإرسال.</p>
        <div className="signal"><Signal size={15} /> اتصال صوتي مباشر عبر LiveKit</div>
      </section>
      {!session ? (
        <section className="panel">
          <label htmlFor="display-name">اسمك داخل القناة</label>
          <input id="display-name" value={name} onChange={event => setName(event.target.value)} maxLength={32} placeholder="اكتب اسماً مستعاراً" autoComplete="nickname" />
          <div className="actions">
            <button disabled={busy || name.trim().length < 2} onClick={create} className="primary">
              <Plus size={18} /> {busy ? "جارٍ التنفيذ..." : "إنشاء قناة"}
            </button>
            <div className="join">
              <input aria-label="رمز الدعوة" value={code} onChange={event => setCode(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))} maxLength={12} placeholder="رمز الدعوة" />
              <button disabled={busy || name.trim().length < 2 || code.trim().length < 4} onClick={join}>
                <LogIn size={18} /> دخول
              </button>
            </div>
          </div>
          {error && <p className="error" role="alert">{error}</p>}
          <small className="privacy"><ShieldCheck size={14} /> لا نسجل الصوت ولا نحفظ المحادثات.</small>
        </section>
      ) : (
        <section className="panel connected">
          <div className="connected-title"><span className="live-dot" /> قناتك جاهزة</div>
          <div className="room-code">{session.roomCode}</div>
          <p>شارك الرمز مع شخص واحد للانضمام.</p>
          <button className="secondary" onClick={copy}><Copy size={16} /> نسخ رمز القناة</button>
          <div className="audio-placeholder">
            <Headphones size={23} />
            <b>تم إنشاء جلسة القناة</b>
            <small>تكامل الصوت الفعلي قيد الاستكمال؛ لا تعتبر القناة متصلة صوتياً حتى اجتياز اختبار الجهازين.</small>
          </div>
          {error && <p className="error" role="alert">{error}</p>}
        </section>
      )}
      <footer><span>© 2026 MUNYAR RADIO</span><span>خصوصية أولاً · قنوات مؤقتة</span></footer>
    </main>
  );
}
