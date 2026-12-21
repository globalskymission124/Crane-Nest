import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/server/admin";
import { noStore } from "@/lib/server/session";

// =========================================================
// 登録完了画面の「ご家族の登録」（追加だけ。今までの予約の保存 /api/guest/booking は変えない）
//
//  POST { kind: "guests", token, entries: [...] }
//    → 同じ合言葉のいちばん新しい送迎予約に「同行者」として追加する（今の同行者と同じ形で保存）。
//      お見送り予約は増やさない。同じパスポート番号の人は 1 人（guests は旅券番号で 1 行）。
//  POST { kind: "infant", token, name, birthdate, parent }
//    → 自分のパスポートがない赤ちゃん・お子さま（transfer_request_infants: migration 0042）
//
//  合言葉の予約がチェックアウトを過ぎていたら使えない（家族 QR の期限）。
// =========================================================

export const runtime = "nodejs";

const TOKEN_RE = /^[a-f0-9]{24,128}$/i;
const PHOTO_PATH_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$/i;
const SWITCH_URL = (process.env.NEXT_PUBLIC_SWITCH_URL || "https://crane-interigent-switch.vercel.app").replace(/\/$/, "");
const MAX = 12;

interface EntryIn { fullName?: string; passportNumber?: string; phoneNumber?: string; address?: string; nationality?: string | null; photoPath?: string | null }

const fail = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status, headers: noStore });
const str = (v: unknown, max = 200) => String(v ?? "").trim().slice(0, max);

/** 合言葉の予約がまだ有効か（Crane-Interigent-Switch に聞く）。聞けないときは通す（合言葉は推測できない長さ） */
async function tokenAlive(token: string): Promise<boolean> {
  try {
    const ctl = new AbortController();
    const id = setTimeout(() => ctl.abort(), 5000);
    const r = await fetch(`${SWITCH_URL}/api/cn/prefill?r=${encodeURIComponent(token)}`, { cache: "no-store", signal: ctl.signal });
    clearTimeout(id);
    return r.status !== 404;
  } catch {
    return true;
  }
}

/** /api/guest/booking と同じ保存のしかた（旅券番号で 1 行。新しい写真があるときだけ写真を更新） */
async function saveGuest(entry: EntryIn): Promise<string | null> {
  const fullName = str(entry.fullName, 120);
  const passportNumber = str(entry.passportNumber, 20).toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!fullName || !passportNumber) return null;
  const photoPath = entry.photoPath && PHOTO_PATH_RE.test(entry.photoPath) ? entry.photoPath : null;
  const payload: Record<string, unknown> = {
    passport_number: passportNumber,
    full_name: fullName,
    phone_number: str(entry.phoneNumber, 40) || null,
    address: str(entry.address, 300) || null,
  };
  const nat = str(entry.nationality, 2).toUpperCase();
  if (/^[A-Z]{2}$/.test(nat)) payload.nationality = nat;
  if (photoPath) payload.passport_image_url = photoPath;

  const db = supabaseAdmin();
  const { data: existing, error: lookupError } = await db.from("guests").select("id").eq("passport_number", passportNumber).maybeSingle();
  if (lookupError) throw new Error("既存パスポート情報の確認に失敗しました");
  const noNat = (e: { message?: string } | null) => !!e && /nationality/i.test(e.message || "");
  if (existing?.id) {
    let { error } = await db.from("guests").update(payload).eq("id", existing.id);
    if (noNat(error)) { delete payload.nationality; ({ error } = await db.from("guests").update(payload).eq("id", existing.id)); }
    if (error) console.warn("[party] guest update skipped:", error.message);
    return existing.id as string;
  }
  let { data: row, error } = await db.from("guests").insert(payload).select("id").single();
  if (noNat(error)) { delete payload.nationality; ({ data: row, error } = await db.from("guests").insert(payload).select("id").single()); }
  if (error || !row) throw new Error("パスポート情報の保存に失敗しました");
  return row.id as string;
}

async function latestTransfer(token: string): Promise<string | null> {
  const { data } = await supabaseAdmin()
    .from("transfer_requests")
    .select("id")
    .eq("reservation_token", token)
    .neq("status", "cancelled")
    .order("created_at", { ascending: false })
    .limit(1);
  return (data?.[0]?.id as string | undefined) ?? null;
}

/** 赤ちゃんの表 (migration 0042) がもう作られているか。まだなら画面に「赤ちゃん」の入口を出さない */
export async function GET() {
  try {
    const { error } = await supabaseAdmin().from("transfer_request_infants").select("id", { head: true, count: "exact" }).limit(1);
    return NextResponse.json({ ok: true, infants: !error }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: true, infants: false }, { headers: noStore });
  }
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  if (!body) return fail("BAD_REQUEST");
  const token = str(body.token, 128);
  if (!TOKEN_RE.test(token)) return fail("NO_TOKEN");
  if (!(await tokenAlive(token))) return fail("EXPIRED", 410);

  try {
    const trId = await latestTransfer(token);

    if (body.kind === "infant") {
      const name = str(body.name, 120);
      const bd = str(body.birthdate, 10);
      if (!name) return fail("NO_NAME");
      if (bd && !/^\d{4}-\d{2}-\d{2}$/.test(bd)) return fail("BAD_DATE");
      const { error } = await supabaseAdmin().from("transfer_request_infants").insert({
        reservation_token: token,
        transfer_request_id: trId,
        full_name: name,
        birthdate: bd || null,
        parent_name: str(body.parent, 120) || null,
      });
      if (error && error.code !== "23505") {
        console.error("[party] infant insert failed:", error.message);
        return fail("SAVE_FAILED", 500);
      }
      return NextResponse.json({ ok: true }, { headers: noStore });
    }

    if (body.kind === "guests") {
      if (!trId) return fail("NO_BOOKING");
      const entries: EntryIn[] = Array.isArray(body.entries) ? body.entries.slice(0, MAX) : [];
      if (!entries.length) return fail("NO_ENTRY");
      const ids: string[] = [];
      const failed: string[] = [];
      for (const e of entries) {
        try {
          const id = await saveGuest(e);
          if (id) ids.push(id);
          else failed.push(str(e.fullName) || "?");
        } catch (err) {
          console.warn("[party] guest failed:", (err as Error).message);
          failed.push(str(e.fullName) || "?");
        }
      }
      if (ids.length) {
        const { error } = await supabaseAdmin()
          .from("transfer_request_guests")
          .upsert(
            [...new Set(ids)].map((guestId) => ({ transfer_request_id: trId, guest_id: guestId, is_primary: false })),
            { onConflict: "transfer_request_id,guest_id", ignoreDuplicates: true }
          );
        if (error) {
          console.error("[party] link failed:", error.message);
          return fail("SAVE_FAILED", 500);
        }
      }
      if (failed.length) return NextResponse.json({ ok: false, error: "PARTIAL", failed, added: ids.length }, { status: 500, headers: noStore });
      return NextResponse.json({ ok: true, added: ids.length }, { headers: noStore });
    }

    return fail("BAD_KIND");
  } catch (e) {
    console.error("[party] failed:", (e as Error).message);
    return fail("SAVE_FAILED", 500);
  }
}
