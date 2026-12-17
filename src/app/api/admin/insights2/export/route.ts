import { auth } from "@/auth";
import * as XLSX from "xlsx";
import { loadInsights, parseFilters, applyFilters, NO_CAMPAIGN, NO_OWNER, ADMIN_CALLER, type InsightFilters, type LeadFacts, type PayJourneyKey } from "@/lib/insights";
import { TREE, treeStats, flattenTree, findNode, conversionByCategory, nodeList, type TreeNode } from "@/lib/journeyTree";
import { PAY_TREE, payTreeStats, payStatusComparison, recoveryStats, paySelect, payKeyTitle } from "@/lib/paymentTree";
import { SEGMENTS, segmentInfo, isSegmentKey } from "@/lib/segments";
import { oneParam, searchParamsToRecord } from "@/lib/params";
import { formatDateIN, formatTimeIN, todayIsoIST } from "@/lib/formatDate";
import { periodRange, loadPeriodCalls, periodTree, periodSelect } from "@/lib/periodTree";
import { loadOrders, orderExcelRows, type OrderRow } from "@/lib/bookingRows";
import { BOOKING_NODES, bookingTreeStats, findBookingNode } from "@/lib/bookingTree";

export const maxDuration = 60;

type Row = Record<string, string | number>;
const pct = (n: number, d: number) => (d ? Math.round((100 * n) / d) : 0);

const journeyTitle = new Map(flattenTree().flatMap(({ node }) => node.leaves.length === 1 ? [[node.leaves[0], node.title] as const] : []));

function customerRows(rows: LeadFacts[]): Row[] {
  return rows.map((r) => ({
    Customer: r.name ?? "",
    Phone: r.phone,
    City: r.city ?? "",
    Campaign: r.campaign === NO_CAMPAIGN ? "" : r.campaign,
    Agent: r.ownerName,
    "Called by Admin": r.calledByAdmin ? "Yes" : "",
    "Category when first called": segmentInfo(r.segmentAtStart).label,
    "Category now": segmentInfo(r.segmentNow).label,
    "Where they are": journeyTitle.get(r.journey) ?? r.journey,
    "First called": r.firstContactAt ? formatDateIN(r.firstContactAt) : "",
    "Days called": r.contactDays,
    "Converted on": r.convertedAt ? formatDateIN(r.convertedAt) : "",
    "Paid visits": r.visits,
    "Spent (Rs)": Math.round(r.revenue),
    "Last booking": r.lastPaidAt ? formatDateIN(r.lastPaidAt) : "",
    "Do not contact": r.doNotContact ? "Yes" : "",
    "Latest remark": r.latestRemark?.label ?? "",
    "Remark date": r.latestRemark ? formatDateIN(r.latestRemark.at) : "",
    "Remark by": r.latestRemark?.by ?? "",
    "Latest note": r.latestNote?.text ?? "",
    Joined: formatDateIN(r.joinedAt),
  }));
}

function addSheet(wb: XLSX.WorkBook, name: string, rows: Row[]) {
  const ws = XLSX.utils.json_to_sheet(rows.length ? rows : [{ Note: "Nothing for these filters" }]);
  ws["!cols"] = Object.keys(rows[0] ?? { Note: "" }).map((h) => ({ wch: Math.max(12, Math.min(40, h.length + 4)) }));
  XLSX.utils.book_append_sheet(wb, ws, name.replace(/[\\/?*[\]:]/g, " ").slice(0, 31));
}

export async function GET(req: Request) {
  const session = await auth();
  if (session?.user?.role !== "ADMIN") return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 });

  const raw = searchParamsToRecord(new URL(req.url).searchParams);

  // "Calls in a date range" tree download.
  const pnode = oneParam(raw.pnode);
  if (pnode) {
    const { fromStr, toStr } = periodRange(raw);
    const pFilters = { ...parseFilters(raw), salon: [] };
    const called = await loadPeriodCalls(fromStr, toStr, pFilters);
    const pt = periodTree(called, `${formatDateIN(fromStr)} - ${formatDateIN(toStr)}`);
    if (!pt.stats.has(pnode)) return new Response(JSON.stringify({ error: "Unknown box" }), { status: 400 });
    const psegParam = oneParam(raw.pseg);
    const pseg = isSegmentKey(psegParam) ? psegParam : null;
    const wb = XLSX.utils.book_new();
    if (pnode === "all" && !pseg) {
      addSheet(
        wb,
        "Tree",
        flattenTree(pt.tree).map(({ node: n, depth, parent }) => {
          const s = pt.stats.get(n.key)!;
          return {
            Box: "    ".repeat(depth) + n.title,
            Calls: s.total,
            "% of box above": parent ? pct(s.total, pt.stats.get(parent.key)!.total) : 100,
            ...Object.fromEntries(SEGMENTS.map((x) => [x.label, s.bySegment[x.key]])),
          };
        })
      );
    }
    addSheet(
      wb,
      pt.titleOf(pnode) + (pseg ? " - " + segmentInfo(pseg).label : ""),
      periodSelect(called, pnode, pseg).map((c) => ({
        Date: formatDateIN(c.at),
        Time: formatTimeIN(c.at, { hour: "2-digit", minute: "2-digit" }),
        "Called by": c.calledBy,
        Customer: c.customerName ?? "",
        Phone: c.phone,
        City: c.city ?? "",
        "Category (on the day of the call)": segmentInfo(c.segment).label,
        Remark: c.remark ?? "",
        Temperature: c.leadTemperature ?? "",
        Note: c.note?.trim() ?? "",
        "Booked after the call": c.bookedOn ? formatDateIN(c.bookedOn) : "",
        Owner: c.ownerName ?? "",
        Campaign: c.campaign ?? "",
      }))
    );
    const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
    return new Response(buf as unknown as BodyInit, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="calls-${fromStr}_to_${toStr}.xlsx"`,
      },
    });
  }

  // Bookings tree download: the tree and its bookings, or one box.
  const bnode = oneParam(raw.bnode);
  if (bnode) {
    const found = findBookingNode(bnode);
    if (!found) return new Response(JSON.stringify({ error: "Unknown box" }), { status: 400 });
    const bFilters = { ...parseFilters(raw), salon: [] };
    const { leads: everyone } = await loadInsights({ callers: bFilters.owner });
    const bsegParam = oneParam(raw.bseg);
    const bseg = isSegmentKey(bsegParam) ? bsegParam : null;
    const wb = XLSX.utils.book_new();
    const orders = await loadOrders(everyone, bFilters);
    if (bnode === "all" && !bseg) addSheet(wb, "Bookings tree", bookingTreeRows(applyFilters(everyone, bFilters), bFilters));
    addSheet(wb, found.node.title + (bseg ? " - " + segmentInfo(bseg).label : ""), orderExcelRows(ordersIn(orders, found.node.leaves, bseg)));
    const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
    return new Response(buf as unknown as BodyInit, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="bookings-${bnode}-${todayIsoIST()}.xlsx"`,
      },
    });
  }

  // Payments section download.
  const paynode = oneParam(raw.paynode);
  if (paynode) {
    if (paynode !== "report" && !payKeyTitle(paynode)) return new Response(JSON.stringify({ error: "Unknown box" }), { status: 400 });
    const payFilters = { ...parseFilters(raw), salon: [] };
    const { leads: everyone } = await loadInsights({ callers: payFilters.owner });
    const leads = applyFilters(everyone, payFilters);
    const paysegParam = oneParam(raw.payseg);
    const payseg = isSegmentKey(paysegParam) ? paysegParam : null;
    const wb = XLSX.utils.book_new();
    if (paynode === "report") {
      const stats = payTreeStats(leads);
      const rec = recoveryStats(leads);
      const totalOrders = payStatusComparison(leads).reduce((a, s) => a + s.orders, 0);
      addSheet(
        wb,
        "By payment status",
        payStatusComparison(leads).map((s) => ({
          "Payment status": s.label,
          Orders: s.orders,
          "% of orders": pct(s.orders, totalOrders),
          Customers: s.customers,
          "Amount (Rs)": Math.round(s.amount),
        }))
      );
      addSheet(wb, "Recovery", [
        { Item: "Customers with a failed payment", Value: rec.failed },
        { Item: "Booked after the failure", Value: rec.recovered },
        { Item: "Booked after the failure %", Value: pct(rec.recovered, rec.failed) },
        { Item: "...of which the same day", Value: rec.sameDay },
        { Item: "Typical days to book again", Value: rec.medianDays ?? "" },
        { Item: "Didn't book after the failure", Value: rec.lost },
        { Item: "...and nobody called them after", Value: rec.lostNotCalled },
      ]);
      addSheet(
        wb,
        "Tree",
        flattenPay(PAY_TREE).map(({ node: n, depth, parent }) => {
          const s = stats.get(n.key)!;
          return {
            Box: "    ".repeat(depth) + n.title,
            Customers: s.total,
            "% of box above": parent ? pct(s.total, stats.get(parent.key)!.total) : 100,
            ...Object.fromEntries(SEGMENTS.map((x) => [x.label, s.bySegment[x.key]])),
            Meaning: n.help,
          };
        })
      );
      addSheet(wb, "Customers with orders", payRows(paySelect(leads, "all", null)));
    } else {
      addSheet(wb, (payKeyTitle(paynode) ?? paynode) + (payseg ? " - " + segmentInfo(payseg).label : ""), payRows(paySelect(leads, paynode, payseg)));
    }
    const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
    return new Response(buf as unknown as BodyInit, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="payments-${paynode.replace(/[^a-z0-9_-]/gi, "-")}-${todayIsoIST()}.xlsx"`,
      },
    });
  }

  const nodeKey = oneParam(raw.node) || "report";
  const adminOnlyList = nodeKey === "admin_only";
  const bookingsOnly = nodeKey === "bookings"; // the "Paid bookings" box
  const node = nodeKey === "report" || bookingsOnly || adminOnlyList ? null : findNode(nodeKey);
  if (nodeKey !== "report" && !bookingsOnly && !adminOnlyList && !node) return new Response(JSON.stringify({ error: "Unknown node" }), { status: 400 });
  const segParam = oneParam(raw.seg);
  const seg = isSegmentKey(segParam) ? segParam : null;

  const filters = { ...parseFilters(raw), salon: [] };
  const { leads: all } = await loadInsights({ callers: filters.owner });
  const leads = applyFilters(all, filters);
  const wb = XLSX.utils.book_new();

  // Picked agents' customers that an admin has called (same as the page's box).
  if (adminOnlyList) {
    const agentPicked = filters.owner.some((o) => o !== ADMIN_CALLER && o !== NO_OWNER) && !filters.owner.includes(ADMIN_CALLER);
    const list = agentPicked ? leads.filter((l) => l.calledByAdmin && (!seg || l.segmentAtStart === seg)) : [];
    addSheet(wb, "Called by Admin" + (seg ? " - " + segmentInfo(seg).label : ""), customerRows(list));
    const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
    return new Response(buf as unknown as BodyInit, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="insights2-called-by-admin.xlsx"`,
      },
    });
  }

  if (bookingsOnly) {
    addSheet(wb, "All bookings", orderExcelRows(await loadOrders(all, filters)));
  } else if (!node) {
    const stats = treeStats(leads);
    addSheet(
      wb,
      "Tree",
      flattenTree(TREE).map(({ node: n, depth, parent }) => {
        const s = stats.get(n.key)!;
        return {
          Box: "    ".repeat(depth) + n.title,
          Customers: s.total,
          "% of box above": parent ? pct(s.total, stats.get(parent.key)!.total) : 100,
          ...Object.fromEntries(SEGMENTS.map((x) => [x.label, s.bySegment[x.key]])),
          Meaning: n.help,
        };
      })
    );
    addSheet(
      wb,
      "By category",
      conversionByCategory(leads).map((c) => ({
        Category: segmentInfo(c.key).label,
        Customers: c.total,
        Called: c.called,
        "Converted after 1st call": c.firstCall,
        "Converted later": c.later,
        "Converted total": c.converted,
        "Conversion % (of called)": pct(c.converted, c.called),
        "Still in pipeline": c.pipeline,
        "Do not contact": c.closed,
        "Not called yet": c.notCalled,
      }))
    );
    addSheet(wb, "All customers", customerRows(nodeList(leads, TREE, null)));
    addSheet(wb, "Bookings tree", bookingTreeRows(leads, filters));
    addSheet(wb, "All bookings", orderExcelRows(await loadOrders(all, filters)));
  } else {
    addSheet(wb, node.title + (seg ? " - " + segmentInfo(seg).label : ""), customerRows(nodeList(leads, node, seg)));
  }

  const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
  return new Response(buf as unknown as BodyInit, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="insights2-${nodeKey}-${todayIsoIST()}.xlsx"`,
    },
  });
}

function bookingTreeRows(leads: LeadFacts[], f: InsightFilters): Row[] {
  const stats = bookingTreeStats(leads, f);
  return BOOKING_NODES.map(({ node: n, depth, parent }) => {
    const s = stats.get(n.key)!;
    return {
      Box: "    ".repeat(depth) + n.title,
      "Paid bookings": s.total,
      "% of box above": parent ? pct(s.total, stats.get(parent.key)!.total) : 100,
      ...Object.fromEntries(SEGMENTS.map((x) => [x.label, s.bySegment[x.key]])),
      Meaning: n.help,
    };
  });
}

/** Paid orders in a bookings-tree box, optionally one category. */
function ordersIn(orders: OrderRow[], leaves: string[], seg: string | null) {
  return orders.filter((o) => o.path && leaves.includes(o.path) && (!seg || o.lead.segmentAtStart === seg));
}

function flattenPay(node: TreeNode<PayJourneyKey>, depth = 0, parent: TreeNode<PayJourneyKey> | null = null): { node: TreeNode<PayJourneyKey>; depth: number; parent: TreeNode<PayJourneyKey> | null }[] {
  return [{ node, depth, parent }, ...(node.children ?? []).flatMap((c) => flattenPay(c, depth + 1, node))];
}

function payRows(rows: LeadFacts[]): Row[] {
  return rows.map((r) => {
    const recoverDays =
      r.firstFailedAt && r.bookedAfterFailAt ? Math.max(0, Math.round((r.bookedAfterFailAt.getTime() - r.firstFailedAt.getTime()) / 86_400_000)) : "";
    return {
      Customer: r.name ?? "",
      Phone: r.phone,
      City: r.city ?? "",
      Category: segmentInfo(r.segmentNow).label,
      Owner: r.ownerName,
      Campaign: r.campaign === NO_CAMPAIGN ? "" : r.campaign,
      "Success orders": r.orderStats.success.orders,
      "Partially paid orders": r.orderStats.partial.orders,
      "Failed orders": r.orderStats.failed.orders,
      "Cancelled / refunded orders": r.orderStats.cancelled.orders,
      "Pending / other orders": r.orderStats.other.orders,
      "Paid amount (Rs)": Math.round(r.orderStats.success.amount + r.orderStats.partial.amount),
      "Failed amount (Rs)": Math.round(r.orderStats.failed.amount),
      "First failed payment": r.firstFailedAt ? formatDateIN(r.firstFailedAt) : "",
      "Booked after failure on": r.bookedAfterFailAt ? formatDateIN(r.bookedAfterFailAt) : "",
      "Booked after failure as": r.bookedAfterFailStatus ?? "",
      "Days to book again": recoverDays,
      "Called after failure": r.firstFailedAt ? (r.calledAfterFail ? "Yes" : "No") : "",
      "Latest remark": r.latestRemark?.label ?? "",
      "Remark date": r.latestRemark ? formatDateIN(r.latestRemark.at) : "",
      "Latest note": r.latestNote?.text ?? "",
    };
  });
}
