import { auth } from "@/auth";
import { redirect } from "next/navigation";
import Link from "next/link";
import Layout from "@/components/Layout";
import {
  CALL_PERIODS, callPeriodOf, loadCallData, callRows, periodRows, categoryCounts, responseKeys, responseOf, responseText,
  matchesMetric, isMetric, metricTitle, monthsBefore, sortCallRows, METRICS, type CallRow, type CallPeriodKey,
} from "@/lib/callInsights";
import { SEGMENTS, segmentInfo, isSegmentKey, type SegmentKey } from "@/lib/segments";
import { formatDateIN } from "@/lib/formatDate";
import { buildQuery, oneParam, type SearchParamsRecord } from "@/lib/params";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const PAGE_SIZE = 50;
const num = (n: number) => n.toLocaleString("en-IN");
const pct = (n: number, d: number) => (d ? Math.round((100 * n) / d) : 0);

const TONE: Record<string, string> = {
  called: "text-blue-700",
  left: "text-slate-500",
  booked: "text-emerald-700",
  not_interested: "text-rose-700",
  other: "text-amber-700",
};

export default async function CallsInsightsPage({ searchParams }: { searchParams: Promise<SearchParamsRecord> }) {
  const session = await auth();
  if (session?.user?.role !== "ADMIN") redirect("/");

  const sp = await searchParams;
  const period = callPeriodOf(oneParam(sp.p)) ?? CALL_PERIODS[0];
  const segParam = oneParam(sp.seg);
  const seg = isSegmentKey(segParam) ? segParam : null;
  const metricParam = oneParam(sp.m);
  const metric = metricParam && isMetric(metricParam) ? metricParam : null;
  const page = Math.max(1, parseInt(oneParam(sp.page) || "1", 10) || 1);

  const data = await loadCallData();
  const everyone = callRows(data);
  const periods = CALL_PERIODS.map((p) => {
    const from = monthsBefore(data.today, p.months);
    const rows = periodRows(everyone, from);
    return { ...p, from, rows, counts: categoryCounts(rows) };
  });
  const current = periods.find((p) => p.key === period.key)!;

  const listHref = (p: CallPeriodKey, m: string, s: SegmentKey | null, pg?: number) =>
    "/admin/calls-insights" + buildQuery({ p, m, seg: s ?? undefined, page: pg && pg > 1 ? String(pg) : undefined }) + "#list";

  const list = metric ? sortCallRows(current.rows.filter((r) => matchesMetric(r, metric) && (!seg || r.segment === seg))) : [];
  const totalPages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
  const pageNo = Math.min(page, totalPages);

  const responses = responseKeys(current.rows);
  // Customers whose last booking / registration is more than a year old are in no period.
  const older = everyone.length - periods[periods.length - 1].rows.length;

  return (
    <Layout>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Calls Insights</h1>
          <p className="text-sm text-slate-500 mt-1">
            Customers of the past 3 months, 6 months, 9 months and 1 year, by category, with every call and remark made to them. Click any number to see the customers.
          </p>
        </div>
        <a href="/api/admin/calls-insights/export" download className="px-4 py-2 text-sm bg-emerald-600 text-white rounded-lg hover:bg-emerald-700">
          Download full report (Excel)
        </a>
      </div>

      <p className="mb-4 text-sm bg-blue-50 border border-blue-200 text-blue-900 rounded-lg px-3 py-2">
        A customer is in a period when their <b>last booking</b> (or registration, if they never booked) is inside it - for called customers, as it was before the first call.
        {data.historyFrom && <> All their calls and remarks count (the CRM has them from <b>{formatDateIN(data.historyFrom)}</b>).</>}
        {older > 0 && <> {num(older)} customer{older === 1 ? " is" : "s are"} older than 1 year and not in any table.</>}
      </p>

      {/* ---------- One table per period ---------- */}
      {periods.map((p) => (
        <div key={p.key} className="bg-white rounded-xl border border-gray-200 shadow-sm p-4 mb-4">
          <h2 className="font-semibold text-gray-900 text-sm">
            {p.label.replace("Last ", "Customers of the last ")}{" "}
            <span className="font-normal text-slate-500">· last booking / registration since {formatDateIN(p.from)}</span>
          </h2>
          <div className="overflow-x-auto mt-2">
            <table className="w-full text-sm min-w-[780px]">
              <thead>
                <tr className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 border-b">
                  <th className="px-2 py-2 text-left">Category</th>
                  {METRICS.map((m) => (
                    <th key={m.key} className="px-2 py-2 text-right" title={m.help}>{m.label}</th>
                  ))}
                  <th className="px-2 py-2 text-right" title="Remarks saved - calling a customer twice counts twice">Calls made</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {p.counts.map((c) => (
                  <tr key={c.key ?? "all"} className={c.key ? "hover:bg-slate-50" : "font-semibold bg-slate-50"}>
                    <td className="px-2 py-2 text-gray-900">
                      <span className="inline-flex items-center gap-1.5">
                        {c.key && <span className={"w-2 h-2 rounded-full " + segmentInfo(c.key).dot} />}
                        {c.label}
                      </span>
                    </td>
                    {METRICS.map((m) => {
                      const n = c[m.key];
                      const active = metric === m.key && period.key === p.key && seg === c.key;
                      return (
                        <td key={m.key} className={"px-2 py-2 text-right " + (active ? "bg-blue-100" : "")}>
                          {n ? (
                            <Link href={listHref(p.key, m.key, c.key)} className={"font-semibold hover:underline " + (TONE[m.key] ?? "text-gray-900")}>
                              {num(n)}
                            </Link>
                          ) : (
                            <span className="text-slate-300">0</span>
                          )}
                          {n > 0 && m.key === "called" && <span className="block text-[10px] font-normal text-slate-400">{pct(n, c.customers)}% of customers</span>}
                          {n > 0 && (m.key === "booked" || m.key === "not_interested") && (
                            <span className="block text-[10px] font-normal text-slate-400">{pct(n, c.called)}% of called</span>
                          )}
                        </td>
                      );
                    })}
                    <td className="px-2 py-2 text-right text-gray-700">{num(c.calls)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}

      {/* ---------- Remarks ---------- */}
      <div id="remarks" className="bg-white rounded-xl border border-gray-200 shadow-sm p-4 mb-4 scroll-mt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold text-gray-900 text-sm">What the called customers said, by category</h2>
          <div className="flex flex-wrap gap-2 text-xs">
            {periods.map((p) => (
              <Link
                key={p.key}
                href={"/admin/calls-insights" + buildQuery({ p: p.key }) + "#remarks"}
                className={"px-2.5 py-1 rounded-full border " + (p.key === period.key ? "bg-blue-600 text-white border-blue-600" : "bg-white text-slate-600 border-gray-200 hover:bg-slate-50")}
              >
                {p.label}
              </Link>
            ))}
          </div>
        </div>
        <p className="text-xs text-slate-500 mt-1 mb-3">
          One line per called customer: &ldquo;Booked after the call&rdquo; if they made a paid booking, otherwise their latest remark.
        </p>
        {responses.length === 0 ? (
          <p className="text-sm text-slate-500 py-4 text-center">None of these customers have been called.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[640px]">
              <thead>
                <tr className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 border-b">
                  <th className="px-2 py-2 text-left">Result / remark</th>
                  {SEGMENTS.map((s) => (
                    <th key={s.key} className="px-2 py-2 text-right">{s.short}</th>
                  ))}
                  <th className="px-2 py-2 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {responses.map((k) => {
                  const of = current.rows.filter((r) => responseOf(r) === k);
                  return (
                    <tr key={k} className={k === "booked" ? "bg-emerald-50/60" : "hover:bg-slate-50"}>
                      <td className="px-2 py-2 text-gray-800">{responseText(k)}</td>
                      {[...SEGMENTS.map((s) => s.key), null].map((s) => {
                        const n = s ? of.filter((r) => r.segment === s).length : of.length;
                        return (
                          <td key={s ?? "total"} className={"px-2 py-2 text-right " + (s ? "" : "font-semibold")}>
                            {n ? (
                              <Link href={listHref(period.key, k, s)} className="text-blue-700 hover:underline">{num(n)}</Link>
                            ) : (
                              <span className="text-slate-300">-</span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* ---------- The customers behind a number ---------- */}
      {metric && (
        <div id="list" className="bg-white rounded-xl border border-blue-200 shadow-sm p-4 scroll-mt-4">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <h2 className="font-semibold text-gray-900 text-sm">
              {metricTitle(metric)} · {seg ? segmentInfo(seg).label : "All categories"} · {period.label}:{" "}
              <span className="text-blue-700">{num(list.length)} customer{list.length === 1 ? "" : "s"}</span>
            </h2>
            <div className="flex items-center gap-3">
              <a
                href={"/api/admin/calls-insights/export" + buildQuery({ p: period.key, m: metric, seg: seg ?? undefined })}
                download
                className="px-3 py-1.5 text-xs bg-emerald-600 text-white rounded-lg hover:bg-emerald-700"
              >
                Download this list (Excel)
              </a>
              <Link href={"/admin/calls-insights" + buildQuery({ p: period.key })} className="text-xs text-slate-500 hover:text-slate-800">Close ✕</Link>
            </div>
          </div>
          <CustomerTable rows={list.slice((pageNo - 1) * PAGE_SIZE, pageNo * PAGE_SIZE)} start={(pageNo - 1) * PAGE_SIZE} />
          {totalPages > 1 && (
            <div className="flex items-center justify-between mt-3">
              <p className="text-sm text-gray-600">Page {num(pageNo)} of {num(totalPages)}</p>
              <div className="flex gap-2">
                <Link
                  href={listHref(period.key, metric, seg, Math.max(1, pageNo - 1))}
                  className={"px-3 h-8 inline-flex items-center rounded text-sm " + (pageNo === 1 ? "bg-gray-100 text-gray-400 pointer-events-none" : "bg-white border hover:bg-gray-50 text-gray-700")}
                >
                  Previous
                </Link>
                <Link
                  href={listHref(period.key, metric, seg, Math.min(totalPages, pageNo + 1))}
                  className={"px-3 h-8 inline-flex items-center rounded text-sm " + (pageNo === totalPages ? "bg-gray-100 text-gray-400 pointer-events-none" : "bg-white border hover:bg-gray-50 text-gray-700")}
                >
                  Next
                </Link>
              </div>
            </div>
          )}
        </div>
      )}
    </Layout>
  );
}

function CustomerTable({ rows, start }: { rows: CallRow[]; start: number }) {
  if (rows.length === 0) return <p className="text-sm text-slate-500 py-4 text-center">No customers here.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm min-w-[1000px]">
        <thead>
          <tr className="text-left text-[11px] font-semibold uppercase tracking-wide text-slate-500 border-b">
            <th className="px-2 py-2">#</th>
            <th className="px-2 py-2">Customer</th>
            <th className="px-2 py-2">Phone</th>
            <th className="px-2 py-2">Category</th>
            <th className="px-2 py-2">Owner</th>
            <th className="px-2 py-2" title="Last booking, or registration if they never booked (before the first call, if called)">Last booking / reg.</th>
            <th className="px-2 py-2 text-right">Calls</th>
            <th className="px-2 py-2">First call</th>
            <th className="px-2 py-2">Last call</th>
            <th className="px-2 py-2">Latest remark (by)</th>
            <th className="px-2 py-2">Booked on</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {rows.map((r, i) => {
            const s = segmentInfo(r.segment);
            return (
              <tr key={r.id} className="hover:bg-slate-50 align-top">
                <td className="px-2 py-2 text-xs text-slate-400">{num(start + i + 1)}</td>
                <td className="px-2 py-2 font-medium text-gray-900">
                  <Link href={"/customers/" + r.id} className="hover:text-blue-700">{r.name || "(no name)"}</Link>
                  {r.city && <div className="text-xs text-slate-400 font-normal">{r.city}</div>}
                </td>
                <td className="px-2 py-2 font-mono text-gray-700 whitespace-nowrap">{r.phone}</td>
                <td className="px-2 py-2">
                  <span className={"inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full border text-[11px] font-medium whitespace-nowrap " + s.badge}>
                    <span className={"w-1.5 h-1.5 rounded-full " + s.dot} />
                    {s.short}
                  </span>
                </td>
                <td className="px-2 py-2 text-gray-500">{r.ownerName || "-"}</td>
                <td className="px-2 py-2 text-gray-600 whitespace-nowrap">{formatDateIN(r.activeDay)}</td>
                <td className="px-2 py-2 text-right text-gray-700">{r.calls || "-"}</td>
                <td className="px-2 py-2 text-gray-600 whitespace-nowrap">{r.firstAt ? formatDateIN(r.firstAt) : "-"}</td>
                <td className="px-2 py-2 text-gray-600 whitespace-nowrap">{r.lastAt ? formatDateIN(r.lastAt) : "-"}</td>
                <td className="px-2 py-2 text-gray-700">
                  {r.remark || "-"}
                  {r.remarkBy && <div className="text-xs text-slate-400">by {r.remarkBy}</div>}
                </td>
                <td className="px-2 py-2 whitespace-nowrap font-medium text-emerald-700">{r.bookedOn ? formatDateIN(r.bookedOn) : "-"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
