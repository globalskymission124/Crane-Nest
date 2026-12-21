"use client";

// =========================================================
// 登録完了画面に「足すだけ」の ご家族の登録カード（案B）
//   ・あと◯人（人のアイコン）… 15 秒ごとに更新
//   ・＋ 次の人を登録（このスマホで）… 今のパスポート撮影の画面をそのまま使う（お見送り予約は増やさない）
//   ・家族のスマホで登録（QR）… この予約だけの QR。チェックアウトを過ぎると使えない
//   ・自分のパスポートがない赤ちゃん・お子さま … 名前・生年月日・保護者
//   ・全員そろったら お祝い（WELCOME ＋ お部屋がわかればお部屋）
// 予約つき QR（?r=）から来ていない・読めないときは何も出さない。
// ここで何かが失敗しても、完了画面の他の部分はそのまま出る（ErrorBoundary）。
// =========================================================

import { Component, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { QRCodeSVG } from "qrcode.react";
import { Baby, Loader2, QrCode, UserPlus, X } from "lucide-react";
import PassportUploadStep from "./PassportUploadStep";
import { useTranslation } from "@/lib/i18n/LanguageProvider";
import { getReservationToken } from "@/lib/craneLink";
import { addPartyGuests, addPartyInfant, familyLink, fetchParty, infantsReady, type PartyState } from "@/lib/craneParty";
import type { PassportFormData } from "@/lib/types";

type L = {
  title: string; left: (n: number) => string; all: string; reg: (n: number) => string;
  next: string; nextSub: string; qr: string; qrHint: string; share: string; copied: string;
  baby: string; babyTitle: string; babyNote: string; name: string; birth: string; parent: string; save: string; cancel: string;
  saving: string; saved: string; failed: string; expired: string; close: string; addTitle: string;
  celTitle: string; celSub: string; room: string; babyTag: string; you: string;
};
const T: Record<string, L> = {
  ja: {
    title: "ご家族の登録", left: (n) => `あと ${n} 人`, all: "全員そろいました", reg: (n) => `${n} 人 登録済み`,
    next: "次の人を登録（このスマホで）", nextSub: "パスポートを撮るだけ・送迎予約はそのまま", qr: "家族のスマホで登録（QR）",
    qrHint: "ご家族のスマホのカメラで読み取ってください（この予約専用・チェックアウトまで有効）", share: "リンクを送る", copied: "コピーしました",
    baby: "自分のパスポートがない赤ちゃん・お子さまは？", babyTitle: "赤ちゃん・お子さまを追加",
    babyNote: "親のパスポートに記載されている場合や、パスポートがまだない場合はこちら。", name: "お名前（ローマ字）", birth: "生年月日",
    parent: "保護者", save: "追加する", cancel: "キャンセル", saving: "保存しています…", saved: "✓ 追加しました",
    failed: "保存できませんでした。もう一度お試しください。", expired: "この予約の登録期間は終了しました。", close: "閉じる", addTitle: "次の人のパスポート",
    celTitle: "全員の登録が完了しました", celSub: "ご協力ありがとうございます。ようこそ Crane Nest へ！", room: "お部屋", babyTag: "赤ちゃん", you: "",
  },
  en: {
    title: "Your group", left: (n) => `${n} more to go`, all: "Everyone is registered", reg: (n) => `${n} registered`,
    next: "Register the next person (this phone)", nextSub: "Just scan the passport · your transfer stays the same", qr: "Register on another phone (QR)",
    qrHint: "Scan with your family's phone camera (this booking only · valid until check-out)", share: "Send link", copied: "Copied",
    baby: "Baby or child without their own passport?", babyTitle: "Add a baby / child",
    babyNote: "Use this if the child is listed in a parent's passport or has no passport yet.", name: "Name (as in Latin letters)", birth: "Date of birth",
    parent: "Parent", save: "Add", cancel: "Cancel", saving: "Saving…", saved: "✓ Added",
    failed: "Could not save. Please try again.", expired: "Registration for this booking has ended.", close: "Close", addTitle: "Next person's passport",
    celTitle: "Everyone is registered", celSub: "Thank you! Welcome to Crane Nest!", room: "Your room", babyTag: "baby", you: "",
  },
  zh: {
    title: "同行家人登记", left: (n) => `还差 ${n} 位`, all: "全员登记完成", reg: (n) => `已登记 ${n} 位`,
    next: "登记下一位（用这台手机）", nextSub: "只需拍护照 · 接送预约不变", qr: "用家人的手机登记（二维码）",
    qrHint: "请用家人手机的相机扫描（仅限本预约 · 退房前有效）", share: "发送链接", copied: "已复制",
    baby: "婴儿・儿童没有自己的护照？", babyTitle: "添加婴儿・儿童",
    babyNote: "孩子登记在父母护照上，或还没有护照时，请在这里填写。", name: "姓名（拼音）", birth: "出生日期",
    parent: "监护人", save: "添加", cancel: "取消", saving: "正在保存…", saved: "✓ 已添加",
    failed: "保存失败，请再试一次。", expired: "本预约的登记已结束。", close: "关闭", addTitle: "下一位的护照",
    celTitle: "全员登记完成", celSub: "感谢配合！欢迎来到 Crane Nest！", room: "您的房间", babyTag: "婴儿", you: "",
  },
  ko: {
    title: "일행 등록", left: (n) => `${n}명 남았어요`, all: "모두 등록되었습니다", reg: (n) => `${n}명 등록됨`,
    next: "다음 사람 등록 (이 휴대폰)", nextSub: "여권만 촬영 · 송영 예약은 그대로", qr: "가족 휴대폰으로 등록 (QR)",
    qrHint: "가족 휴대폰 카메라로 스캔하세요 (이 예약 전용 · 체크아웃까지 유효)", share: "링크 보내기", copied: "복사됨",
    baby: "본인 여권이 없는 아기·어린이는?", babyTitle: "아기·어린이 추가",
    babyNote: "부모 여권에 기재되어 있거나 아직 여권이 없는 경우 여기에 입력하세요.", name: "이름 (영문)", birth: "생년월일",
    parent: "보호자", save: "추가", cancel: "취소", saving: "저장 중…", saved: "✓ 추가했습니다",
    failed: "저장하지 못했습니다. 다시 시도해 주세요.", expired: "이 예약의 등록 기간이 끝났습니다.", close: "닫기", addTitle: "다음 사람의 여권",
    celTitle: "모두 등록되었습니다", celSub: "감사합니다! Crane Nest에 오신 것을 환영합니다!", room: "객실", babyTag: "아기", you: "",
  },
};

/** 「自分のパスポートがない赤ちゃん・お子さま」の入口は出さない（わざと選ぶ人がいるため。人数の違いはドライバーが ＋／− で直す） */
const SHOW_BABY = false;

class Guard extends Component<{ children: ReactNode }, { bad: boolean }> {
  state = { bad: false };
  static getDerivedStateFromError() { return { bad: true }; }
  componentDidCatch(e: unknown) { console.warn("[GroupPanel] hidden:", e); }
  render() { return this.state.bad ? null : this.props.children; }
}

export default function GroupPanel(props: { className?: string; refreshKey?: number }) {
  return (
    <Guard>
      <Panel {...props} />
    </Guard>
  );
}

function Person({ name, filled, baby, tag }: { name?: string; filled: boolean; baby?: boolean; tag: string }) {
  return (
    <div className="flex w-16 flex-col items-center gap-1">
      <div
        className={`flex h-11 w-11 items-center justify-center rounded-full text-lg transition ${
          filled ? "bg-gradient-to-br from-emerald-400 to-emerald-600 text-white shadow-md shadow-emerald-600/30" : "border-2 border-dashed border-slate-300 text-slate-300"
        }`}
      >
        {baby ? "👶" : filled ? "✓" : "?"}
      </div>
      <span className="line-clamp-2 w-full break-words text-center text-[10px] leading-3 text-slate-500">{name ? (baby ? `${name} · ${tag}` : name) : ""}</span>
    </div>
  );
}

function Panel({ className = "", refreshKey = 0 }: { className?: string; refreshKey?: number }) {
  const { locale } = useTranslation();
  const t = T[locale] ?? T.en;
  const [token, setToken] = useState<string | null>(null);
  const [p, setP] = useState<PartyState | null>(null);
  const [showQr, setShowQr] = useState(false);
  const [adding, setAdding] = useState(false);
  const [baby, setBaby] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [addErr, setAddErr] = useState("");
  const [cel, setCel] = useState(false);
  const wasDone = useRef<boolean | null>(null);

  const [canBaby, setCanBaby] = useState(false);
  useEffect(() => { setToken(getReservationToken()); }, []);
  useEffect(() => { if (token) infantsReady().then(setCanBaby).catch(() => {}); }, [token]);

  const load = useCallback(async () => {
    if (!token) return;
    const v = await fetchParty(token);
    if (!v) return;
    setP(v);
    const ready = v.done && v.expected != null;
    // 全員そろった瞬間（またはこの画面を開いた時点で そろっていた初回）に 1 回だけお祝い
    let shown = false;
    try { shown = sessionStorage.getItem(`cn_party_cel_${token}`) === "1"; } catch { /* noop */ }
    if (ready && !shown && wasDone.current !== true) {
      setCel(true);
      try { sessionStorage.setItem(`cn_party_cel_${token}`, "1"); } catch { /* noop */ }
    }
    wasDone.current = ready;
  }, [token]);

  useEffect(() => {
    if (!token) return;
    void load();
    const started = Date.now();
    const id = setInterval(() => {
      if (document.hidden) return;
      if (Date.now() - started > 45 * 60e3) return; // 長く開きっぱなしなら止める
      void load();
    }, 15000);
    return () => clearInterval(id);
  }, [token, load, refreshKey]);

  if (!token || !p) return null;

  const expected = p.expected;
  const left = expected != null ? Math.max(0, expected - p.count) : null;
  const allDone = expected != null && p.done;
  const slots = Math.min(12, Math.max(p.count, expected ?? p.count));
  const link = familyLink(token);
  const parents = p.people.filter((x) => x.k === "p").map((x) => x.n);

  const flash = (s: string) => { setNote(s); setTimeout(() => setNote(""), 3500); };

  const onAdd = async (data: PassportFormData) => {
    setBusy(true); setAddErr("");
    const r = await addPartyGuests(data, token);
    setBusy(false);
    if (r.ok) { setAdding(false); flash(t.saved); void load(); window.scrollTo({ top: 0, behavior: "smooth" }); }
    else setAddErr(r.error === "EXPIRED" ? t.expired : t.failed);
  };

  return (
    <section className={`overflow-hidden rounded-2xl border ${allDone ? "border-emerald-200 bg-emerald-50/60" : "border-brand-100 bg-white"} shadow-sm ${className}`}>
      <div className="px-4 pb-4 pt-3.5">
        <div className="flex items-center justify-between">
          <p className="text-sm font-bold text-slate-700">👨‍👩‍👧 {t.title}</p>
          <p className={`text-sm font-bold ${allDone ? "text-emerald-600" : "text-brand-600"}`}>
            {allDone ? `✓ ${t.all}` : left != null ? t.left(left) : t.reg(p.count)}
          </p>
        </div>

        <div className="mt-3 flex flex-wrap gap-1.5">
          {Array.from({ length: slots }).map((_, i) => {
            const who = p.people[i];
            return <Person key={i} name={who?.n} filled={!!who} baby={who?.k === "i"} tag={t.babyTag} />;
          })}
        </div>

        {note && <p className="mt-2 rounded-lg bg-slate-900/80 px-3 py-1.5 text-center text-xs font-semibold text-white">{note}</p>}

        {!allDone && (
          <div className="mt-3 flex flex-col gap-2">
            <button
              type="button"
              onClick={() => { setAddErr(""); setAdding(true); }}
              className="flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-brand-600 to-brand-500 py-3 text-sm font-semibold text-white shadow-md shadow-brand-600/25 active:scale-[0.99]"
            >
              <UserPlus className="h-4 w-4" /> {t.next}
            </button>
            <p className="-mt-1 text-center text-[11px] text-slate-400">{t.nextSub}</p>
            <button
              type="button"
              onClick={() => setShowQr((v) => !v)}
              className="flex items-center justify-center gap-2 rounded-xl border border-brand-200 bg-white py-2.5 text-sm font-semibold text-brand-700 active:scale-[0.99]"
            >
              <QrCode className="h-4 w-4" /> {t.qr}
            </button>
            {showQr && link && (
              <div className="flex flex-col items-center gap-2 rounded-xl bg-slate-50 px-3 py-3">
                <QRCodeSVG value={link} size={168} includeMargin />
                <p className="text-center text-[11px] leading-4 text-slate-500">{t.qrHint}</p>
                <button
                  type="button"
                  className="text-xs font-semibold text-brand-600 underline"
                  onClick={async () => {
                    try {
                      if (navigator.share) await navigator.share({ url: link, title: "Crane Nest" });
                      else { await navigator.clipboard.writeText(link); flash(t.copied); }
                    } catch { /* キャンセル */ }
                  }}
                >
                  {t.share}
                </button>
              </div>
            )}
          </div>
        )}

        {SHOW_BABY && canBaby && <button type="button" onClick={() => setBaby(true)} className="mt-3 flex w-full items-center justify-center gap-1.5 text-xs font-semibold text-slate-500 underline underline-offset-2">
          <Baby className="h-3.5 w-3.5" /> {t.baby}
        </button>}
      </div>

      {/* 次の人: 今のパスポート撮影の画面をそのまま全画面で */}
      {adding && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-white">
          <div className="mx-auto max-w-md">
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-100 bg-white/95 px-4 py-2.5 backdrop-blur">
              <p className="text-sm font-bold text-slate-700">{t.addTitle}</p>
              <button type="button" onClick={() => !busy && setAdding(false)} className="rounded-full p-1.5 text-slate-500" aria-label={t.close}>
                <X className="h-5 w-5" />
              </button>
            </div>
            {busy ? (
              <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 text-slate-400">
                <Loader2 className="h-8 w-8 animate-spin text-brand-500" />
                <p className="text-sm">{t.saving}</p>
              </div>
            ) : (
              <>
                {addErr && <p className="mx-5 mt-3 rounded-lg bg-rose-50 px-3 py-2 text-center text-xs font-semibold text-rose-600">{addErr}</p>}
                <PassportUploadStep onNext={onAdd} />
              </>
            )}
          </div>
        </div>
      )}

      {baby && (
        <BabyForm
          t={t}
          parents={parents}
          onClose={() => setBaby(false)}
          onSave={async (name, birth, parent) => {
            const r = await addPartyInfant(name, birth, parent, token);
            if (r.ok) { setBaby(false); flash(t.saved); void load(); }
            return r.ok ? "" : r.error === "EXPIRED" ? t.expired : t.failed;
          }}
        />
      )}

      {cel && <Celebration t={t} room={p.room} onClose={() => setCel(false)} />}
    </section>
  );
}

function BabyForm({ t, parents, onClose, onSave }: { t: L; parents: string[]; onClose: () => void; onSave: (n: string, b: string, p: string) => Promise<string> }) {
  const [name, setName] = useState("");
  const [birth, setBirth] = useState("");
  const [parent, setParent] = useState(parents[0] ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const today = new Date().toISOString().slice(0, 10);
  const ok = name.trim().length > 0 && !!birth;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" onClick={() => !busy && onClose()}>
      <div className="w-full max-w-md rounded-t-3xl bg-white px-5 pb-8 pt-5 sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <p className="text-base font-bold">👶 {t.babyTitle}</p>
          <button type="button" onClick={onClose} className="rounded-full p-1 text-slate-400" aria-label={t.close}><X className="h-5 w-5" /></button>
        </div>
        <p className="mt-1 text-xs leading-5 text-slate-500">{t.babyNote}</p>
        <label className="mt-4 block text-xs font-semibold text-slate-500">{t.name}</label>
        <input value={name} onChange={(e) => setName(e.target.value.toUpperCase())} autoCapitalize="characters" className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-brand-400" placeholder="LIN YU" />
        <label className="mt-3 block text-xs font-semibold text-slate-500">{t.birth}</label>
        <input type="date" value={birth} max={today} min="2006-01-01" onChange={(e) => setBirth(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-brand-400" />
        {parents.length > 0 && (
          <>
            <p className="mt-3 text-xs font-semibold text-slate-500">{t.parent}</p>
            <div className="mt-1 flex flex-col gap-1.5">
              {parents.map((n) => (
                <label key={n} className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-sm ${parent === n ? "border-brand-400 bg-brand-50" : "border-slate-200"}`}>
                  <input type="radio" name="cn-parent" checked={parent === n} onChange={() => setParent(n)} />
                  {n}
                </label>
              ))}
            </div>
          </>
        )}
        {err && <p className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-600">{err}</p>}
        <button
          type="button"
          disabled={!ok || busy}
          onClick={async () => { setBusy(true); setErr(await onSave(name.trim(), birth, parent)); setBusy(false); }}
          className="mt-5 w-full rounded-xl bg-gradient-to-r from-brand-600 to-brand-500 py-3.5 text-sm font-semibold text-white disabled:bg-none disabled:bg-slate-200 disabled:text-slate-400"
        >
          {busy ? t.saving : t.save}
        </button>
      </div>
    </div>
  );
}

function Celebration({ t, room, onClose }: { t: L; room: PartyState["room"]; onClose: () => void }) {
  const cv = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = cv.current; if (!c) return;
    const ctx = c.getContext("2d"); if (!ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = (c.width = innerWidth * dpr), H = (c.height = innerHeight * dpr);
    const cols = ["#34d399", "#60a5fa", "#fbbf24", "#f472b6", "#a78bfa", "#ffffff"];
    const ps = Array.from({ length: 110 }, () => ({
      x: W / 2 + (Math.random() - 0.5) * W * 0.3, y: H * 0.42, vx: (Math.random() - 0.5) * 14 * dpr, vy: (-Math.random() * 15 - 5) * dpr,
      s: (4 + Math.random() * 5) * dpr, r: Math.random() * 6, vr: (Math.random() - 0.5) * 0.3, c: cols[(Math.random() * cols.length) | 0],
    }));
    let raf = 0; const t0 = performance.now();
    const step = (now: number) => {
      ctx.clearRect(0, 0, W, H);
      for (const p of ps) {
        p.vy += 0.35 * dpr; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.r += p.vr;
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.fillStyle = p.c; ctx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2); ctx.restore();
      }
      if (now - t0 < 4200) raf = requestAnimationFrame(step); else ctx.clearRect(0, 0, W, H);
    };
    raf = requestAnimationFrame(step);
    try { navigator.vibrate?.([30, 60, 30]); } catch { /* noop */ }
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/80 px-6" onClick={onClose}>
      <canvas ref={cv} className="pointer-events-none absolute inset-0 h-full w-full" />
      <div className="relative w-full max-w-sm rounded-3xl border border-sky-300/30 bg-gradient-to-b from-slate-900 to-sky-950 px-6 py-8 text-center text-white shadow-2xl">
        <p className="text-[11px] font-semibold tracking-[0.4em] text-sky-300">CRANE NEST</p>
        <p className="mt-2 bg-gradient-to-r from-sky-200 via-white to-emerald-200 bg-clip-text text-4xl font-black tracking-[0.12em] text-transparent">WELCOME</p>
        <p className="mt-4 text-base font-bold">✓ {t.celTitle}</p>
        <p className="mt-1 text-xs text-sky-100/80">{t.celSub}</p>
        {room?.name && (
          <div className="mt-5 rounded-2xl bg-white/10 px-4 py-3">
            <p className="text-[11px] text-sky-200/80">{t.room}</p>
            <p className="text-2xl font-bold">{room.name}{room.en ? <span className="ml-2 text-xs font-semibold tracking-widest text-sky-200">{room.en}</span> : null}</p>
            {room.building ? <p className="text-[11px] text-sky-200/70">{room.building}</p> : null}
          </div>
        )}
        <button type="button" onClick={onClose} className="mt-6 w-full rounded-xl bg-white/15 py-3 text-sm font-semibold">OK</button>
      </div>
    </div>
  );
}
