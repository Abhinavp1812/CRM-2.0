import { prisma } from "@/lib/prisma";
import { segmentOf, SEGMENTS, type SegmentKey } from "@/lib/segments";
import { todayIsoIST } from "@/lib/formatDate";

/**
 * Admin > Calls Insights: for customers of the past 3 / 6 / 9 / 12 months, by
 * category, how many were called, how many are left, how many booked after the
 * call and how many said Not Interested.
 *
 * Rules:
 * - The period picks WHICH CUSTOMERS, not which calls: their last booking (or
 *   registration, if they never booked) is inside it. Every call and remark ever
 *   saved for them counts.
 * - For called customers, category and "last booking" are as they stood BEFORE
 *   the day of the first call, so the booking that came from the call doesn't
 *   move them. For the rest, as they stand today. So every customer is in exactly
 *   one category and Called + Left = Customers.
 * - "Booked after the call" = a paid booking on or after the day of the first call.
 * - "Not interested" = didn't book, and their latest remark says so.
 * - "Calls made" = remarks saved (the Team Stats rule).
 */

export const CALL_PERIODS = [
  { key: "3m", months: 3, label: "Last 3 months" },
  { key: "6m", months: 6, label: "Last 6 months" },
  { key: "9m", months: 9, label: "Last 9 months" },
  { key: "1y", months: 12, label: "Last 1 year" },
] as const;
export type CallPeriodKey = (typeof CALL_PERIODS)[number]["key"];
export const callPeriodOf = (k: string | undefined) => CALL_PERIODS.find((p) => p.key === k);

const IST_OFFSET = 330 * 60_000;
const dayKey = (d: Date) => new Date(d.getTime() + IST_OFFSET).toISOString().slice(0, 10);

/** The same day N months earlier (the month's last day when that day doesn't exist). */
export function monthsBefore(isoDay: string, months: number): string {
  const [y, m, d] = isoDay.split("-").map(Number);
  const lastDay = new Date(Date.UTC(y, m - months, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 - months, Math.min(d, lastDay))).toISOString().slice(0, 10);
}

export interface CallCustomer {
  id: string;
  name: string | null;
  phone: string;
  city: string | null;
  ownerName: string | null;
}

export interface CustomerHistory extends CallCustomer {
  /** Paid visit days (India), oldest first. */
  visits: string[];
  /** Registration days, or - with no registration - order days (else the day the CRM first saw them). Oldest first. */
  joined: string[];
}

export interface CallAct {
  customerId: string;
  at: Date;
  isRemark: boolean;
  remark: string | null;
  by: string;
}

export interface CallRow extends CallCustomer {
  segment: SegmentKey;
  /** The day that puts them in a period: last paid booking, else registration (before the first call, if called). */
  activeDay: string;
  called: boolean;
  /** Remarks saved. */
  calls: number;
  firstAt: Date | null;
  lastAt: Date | null;
  remark: string | null;
  remarkBy: string | null;
  /** First paid visit day on or after the day of their first call. */
  bookedOn: string | null;
}

export interface CallData {
  today: string;
  /** Day of the oldest call/remark the CRM has. */
  historyFrom: string | null;
  customers: CustomerHistory[];
  /** All calls and remarks, oldest first. */
  acts: CallAct[];
}

export async function loadCallData(): Promise<CallData> {
  const [customers, bookings, registrations, acts] = await Promise.all([
    prisma.customer.findMany({
      where: { deletedAt: null },
      select: { id: true, name: true, phone: true, city: true, firstSeenAt: true, owner: { select: { name: true } } },
    }),
    prisma.booking.findMany({
      where: { customer: { deletedAt: null } },
      select: { customerId: true, orderDate: true, bookingDate: true, status: true, paymentStatus: true },
    }),
    prisma.registration.findMany({ where: { customer: { deletedAt: null } }, select: { customerId: true, onboardingDate: true } }),
    prisma.activityLog.findMany({
      where: { activityType: { in: ["CALL_LOGGED", "REMARK_ADDED"] }, customer: { deletedAt: null } },
      select: { customerId: true, createdAt: true, activityType: true, remark: true, user: { select: { name: true } } },
      orderBy: { createdAt: "asc" },
    }),
  ]);

  const addDay = (m: Map<string, Set<string>>, id: string, d: Date | null) => {
    if (!d) return;
    const set = m.get(id) ?? new Set<string>();
    set.add(dayKey(d));
    m.set(id, set);
  };
  const paid = new Map<string, Set<string>>();
  const ordered = new Map<string, Set<string>>();
  const registered = new Map<string, Set<string>>();
  for (const b of bookings) {
    const d = b.orderDate ?? b.bookingDate;
    addDay(ordered, b.customerId, d);
    if ((b.paymentStatus === "Success" || b.paymentStatus === "Partially Paid") && b.status !== "Cancelled") addDay(paid, b.customerId, d);
  }
  for (const r of registrations) addDay(registered, r.customerId, r.onboardingDate);
  const sorted = (s: Set<string> | undefined) => (s ? Array.from(s).sort() : []);

  return {
    today: todayIsoIST(),
    historyFrom: acts.length ? dayKey(acts[0].createdAt) : null,
    customers: customers.map((c) => {
      const joined = sorted(registered.get(c.id) ?? ordered.get(c.id));
      return {
        id: c.id,
        name: c.name,
        phone: c.phone,
        city: c.city,
        ownerName: c.owner?.name ?? null,
        visits: sorted(paid.get(c.id)),
        joined: joined.length ? joined : [dayKey(c.firstSeenAt)],
      };
    }),
    acts: acts.map((a) => ({
      customerId: a.customerId,
      at: a.createdAt,
      isRemark: a.activityType === "REMARK_ADDED",
      remark: a.remark,
      by: a.user?.name ?? "Admin",
    })),
  };
}

/** One row per customer, with every call they ever got. Pure - no DB. */
export function callRows(data: CallData): CallRow[] {
  const byCustomer = new Map<string, CallAct[]>();
  for (const a of data.acts) {
    const list = byCustomer.get(a.customerId);
    if (list) list.push(a);
    else byCustomer.set(a.customerId, [a]);
  }
  return data.customers.map(({ visits, joined, ...c }) => {
    const acts = byCustomer.get(c.id) ?? [];
    const first = acts[0];
    const firstDay = first ? dayKey(first.at) : null;
    const before = firstDay ? visits.filter((d) => d < firstDay) : visits;
    // Never booked (before the call): their latest registration by then, else their earliest one.
    const registeredBy = firstDay ? joined.filter((d) => d <= firstDay) : joined;
    const lastRemark = [...acts].reverse().find((a) => a.remark);
    return {
      ...c,
      segment: segmentOf(before.length),
      activeDay: before[before.length - 1] ?? registeredBy[registeredBy.length - 1] ?? joined[0],
      called: !!first,
      calls: acts.filter((a) => a.isRemark).length,
      firstAt: first?.at ?? null,
      lastAt: acts[acts.length - 1]?.at ?? null,
      remark: lastRemark?.remark ?? null,
      remarkBy: lastRemark?.by ?? null,
      bookedOn: firstDay ? visits.find((d) => d >= firstDay) ?? null : null,
    };
  });
}

/** The customers of a period: active on or after `fromDay`. */
export const periodRows = (rows: CallRow[], fromDay: string) => rows.filter((r) => r.activeDay >= fromDay);

// ---------- What happened to a called customer (exactly one) ----------

export const isNotInterested = (remark: string | null) => /^not\s*interested/i.test(remark ?? "");

/** "booked", "remark:<label>" or "no_remark"; null = never called. */
export function responseOf(r: CallRow): string | null {
  if (!r.called) return null;
  if (r.bookedOn) return "booked";
  return r.remark ? "remark:" + r.remark : "no_remark";
}

export const responseText = (key: string) =>
  key === "booked" ? "Booked after the call" : key === "no_remark" ? "Call logged, no remark" : key.slice(7);

// ---------- The numbers, and the list behind each one ----------

export const METRICS = [
  { key: "customers", label: "Customers", help: "Everyone in this category" },
  { key: "called", label: "Called", help: "Called or given a remark, at any time" },
  { key: "left", label: "Left (not called)", help: "Never called or given a remark" },
  { key: "booked", label: "Booked after call", help: "Paid booking on or after the day of their first call" },
  { key: "not_interested", label: "Not interested", help: "Didn't book, latest remark is Not Interested" },
  { key: "other", label: "Other / follow-up", help: "Called, not booked, not marked Not Interested" },
] as const;
export type MetricKey = (typeof METRICS)[number]["key"];

/** `metric` is a MetricKey or a response ("remark:<label>" / "no_remark"). */
export function matchesMetric(r: CallRow, metric: string): boolean {
  switch (metric) {
    case "customers": return true;
    case "called": return r.called;
    case "left": return !r.called;
    case "booked": return r.called && !!r.bookedOn;
    case "not_interested": return r.called && !r.bookedOn && isNotInterested(r.remark);
    case "other": return r.called && !r.bookedOn && !isNotInterested(r.remark);
    default: return responseOf(r) === metric;
  }
}

export const isMetric = (m: string) => METRICS.some((x) => x.key === m) || m === "booked" || m === "no_remark" || m.startsWith("remark:");

export const metricTitle = (m: string) => METRICS.find((x) => x.key === m)?.label ?? responseText(m);

export interface CallCounts {
  customers: number;
  called: number;
  left: number;
  calls: number;
  booked: number;
  not_interested: number;
  other: number;
}

export function countRows(rows: CallRow[]): CallCounts {
  const c: CallCounts = { customers: 0, called: 0, left: 0, calls: 0, booked: 0, not_interested: 0, other: 0 };
  for (const r of rows) {
    c.customers++;
    c.calls += r.calls;
    if (!r.called) c.left++;
    else {
      c.called++;
      if (r.bookedOn) c.booked++;
      else if (isNotInterested(r.remark)) c.not_interested++;
      else c.other++;
    }
  }
  return c;
}

/** One line per category, then the total. */
export function categoryCounts(rows: CallRow[]) {
  return [
    ...SEGMENTS.map((s) => ({ key: s.key as SegmentKey | null, label: s.label, ...countRows(rows.filter((r) => r.segment === s.key)) })),
    { key: null as SegmentKey | null, label: "All categories", ...countRows(rows) },
  ];
}

/** Responses of called customers, commonest first, with "booked" on top. */
export function responseKeys(rows: CallRow[]): string[] {
  const n = new Map<string, number>();
  for (const r of rows) {
    const k = responseOf(r);
    if (k) n.set(k, (n.get(k) ?? 0) + 1);
  }
  return Array.from(n.keys()).sort((a, b) => (a === "booked" ? -1 : b === "booked" ? 1 : n.get(b)! - n.get(a)!));
}

/** Drill-down order: latest call first; customers not called keep name order. */
export const sortCallRows = (rows: CallRow[]) =>
  [...rows].sort((a, b) => (b.lastAt?.getTime() ?? 0) - (a.lastAt?.getTime() ?? 0) || (a.name ?? "~").localeCompare(b.name ?? "~"));
