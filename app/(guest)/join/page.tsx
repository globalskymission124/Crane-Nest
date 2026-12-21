"use client";

// =========================================================
// 家族 QR の行き先: /join?r=<予約の合言葉>（追加だけの新しいページ）
//   今のパスポート撮影の画面をそのまま使い、同じ予約の同行者として追加する。
//   お見送り送迎の入力はしない（代表者の予約がそのまま使われる）。
//   代表者がまだ登録していなければ、いつもの登録ページ（/?r=）へ案内する。
// =========================================================

import { useEffect, useState } from "react";
import { CheckCircle2, Loader2 } from "lucide-react";
import PassportUploadStep from "@/components/guest/PassportUploadStep";
import GroupPanel from "@/components/guest/GroupPanel";
import ConciergeButton from "@/components/guest/ConciergeButton";
import LanguageSwitcher from "@/components/guest/LanguageSwitcher";
import { useTranslation } from "@/lib/i18n/LanguageProvider";
import { getReservationToken } from "@/lib/craneLink";
import { addPartyGuests } from "@/lib/craneParty";
import type { PassportFormData } from "@/lib/types";

const T: Record<string, { done: string; doneSub: string; saving: string; noToken: string; expired: string; noBooking: string; goMain: string; failed: string; retry: string }> = {
  ja: { done: "登録しました", doneSub: "ご協力ありがとうございます。", saving: "保存しています…", noToken: "この QR コードは使えません。スタッフにお知らせください。", expired: "この予約の登録期間は終了しました。", noBooking: "まだ代表の方の登録がありません。こちらから登録してください。", goMain: "登録ページを開く", failed: "保存できませんでした。もう一度お試しください。", retry: "もう一度" },
  en: { done: "Registered", doneSub: "Thank you for your cooperation.", saving: "Saving…", noToken: "This QR code can't be used. Please tell our staff.", expired: "Registration for this booking has ended.", noBooking: "The main guest hasn't registered yet. Please register here.", goMain: "Open registration", failed: "Could not save. Please try again.", retry: "Try again" },
  zh: { done: "登记完成", doneSub: "感谢您的配合。", saving: "正在保存…", noToken: "此二维码无法使用，请告知工作人员。", expired: "本预约的登记已结束。", noBooking: "预订人还没有登记，请在这里登记。", goMain: "打开登记页面", failed: "保存失败，请再试一次。", retry: "再试一次" },
  ko: { done: "등록되었습니다", doneSub: "협조해 주셔서 감사합니다.", saving: "저장 중…", noToken: "이 QR 코드는 사용할 수 없습니다. 직원에게 알려 주세요.", expired: "이 예약의 등록 기간이 끝났습니다.", noBooking: "대표자 등록이 아직 없습니다. 여기에서 등록해 주세요.", goMain: "등록 페이지 열기", failed: "저장하지 못했습니다. 다시 시도해 주세요.", retry: "다시 시도" },
};

type St = "form" | "saving" | "done" | "error";

export default function JoinPage() {
  const { locale } = useTranslation();
  const t = T[locale] ?? T.en;
  const [token, setToken] = useState<string | null | undefined>(undefined);
  const [st, setSt] = useState<St>("form");
  const [err, setErr] = useState("");
  const [n, setN] = useState(0);

  useEffect(() => { setToken(getReservationToken()); }, []);

  if (token === undefined) return null;
  if (!token) return <p className="px-6 py-16 text-center text-sm text-slate-500">{t.noToken}</p>;

  const onNext = async (data: PassportFormData) => {
    setSt("saving");
    const r = await addPartyGuests(data, token);
    if (r.ok) { setSt("done"); setN((x) => x + 1); return; }
    setErr(r.error || "");
    setSt("error");
  };

  if (st === "saving")
    return (
      <div className="flex min-h-[480px] flex-col items-center justify-center gap-3 text-slate-400">
        <Loader2 className="h-8 w-8 animate-spin text-brand-500" />
        <p className="text-sm">{t.saving}</p>
      </div>
    );

  if (st === "error")
    return (
      <div className="flex min-h-[480px] flex-col justify-center gap-4 px-6 text-center">
        <p className="text-sm text-slate-600">{err === "EXPIRED" ? t.expired : err === "NO_BOOKING" ? t.noBooking : t.failed}</p>
        {err === "NO_BOOKING" ? (
          <a href={`/?r=${encodeURIComponent(token)}`} className="rounded-xl bg-brand-600 py-3 text-sm font-semibold text-white">{t.goMain}</a>
        ) : err !== "EXPIRED" ? (
          <button type="button" onClick={() => setSt("form")} className="rounded-xl bg-slate-900 py-3 text-sm font-semibold text-white">{t.retry}</button>
        ) : null}
      </div>
    );

  if (st === "done")
    return (
      <div className="flex flex-col px-5 py-6">
        <div className="mb-2 flex justify-end"><LanguageSwitcher /></div>
        <header className="mb-6 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-br from-emerald-400 to-emerald-600 text-white shadow-md shadow-emerald-600/30">
            <CheckCircle2 className="h-8 w-8" />
          </div>
          <h1 className="mt-3 text-xl font-bold">{t.done}</h1>
          <p className="mt-2 text-sm text-slate-500">{t.doneSub}</p>
        </header>
        <GroupPanel className="mb-5" refreshKey={n} />
        <ConciergeButton />
      </div>
    );

  return <PassportUploadStep onNext={onNext} />;
}
