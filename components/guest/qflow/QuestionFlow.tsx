"use client";

// =========================================================
// 質問形式の登録（/q）。今までの登録画面（/）とは別のページ。保存先は同じ（submitBooking）。
//   人数の確認 → 1人ずつパスポート → 行き先 → (空港) 地図でルート → (電車) ターミナル → 時刻 → 荷物 → 確認 → 完了画面（今までと同じ）
//   回答は この端末に途中保存（sessionStorage）。ページが読み直されても続きから。
// =========================================================

import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useTranslation } from "@/lib/i18n/LanguageProvider";
import type { Locale } from "@/lib/i18n/types";
import { fetchReservationPrefill, findRoomByKanji, getReservationToken, type ReservationPrefill } from "@/lib/craneLink";
import { fetchParty } from "@/lib/craneParty";
import { submitBooking } from "@/lib/guestBooking";
import { autoSignInWithPassport } from "@/lib/stays/auth";
import { isKansaiAirportDestination, isRinkuTown } from "@/lib/transferRouteIntent";
import { isWithinTransferServiceHours } from "@/lib/transferTime";
import type { Destination, PassportFormData, Room, TransferFormData } from "@/lib/types";
import { AUTO_SCAN_STORAGE_KEY, GuestCaptureCard, createGuestState, type GuestState } from "@/components/guest/PassportUploadStep";
import BannerCarousel from "@/components/guest/BannerCarousel";
import BookingCompleteStep from "@/components/guest/BookingCompleteStep";
import RouteMap, { type Sel } from "./RouteMap";
import { TX, qlang } from "./text";

const SWITCH_URL = (process.env.NEXT_PUBLIC_SWITCH_URL || "https://crane-interigent-switch.vercel.app").replace(/\/$/, "");
const SAVED_PHOTO = "data:image/svg+xml;utf8," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 260"><rect width="400" height="260" fill="#ecfdf5"/><text x="200" y="140" font-size="28" text-anchor="middle" fill="#047857" font-family="sans-serif">✓ Passport saved</text></svg>');
const HOURS = ["03:00", "04:00", "05:00", "06:00", "07:00", "08:00", "09:00", "10:00"];
const LANGS: [Locale, string][] = [["zh", "简体中文"], ["en", "English"], ["ja", "日本語"], ["ko", "한국어"], ["es", "Español"], ["fr", "Français"]];

type Where = "air" | "hin" | "none" | null;
type Term = "T1" | "T2" | "unk" | null;
interface Flight { no: string; term: "T1" | "T2" | null; time: string | null; to: string | null; airline: string | null }
interface Saved { i: number; N: number; nOk: boolean; where: Where; route: Sel; term: Term; time: string; lg: number; sm: number; sp: number; flight: Flight | null; roomId: string | null; date: string; people: Partial<GuestState>[] }

function recTime(t: string): string {
  const [h, m] = t.split(":").map(Number);
  const v = Math.floor((h * 60 + m - 150) / 60);
  return `${String(Math.max(3, Math.min(10, v))).padStart(2, "0")}:00`;
}
const ready = (g: GuestState, primary: boolean) =>
  g.phase !== "processing" && !!g.previewUrl && g.upload !== "uploading" && !!g.fullName.trim() && !!g.passportNumber.trim() &&
  (!primary || (!!g.phoneNumber.trim() && !!g.address.trim() && !!g.nationality));

export default function QuestionFlow() {
  const { locale, setLocale } = useTranslation();
  const L = qlang(locale), tx = TX[L];
  const [token, setToken] = useState<string | null>(null);
  const [pre, setPre] = useState<ReservationPrefill | null>(null);
  const [exp, setExp] = useState<number | null>(null);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [dests, setDests] = useState<Destination[]>([]);
  const [auto, setAuto] = useState(false);
  const [langOpen, setLangOpen] = useState(false);

  const [i, setI] = useState(0);
  const [N, setN] = useState(1);
  const [nOk, setNOk] = useState(false);
  const [nEdit, setNEdit] = useState(false);
  const [people, setPeople] = useState<GuestState[]>([createGuestState()]);
  const [where, setWhere] = useState<Where>(null);
  const [route, setRoute] = useState<Sel>("");
  const [term, setTerm] = useState<Term>(null);
  const [flight, setFlight] = useState<Flight | null>(null);
  const [fq, setFq] = useState("");
  const [fState, setFState] = useState<"" | "ld" | "nf" | "not">("");
  const [time, setTime] = useState("");
  const [lg, setLg] = useState(0), [sm, setSm] = useState(0), [sp, setSp] = useState(0);
  const [roomId, setRoomId] = useState<string | null>(null);
  const [date, setDate] = useState("");
  const [mapStep, setMapStep] = useState(-1);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [done, setDone] = useState<null | { passport: PassportFormData; transfer: TransferFormData; destination: Destination; room: Room; ref: string }>(null);
  const [restored, setRestored] = useState(false);

  // ---- 読み込み: 合言葉・予約・人数・お部屋・行き先・途中保存 ----
  useEffect(() => {
    const tk = getReservationToken(); setToken(tk);
    try { setAuto(localStorage.getItem(AUTO_SCAN_STORAGE_KEY) === "true"); } catch { /* */ }
    supabase.from("rooms").select("id, name, photo_url, display_order, is_active").eq("is_active", true).order("display_order", { ascending: true })
      .then(({ data }) => setRooms((data as Room[]) ?? []));
    supabase.from("destinations").select("id, name, image_url, display_order, is_active, price_jpy").eq("is_active", true).order("display_order", { ascending: true })
      .then(({ data }) => setDests((data as Destination[]) ?? []));
    fetchReservationPrefill().then((p) => {
      setPre(p);
      if (p?.checkOut) setDate((d) => d || p.checkOut!);
      // 予約の言語で最初から表示（ゲストが選び直したら、そちらを優先）
      try {
        if (p?.lang && !sessionStorage.getItem("qf_lang_set")) {
          const m: Record<string, Locale> = { ja: "ja", en: "en", zh: "zh", ko: "ko" };
          if (m[p.lang]) setLocale(m[p.lang]);
          sessionStorage.setItem("qf_lang_set", "1");
        }
      } catch { /* */ }
    }).catch(() => {});
    if (tk) fetchParty(tk).then((v) => { if (v?.expected) { setExp(v.expected); setN((n) => (n === 1 ? v.expected! : n)); } }).catch(() => {});
    try {
      const raw = sessionStorage.getItem(`qf:${tk || "none"}`);
      if (raw) {
        const s = JSON.parse(raw) as Saved;
        setI(s.i); setN(s.N); setNOk(s.nOk); setWhere(s.where); setRoute(s.route); setTerm(s.term); setTime(s.time); setLg(s.lg); setSm(s.sm); setSp(s.sp); setFlight(s.flight); setRoomId(s.roomId); setDate(s.date);
        setPeople(s.people.map((p) => ({ ...createGuestState(), ...p, previewUrl: p.photoPath ? SAVED_PHOTO : null, phase: p.photoPath ? "done" : "idle", upload: p.photoPath ? "done" : "idle" } as GuestState)));
      }
    } catch { /* */ }
    setRestored(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // お部屋: 予約の漢字から
  useEffect(() => { if (!roomId && rooms.length && pre?.room) { const r = findRoomByKanji(rooms, pre.room); if (r) setRoomId(r.id); } }, [rooms, pre, roomId]);
  // 人数に合わせてパスポートの枠をそろえる
  useEffect(() => { if (!restored) return; setPeople((ps) => (ps.length === N ? ps : ps.length < N ? [...ps, ...Array.from({ length: N - ps.length }, createGuestState)] : ps.slice(0, N))); }, [N, restored]);

  const steps = useMemo(() => {
    const st = ["hi", "n", ...Array.from({ length: N }, (_, k) => "p" + k), "w"];
    if (where === "air") { st.push("d"); if (route === "A") st.push("f"); }
    if (where && where !== "none") st.push("t", "l");
    st.push("r");
    return st;
  }, [N, where, route]);
  const c = steps[Math.min(i, steps.length - 1)];

  // 途中保存
  useEffect(() => {
    if (!restored || done) return;
    try {
      const s: Saved = { i, N, nOk, where, route, term, time, lg, sm, sp, flight, roomId, date, people: people.map((p) => ({ fullName: p.fullName, passportNumber: p.passportNumber, phoneNumber: p.phoneNumber, address: p.address, nationality: p.nationality, natBy: p.natBy, photoPath: p.photoPath })) };
      sessionStorage.setItem(`qf:${token || "none"}`, JSON.stringify(s));
    } catch { /* */ }
  }, [restored, done, token, i, N, nOk, where, route, term, time, lg, sm, sp, flight, roomId, date, people]);

  const go = useCallback((d: number) => { setI((x) => Math.max(0, Math.min(steps.length - 1, x + d))); setMapStep(-1); window.scrollTo(0, 0); }, [steps.length]);
  const room = rooms.find((r) => r.id === roomId) ?? null;
  const fare = 370 * N;
  const findDest = (k: "kix" | "rinku" | "hin" | "own") => dests.find((d) => (k === "kix" ? (isKansaiAirportDestination(d.name) || /関西空港/.test(d.name)) : k === "rinku" ? isRinkuTown(d.name) : k === "hin" ? /日根野|hineno/i.test(d.name) : /own transport|不用送|自己/i.test(d.name))) ?? null;

  const lookFlight = async () => {
    const no = fq.toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (!/^[A-Z0-9]{2}\d{1,4}[A-Z]?$/.test(no) || !token) { setFState("nf"); return; }
    setFState("ld");
    try {
      const r = await fetch(`${SWITCH_URL}/api/cn/flight?r=${encodeURIComponent(token)}&no=${no}&d=${encodeURIComponent(date || "")}`, { cache: "no-store" });
      const j = await r.json();
      if (!j?.ok || j.found === false) { setFState("nf"); return; }
      const f: Flight = { no: j.no, term: j.term ?? null, time: j.time ?? null, to: j.to ?? null, airline: j.airline ?? null };
      setFlight(f);
      if (f.term) { setTerm(f.term); setFState(""); } else setFState("not");
      if (f.time) setTime(recTime(f.time));
    } catch { setFState("nf"); }
  };

  const submit = async () => {
    const dest = where === "hin" ? findDest("hin") : where === "none" ? findDest("own") : route === "A" ? findDest("rinku") : findDest("kix");
    if (!dest || !room) { setErr(tx.errDest); return; }
    const [h, ...rest] = people;
    const passport: PassportFormData = {
      fullName: h.fullName, passportNumber: h.passportNumber, phoneNumber: h.phoneNumber, address: h.address, nationality: h.nationality || null,
      passportImageUrl: h.previewUrl === SAVED_PHOTO ? null : h.previewUrl, photoPath: h.photoPath,
      companions: rest.map((g) => ({ fullName: g.fullName, passportNumber: g.passportNumber, phoneNumber: g.phoneNumber, address: g.address, nationality: g.nationality || null, passportImageUrl: g.previewUrl === SAVED_PHOTO ? null : g.previewUrl, photoPath: g.photoPath })),
    };
    const air = where === "air";
    const transfer: TransferFormData = {
      transferDate: date, roomNumber: room.name, destinationId: dest.id,
      terminal: air && (term === "T1" || term === "T2") ? term.slice(1) : null,
      rinkuRouteIntent: air && route === "A" ? "airport" : null,
      flightTime: air && flight?.time ? flight.time : "", preferredDepartureTime: where === "none" ? "10:00" : time, suggestedDepartureTime: null,
      passengerCount: N, luggageLarge: lg, luggageSmall: sm, luggageSpecial: sp,
    };
    setBusy(true); setErr("");
    try {
      autoSignInWithPassport(h.fullName, h.passportNumber, h.phoneNumber);
      const r = await submitBooking(passport, transfer);
      fetch("/api/transfer/booking-alert", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ transferRequestId: r.transferRequestId }) }).catch(() => {});
      try { sessionStorage.removeItem(`qf:${token || "none"}`); } catch { /* */ }
      setDone({ passport, transfer, destination: dest, room, ref: r.bookingReference });
      window.scrollTo(0, 0);
    } catch (e) {
      setErr(e instanceof Error && e.message ? e.message : tx.err);
    } finally { setBusy(false); }
  };

  if (done) return <BookingCompleteStep passport={done.passport} transfer={done.transfer} destination={done.destination} room={done.room} bookingReference={done.ref} />;

  // ---- 共通の部品 ----
  const dark = c === "d" || c === "f";
  const foot = (label: string, disabled: boolean, onClick?: () => void) => (
    <div className={`qf-foot ${dark ? "dk" : ""}`}><button type="button" className="qf-btn" disabled={disabled} onClick={onClick ?? (() => go(1))}>{label}</button></div>
  );
  const pct = Math.round((Math.min(i, steps.length - 1) / (steps.length - 1)) * 100);
  const chips = i >= 2 ? people.map((g, k) => <span key={k} className={ready(g, k === 0) ? "ok" : c === "p" + k ? "now" : ""}>{ready(g, k === 0) ? "✓ " + (g.fullName.split(/\s+/).slice(-1)[0] || k + 1) : "👤 " + (k + 1)}</span>) : null;
  const curLang = LANGS.find(([k]) => k === locale)?.[1] ?? "English";
  const header = (
    <div className="qf-top">
      <div className="qf-tr">
        <button type="button" className="qf-back" style={{ visibility: i ? "visible" : "hidden" }} onClick={() => go(-1)}>‹</button>
        <div className="qf-bar"><i style={{ width: `${pct}%` }} /></div>
        <button type="button" className="qf-lang" onClick={() => setLangOpen(true)}>🌐 <b>{curLang}</b> ▾</button>
      </div>
      {chips && <div className="qf-who">{chips}</div>}
    </div>
  );
  const langSheet = langOpen && (
    <div className="qf-sheet" onClick={(e) => { if (e.target === e.currentTarget) setLangOpen(false); }}>
      <div className="qf-sbox"><div className="qf-grab" /><h3>🌐 Language · 语言 · 言語</h3>
        {LANGS.map(([k, n]) => (
          <button key={k} type="button" className={`qf-lrow ${k === locale ? "on" : ""}`} onClick={() => { setLocale(k); try { sessionStorage.setItem("qf_lang_set", "1"); } catch { /* */ } setLangOpen(false); }}>
            <b>{n}</b>{k === locale && <em>✓</em>}
          </button>
        ))}
      </div>
    </div>
  );

  let body: React.ReactNode = null;
  if (c === "hi") {
    body = (<>
      <div className="qf-ls">{LANGS.slice(0, 4).map(([k, n]) => <button key={k} type="button" className={k === locale ? "on" : ""} onClick={() => { setLocale(k); try { sessionStorage.setItem("qf_lang_set", "1"); } catch { /* */ } }}>{n}</button>)}<button type="button" onClick={() => setLangOpen(true)}>🌐 …</button></div>
      <BannerCarousel />
      <div style={{ textAlign: "center" }}><h1 className="qf-h1">{tx.hi}</h1><p className="qf-sub">{tx.hiSub}</p></div>
      <div className="qf-card">
        {pre?.guest && <div className="qf-r"><span>{tx.book}</span><b>{pre.guest}</b></div>}
        {room ? (<>
          <div className="qf-r"><span>{tx.room}</span><b>{room.name}</b></div>
          {room.photo_url && <div className="qf-rp" style={{ backgroundImage: `url(${room.photo_url})` }} />}
        </>) : (
          <label className="qf-f"><span>{tx.pickRoom}</span><select value={roomId ?? ""} onChange={(e) => setRoomId(e.target.value || null)}><option value="">—</option>{rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
        )}
        {pre?.checkOut && <div className="qf-r"><span>📅</span><b>→ {pre.checkOut}</b></div>}
      </div>
      {foot(tx.start, !room)}
    </>);
  } else if (c === "n") {
    const known = exp && !nEdit;
    body = (<>
      <h1 className="qf-h1">{known ? tx.nQ(exp!) : tx.nQ2}</h1><p className="qf-sub">{tx.nSub}</p>
      <div className="qf-nbig"><div className="nn">{N}</div><div className="nl">{"👤".repeat(Math.min(8, N))}</div></div>
      {known ? (
        <div className="qf-yn">
          <button type="button" className="qf-btn" onClick={() => { setN(exp!); setNOk(true); go(1); }}>✓ {tx.nYes(exp!)}</button>
          <button type="button" className="qf-btn ghost" onClick={() => setNEdit(true)}>{tx.nDiff}</button>
        </div>
      ) : (<>
        <div className="qf-card"><p className="qf-sub" style={{ margin: "0 0 6px" }}>{tx.nPick}</p>
          <div className="qf-cnt"><b>{tx.ppl}</b><button type="button" className="qf-pm" disabled={N <= 1} onClick={() => setN(N - 1)}>−</button><span>{N}</span><button type="button" className="qf-pm" disabled={N >= 12} onClick={() => setN(N + 1)}>＋</button></div>
        </div>
        {foot(tx.next, false, () => { setNOk(true); go(1); })}
      </>)}
    </>);
  } else if (c[0] === "p") {
    const k = Number(c.slice(1)), g = people[k];
    body = (<>
      <div className="qf-k">📷 {k + 1} / {N}</div><h1 className="qf-h1">{tx.pQ(k)}</h1>
      {g && <GuestCaptureCard guest={g} index={k} isPrimary={k === 0} autoScanEnabled={auto} onPatch={(patch) => setPeople((ps) => ps.map((x, j) => (j === k ? { ...x, ...patch } : x)))} />}
      {foot(tx.next, !g || !ready(g, k === 0))}
    </>);
  } else if (c === "w") {
    const card = (k: Exclude<Where, null>, ic: string, t1: string, t2: string) => (
      <button key={k} type="button" className={`qf-wc ${where === k ? "on" : ""}`} onClick={() => { setWhere(k); if (k !== "air") { setRoute(""); } }}><span className="wi">{ic}</span><span><b>{t1}</b><small>{t2}</small></span><em>{where === k ? "✓" : ""}</em></button>
    );
    body = (<><h1 className="qf-h1">{tx.wQ}</h1><p className="qf-sub">{tx.wSub}</p><div className="qf-wcs">{card("air", "✈", tx.wAir, tx.wAirS)}{card("hin", "🚆", tx.wHin, tx.wHinS)}{card("none", "🚶", tx.wNone, tx.wNoneS)}</div>{foot(tx.next, !where)}</>);
  } else if (c === "d") {
    const aCheap = fare < 1500, sel = route;
    const pick = (s: "A" | "B") => { setRoute(s); setMapStep(-1); if (s === "B" && term === "unk") setTerm(null); };
    const stepsList = sel ? (
      <div className="qf-steps"><div className="sh"><b>{sel === "B" ? `T1 ${L === "en" ? "≈15 min" : L === "zh" ? "约 15 分钟" : "約15分"} · T2 ${L === "en" ? "≈18 min" : L === "zh" ? "约 18 分钟" : "約18分"}` : "≈ 10.6 km"}<small>{sel === "B" ? tx.noTraffic : ""}</small></b>
        <button type="button" onClick={() => { let s = 0; const nx = () => { setMapStep(s); s++; if (s <= tx.steps[sel].length) setTimeout(nx, 2600); else setMapStep(-1); }; nx(); }}>▶ {tx.playR}</button></div>
        {tx.steps[sel].map(([a, b], j) => <div key={j} className={`stp ${mapStep === j ? "on" : ""}`} onClick={() => setMapStep(j)}><i>{j + 1}</i><div><b>{a}</b><small>{b}</small></div></div>)}
      </div>) : null;
    body = (<div className="qf-nav">
      <RouteMap sel={sel} term={term === "T2" ? "T2" : term === "T1" ? "T1" : null} tx={tx} n={N} fare={fare} step={mapStep} onPick={pick} />
      <div className="qf-sheetc">
        {term && term !== "unk" && <div className={`qf-tbn ${term}`}><b>{term}</b><span>{term === "T1" ? tx.t1 : tx.t2}{flight ? ` · ${flight.no}${flight.time ? ` · ${tx.fDep} ${flight.time}` : ""}` : ""}</span></div>}
        <button type="button" className={`qf-ro ${sel === "A" ? "on" : ""}`} style={{ ["--c" as string]: "#3b82f6" }} onClick={() => pick("A")}><span className="ri">🚆</span><span className="rt"><b>{tx.A}</b><small>{tx.As}</small></span><span className="rp">{aCheap && <em>{tx.cheap}</em>}<b>¥{fare.toLocaleString()}</b><small>{tx.grp(N)}</small></span></button>
        <button type="button" className={`qf-ro ${sel === "B" ? "on" : ""}`} style={{ ["--c" as string]: "#f59e0b" }} onClick={() => pick("B")}><span className="ri">🚗</span><span className="rt"><b>{tx.B}</b><small>{tx.Bs}</small></span><span className="rp"><em>{aCheap ? tx.easy : tx.cheap}</em><b>¥1,500</b><small>{tx.perCar}</small></span></button>
        {sel === "B" && (
          <div className={`qf-tpick ${term === "T1" || term === "T2" ? "" : "need"}`}>
            <div className="h">{term === "T1" || term === "T2" ? "✓" : "⚠"} <b>{tx.needT}</b></div><p>{tx.needTs}</p>
            <div className="qf-tcs"><button type="button" className={`tc ${term === "T1" ? "on" : ""}`} onClick={() => setTerm("T1")}><b>T1</b><span>{tx.t1}</span><small>{tx.t1s}</small></button><button type="button" className={`tc t2 ${term === "T2" ? "on" : ""}`} onClick={() => setTerm("T2")}><b>T2</b><span>{tx.t2}</span><small>{tx.t2s}</small></button></div>
            <div className="qf-fin sm"><input value={fq} onChange={(e) => setFq(e.target.value)} placeholder={tx.fPh} autoCapitalize="characters" /><button type="button" onClick={lookFlight}>{tx.fGo}</button></div>
            {fState === "ld" && <p className="qf-fmsg">{tx.fLd}</p>}{fState === "nf" && <p className="qf-fmsg bad">{tx.fNf}</p>}{fState === "not" && <p className="qf-fmsg bad">{tx.fNoT}</p>}
          </div>
        )}
        {sel === "A" && <div className="qf-bill"><div><span>🚗 {tx.free}</span><b>¥0</b></div><div><span>🎫 ¥370 × {N}</span><b>¥{fare.toLocaleString()}</b></div><div className="t"><span>{tx.tot}</span><b>¥{fare.toLocaleString()}</b></div><p>{tx.trainS}</p></div>}
        {sel === "B" && <div className="qf-bill b"><div><span>🛣 {tx.toll}<small>{tx.tollS}</small></span><b>¥1,000</b></div><div><span>⛽ {tx.fuel}<small>{tx.fuelS}</small></span><b>¥500</b></div><div className="t"><span>{tx.tot}（{tx.perCar}）</span><b>¥1,500</b></div></div>}
        {stepsList}
        <button type="button" className="qf-holo" onClick={() => window.open(`${SWITCH_URL}/cabin/air/arrive.html?s=cmp&l=${L}&np=${N}`, "_blank")}>▶ 🎬 {tx.holo}</button>
      </div>
      {foot(tx.next, !sel || (sel === "B" && term !== "T1" && term !== "T2"))}
    </div>);
  } else if (c === "f") {
    body = (<div className="qf-darkp">
      <h1 className="qf-h1">{tx.fQ}</h1><p className="qf-sub">{tx.fSub}</p>
      <div className="qf-fin"><input value={fq} onChange={(e) => setFq(e.target.value)} placeholder={tx.fPh} autoCapitalize="characters" onKeyDown={(e) => { if (e.key === "Enter") lookFlight(); }} /><button type="button" onClick={lookFlight}>✈ {tx.fGo}</button></div>
      {fState === "ld" && <p className="qf-fmsg">{tx.fLd}</p>}{fState === "nf" && <p className="qf-fmsg bad">{tx.fNf}</p>}{fState === "not" && <p className="qf-fmsg bad">{tx.fNoT}</p>}
      {flight && flight.term && <div className="qf-fres"><div className="a"><b>{flight.no}</b><span>{flight.airline ?? ""}</span></div><div className="b">{flight.to && <div><small>{tx.fTo}</small><b>{flight.to}</b></div>}{flight.time && <div><small>{tx.fDep}</small><b>{flight.time}</b></div>}<div className={`tb ${flight.term}`}><small>Terminal</small><b>{flight.term}</b></div></div><p>✓ {tx.fAuto}</p></div>}
      <div className="qf-two"><b>📍 {tx.two}</b><p>{tx.twoS}</p>
        <div className="qf-tcs"><button type="button" className={`tc ${term === "T1" ? "on" : ""}`} onClick={() => setTerm("T1")}><b>T1</b><span>{tx.t1}</span><small>{tx.t1s}</small></button><button type="button" className={`tc t2 ${term === "T2" ? "on" : ""}`} onClick={() => setTerm("T2")}><b>T2</b><span>{tx.t2}</span><small>{tx.t2s}</small></button></div>
        <button type="button" className={`qf-unk ${term === "unk" ? "on" : ""}`} onClick={() => setTerm("unk")}>{tx.tUnk}</button>
      </div>
      {foot(tx.next, !term)}
    </div>);
  } else if (c === "t") {
    const late = !!flight?.time && Math.floor((Number(flight.time.slice(0, 2)) * 60 + Number(flight.time.slice(3)) - 150) / 60) > 10;
    body = (<>
      <h1 className="qf-h1">{tx.tQ}</h1>
      {date ? <p className="qf-sub">{tx.tSub(date)}</p> : <label className="qf-f"><span>{tx.tDate}</span><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>}
      <div className="qf-hours">{HOURS.map((h) => <button key={h} type="button" className={time === h ? "on" : ""} onClick={() => setTime(h)}>{h}</button>)}</div>
      {where === "air" && flight?.time && <div className="qf-hint">{late ? tx.recLate : tx.rec(`${flight.no} ${flight.time}`, recTime(flight.time))}</div>}
      {foot(tx.next, !isWithinTransferServiceHours(time) || !date)}
    </>);
  } else if (c === "l") {
    const row = (t1: string, s1: string | null, v: number, set: (n: number) => void) => (
      <div className="qf-cnt"><b>{t1}{s1 && <small>{s1}</small>}</b><button type="button" className="qf-pm" disabled={v <= 0} onClick={() => set(v - 1)}>−</button><span>{v}</span><button type="button" className="qf-pm" onClick={() => set(v + 1)}>＋</button></div>
    );
    body = (<><h1 className="qf-h1">{tx.lQ}</h1><div className="qf-card">{row("🧳 " + tx.lg, null, lg, setLg)}{row("🎒 " + tx.sm, null, sm, setSm)}{row("🚲 " + tx.sp, tx.spS, sp, setSp)}</div>{foot(tx.next, false)}</>);
  } else if (c === "r") {
    const to = where === "hin" ? tx.toC : where === "none" ? tx.toD : route === "A" ? tx.toA : tx.toB;
    body = (<>
      <h1 className="qf-h1">{tx.rQ}</h1>
      <div className="qf-card"><small className="qf-cap">{tx.rPpl} · {N}</small>{people.map((g, k) => <div key={k} className="qf-pp"><i>✓</i><div>{g.fullName}<small>{g.passportNumber}</small></div></div>)}</div>
      <div className="qf-card"><small className="qf-cap">{tx.rTr}</small>
        <div className="qf-r"><span>{tx.rTo}</span><b>{to}{where === "air" && term && term !== "unk" ? ` · ${term}` : ""}</b></div>
        {where !== "none" && <><div className="qf-r"><span>{tx.rDate}</span><b>{date}</b></div><div className="qf-r"><span>{tx.rTime}</span><b>{time}</b></div><div className="qf-r"><span>{tx.rBag}</span><b>🧳{lg} · 🎒{sm}{sp ? ` · 🚲${sp}` : ""}</b></div></>}
        {where === "air" && <div className="qf-r"><span>¥</span><b>{route === "A" ? `¥${fare.toLocaleString()}（${tx.train}）` : "¥1,500"}</b></div>}
      </div>
      {err && <p className="qf-err">{err}</p>}
      {foot(busy ? tx.sending : tx.send, busy, submit)}
    </>);
  }

  return (
    <div className={`qf ${dark ? "dark" : ""}`}>
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
      {header}
      <main className={`qf-main ${c === "d" ? "nav" : ""}`} key={c}>{body}</main>
      {langSheet}
    </div>
  );
}

const CSS = `
.qf{min-height:100vh;background:linear-gradient(#eef4ff,#fff 160px);color:#0f172a;padding-bottom:110px}
.qf.dark{background:#0b1220;color:#e2e8f0}
.qf-top{position:sticky;top:0;z-index:20;padding:12px 16px 8px;background:rgba(238,244,255,.92);backdrop-filter:blur(8px)}
.qf.dark .qf-top{background:rgba(11,18,32,.92)}
.qf-tr{display:flex;align-items:center;gap:10px}.qf-back{border:0;background:none;font-size:24px;color:#64748b;width:26px;padding:0}
.qf-bar{flex:1;height:6px;border-radius:9px;background:#dbe5f7;overflow:hidden}.qf.dark .qf-bar{background:#1e293b}.qf-bar i{display:block;height:100%;background:linear-gradient(90deg,#2563eb,#60a5fa);border-radius:9px;transition:width .35s}
.qf-lang{display:flex;align-items:center;gap:4px;font-size:13px;padding:6px 11px;border-radius:99px;border:1.5px solid #93c5fd;background:#fff;color:#1d4ed8}.qf.dark .qf-lang{background:#111c31;border-color:#3b82f6;color:#93c5fd}
.qf-who{margin-top:8px;display:flex;gap:6px;flex-wrap:wrap;font-size:12px}.qf-who span{background:#fff;border:1px solid #e2e8f0;border-radius:99px;padding:2px 9px;color:#64748b}.qf-who span.ok{border-color:#a7f3d0;background:#ecfdf5;color:#047857}.qf-who span.now{border-color:#93c5fd;color:#2563eb;font-weight:700}
.qf.dark .qf-who span{background:#111c31;border-color:#334155;color:#cbd5e1}.qf.dark .qf-who span.ok{background:rgba(34,197,94,.15);color:#86efac;border-color:#166534}
.qf-main{padding:14px 18px;animation:qfin .3s ease}.qf-main.nav{padding:0}@keyframes qfin{from{opacity:0;transform:translateX(16px)}to{opacity:1;transform:none}}
.qf-h1{font-size:23px;line-height:1.35;margin:6px 0}.qf.dark .qf-h1{color:#fff}.qf-sub{font-size:14px;color:#64748b;line-height:1.55;margin:0 0 16px}.qf.dark .qf-sub{color:#94a3b8}.qf-k{font-size:12px;font-weight:700;color:#2563eb}
.qf-card{background:#fff;border:1px solid #e2e8f0;border-radius:18px;padding:12px 16px;margin-bottom:12px}
.qf-r{display:flex;justify-content:space-between;gap:10px;padding:8px 0;border-bottom:1px solid #f1f5f9;font-size:14px}.qf-r:last-child{border:0}.qf-r span{color:#64748b}
.qf-rp{height:130px;border-radius:12px;margin:6px 0;background:#e2e8f0 center/cover}
.qf-f{display:flex;flex-direction:column;gap:6px;font-size:13px;color:#64748b;margin-bottom:12px}.qf-f select,.qf-f input{border:1px solid #e2e8f0;border-radius:12px;padding:12px;font-size:16px;background:#fff;color:#0f172a}
.qf-foot{position:fixed;left:0;right:0;bottom:0;z-index:15;padding:12px 18px calc(14px + env(safe-area-inset-bottom));background:linear-gradient(rgba(255,255,255,0),#fff 35%)}.qf-foot.dk{background:linear-gradient(rgba(11,18,32,0),#0b1220 35%)}
.qf-btn{display:block;width:100%;max-width:400px;margin:0 auto;border:0;border-radius:16px;padding:16px;font-size:16px;font-weight:800;color:#fff;background:linear-gradient(90deg,#2563eb,#3b82f6);box-shadow:0 8px 20px -8px rgba(37,99,235,.6)}
.qf-btn:disabled{background:#e2e8f0;color:#94a3b8;box-shadow:none}.qf-foot.dk .qf-btn:disabled{background:#1e293b;color:#64748b}.qf-btn.ghost{background:#fff;color:#2563eb;border:1.5px solid #bfdbfe;box-shadow:none}
.qf-ls{display:flex;gap:6px;overflow-x:auto;margin-bottom:10px}.qf-ls button{flex:none;border:1.5px solid #e2e8f0;background:#fff;border-radius:99px;padding:8px 12px;font-size:13px;font-weight:700;color:#0f172a}.qf-ls button.on{border-color:#2563eb;background:#eff6ff;color:#2563eb}
.qf-nbig{text-align:center;margin:8px 0 20px}.qf-nbig .nn{font-size:72px;font-weight:900;line-height:1;color:#2563eb}.qf-nbig .nl{font-size:26px;letter-spacing:4px;margin-top:6px}
.qf-yn{display:flex;flex-direction:column;gap:10px}
.qf-cnt{display:flex;align-items:center;gap:12px;padding:10px 0;border-bottom:1px solid #f1f5f9}.qf-cnt:last-child{border:0}.qf-cnt b{flex:1;font-size:15px}.qf-cnt b small{display:block;font-weight:400;color:#64748b;font-size:12px}.qf-cnt span{width:28px;text-align:center;font-size:20px;font-weight:800}
.qf-pm{width:40px;height:40px;border-radius:50%;border:1.5px solid #bfdbfe;background:#fff;color:#2563eb;font-size:22px}.qf-pm:disabled{opacity:.3}
.qf-wcs{display:flex;flex-direction:column;gap:12px}.qf-wc{display:flex;align-items:center;gap:14px;text-align:left;background:#fff;border:2px solid #e2e8f0;border-radius:20px;padding:16px;color:#0f172a}.qf-wc b{display:block;font-size:17px}.qf-wc small{display:block;font-size:12.5px;color:#64748b;margin-top:3px;line-height:1.45}.qf-wc .wi{flex:none;width:50px;height:50px;border-radius:16px;display:flex;align-items:center;justify-content:center;background:#eff6ff;font-size:24px}.qf-wc em{margin-left:auto;font-style:normal;font-weight:900;color:#2563eb;font-size:20px}.qf-wc.on{border-color:#2563eb;background:#f5f9ff;box-shadow:0 0 0 4px rgba(37,99,235,.15)}
.qf-map{position:sticky;top:84px;z-index:5;background:#0b1220;overflow:hidden}
.qf-mhud{position:absolute;left:12px;top:12px;background:rgba(15,23,42,.8);color:#fff;font-weight:800;font-size:14px;border-radius:12px;padding:8px 12px}
.qf-mtool{position:absolute;right:12px;top:12px;width:48px;height:40px;border-radius:12px;border:1px solid rgba(255,255,255,.25);background:rgba(15,23,42,.8);color:#fff;font-size:12px;font-weight:800}
.qf-attr{position:absolute;right:8px;bottom:28px;font-size:9px;color:#fff;text-shadow:0 0 3px #000;opacity:.85}
.qf-sheetc{position:relative;z-index:6;margin-top:-22px;background:#0f172a;border-radius:24px 24px 0 0;padding:16px 14px 20px;color:#e2e8f0}
.qf-ro{width:100%;display:flex;align-items:center;gap:12px;text-align:left;background:#111c31;border:1.5px solid #1e293b;border-radius:18px;padding:12px;margin-bottom:10px;color:#e2e8f0}
.qf-ro.on{border-color:var(--c);box-shadow:0 0 0 3px color-mix(in srgb,var(--c) 30%,transparent);background:linear-gradient(135deg,color-mix(in srgb,var(--c) 22%,#111c31),#111c31)}
.qf-ro .ri{width:44px;height:44px;border-radius:14px;display:flex;align-items:center;justify-content:center;background:color-mix(in srgb,var(--c) 22%,transparent);font-size:22px;flex:none}
.qf-ro .rt{flex:1;min-width:0}.qf-ro .rt b{display:block;font-size:16px}.qf-ro .rt small{display:block;font-size:12.5px;color:#94a3b8;margin-top:3px}
.qf-ro .rp{text-align:right}.qf-ro .rp b{display:block;font-size:23px;font-weight:900;color:#fff}.qf-ro .rp small{font-size:10.5px;color:#94a3b8}.qf-ro .rp em{display:inline-block;font-style:normal;font-size:10px;font-weight:800;color:#0f172a;background:var(--c);border-radius:99px;padding:2px 7px}
.qf-tbn{display:flex;align-items:center;gap:10px;background:#1e3a8a;border-radius:14px;padding:9px 12px;margin-bottom:10px}.qf-tbn.T2{background:#5b21b6}.qf-tbn b{font-size:22px;color:#fff}.qf-tbn span{font-size:13px;font-weight:700;color:#e0e7ff}
.qf-tpick{border-radius:18px;padding:12px;background:#111c31;border:1.5px solid #1e293b;margin-bottom:10px}.qf-tpick.need{border-color:#f59e0b;box-shadow:0 0 0 3px rgba(245,158,11,.18)}.qf-tpick .h{color:#fbbf24}.qf-tpick .h b{color:#fff}.qf-tpick p{font-size:12px;color:#94a3b8;margin:4px 0 10px}
.qf-tcs{display:grid;grid-template-columns:1fr 1fr;gap:10px}.qf-tcs .tc{text-align:left;background:#0b1220;border:2px solid #334155;border-radius:18px;padding:12px;color:#e2e8f0}.qf-tcs .tc b{display:block;font-size:30px;font-weight:900;color:#60a5fa;line-height:1}.qf-tcs .tc.t2 b{color:#a78bfa}.qf-tcs .tc span{display:block;font-weight:800;margin-top:4px}.qf-tcs .tc small{display:block;color:#94a3b8;font-size:11.5px}
.qf-tcs .tc.on{border-color:#3b82f6;background:rgba(37,99,235,.18)}.qf-tcs .tc.t2.on{border-color:#8b5cf6;background:rgba(124,58,237,.18)}
.qf-fin{display:flex;gap:8px;margin-top:10px}.qf-fin input{flex:1;min-width:0;background:#0b1220;border:1.5px solid #334155;border-radius:14px;padding:12px;font-size:18px;font-weight:800;color:#fff;text-transform:uppercase}.qf-fin button{border:0;border-radius:14px;padding:0 14px;background:#2563eb;color:#fff;font-weight:800}
.qf-fmsg{font-size:12.5px;color:#93c5fd;margin:8px 0 0}.qf-fmsg.bad{color:#fca5a5}
.qf-bill{background:#111c31;border:1px solid #1e293b;border-radius:16px;padding:10px 14px;font-size:13px;margin-bottom:10px}.qf-bill>div{display:flex;justify-content:space-between;align-items:flex-start;padding:6px 0}.qf-bill span small{display:block;font-size:11px;color:#64748b}
.qf-bill .t{border-top:1px dashed #334155;margin-top:4px;padding-top:9px}.qf-bill .t b{font-size:24px;color:#fff}.qf-bill .t span{color:#86efac;font-weight:700}.qf-bill.b .t span{color:#fcd34d}.qf-bill p{font-size:11.5px;color:#94a3b8;margin:4px 0 0}
.qf-steps{background:#111c31;border:1px solid #1e293b;border-radius:16px;overflow:hidden;margin-bottom:10px}.qf-steps .sh{display:flex;align-items:center;justify-content:space-between;padding:10px 12px;background:#0b1220;font-size:13px}.qf-steps .sh b small{display:block;font-weight:400;opacity:.7;font-size:11px}
.qf-steps .sh button{border:1px solid rgba(255,255,255,.4);background:rgba(255,255,255,.1);color:#fff;border-radius:99px;padding:6px 12px;font-size:12px;font-weight:800}
.qf-steps .stp{display:flex;gap:10px;padding:10px 12px;border-top:1px solid #1e293b}.qf-steps .stp i{font-style:normal;flex:none;width:22px;height:22px;border-radius:50%;background:#1e293b;color:#94a3b8;font-size:12px;font-weight:800;display:flex;align-items:center;justify-content:center}
.qf-steps .stp b{display:block;font-size:13.5px;color:#f1f5f9}.qf-steps .stp small{display:block;font-size:12px;color:#94a3b8}.qf-steps .stp.on{background:rgba(59,130,246,.14)}.qf-steps .stp.on i{background:#2563eb;color:#fff}
.qf-holo{display:block;margin:12px auto 0;background:transparent;border:1px solid #334155;color:#93c5fd;border-radius:99px;padding:9px 16px;font-size:12.5px;font-weight:700}
.qf-darkp .qf-fin input{font-size:22px;padding:16px}
.qf-fres{margin-top:12px;border-radius:18px;padding:14px;background:linear-gradient(135deg,#132447,#111c31);border:1px solid #1e40af}.qf-fres .a b{font-size:22px;color:#fff}.qf-fres .a span{color:#93c5fd;margin-left:8px}
.qf-fres .b{display:flex;gap:8px;margin-top:10px}.qf-fres .b>div{flex:1;background:rgba(2,6,23,.45);border-radius:12px;padding:8px 10px}.qf-fres .b small{display:block;font-size:11px;color:#94a3b8}.qf-fres .b b{color:#fff;font-size:16px}.qf-fres .tb{background:#2563eb!important}.qf-fres .tb.T2{background:#7c3aed!important}.qf-fres p{font-size:12px;color:#86efac;margin:8px 0 0}
.qf-two{margin-top:16px;background:#111c31;border:1px solid #1e293b;border-radius:20px;padding:14px}.qf-two>b{color:#fff}.qf-two p{font-size:12.5px;color:#94a3b8;margin:6px 0 10px}
.qf-unk{width:100%;margin-top:10px;background:transparent;border:1.5px dashed #334155;border-radius:14px;padding:10px;color:#94a3b8;font-weight:700}.qf-unk.on{border-color:#94a3b8;color:#fff}
.qf-hours{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}.qf-hours button{border:1.5px solid #e2e8f0;background:#fff;border-radius:16px;padding:16px 4px;font-size:17px;font-weight:800;color:#0f172a}.qf-hours button.on{border-color:#2563eb;background:#eff6ff;color:#2563eb}
.qf-hint{margin-top:14px;background:#eff6ff;border:1px solid #bfdbfe;color:#1e40af;border-radius:14px;padding:10px 12px;font-size:13px}
.qf-cap{display:block;font-size:12px;color:#64748b;font-weight:700;margin-bottom:4px}.qf-pp{display:flex;gap:10px;align-items:center;padding:6px 0;font-size:14px}.qf-pp i{font-style:normal;width:26px;height:26px;border-radius:50%;background:#10b981;color:#fff;display:flex;align-items:center;justify-content:center}.qf-pp small{display:block;color:#64748b;font-size:12px}
.qf-err{background:#fef2f2;border:1px solid #fecaca;color:#b91c1c;border-radius:12px;padding:10px;font-size:13px}
.qf-sheet{position:fixed;inset:0;z-index:60;background:rgba(2,6,23,.5);display:flex;align-items:flex-end;justify-content:center}.qf-sbox{width:100%;max-width:430px;background:#fff;color:#0f172a;border-radius:24px 24px 0 0;padding:8px 16px calc(20px + env(safe-area-inset-bottom))}.qf-sbox h3{font-size:16px;margin:4px 0 10px}
.qf-grab{width:40px;height:5px;border-radius:9px;background:#cbd5e1;margin:4px auto 12px}.qf-lrow{width:100%;display:flex;align-items:center;justify-content:space-between;border:1.5px solid #e2e8f0;background:#fff;border-radius:14px;padding:14px;margin-bottom:8px;font-size:17px;color:#0f172a}.qf-lrow.on{border-color:#2563eb;background:#eff6ff}.qf-lrow em{font-style:normal;color:#2563eb;font-weight:900}
`;
