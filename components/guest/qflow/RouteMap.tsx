"use client";

// 質問形式の登録: 行き方の地図（国土地理院の写真・地図をもとにした 1 枚の画像 + ルートの線）。
// 座標は ズーム13 のタイル (x 7172, y 3260) から数えた画像の点 (1024×768)。3D は使わない（軽い）。

import { useEffect, useRef, useState } from "react";
import type { TX } from "./text";

type Tx = (typeof TX)["ja"];
export type Sel = "A" | "B" | "";

const RT_A1 = "M855 489 L842 478 L812 446 L790 418 L765 380 L742 344 L722 314 L708 294";
const RT_A2 = "M708 294 L676 262 L602 188 L532 116 L514 88 Q500 64 474 72 L432 94 L396 118";
const RT_B = "M855 489 L835 455 L800 405 L770 362 L735 318 L712 296 L680 262 L602 185 L528 108 L512 84 Q497 62 470 70 L432 92 L398 118";
const RT_B2 = "M432 92 L380 96 L316 100";
const RT_T2BUS = "M396 118 L360 108 L316 100";
export const STEP_PTS: Record<"A" | "B", [number, number, number][]> = {
  A: [[855, 489, 300], [708, 294, 200], [708, 294, 140], [650, 240, 330], [396, 118, 260]],
  B: [[855, 489, 300], [770, 362, 360], [600, 186, 330], [380, 112, 240]],
};

function fit(sel: Sel, R: number): number[] {
  const bb = sel === "A" ? [370, 50, 900, 520] : sel === "B" ? [280, 45, 900, 520] : [270, 20, 960, 560];
  let [x0, y0, x1, y1] = bb;
  const ww = x1 - x0, hh = y1 - y0;
  x0 -= ww * 0.06; x1 += ww * 0.06; y0 -= hh * 0.16; y1 += hh * 0.14;
  let w = x1 - x0, h = y1 - y0;
  if (w / h < R) { const nw = h * R; x0 -= (nw - w) / 2; w = nw; } else { const nh = w / R; y0 -= (nh - h) / 2; h = nh; }
  return [x0, y0, w, h];
}

export default function RouteMap({ sel, term, tx, n, fare, step, onPick }: { sel: Sel; term: string | null; tx: Tx; n: number; fare: number; step: number; onPick: (s: "A" | "B") => void }) {
  const [sat, setSat] = useState(true);
  const svgRef = useRef<SVGSVGElement>(null);
  const vbRef = useRef<number[] | null>(null);
  const [size, setSize] = useState({ w: 390, h: 400 });

  useEffect(() => {
    const W = Math.min(430, document.documentElement.clientWidth), H = Math.max(320, Math.min(460, window.innerHeight * 0.48));
    setSize({ w: W, h: H });
  }, []);
  const R = size.w / size.h;
  const target = step >= 0 && sel ? (() => { const p = STEP_PTS[sel][Math.min(step, STEP_PTS[sel].length - 1)]; const w = p[2], h = w / R; return [p[0] - w / 2, p[1] - h / 2, w, h]; })() : fit(sel, R);
  const k = target[2] / 720;

  // なめらかにズーム
  useEffect(() => {
    const svg = svgRef.current; if (!svg) return;
    const from = vbRef.current ?? target, to = target, t0 = performance.now(), D = 800;
    let raf = 0;
    const f = (now: number) => {
      const q = Math.min(1, (now - t0) / D), e = q < 0.5 ? 4 * q * q * q : 1 - Math.pow(-2 * q + 2, 3) / 2;
      const v = from.map((x, i) => x + (to[i] - x) * e);
      svg.setAttribute("viewBox", v.join(" ")); vbRef.current = v;
      if (q < 1) raf = requestAnimationFrame(f);
    };
    raf = requestAnimationFrame(f);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target.join(",")]);

  const A = sel === "A", B = sel === "B", t2 = term === "T2";
  const line = (d: string, c: string, on: boolean, dim: boolean, key: string) => (
    <g key={key} opacity={dim ? 0.35 : 1}>
      {on && <path d={d} stroke={c} strokeWidth={24 * k} opacity={0.25} fill="none" strokeLinecap="round" strokeLinejoin="round" />}
      <path d={d} stroke={dim ? "#94a3b8" : "#fff"} strokeWidth={11 * k} fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <path d={d} stroke={dim ? "#64748b" : c} strokeWidth={7 * k} fill="none" strokeLinecap="round" strokeLinejoin="round" />
      {on && (
        <path d={d} stroke="#fff" strokeWidth={3.2 * k} fill="none" strokeDasharray={`${0.1 * k} ${20 * k}`} strokeLinecap="round">
          <animate attributeName="stroke-dashoffset" from={40.2 * k} to={0} dur=".7s" repeatCount="indefinite" />
        </path>
      )}
    </g>
  );
  const car = (d: string, dur: number, c: string) => (
    <g>
      <circle r={17 * k} fill={c} opacity={0.3} />
      <circle r={11 * k} fill="#fff" /><circle r={7 * k} fill={c} />
      <animateMotion dur={`${dur}s`} repeatCount="indefinite" path={d} />
    </g>
  );
  const place = (x: number, y: number, c: string, txt: string, side: "l" | "r" | "t" | "b", big?: boolean) => {
    const fs = (big ? 18 : 15) * k, w = txt.length * fs * 0.62 + fs * 1.4, h = fs * 1.75;
    const dx = side === "r" ? 16 * k : side === "l" ? -16 * k - w : -w / 2, dy = side === "t" ? -h - 16 * k : side === "b" ? 16 * k : -h / 2;
    return (
      <g key={txt + x}>
        <circle cx={x} cy={y} r={(big ? 13 : 10) * k} fill={c} stroke="#fff" strokeWidth={3.5 * k} />
        <g transform={`translate(${x + dx} ${y + dy})`}>
          <rect width={w} height={h} rx={h / 2} fill="rgba(15,23,42,.82)" stroke="rgba(255,255,255,.22)" strokeWidth={1.2 * k} />
          <text x={fs * 0.7} y={h / 2 + fs * 0.36} fontSize={fs} fontWeight={700} fill="#fff">{txt}</text>
        </g>
      </g>
    );
  };
  const bub = (x: number, y: number, c: string, l1: string, l2: string, on: boolean, dim: boolean, pick: "A" | "B") => (
    <g transform={`translate(${x} ${y}) scale(${k * (on ? 1.08 : 0.92)})`} opacity={dim ? 0.55 : 1} style={{ cursor: "pointer" }} onClick={() => onPick(pick)}>
      <path d="M0 0 L-9 -14 H-74 a12 12 0 0 1 -12 -12 V-66 a12 12 0 0 1 12 -12 H74 a12 12 0 0 1 12 12 V-26 a12 12 0 0 1 -12 12 H9 Z" fill={on ? c : "#fff"} stroke={on ? "#fff" : c} strokeWidth={3} />
      <text x={-72} y={-50} fontSize={16} fontWeight={800} fill={on ? "#fff" : "#0f172a"}>{l1}</text>
      <text x={-72} y={-24} fontSize={24} fontWeight={900} fill={on ? "#fff" : "#0f172a"}>{l2}</text>
    </g>
  );
  const tag = (x: number, y: number, c: string, t1: string, t2s: string) => (
    <g transform={`translate(${x} ${y}) scale(${k})`}>
      <rect width={Math.max(t1.length * 14, t2s.length * 18) + 36} height={62} rx={14} fill="rgba(15,23,42,.9)" stroke={c} strokeWidth={2.5} />
      <text x={16} y={24} fontSize={14} fontWeight={700} fill={c}>{t1}</text>
      <text x={16} y={49} fontSize={21} fontWeight={900} fill="#fff">{t2s}</text>
    </g>
  );
  const mins = t2 ? 18 : 15;
  const isZh = tx.A.includes("临"), isJa = tx.A.includes("りんくう");
  const tA = isZh ? `电车 · ${n} 位` : isJa ? `電車 · ${n}名` : `Train · ${n}`;
  const tB = isZh ? `开车直达 · ${mins} 分钟` : isJa ? `車で直接 · ${mins}分` : `Drive · ${mins} min`;

  return (
    <div className="qf-map" style={{ height: size.h }}>
      <svg ref={svgRef} viewBox={target.join(" ")} preserveAspectRatio="xMidYMid meet" style={{ width: "100%", height: "100%", display: "block" }}>
        <image href={sat ? "/q/sat14.webp" : "/q/map_pale.webp"} x={0} y={0} width={1024} height={768} preserveAspectRatio="none" />
        <rect x={0} y={0} width={1024} height={768} fill={sat ? "#0b1220" : "#fff"} opacity={sat ? (sel ? 0.38 : 0.22) : sel ? 0.3 : 0} />
        {line(RT_A1, "#22c55e", A, B, "a1")}{line(RT_A2, "#3b82f6", A, B, "a2")}{line(RT_B, "#f59e0b", B, A, "b")}
        {B && t2 && line(RT_B2, "#f59e0b", true, false, "b2")}{A && t2 && line(RT_T2BUS, "#a78bfa", true, false, "bus")}
        {A && car(RT_A1 + " " + RT_A2.replace("M", " L"), 9, "#22c55e")}{B && car(RT_B + (t2 ? " L380 96 L316 100" : ""), 8, "#f59e0b")}
        {place(708, 294, "#e2e8f0", tx.rk, "l", A)}
        {place(396, 118, t2 ? "#64748b" : "#3b82f6", tx.T1n, "b", !t2)}
        {place(316, 100, t2 ? "#a78bfa" : "#64748b", tx.T2n, "t", t2)}
        {place(855, 489, "#22c55e", "Crane Nest", "b", true)}
        {bub(B ? 470 : 540, A ? 255 : 215, "#2563eb", tA, `¥${fare.toLocaleString()}`, A, B, "A")}
        {bub(B ? 800 : 840, B ? 345 : 330, "#f59e0b", tB, "¥1,500", B, A, "B")}
        {B && tag(575, 180, "#f59e0b", tx.toll, "¥1,000")}
        {A && tag(735, 370, "#22c55e", tx.free, "¥0")}
      </svg>
      <div className="qf-mhud">{tx.dHud}</div>
      <button type="button" className="qf-mtool" onClick={() => setSat((v) => !v)}>{sat ? "MAP" : "SAT"}</button>
      <div className="qf-attr">{sat ? "写真" : "地図"}：国土地理院（加工）</div>
    </div>
  );
}
