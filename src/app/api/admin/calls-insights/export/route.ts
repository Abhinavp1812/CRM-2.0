import { auth } from "@/auth";
import * as XLSX from "xlsx";
import {
  CALL_PERIODS, callPeriodOf, loadCallData, callRows, periodRows, categoryCounts, responseKeys, responseOf, responseText,
  matchesMetric, isMetric, monthsBefore, sortCallRows, type CallRow,
} from "@/lib/callInsights";
import { SEGMENTS, segmentInfo, isSegmentKey } from "@/lib/segments";
import { formatDateIN, todayIsoIST } from "@/lib/formatDate";

export const maxDuration = 60;

type Row = Record<string, string | number>;

function addSheet(wb: XLSX.WorkBook, name: string, rows: Row[]) {
  const ws = XLSX.utils.json_to_sheet(rows.length ? rows : [{ Note: "Nothing for these filters" }]);
  ws["!cols"] = Object.keys(rows[0] ?? { Note: "" }).map((h) => ({ wch: Math.max(12, Math.min(40, h.length + 4)) }));
  XLSX.utils.book_append_sheet(wb, ws, name);
}

const customerRows = (rows: CallRow[]): Row[] =>
  sortCallRows(rows).map((r) => ({
    Customer: r.name || "",
    Phone: r.phone,
    City: r.city || "",
    Category: segmentInfo(r.segment).label,
    Owner: r.ownerName || "",
    "Last booking / registration": formatDateIN(r.activeDay),
    Called: r.called ? "Yes" : "No",
    "Calls made": r.calls,
    "First call": r.firstAt ? formatDateIN(r.firstAt) : "",
    "Last call": r.lastAt ? formatDateIN(r.lastAt) : "",
    "Latest remark": r.remark || "",
    "Remark by": r.remarkBy || "",
    Result: responseOf(r) ? responseText(responseOf(r)!) : "Not called",
    "Booked on": r.bookedOn ? formatDateIN(r.bookedOn) : "",
  }));

export async function GET(req: Request) {
  const session = await auth();
  if (session?.user?.role !== "ADMIN") return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 });

  const sp = new URL(req.url).searchParams;
  const metric = sp.get("m");
  const seg = sp.get("seg");
  const data = await loadCallData();
  const everyone = callRows(data);
  const wb = XLSX.utils.book_new();
  let name = "calls-insights";

  if (metric) {
    // The list behind one number on the page.
    const period = callPeriodOf(sp.get("p") ?? undefined);
    if (!period || !isMetric(metric)) return new Response(JSON.stringify({ error: "Unknown list" }), { status: 400 });
    const rows = periodRows(everyone, monthsBefore(data.today, period.months)).filter(
      (r) => matchesMetric(r, metric) && (!isSegmentKey(seg) || r.segment === seg)
    );
    addSheet(wb, "Customers", customerRows(rows));
    name += `-${period.key}-${metric.replace(/[^a-z0-9]+/gi, "-")}${isSegmentKey(seg) ? "-" + seg : ""}`;
  } else {
    const periods = CALL_PERIODS.map((p) => {
      const from = monthsBefore(data.today, p.months);
      return { ...p, from, rows: periodRows(everyone, from) };
    });
    addSheet(
      wb,
      "Summary",
      periods.flatMap((p) =>
        categoryCounts(p.rows).map((c) => ({
          Period: p.label,
          "Last booking / registration since": formatDateIN(p.from),
          Category: c.label,
          Customers: c.customers,
          Called: c.called,
          "Left (not called)": c.left,
          "Calls made": c.calls,
          "Booked after call": c.booked,
          "Not interested": c.not_interested,
          "Other / follow-up": c.other,
        }))
      )
    );
    addSheet(
      wb,
      "Remarks",
      periods.flatMap((p) =>
        responseKeys(p.rows).map((k) => {
          const of = p.rows.filter((r) => responseOf(r) === k);
          return {
            Period: p.label,
            "Result / remark": responseText(k),
            ...Object.fromEntries(SEGMENTS.map((s) => [s.label, of.filter((r) => r.segment === s.key).length])),
            Total: of.length,
          };
        })
      )
    );
    // Every called customer of the last year, with what happened.
    addSheet(wb, "Called customers", customerRows(periods[periods.length - 1].rows.filter((r) => r.called)));
  }

  const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
  return new Response(buf as unknown as BodyInit, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${name}-${todayIsoIST()}.xlsx"`,
    },
  });
}
