import { dayKey, type InsightFilters, type LeadFacts } from "@/lib/insights";
import type { NodeStats, TreeNode } from "@/lib/journeyTree";
import { SEGMENTS, type SegmentKey } from "@/lib/segments";

/**
 * Insights 2.0 bookings tree: every PAID ORDER (not customer) ends in exactly one
 * box, depending on when it was made compared with our calls to that customer.
 * Colours = the customer's category when first called (today's if never called),
 * the same as the follow-up tree.
 */
export type BookingPathKey = "after_first" | "after_more" | "before_call" | "never_called";

export const BOOKING_TREE: TreeNode<BookingPathKey> = {
  key: "all",
  title: "All paid bookings",
  help: "Every Success / Partially Paid order (not cancelled) in the booked dates, from customers matching your filters.",
  tone: "root",
  leaves: ["after_first", "after_more", "before_call", "never_called"],
  children: [
    {
      key: "after_call",
      title: "Booked after our call",
      help: "Booked on or after the day we first called the customer.",
      tone: "good",
      leaves: ["after_first", "after_more"],
      children: [
        { key: "after_first", title: "After the 1st call", help: "Booked on or after the day of our first call and before the day of the second.", tone: "good", leaves: ["after_first"] },
        { key: "after_more", title: "After more follow-ups", help: "Booked on or after the day of our second call (or later ones).", tone: "good", leaves: ["after_more"] },
      ],
    },
    {
      key: "no_call",
      title: "Booked with no call before it",
      help: "We had not called the customer when this booking was made.",
      tone: "neutral",
      leaves: ["before_call", "never_called"],
      children: [
        { key: "before_call", title: "Before our first call", help: "The customer booked first and we called them later.", tone: "pipe", leaves: ["before_call"] },
        { key: "never_called", title: "Customer never called", help: "We have never called this customer - they booked on their own.", tone: "neutral", leaves: ["never_called"] },
      ],
    },
  ],
};

function flatten(node: TreeNode<BookingPathKey>, depth = 0, parent: TreeNode<BookingPathKey> | null = null): { node: TreeNode<BookingPathKey>; depth: number; parent: TreeNode<BookingPathKey> | null }[] {
  return [{ node, depth, parent }, ...(node.children ?? []).flatMap((c) => flatten(c, depth + 1, node))];
}
export const BOOKING_NODES = flatten(BOOKING_TREE);
export const findBookingNode = (key: string) => BOOKING_NODES.find((x) => x.node.key === key) ?? null;

/** Which end box a paid order made on `day` (YYYY-MM-DD, India) belongs to. */
export function bookingPathOf(lead: LeadFacts, day: string): BookingPathKey {
  if (!lead.firstContactAt) return "never_called";
  if (day < dayKey(lead.firstContactAt)) return "before_call";
  return !lead.secondContactDay || day < lead.secondContactDay ? "after_first" : "after_more";
}

/** Paid orders per box, split by category. `leads` = the filtered customers. */
export function bookingTreeStats(leads: LeadFacts[], f: InsightFilters): Map<string, NodeStats> {
  const emptySegs = () => Object.fromEntries(SEGMENTS.map((s) => [s.key, 0])) as Record<SegmentKey, number>;
  const perLeaf = new Map<BookingPathKey, Record<SegmentKey, number>>();
  for (const l of leads) {
    for (const o of l.paidOrders) {
      const day = dayKey(o.d);
      if ((f.bookedFrom && day < f.bookedFrom) || (f.bookedTo && day > f.bookedTo)) continue;
      const leaf = bookingPathOf(l, day);
      const m = perLeaf.get(leaf) ?? emptySegs();
      m[l.segmentAtStart]++;
      perLeaf.set(leaf, m);
    }
  }
  const out = new Map<string, NodeStats>();
  for (const { node } of BOOKING_NODES) {
    const bySegment = emptySegs();
    for (const leaf of node.leaves) {
      const m = perLeaf.get(leaf);
      if (m) for (const s of SEGMENTS) bySegment[s.key] += m[s.key];
    }
    out.set(node.key, { total: Object.values(bySegment).reduce((a, b) => a + b, 0), bySegment });
  }
  return out;
}
