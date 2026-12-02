import { auth } from "@/auth";
import { redirect } from "next/navigation";
import {
  getTodayFollowups,
  getFollowupCounts,
  getFilteredCount,
  getActiveRemarkOptions,
  getActiveLeadSources,
  getPaidVisitCounts,
  getSalonNames,
  listScope,
  NONE_VALUE,
  formatPhone,
  whatsappLink,
  telLink,
  type FollowupFilter,
  type FollowupSort,
  type BookingFlavor,
} from "@/lib/followups";
import { CustomerTypeBadge, FollowupStatusBadge, LeadTemperatureBadge } from "@/components/StatusBadge";
import Layout from "@/components/Layout";
import FollowupEditButton from "@/components/FollowupEditButton";
import SearchBar from "@/components/SearchBar";
import Link from "next/link";
import { formatDateIN } from "@/lib/formatDate";
import { SEGMENTS, segmentInfo, isSegmentKey, type SegmentKey } from "@/lib/segments";
import SegmentBadge from "@/components/SegmentBadge";
import MultiSelect from "@/components/MultiSelect";
import { buildQuery, listParam } from "@/lib/params";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{
    page?: string;
    filter?: string;
    seg?: string;
    sort?: string;
    campaign?: string | string[];
    salon?: string | string[];
    regFrom?: string;
    regTo?: string;
    bookFrom?: string;
    bookTo?: string;
  }>;
}) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");

  const params = await searchParams;
  const page = Math.max(1, parseInt(params.page || "1", 10) || 1);
  const validFilters: FollowupFilter[] = [
    "all", "cold", "booked", "todays_followup", "pipeline", "action_required", "registered", "booked_type",
  ];
  const filter: FollowupFilter = validFilters.includes(params.filter as FollowupFilter)
    ? (params.filter as FollowupFilter)
    : "all";

  const seg: SegmentKey | null = isSegmentKey(params.seg) ? params.seg : null;
  // Sort: what the user picked, else latest booking for booked categories and latest
  // registration for "Registered only"; with no category, each tab keeps its own order.
  const sortParam: FollowupSort | null =
    params.sort === "booking" || params.sort === "registered" || params.sort === "followup" ? params.sort : null;
  const effectiveSort: FollowupSort | null = sortParam ?? (seg === "registered" ? "registered" : seg ? "booking" : null);
  const shownSort: FollowupSort = effectiveSort ?? (filter === "registered" ? "registered" : filter === "booked_type" ? "booking" : "followup");

  const isAdmin = session.user.role === "ADMIN";
  const scope = { userId: isAdmin ? null : session.user.id };

  // Category (Registered / One-time / Repeat / Frequent) comes from paid visits.
  const visits = await getPaidVisitCounts(scope);
  // Campaign / salon / date filters - apply to every tab, card and count.
  const isoDate = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
  const campaigns = listParam(params.campaign);
  const extra: ExtraFilters = {
    campaign: campaigns,
    salon: listParam(params.salon),
    regFrom: isoDate(params.regFrom),
    regTo: isoDate(params.regTo),
    bookFrom: isoDate(params.bookFrom),
    bookTo: isoDate(params.bookTo),
  };
  const listFilters = {
    leadSources: extra.campaign,
    salons: extra.salon,
    regFrom: extra.regFrom,
    regTo: extra.regTo,
    bookFrom: extra.bookFrom,
    bookTo: extra.bookTo,
  };
  const hasExtra = !!(extra.campaign.length || extra.salon.length || extra.regFrom || extra.regTo || extra.bookFrom || extra.bookTo);
  const segScope = listScope(seg, visits, listFilters);

  const [followups, counts, filteredCount, remarkOptions, leadSources, salonNames, segCounts] = await Promise.all([
    getTodayFollowups(scope, page, PAGE_SIZE, filter, segScope, effectiveSort),
    getFollowupCounts(scope, segScope),
    getFilteredCount(scope, filter, segScope),
    getActiveRemarkOptions(),
    getActiveLeadSources(),
    getSalonNames(),
    // How many customers of each category are in the current tab.
    Promise.all([
      getFilteredCount(scope, filter, listScope(null, visits, listFilters)),
      ...SEGMENTS.map((x) => getFilteredCount(scope, filter, listScope(x.key, visits, listFilters))),
    ]),
  ]);
  const [tabTotal, ...perSegment] = segCounts;
  const visitsOf = (customerId: string) => visits.get(customerId) ?? 0;
  const leadSourceOptions = leadSources.map((s) => s.label);

  const totalPages = Math.max(1, Math.ceil(filteredCount / PAGE_SIZE));

  return (
    <Layout>
      {/* Header */}
      <div className="flex items-start justify-between mb-6 gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">
            {isAdmin ? "All Followups" : (session.user.name || "My") + "'s Followups"}
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            {filteredCount.toLocaleString()} <span className="text-slate-400">of</span> {counts.total.toLocaleString()} customers
            {seg && <span className="text-slate-400"> · {segmentInfo(seg).label}</span>}
          </p>
        </div>
        <div className="w-full sm:w-auto sm:max-w-xs">
          <SearchBar />
        </div>
      </div>

      {/* Customer category */}
      <CategoryBar current={seg} filter={filter} sort={sortParam} extra={extra} total={tabTotal} counts={perSegment} />

      {/* Stat cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 mb-5">
        <StatCard label="Cold" value={counts.cold} color="purple" />
        <StatCard label="Booked" value={counts.booked} color="green" />
        <StatCard label="Today" value={counts.todaysFollowup} color="blue" />
        <StatCard label="Pipeline" value={counts.pipeline} color="amber" />
        <StatCard label="Action Required" value={counts.actionRequired} color="red" />
      </div>

      {/* Filter tabs */}
      <FilterTabs currentFilter={filter} counts={counts} seg={seg} sort={sortParam} extra={extra} />
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <SortBar filter={filter} seg={seg} current={shownSort} extra={extra} />
      </div>
      <form method="GET" action="/" className="bg-white rounded-xl border border-gray-200 shadow-sm p-3 mb-4">
        {filter !== "all" && <input type="hidden" name="filter" value={filter} />}
        {seg && <input type="hidden" name="seg" value={seg} />}
        {sortParam && <input type="hidden" name="sort" value={sortParam} />}
        <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-8 gap-3 items-end">
          <FilterField label="Campaign" wide>
            <MultiSelect
              name="campaign"
              allLabel="All campaigns"
              selected={extra.campaign}
              options={[
                ...leadSourceOptions.map((label) => ({ value: label, label })),
                ...extra.campaign.filter((c) => c !== NONE_VALUE && !leadSourceOptions.includes(c)).map((c) => ({ value: c, label: c })),
                { value: NONE_VALUE, label: "No campaign" },
              ]}
            />
          </FilterField>
          <FilterField label="Booked at salon" wide>
            <MultiSelect
              name="salon"
              allLabel="All salons"
              selected={extra.salon}
              options={[
                ...salonNames.map((n) => ({ value: n, label: n })),
                ...extra.salon.filter((x) => !salonNames.includes(x)).map((x) => ({ value: x, label: x })),
              ]}
            />
          </FilterField>
          <FilterField label="Registered from">
            <input type="date" name="regFrom" defaultValue={extra.regFrom ?? ""} className="w-full border border-gray-300 rounded-lg px-2 py-1.5 text-sm" />
          </FilterField>
          <FilterField label="Registered to">
            <input type="date" name="regTo" defaultValue={extra.regTo ?? ""} className="w-full border border-gray-300 rounded-lg px-2 py-1.5 text-sm" />
          </FilterField>
          <FilterField label="Booked from">
            <input type="date" name="bookFrom" defaultValue={extra.bookFrom ?? ""} className="w-full border border-gray-300 rounded-lg px-2 py-1.5 text-sm" />
          </FilterField>
          <FilterField label="Booked to">
            <input type="date" name="bookTo" defaultValue={extra.bookTo ?? ""} className="w-full border border-gray-300 rounded-lg px-2 py-1.5 text-sm" />
          </FilterField>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 mt-2">
          <p className="text-[11px] text-slate-400">
            Booked dates and salon both mean a paid booking (Success / Partially Paid). With both set, the same booking must match.
          </p>
          <div className="flex gap-2">
            {hasExtra && (
              <Link href={homeHref(filter, seg, sortParam, NO_EXTRA)} className="px-3 py-1.5 text-sm bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200">
                Clear filters
              </Link>
            )}
            <button type="submit" className="px-4 py-1.5 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700">
              Apply
            </button>
          </div>
        </div>
      </form>

      {filteredCount === 0 ? (
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-10 text-center">
          <p className="text-slate-400 text-sm">No followups in this view.</p>
        </div>
      ) : (
        <>
          {/* Mobile card list */}
          <div className="md:hidden space-y-3">
            {followups.map((f) => (
              <FollowupCard key={f.customerId} f={f} visits={visitsOf(f.customerId)} remarkOptions={remarkOptions} leadSourceOptions={leadSourceOptions} showOwner={isAdmin} />
            ))}
          </div>

          {/* Desktop table */}
          <div className="hidden md:block bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 border-b border-gray-200">
                  <tr className="text-left text-xs font-semibold text-slate-500 uppercase tracking-wide">
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Customer</th>
                    {isAdmin && <th className="px-4 py-3">Owner</th>}
                    <th className="px-4 py-3">Type</th>
                    <th className="px-4 py-3">Registered</th>
                    <th className="px-4 py-3">Phone</th>
                    <th className="px-4 py-3">City</th>
                    <th className="px-4 py-3">Last Booking</th>
                    <th className="px-4 py-3">Last Contact</th>
                    <th className="px-4 py-3">Followup</th>
                    <th className="px-4 py-3">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {followups.map((f) => (
                    <FollowupRow key={f.customerId} f={f} visits={visitsOf(f.customerId)} remarkOptions={remarkOptions} leadSourceOptions={leadSourceOptions} showOwner={isAdmin} />
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <Pagination page={page} totalPages={totalPages} filter={filter} seg={seg} sort={sortParam} extra={extra} />
        </>
      )}
    </Layout>
  );
}

// ── Filter tabs ───────────────────────────────────────────────────────────────

function FilterTabs({
  currentFilter,
  counts,
  seg,
  sort,
  extra,
}: {
  currentFilter: FollowupFilter;
  seg: SegmentKey | null;
  sort: FollowupSort | null;
  extra: ExtraFilters;
  counts: {
    total: number; cold: number; booked: number; todaysFollowup: number;
    pipeline: number; actionRequired: number; registered: number; bookedType: number;
  };
}) {
  const tabs: { id: FollowupFilter; label: string; count: number }[] = [
    { id: "all", label: "All", count: counts.total },
    { id: "cold", label: "Cold", count: counts.cold },
    { id: "booked", label: "Booked", count: counts.booked },
    { id: "todays_followup", label: "Today", count: counts.todaysFollowup },
    { id: "pipeline", label: "Pipeline", count: counts.pipeline },
    { id: "action_required", label: "Action Required", count: counts.actionRequired },
    { id: "registered", label: "Registered", count: counts.registered },
    { id: "booked_type", label: "Booked (type)", count: counts.bookedType },
  ];

  return (
    <div className="flex items-end gap-0.5 mb-4 border-b border-gray-200 overflow-x-auto pb-px">
      {tabs.map((t) => {
        const active = currentFilter === t.id;
        const href = homeHref(t.id, seg, sort, extra);
        return (
          <Link
            key={t.id}
            href={href}
            className={
              "flex-shrink-0 flex items-center gap-1.5 px-3 py-2.5 text-sm font-medium border-b-2 transition-all whitespace-nowrap " +
              (active
                ? "border-blue-600 text-blue-700"
                : "border-transparent text-slate-500 hover:text-slate-800 hover:border-slate-300")
            }
          >
            {t.label}
            <span className={
              "text-xs px-1.5 py-0.5 rounded-full font-semibold " +
              (active ? "bg-blue-100 text-blue-700" : "bg-slate-100 text-slate-500")
            }>
              {t.count.toLocaleString()}
            </span>
          </Link>
        );
      })}
    </div>
  );
}

// ── Sort ──────────────────────────────────────────────────────────────────────

const SORTS: { id: FollowupSort; label: string }[] = [
  { id: "booking", label: "Latest booking first" },
  { id: "registered", label: "Latest registration first" },
  { id: "followup", label: "Next followup date" },
];

function SortBar({ filter, seg, current, extra }: { filter: FollowupFilter; seg: SegmentKey | null; current: FollowupSort; extra: ExtraFilters }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className="text-slate-500 font-medium">Sort by:</span>
      {SORTS.map((x) => (
        <Link
          key={x.id}
          href={homeHref(filter, seg, x.id, extra)}
          className={
            "px-2.5 py-1 rounded-full border font-medium " +
            (current === x.id ? "bg-slate-800 text-white border-slate-800" : "bg-white text-slate-600 border-gray-200 hover:bg-slate-50")
          }
        >
          {x.label}
        </Link>
      ))}
    </div>
  );
}

// ── Customer category bar ─────────────────────────────────────────────────────

/** Campaign / salon / date filters carried by every link on the page. */
interface ExtraFilters {
  campaign: string[];
  salon: string[];
  regFrom?: string;
  regTo?: string;
  bookFrom?: string;
  bookTo?: string;
}
const NO_EXTRA: ExtraFilters = { campaign: [], salon: [] };

function FilterField({ label, wide, children }: { label: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <label className={"block " + (wide ? "col-span-2" : "")}>
      <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 mb-1">{label}</span>
      {children}
    </label>
  );
}

function homeHref(filter: FollowupFilter, seg: SegmentKey | null, sort: FollowupSort | null | undefined, extra: ExtraFilters, page?: number) {
  return (
    "/" +
    buildQuery({
      filter: filter !== "all" ? filter : undefined,
      seg: seg ?? undefined,
      sort: sort ?? undefined,
      ...extra,
      page: page && page > 1 ? String(page) : undefined,
    })
  );
}

function CategoryBar({
  current,
  filter,
  sort,
  extra,
  total,
  counts,
}: {
  current: SegmentKey | null;
  filter: FollowupFilter;
  sort: FollowupSort | null;
  extra: ExtraFilters;
  total: number;
  counts: number[];
}) {
  return (
    <div className="mb-5">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 mb-2">Customer category (in this tab)</p>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <Link
          href={homeHref(filter, null, sort, extra)}
          className={
            "rounded-xl border-2 p-3 shadow-sm transition " +
            (current === null ? "border-blue-500 bg-blue-50 ring-2 ring-blue-200" : "border-gray-200 bg-white hover:border-slate-300")
          }
        >
          <p className="text-xs font-semibold text-slate-600">All categories</p>
          <p className="text-2xl font-bold text-gray-900 mt-1">{total.toLocaleString()}</p>
          <p className="text-[11px] text-slate-400">everyone in this tab</p>
        </Link>
        {SEGMENTS.map((x, i) => {
          const active = current === x.key;
          return (
            <Link
              key={x.key}
              href={homeHref(filter, active ? null : x.key, sort, extra)}
              title={active ? "Click again to show all categories" : "Show only " + x.label}
              className={
                "rounded-xl border-2 p-3 shadow-sm transition " +
                (active ? x.card + " ring-2 " + x.ring : "border-gray-200 bg-white hover:border-slate-300")
              }
            >
              <p className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                <span className={"w-2.5 h-2.5 rounded-full " + x.dot} />
                {x.label}
              </p>
              <p className="text-2xl font-bold text-gray-900 mt-1">{(counts[i] ?? 0).toLocaleString()}</p>
              <p className="text-[11px] text-slate-400">{x.help}</p>
            </Link>
          );
        })}
      </div>
    </div>
  );
}

// ── Pagination ────────────────────────────────────────────────────────────────

function Pagination({
  page,
  totalPages,
  filter,
  seg,
  sort,
  extra,
}: {
  page: number;
  totalPages: number;
  filter: FollowupFilter;
  seg: SegmentKey | null;
  sort: FollowupSort | null;
  extra: ExtraFilters;
}) {
  if (totalPages <= 1) return null;
  const prevPage = Math.max(1, page - 1);
  const nextPage = Math.min(totalPages, page + 1);
  return (
    <div className="flex items-center justify-between mt-4 px-1">
      <p className="text-sm text-slate-500">Page <span className="font-medium text-slate-700">{page}</span> of {totalPages}</p>
      <div className="flex gap-2">
        <Link
          href={homeHref(filter, seg, sort, extra, prevPage)}
          className={"px-3 h-9 inline-flex items-center rounded-lg text-sm font-medium " + (page === 1 ? "bg-slate-100 text-slate-400 pointer-events-none" : "bg-white border border-gray-200 hover:bg-slate-50 text-slate-700 shadow-sm")}
        >
          ← Previous
        </Link>
        <Link
          href={homeHref(filter, seg, sort, extra, nextPage)}
          className={"px-3 h-9 inline-flex items-center rounded-lg text-sm font-medium " + (page === totalPages ? "bg-slate-100 text-slate-400 pointer-events-none" : "bg-white border border-gray-200 hover:bg-slate-50 text-slate-700 shadow-sm")}
        >
          Next →
        </Link>
      </div>
    </div>
  );
}

// ── Shared helpers ────────────────────────────────────────────────────────────

type RemarkOption = Awaited<ReturnType<typeof getActiveRemarkOptions>>[number];
type FollowupData = Awaited<ReturnType<typeof getTodayFollowups>>[number];

function toLocalIso(date: Date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function BookingFlavorBadge({ flavor }: { flavor: BookingFlavor }) {
  if (!flavor) return null;
  const styles: Record<string, { label: string; color: string }> = {
    AWAITING_SERVICE: { label: "Awaiting", color: "bg-blue-100 text-blue-700" },
    PAID_NOT_DONE: { label: "Paid, not done", color: "bg-orange-100 text-orange-700" },
    COMPLETED: { label: "Completed", color: "bg-emerald-100 text-emerald-700" },
    IN_PROGRESS: { label: "In progress", color: "bg-yellow-100 text-yellow-700" },
  };
  const s = styles[flavor];
  if (!s) return null;
  return <span className={"inline-block px-1.5 py-0.5 text-xs rounded-full font-medium " + s.color}>{s.label}</span>;
}

// ── Desktop table row ─────────────────────────────────────────────────────────

function FollowupRow({
  f,
  visits,
  remarkOptions,
  leadSourceOptions,
  showOwner,
}: {
  f: FollowupData;
  visits: number;
  remarkOptions: RemarkOption[];
  leadSourceOptions: string[];
  showOwner: boolean;
}) {
  const lastBookingText = f.lastBookingDate ? formatDateIN(f.lastBookingDate) : "-";
  const registeredText = f.registeredAt ? formatDateIN(f.registeredAt) : "-";
  const lastContactText = f.lastContactedAt ? formatDateIN(f.lastContactedAt) : "Never";
  const followupText = formatDateIN(f.effectiveFollowupDate);
  const followupIso = toLocalIso(new Date(f.nextFollowupDate));
  const waMessage = "Hi " + (f.customerName ?? "") + ", this is from Style Lounge.";

  return (
    <tr className="hover:bg-slate-50 transition-colors">
      <td className="px-4 py-3"><FollowupStatusBadge status={f.status} /></td>
      <td className="px-4 py-3">
        <Link href={"/customers/" + f.customerId} className="font-semibold text-gray-900 hover:text-blue-600 transition-colors">
          {f.customerName ?? "(no name)"}
        </Link>
        <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
          <SegmentBadge visits={visits} />
          {f.isNew && !f.isBooked && !f.isCancelledRecovery && (
            <span className="inline-block px-1.5 py-0.5 text-xs bg-blue-100 text-blue-700 rounded-full font-medium">New</span>
          )}
          {f.untouched && !f.isNew && !f.isBooked && !f.isCancelledRecovery && (
            <span className="inline-block px-1.5 py-0.5 text-xs bg-purple-100 text-purple-700 rounded-full font-medium">Cold</span>
          )}
          {f.isCancelledRecovery && (
            <span className="inline-block px-1.5 py-0.5 text-xs bg-red-100 text-red-700 rounded-full font-medium">Recover</span>
          )}
          <BookingFlavorBadge flavor={f.bookingFlavor} />
          {f.isStale && (
            <span className="inline-block px-1.5 py-0.5 text-xs bg-amber-100 text-amber-700 rounded-full font-medium">Stale</span>
          )}
          <LeadTemperatureBadge temperature={f.leadTemperature} />
          {f.currentRemark && <span className="text-xs text-slate-400">{f.currentRemark}</span>}
          {f.remarkByAdmin && <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700 text-[10px] font-medium" title="This remark was saved by an admin">by Admin</span>}
        </div>
        {f.leadSource && <LeadSourceTag label={f.leadSource} isAdmin={showOwner} />}
        {f.currentNote && (
          <p className="text-xs text-slate-400 italic mt-0.5 max-w-xs truncate" title={f.currentNote}>
            &ldquo;{f.currentNote}&rdquo;
          </p>
        )}
      </td>
      {showOwner && (
        <td className="px-4 py-3 text-sm text-slate-600">{f.ownerName || "-"}</td>
      )}
      <td className="px-4 py-3"><CustomerTypeBadge type={f.customerType} doNotContact={f.doNotContact} /></td>
      <td className="px-4 py-3 text-slate-600 text-sm whitespace-nowrap">{registeredText}</td>
      <td className="px-4 py-3 font-mono text-slate-600 text-xs whitespace-nowrap">{formatPhone(f.phone)}</td>
      <td className="px-4 py-3 text-slate-500 text-sm">{f.city ?? "-"}</td>
      <td className="px-4 py-3 text-slate-600 text-sm">
        {lastBookingText}
        {f.lastBookingSalon && <div className="text-xs text-slate-400">{f.lastBookingSalon}</div>}
      </td>
      <td className="px-4 py-3 text-slate-600 text-sm">{lastContactText}</td>
      <td className="px-4 py-3 text-slate-700 text-sm whitespace-nowrap font-medium">{followupText}</td>
      <td className="px-4 py-3">
        <div className="flex gap-1.5 flex-wrap">
          <a href={telLink(f.phone)} className="inline-flex items-center justify-center px-2.5 h-7 rounded-lg bg-blue-50 text-blue-700 hover:bg-blue-100 text-xs font-medium transition-colors">Call</a>
          <a href={whatsappLink(f.phone, waMessage)} target="_blank" rel="noopener" className="inline-flex items-center justify-center px-2.5 h-7 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-100 text-xs font-medium transition-colors">WA</a>
          <FollowupEditButton
            customerId={f.customerId}
            customerName={f.customerName}
            currentRemark={f.currentRemark}
            currentNote={f.currentNote}
            currentLeadTemperature={f.leadTemperature}
            currentLeadSource={f.leadSource}
            currentFollowupDate={followupIso}
            remarkOptions={remarkOptions}
            leadSourceOptions={leadSourceOptions}
          />
          <Link href={"/customers/" + f.customerId} className="inline-flex items-center justify-center px-2.5 h-7 rounded-lg bg-slate-100 text-slate-600 hover:bg-slate-200 text-xs font-medium transition-colors">Open</Link>
        </div>
      </td>
    </tr>
  );
}

// ── Mobile card ───────────────────────────────────────────────────────────────

function FollowupCard({
  f,
  visits,
  remarkOptions,
  leadSourceOptions,
  showOwner,
}: {
  f: FollowupData;
  visits: number;
  remarkOptions: RemarkOption[];
  leadSourceOptions: string[];
  showOwner: boolean;
}) {
  const followupIso = toLocalIso(new Date(f.nextFollowupDate));
  const followupText = formatDateIN(f.effectiveFollowupDate);
  const lastContactText = f.lastContactedAt ? formatDateIN(f.lastContactedAt) : "Never";
  const waMessage = "Hi " + (f.customerName ?? "") + ", this is from Style Lounge.";

  return (
    <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
      {/* Top row: status + badges */}
      <div className="flex items-center gap-2 px-4 pt-3 pb-2 flex-wrap">
        <FollowupStatusBadge status={f.status} />
        <SegmentBadge visits={visits} />
        <CustomerTypeBadge type={f.customerType} doNotContact={f.doNotContact} />
        {f.isNew && !f.isBooked && !f.isCancelledRecovery && (
          <span className="inline-block px-1.5 py-0.5 text-xs bg-blue-100 text-blue-700 rounded-full font-medium">New</span>
        )}
        {f.untouched && !f.isNew && !f.isBooked && !f.isCancelledRecovery && (
          <span className="inline-block px-1.5 py-0.5 text-xs bg-purple-100 text-purple-700 rounded-full font-medium">Cold</span>
        )}
        {f.isCancelledRecovery && (
          <span className="inline-block px-1.5 py-0.5 text-xs bg-red-100 text-red-700 rounded-full font-medium">Recover</span>
        )}
        <BookingFlavorBadge flavor={f.bookingFlavor} />
        {f.isStale && (
          <span className="inline-block px-1.5 py-0.5 text-xs bg-amber-100 text-amber-700 rounded-full font-medium">Stale</span>
        )}
        <LeadTemperatureBadge temperature={f.leadTemperature} />
      </div>

      {/* Name + remark */}
      <div className="px-4 pb-2">
        <Link href={"/customers/" + f.customerId} className="text-base font-bold text-gray-900 hover:text-blue-600 transition-colors block">
          {f.customerName ?? "(no name)"}
        </Link>
        {f.currentRemark && (
          <p className="text-xs text-slate-400 mt-0.5">
            Last: {f.currentRemark} {f.remarkByAdmin && <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700 text-[10px] font-medium" title="This remark was saved by an admin">by Admin</span>}
          </p>
        )}
        {f.currentNote && (
          <p className="text-xs text-slate-400 italic mt-0.5">&ldquo;{f.currentNote}&rdquo;</p>
        )}
        {f.leadSource && <LeadSourceTag label={f.leadSource} isAdmin={showOwner} />}
      </div>

      {/* Info row */}
      <div className="px-4 pb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
        <span className="font-mono">{formatPhone(f.phone)}</span>
        {f.city && <span>{f.city}</span>}
        {showOwner && f.ownerName && <span>Owner: <strong className="text-slate-700">{f.ownerName}</strong></span>}
        {f.registeredAt && <span>Registered: {formatDateIN(f.registeredAt)}</span>}
        <span>Followup: <strong className="text-slate-700">{followupText}</strong></span>
        <span>Last contact: {lastContactText}</span>
      </div>

      {/* Action buttons */}
      <div className="flex gap-2 px-4 py-3 border-t border-gray-100 bg-slate-50">
        <a href={telLink(f.phone)} className="flex-1 inline-flex items-center justify-center h-9 rounded-lg bg-blue-600 text-white hover:bg-blue-700 text-sm font-medium transition-colors">
          Call
        </a>
        <a href={whatsappLink(f.phone, waMessage)} target="_blank" rel="noopener" className="flex-1 inline-flex items-center justify-center h-9 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 text-sm font-medium transition-colors">
          WhatsApp
        </a>
        <FollowupEditButton
          customerId={f.customerId}
          customerName={f.customerName}
          currentRemark={f.currentRemark}
          currentNote={f.currentNote}
          currentLeadTemperature={f.leadTemperature}
          currentLeadSource={f.leadSource}
          currentFollowupDate={followupIso}
          remarkOptions={remarkOptions}
          leadSourceOptions={leadSourceOptions}
        />
        <Link href={"/customers/" + f.customerId} className="inline-flex items-center justify-center h-9 px-3 rounded-lg bg-white border border-gray-200 text-slate-600 hover:bg-slate-50 text-sm font-medium transition-colors">
          Open
        </Link>
      </div>
    </div>
  );
}

// ── Lead source (campaign) tag ────────────────────────────────────────────────

function LeadSourceTag({ label, isAdmin }: { label: string; isAdmin: boolean }) {
  // Admins see every customer in the campaign; agents see their own customers in it.
  const href = (isAdmin ? "/admin/customers" : "/customers") + "?leadSource=" + encodeURIComponent(label);
  return (
    <Link
      href={href}
      title={"Lead source: " + label + " (see its customers)"}
      className="inline-flex items-center gap-1 mt-1 px-1.5 py-0.5 text-xs rounded-full bg-indigo-50 text-indigo-700 border border-indigo-100 hover:bg-indigo-100 max-w-xs truncate"
    >
      <span className="opacity-60">Source:</span> {label}
    </Link>
  );
}

// ── Stat card ─────────────────────────────────────────────────────────────────

function StatCard({ label, value, color }: { label: string; value: number; color: "red" | "amber" | "blue" | "green" | "purple"; }) {
  const styles = {
    red: "bg-red-50 border-red-100 text-red-700",
    amber: "bg-amber-50 border-amber-100 text-amber-700",
    blue: "bg-blue-50 border-blue-100 text-blue-700",
    green: "bg-emerald-50 border-emerald-100 text-emerald-700",
    purple: "bg-purple-50 border-purple-100 text-purple-700",
  };
  return (
    <div className={"rounded-xl p-3 border shadow-sm " + styles[color]}>
      <p className="text-xs font-semibold uppercase tracking-wide opacity-70">{label}</p>
      <p className="text-2xl font-bold mt-1">{value.toLocaleString()}</p>
    </div>
  );
}
