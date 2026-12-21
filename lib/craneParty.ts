// =========================================================
// 案B「ご家族みんな登録できたか」（登録完了画面・家族 QR のページ用。追加だけ）
//  - 進み具合は Crane-Interigent-Switch の /api/cn/group から（来る人数は予約の人数・ドライバーの ＋／−）
//  - 追加の登録はこのサイトの /api/guest/party へ（お見送り予約は増やさない）
// =========================================================
import { getReservationToken } from "./craneLink";
import { uploadPassportPhoto } from "./guestBooking";
import type { GuestEntry, PassportFormData } from "./types";

const SWITCH_URL = (process.env.NEXT_PUBLIC_SWITCH_URL || "https://crane-interigent-switch.vercel.app").replace(/\/$/, "");

export interface PartyState {
  expected: number | null;
  count: number;
  done: boolean;
  people: { n: string; k: "p" | "i" }[];
  room: { name: string; kanji: string | null; en?: string; building?: string } | null;
  checkOut: string | null;
}

/** 進み具合。合言葉が無い・期限切れ・読めないときは null */
export async function fetchParty(token = getReservationToken()): Promise<PartyState | null> {
  if (!token) return null;
  try {
    const r = await fetch(`${SWITCH_URL}/api/cn/group?r=${encodeURIComponent(token)}`, { cache: "no-store" });
    if (!r.ok) return null;
    const j = await r.json();
    if (!j?.ok) return null;
    return {
      expected: typeof j.expected === "number" && j.expected > 0 ? j.expected : null,
      count: Number(j.count) || 0,
      done: !!j.done,
      people: Array.isArray(j.people) ? j.people : [],
      room: j.room ?? null,
      checkOut: j.checkOut ?? null,
    };
  } catch {
    return null;
  }
}

async function post(body: Record<string, unknown>): Promise<{ ok: boolean; error?: string }> {
  try {
    const r = await fetch("/api/guest/party", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    return r.ok && j?.ok ? { ok: true } : { ok: false, error: String(j?.error || "SAVE_FAILED") };
  } catch {
    return { ok: false, error: "NETWORK" };
  }
}

/** パスポート撮影の画面 (PassportUploadStep) の結果を、同じ予約の同行者として追加する */
export async function addPartyGuests(data: PassportFormData, token = getReservationToken()): Promise<{ ok: boolean; error?: string }> {
  if (!token) return { ok: false, error: "NO_TOKEN" };
  const all: GuestEntry[] = [
    { fullName: data.fullName, passportNumber: data.passportNumber, phoneNumber: data.phoneNumber, address: data.address, nationality: data.nationality ?? null, passportImageUrl: data.passportImageUrl, photoPath: data.photoPath ?? null },
    ...(data.companions ?? []),
  ].filter((e) => e.fullName?.trim() && e.passportNumber?.trim());
  const entries = [];
  for (const e of all) {
    let photoPath = e.photoPath ?? null;
    if (!photoPath && e.passportImageUrl) {
      const { url } = await uploadPassportPhoto(e.passportImageUrl);
      if (!url) return { ok: false, error: "PHOTO" };
      photoPath = url;
    }
    entries.push({ fullName: e.fullName, passportNumber: e.passportNumber, phoneNumber: e.phoneNumber || "", address: e.address || "", nationality: e.nationality || null, photoPath });
  }
  return post({ kind: "guests", token, entries });
}

/** 自分のパスポートがない赤ちゃん・お子さま */
export function addPartyInfant(name: string, birthdate: string, parent: string, token = getReservationToken()) {
  if (!token) return Promise.resolve({ ok: false, error: "NO_TOKEN" });
  return post({ kind: "infant", token, name, birthdate, parent });
}

/** 家族 QR のリンク（このサイトの /join?r=<合言葉>） */
export function familyLink(token = getReservationToken()): string | null {
  if (!token || typeof window === "undefined") return null;
  return `${window.location.origin}/join?r=${encodeURIComponent(token)}`;
}

/** 赤ちゃんの入口を出してよいか（表がまだ無ければ出さない） */
export async function infantsReady(): Promise<boolean> {
  try {
    const r = await fetch("/api/guest/party", { cache: "no-store" });
    const j = await r.json();
    return !!j?.infants;
  } catch {
    return false;
  }
}
