import { prisma } from "@/lib/prisma";
import { applyFilters, dayKey, payStatusOf, NO_CAMPAIGN, type InsightFilters, type LeadFacts } from "@/lib/insights";
import { segmentInfo } from "@/lib/segments";
import { bookingPathOf, findBookingNode, type BookingPathKey } from "@/lib/bookingTree";
import { formatDateIN } from "@/lib/formatDate";

// Every order behind Insights 2.0: the "Paid bookings" box and the "All bookings" sheet.

const inBookedDates = (day: string, f: InsightFilters) => (!f.bookedFrom || day >= f.bookedFrom) && (!f.bookedTo || day <= f.bookedTo);

/** Paid orders (not customers) in the "Booked from / to" dates. `leads` = the filtered customers. */
export function countPaidOrders(leads: LeadFacts[], f: InsightFilters): number {
  let n = 0;
  for (const l of leads) for (const o of l.paidOrders) if (inBookedDates(dayKey(o.d), f)) n++;
  return n;
}

/**
 * Every order behind the filters, newest first - all payment statuses. The
 * "Booked from / to" dates pick orders by order date; all other filters pick
 * the customers.
 */
export async function loadOrders(allLeads: LeadFacts[], f: InsightFilters) {
  const leadById = new Map(applyFilters(allLeads, f, ["bookedFrom", "bookedTo"]).map((l) => [l.id, l]));
  const bookings = await prisma.booking.findMany({
    where: { customer: { deletedAt: null } },
    omit: { rawData: true },
    include: { salon: { select: { externalId: true, name: true, phone: true } } },
  });

  const picked = bookings.flatMap((b) => {
    const lead = leadById.get(b.customerId);
    const d = b.orderDate ?? b.bookingDate;
    if (!lead) return [];
    // An order with no date can't be inside a date range.
    if ((f.bookedFrom || f.bookedTo) && (!d || !inBookedDates(dayKey(d), f))) return [];
    const pay = payStatusOf(b);
    const paid = pay === "success" || pay === "partial";
    /** Box in the bookings tree; only paid orders with a date have one. */
    const path: BookingPathKey | null = paid && d ? bookingPathOf(lead, dayKey(d)) : null;
    return [{ b, d, lead, paid, path, salon: b.salonNameSnapshot ?? b.salon?.name ?? "" }];
  });
  picked.sort((x, y) => (y.d?.getTime() ?? 0) - (x.d?.getTime() ?? 0) || (y.b.orderNo ?? "").localeCompare(x.b.orderNo ?? ""));
  return picked;
}

export type OrderRow = Awaited<ReturnType<typeof loadOrders>>[number];

/** Excel rows, one per order. "Paid booking" = Yes adds up to countPaidOrders. */
export function orderExcelRows(orders: OrderRow[]): Record<string, string | number>[] {
  const amount = (v: unknown) => (v === null || v === undefined ? "" : Number(v));

  return orders.map(({ b, d, lead, paid, path, salon }) => {
    return {
      "Order No.": b.orderNo ?? "",
      "Order date": d ? formatDateIN(d) : "",
      "Booking date": b.bookingDate ? formatDateIN(b.bookingDate) : "",
      "Booking time": b.bookingTime ?? "",
      Status: b.status ?? "",
      "Payment status": b.paymentStatus ?? "",
      "Paid booking": paid ? "Yes" : "No",
      "Bookings tree box": path ? findBookingNode(path)!.node.title : "",
      "First called": lead.firstContactAt ? formatDateIN(lead.firstContactAt) : "",
      Customer: lead.name ?? "",
      Phone: lead.phone,
      Salon: salon,
      "Salon Id": b.salon?.externalId ?? "",
      "Salon phone": b.salon?.phone ?? "",
      City: b.city ?? "",
      State: b.state ?? "",
      Address: b.address ?? "",
      GST: amount(b.gst),
      "Gross amount": amount(b.grossAmount),
      "Stylist discount": amount(b.stylistDiscount),
      "Slots discount": amount(b.slotsDiscount),
      "Coupons discount": amount(b.couponsDiscount),
      "Offers discount": amount(b.offersDiscount),
      "Hygiene fee": amount(b.hygieneFee),
      "Platform fee": amount(b.platformFee),
      "Grand total": amount(b.grandTotal),
      "Token amount": amount(b.tokenAmount),
      "Remaining amount": amount(b.remainingAmount),
      "Gateway order ID": b.gatewayOrderId ?? "",
      "Style Lounge coupon": b.styleLoungeCoupon ?? "",
      "Salon coupon": b.salonCoupon ?? "",
      "Style Lounge user": b.styleLoungeUser ?? "",
      "AI calling status": b.aiCallingStatus ?? "",
      Agent: lead.ownerName,
      Campaign: lead.campaign === NO_CAMPAIGN ? "" : lead.campaign,
      "Category now": segmentInfo(lead.segmentNow).label,
    };
  });
}
