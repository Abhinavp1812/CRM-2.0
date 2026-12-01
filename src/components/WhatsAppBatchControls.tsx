"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

interface Props {
  /** ISO time of the latest batch, if any. */
  latestAt: string | null;
  latestIsToday: boolean;
  /** What the next click will pick, per list. */
  next: { label: string; count: number; newRound: boolean }[];
  /** Which list this click uses / the next one. */
  note?: string;
  /** One button per list, to generate that list on demand (the rotation is not moved). */
  picks?: { key: string; label: string; count: number; newRound: boolean }[];
  /** Customers due today (last booking 25 days ago), added to any batch. */
  last25?: number;
}

/** "Generate nudges for today" + undo of the latest batch. */
export default function WhatsAppBatchControls({ latestAt, latestIsToday, next, note, picks = [], last25 = 0 }: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const total = next.reduce((n, x) => n + x.count, 0);

  async function generate(pick?: { key: string; label: string; count: number }) {
    if (pick) {
      const extra = last25 ? ` + ${last25} due today (last booking 25 days ago)` : "";
      if (!confirm(`Generate the next ${pick.count} from "${pick.label}"${extra}?

The daily rotation stays where it is.`)) return;
    } else if (latestIsToday && !confirm("A batch was already generated today. Generate the NEXT one as well? (It moves on to the next list.)")) return;
    setBusy(pick ? "pick:" + pick.key : "gen");
    setError(null);
    try {
      const res = await fetch("/api/admin/whatsapp/today", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(pick ? { group: pick.key } : {}),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed");
      if (data.skippedReason) throw new Error(data.skippedReason);
      router.push("/admin/whatsapp/today");
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(null);
    }
  }

  async function undo() {
    if (!latestAt) return;
    if (!confirm("Undo the latest batch? Its customers go back to the front of their lists and are removed from the Nudge log. Only do this if you have NOT sent it from Anantya.")) return;
    setBusy("undo");
    setError(null);
    try {
      const res = await fetch("/api/admin/whatsapp/today?at=" + encodeURIComponent(latestAt), { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed");
      router.push("/admin/whatsapp/today");
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-4 mb-5">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => generate()}
          disabled={busy !== null || total === 0}
          className="px-5 py-2.5 text-sm font-semibold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 disabled:opacity-50"
        >
          {busy === "gen" ? "Generating…" : "🎯 Generate nudges for today"}
        </button>
        {latestAt && (
          <button type="button" onClick={undo} disabled={busy !== null} className="px-3 py-2 text-xs text-rose-700 border border-rose-200 bg-rose-50 rounded-lg hover:bg-rose-100 disabled:opacity-50">
            {busy === "undo" ? "Undoing…" : "Undo latest batch"}
          </button>
        )}
        {error && <span className="text-sm text-red-600 font-medium">{error}</span>}
      </div>
      {note && <p className="text-sm font-medium text-slate-700 mt-3">{note}</p>}
      <p className="text-xs text-slate-500 mt-1">
        Clicking the button now gives: {next.map((x, i) => (
          <span key={x.label}>
            {i > 0 && " · "}
            {x.label} <b className="text-slate-700">{x.count.toLocaleString("en-IN")}</b>
            {x.newRound && <span className="text-violet-700"> (starts a new round)</span>}
          </span>
        ))}{" "}
        = <b className="text-slate-700">{total.toLocaleString("en-IN")}</b> customers
      </p>
      {picks.length > 0 && (
        <div className="mt-4 pt-3 border-t border-gray-100">
          <p className="text-xs font-semibold text-slate-600 mb-2">
            Or generate a specific list now <span className="font-normal text-slate-400">(next customers from that list{last25 ? ` + ${last25} due today` : ""} - doesn&apos;t change the daily rotation)</span>
          </p>
          <div className="flex flex-wrap gap-2">
            {picks.map((p) => (
              <button
                key={p.key}
                type="button"
                onClick={() => generate(p)}
                disabled={busy !== null || p.count === 0}
                title={p.count === 0 ? "Everyone in this list is in the cooldown right now" : p.newRound ? "Everyone has had a turn - this starts a new round" : undefined}
                className="px-3 py-1.5 text-sm rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 disabled:opacity-40"
              >
                {busy === "pick:" + p.key ? "Generating…" : (
                  <>
                    {p.label} <b>{p.count}</b>
                    {p.newRound && <span className="text-violet-700 text-xs"> · new round</span>}
                  </>
                )}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
