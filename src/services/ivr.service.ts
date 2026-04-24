import { Prisma, SourceType } from "@prisma/client";
import { prisma } from "../prisma";

const clampPage = (n: unknown) => Math.max(1, Math.floor(Number(n) || 1));
const clampLimit = (n: unknown, max = 100) => {
  const v = Math.floor(Number(n) || 20);
  return Math.min(Math.max(1, v), max);
};

export function normalizeINPhone(
  phone: string | null | undefined,
): string | null {
  if (!phone || typeof phone !== "string") return null;
  const d = phone.replace(/\D/g, "");
  if (d.length >= 10) return d.slice(-10);
  return d.length > 0 ? d : null;
}

export function parseDateRange(query: Record<string, unknown>): {
  start: Date;
  end: Date;
} {
  const now = new Date();
  const startRaw = query.start ?? query.start_date;
  const endRaw = query.end ?? query.end_date;
  const start =
    typeof startRaw === "string" && startRaw.trim()
      ? new Date(`${startRaw.trim()}T00:00:00.000Z`)
      : new Date(
          Date.UTC(
            now.getUTCFullYear(),
            now.getUTCMonth(),
            now.getUTCDate(),
            0,
            0,
            0,
            0,
          ),
        );
  let end =
    typeof endRaw === "string" && endRaw.trim()
      ? new Date(`${endRaw.trim()}T23:59:59.999Z`)
      : new Date(
          Date.UTC(
            now.getUTCFullYear(),
            now.getUTCMonth(),
            now.getUTCDate(),
            23,
            59,
            59,
            999,
          ),
        );
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    throw new Error("Invalid start or end date");
  }
  return { start, end };
}

export function isIvrAdminRole(roleName: string | undefined): boolean {
  if (!roleName) return false;
  /** "Super Admin", "SUPERADMIN", "super_admin" → admin | superadmin */
  const n = roleName
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "");
  return n === "admin" || n === "superadmin";
}

/** Match Laravel DATE(a) = DATE(b) using UTC calendar day. */
function utcDateKey(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

function resolveCampaignName(
  row: { leadid: string | null; campaignName: string | null; createdAt: Date },
  campaigns: Array<{ leadid: string; campaignName: string; createdAt: Date }>,
): string | null {
  if (row.campaignName) return row.campaignName;
  if (!row.leadid) return null;
  const day = utcDateKey(row.createdAt);
  const hit = campaigns.find(
    (c) => c.leadid === row.leadid && utcDateKey(c.createdAt) === day,
  );
  return hit?.campaignName ?? null;
}

function dedupeByPhone<T extends { phone?: string | null }>(rows: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const row of rows) {
    const key = String(row?.phone ?? "").trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(row);
  }
  return out;
}

/** Paginated IVR leads with optional filters for marketing table. */
export async function listStaticIvrLeads(params: {
  query: Record<string, unknown>;
}) {
  const normalizedViewerPermissions = new Set(
    (Array.isArray(params.query.viewerPermissions)
      ? params.query.viewerPermissions
      : []
    ).map((entry) =>
      String(entry ?? "")
        .trim()
        .toUpperCase(),
    ),
  );
  const canViewOwnIvrLeads =
    normalizedViewerPermissions.has("VIEW OWN IVR LEADS") ||
    normalizedViewerPermissions.has("IVR:VIEW:OWN_LEADS");
  const viewerUserId = Number(params.query.viewerUserId ?? 0);

  const hasValue = (v: unknown) => {
    if (v == null) return false;
    if (typeof v === "string") return v.trim().length > 0;
    return true;
  };
  const hasDateRangeFilter =
    hasValue(params.query.start) ||
    hasValue(params.query.end) ||
    hasValue(params.query.start_date) ||
    hasValue(params.query.end_date);
  const parsedRange = hasDateRangeFilter ? parseDateRange(params.query) : null;
  const page = clampPage(params.query.page);
  /** IVR leads listing is fixed to 10 rows per page for CRM table parity. */
  const limit = 10;
  const skip = (page - 1) * limit;
  const search =
    typeof params.query.search === "string" && params.query.search.trim()
      ? params.query.search.trim().toLowerCase()
      : "";
  const campaignFilter =
    typeof params.query.campaign === "string" && params.query.campaign.trim()
      ? params.query.campaign.trim().toLowerCase()
      : "";
  const stateFilter =
    typeof params.query.state === "string" && params.query.state.trim()
      ? params.query.state.trim().toLowerCase()
      : "";
  const districtFilter =
    typeof params.query.district === "string" && params.query.district.trim()
      ? params.query.district.trim().toLowerCase()
      : "";
  const typeFilter =
    typeof params.query.type === "string" && params.query.type.trim()
      ? params.query.type.trim().toLowerCase()
      : "";

  const baseWhere: Prisma.IvrMarketingCallWhereInput = {};
  if (parsedRange) {
    baseWhere.createdAt = { gte: parsedRange.start, lte: parsedRange.end };
  }
  if (
    canViewOwnIvrLeads &&
    Number.isInteger(viewerUserId) &&
    viewerUserId > 0
  ) {
    baseWhere.agentId = viewerUserId;
  }

  const hotWhere: Prisma.IvrMarketingCallWhereInput = {
    ...baseWhere,
    AND: [{ dtmf: { not: null } }, { NOT: { dtmf: "" } }],
  };
  const missedWhere: Prisma.IvrMarketingCallWhereInput = {
    ...baseWhere,
    OR: [{ dtmf: null }, { dtmf: "" }],
  };
  const assignedWhere: Prisma.IvrMarketingCallWhereInput = {
    ...baseWhere,
    agentId: { not: null },
  };
  const scopedWhere: Prisma.IvrMarketingCallWhereInput =
    typeFilter === "hot"
      ? hotWhere
      : typeFilter === "missed"
        ? missedWhere
        : typeFilter === "assigned"
          ? assignedWhere
          : baseWhere;

  const searchDigits = search.replace(/\D/g, "");
  let searchWhere: Prisma.IvrMarketingCallWhereInput | null = null;
  if (search) {
    const orFilters: Prisma.IvrMarketingCallWhereInput[] = [];

    // Fast DB-side matches on native IVR fields.
    orFilters.push({
      leadid: { contains: search, mode: "insensitive" },
    });
    if (searchDigits.length >= 3) {
      orFilters.push({ phone: { contains: searchDigits } });
      orFilters.push({ phone: { contains: `91${searchDigits}` } });
      orFilters.push({ phone: { contains: `+91${searchDigits}` } });
    }

    // Name search fallback: resolve matching user mobiles, then match IVR phone text.
    if (searchDigits.length === 0) {
      const nameMatchedUsers = await prisma.user.findMany({
        where: { name: { contains: search, mode: "insensitive" } },
        select: { mobile: true },
        take: 300,
      });
      const mobileTokens = [
        ...new Set(
          nameMatchedUsers
            .map((u) => normalizeINPhone(u.mobile))
            .filter((v): v is string => Boolean(v)),
        ),
      ].slice(0, 80);
      for (const token of mobileTokens) {
        orFilters.push({ phone: { contains: token } });
        orFilters.push({ phone: { contains: `+91${token}` } });
      }
    }

    searchWhere = orFilters.length > 0 ? { OR: orFilters } : null;
  }
  const scopedWhereWithSearch: Prisma.IvrMarketingCallWhereInput = searchWhere
    ? { AND: [scopedWhere, searchWhere] }
    : scopedWhere;

  /**
   * Fast path (common CRM listing): no farmer/campaign/search filters.
   * Use DB pagination directly to avoid loading full IVR dataset into memory.
   */
  const hasExpensiveClientFilters = Boolean(
    campaignFilter || stateFilter || districtFilter,
  );
  if (!hasExpensiveClientFilters) {
    const [scopedPhonesRaw, rows] = await Promise.all([
      prisma.ivrMarketingCall.findMany({
        where: scopedWhereWithSearch,
        select: { phone: true },
        distinct: ["phone"],
      }),
      prisma.ivrMarketingCall.findMany({
        where: scopedWhereWithSearch,
        orderBy: { createdAt: "desc" },
        distinct: ["phone"],
        skip,
        take: limit,
        include: {
          agent: { select: { id: true, name: true, mobile: true } },
        },
      }),
    ]);

    const phones = [
      ...new Set(
        rows
          .map((r: any) => normalizeINPhone(r.phone))
          .filter((v: string | null): v is string => Boolean(v)),
      ),
    ] as string[];

    const [users, fbRows] = await Promise.all([
      phones.length === 0
        ? Promise.resolve([])
        : prisma.user.findMany({
            where: {
              OR: phones.flatMap((p) => [
                { mobile: { contains: p } },
                { mobile: { contains: `+91${p}` } },
              ]),
            },
            select: {
              id: true,
              name: true,
              mobile: true,
              location: {
                select: { state: true, district: true, village: true, pin: true },
              },
            },
          }),
      phones.length === 0
        ? Promise.resolve([])
        : prisma.facebookAdsLead.findMany({
            where: {
              OR: phones.flatMap((p) => [
                { phoneNumber: { contains: p } },
                { phoneNumber: { contains: `+91${p}` } },
              ]),
            },
            select: { phoneNumber: true },
          }),
    ]);

    const userByNorm = new Map<string, (typeof users)[0]>();
    for (const u of users) {
      const k = normalizeINPhone(u.mobile);
      if (k) userByNorm.set(k, u);
    }
    const fbPhones = new Set(
      fbRows
        .map((f: any) => normalizeINPhone(f.phoneNumber))
        .filter(Boolean) as string[],
    );

    const leadids: string[] = [
      ...new Set(
        rows
          .map((r: any) => r.leadid)
          .filter(
            (x: unknown): x is string => typeof x === "string" && x.length > 0,
          ),
      ),
    ] as string[];
    const ivrCampaigns =
      leadids.length === 0
        ? []
        : await prisma.ivrCampaign.findMany({
            where: { leadid: { in: leadids } },
            select: {
              leadid: true,
              campaignName: true,
              createdAt: true,
              state: true,
              audioFile: true,
            },
          });

    const mappedItems = rows.map((r: any) => {
      const p10 = normalizeINPhone(r.phone);
      const farmer = p10 ? userByNorm.get(p10) : null;
      const hasDtmf = r.dtmf != null && String(r.dtmf).trim() !== "";
      const leadType = hasDtmf ? "hot" : "missed";
      return {
        id: r.id,
        ivr_marketing_id: r.id,
        phone: r.phone,
        dtmf: r.dtmf,
        leadid: r.leadid,
        campaign_name: resolveCampaignName(r, ivrCampaigns),
        call_duration: r.callDuration,
        created_at: r.createdAt,
        is_lead_closed: r.isLeadClosed,
        order: null,
        agent: r.agent,
        farmer: farmer
          ? {
              id: farmer.id,
              name: farmer.name,
              state: farmer.location?.state ?? null,
              district: farmer.location?.district ?? null,
              village: farmer.location?.village ?? null,
              postal_code: farmer.location?.pin ?? null,
            }
          : null,
        type: leadType,
        source: p10 && fbPhones.has(p10) ? "facebook_lead" : null,
      };
    });
    const items = dedupeByPhone(mappedItems);

    // Distinct phone counts for cards (same date/permission scope as list).
    const [allPhonesRaw, hotPhonesRaw, missedPhonesRaw, assignedPhonesRaw] =
      await Promise.all([
      prisma.ivrMarketingCall.findMany({
        where: baseWhere,
        select: { phone: true },
        distinct: ["phone"],
      }),
      prisma.ivrMarketingCall.findMany({
        where: hotWhere,
        select: { phone: true },
        distinct: ["phone"],
      }),
      prisma.ivrMarketingCall.findMany({
        where: missedWhere,
        select: { phone: true },
        distinct: ["phone"],
      }),
      prisma.ivrMarketingCall.findMany({
        where: assignedWhere,
        select: { phone: true },
        distinct: ["phone"],
      }),
    ]);
    const normalizePhoneSet = (rowsToNorm: Array<{ phone: string | null }>) =>
      new Set(
        rowsToNorm
          .map((row) => normalizeINPhone(row.phone))
          .filter(Boolean) as string[],
      );
    const scopedPhones = normalizePhoneSet(scopedPhonesRaw);
    const allFarmerPhones = normalizePhoneSet(allPhonesRaw);
    const hotPhones = normalizePhoneSet(hotPhonesRaw);
    const missedPhones = normalizePhoneSet(missedPhonesRaw);
    const assignedPhones = normalizePhoneSet(assignedPhonesRaw);

    return {
      items,
      total: scopedPhones.size,
      page,
      limit,
      totalPages: Math.ceil(scopedPhones.size / limit) || 1,
      leadSegment: {
        total_hot_leads: hotPhones.size,
        total_missed_leads: missedPhones.size,
        total_farmers: allFarmerPhones.size,
        total_assigned_leads: assignedPhones.size,
        total_all_leads: allFarmerPhones.size,
      },
    };
  }

  const rows = await prisma.ivrMarketingCall.findMany({
    where: baseWhere,
    orderBy: { createdAt: "desc" },
    include: {
      agent: { select: { id: true, name: true, mobile: true } },
    },
  });

  const phones = [
    ...new Set(
      rows
        .map((r: any) => normalizeINPhone(r.phone))
        .filter((v: string | null): v is string => Boolean(v)),
    ),
  ] as string[];
  const users =
    phones.length === 0
      ? []
      : await prisma.user.findMany({
          where: {
            OR: phones.flatMap((p) => [
              { mobile: { contains: p } },
              { mobile: { contains: `+91${p}` } },
            ]),
          },
          select: {
            id: true,
            name: true,
            mobile: true,
            location: {
              select: { state: true, district: true, village: true, pin: true },
            },
          },
        });
  const userByNorm = new Map<string, (typeof users)[0]>();
  for (const u of users) {
    const k = normalizeINPhone(u.mobile);
    if (k) userByNorm.set(k, u);
  }

  const fbPhones =
    phones.length === 0
      ? new Set<string>()
      : new Set(
          (
            await prisma.facebookAdsLead.findMany({
              where: {
                OR: phones.flatMap((p) => [
                  { phoneNumber: { contains: p } },
                  { phoneNumber: { contains: `+91${p}` } },
                ]),
              },
              select: { phoneNumber: true },
            })
          )
            .map((f) => normalizeINPhone(f.phoneNumber))
            .filter(Boolean) as string[],
        );

  const leadids: string[] = [
    ...new Set(
      rows
        .map((r: any) => r.leadid)
        .filter(
          (x: unknown): x is string => typeof x === "string" && x.length > 0,
        ),
    ),
  ] as string[];
  const ivrCampaigns =
    leadids.length === 0
      ? []
      : await prisma.ivrCampaign.findMany({
          where: { leadid: { in: leadids } },
          select: {
            leadid: true,
            campaignName: true,
            createdAt: true,
            state: true,
            audioFile: true,
          },
        });

  const allItems = rows.map((r: any) => {
    const p10 = normalizeINPhone(r.phone);
    const farmer = p10 ? userByNorm.get(p10) : null;
    const hasDtmf = r.dtmf != null && String(r.dtmf).trim() !== "";
    const leadType = hasDtmf ? "hot" : "missed";
    return {
      id: r.id,
      ivr_marketing_id: r.id,
      phone: r.phone,
      dtmf: r.dtmf,
      leadid: r.leadid,
      campaign_name: resolveCampaignName(r, ivrCampaigns),
      call_duration: r.callDuration,
      created_at: r.createdAt,
      is_lead_closed: r.isLeadClosed,
      order: null,
      agent: r.agent,
      farmer: farmer
        ? {
            id: farmer.id,
            name: farmer.name,
            state: farmer.location?.state ?? null,
            district: farmer.location?.district ?? null,
            village: farmer.location?.village ?? null,
            postal_code: farmer.location?.pin ?? null,
          }
        : null,
      type: leadType,
      source: p10 && fbPhones.has(p10) ? "facebook_lead" : null,
    };
  });
  const dedupedItems = dedupeByPhone(allItems);

  const filteredItems = dedupedItems.filter((item: any) => {
    if (typeFilter === "hot" && item.type !== "hot") return false;
    if (typeFilter === "missed" && item.type !== "missed") return false;
    if (typeFilter === "assigned" && !(item.agent?.id != null)) return false;

    const campaignText = String(item.campaign_name ?? "").toLowerCase();
    const stateText = String(item.farmer?.state ?? "").toLowerCase();
    const districtText = String(item.farmer?.district ?? "").toLowerCase();
    const phoneText = String(item.phone ?? "").toLowerCase();
    const leadIdText = String(item.leadid ?? "").toLowerCase();
    const farmerNameText = String(item.farmer?.name ?? "").toLowerCase();

    if (campaignFilter && !campaignText.includes(campaignFilter)) return false;
    if (stateFilter && !stateText.includes(stateFilter)) return false;
    if (districtFilter && !districtText.includes(districtFilter)) return false;

    if (search) {
      const haystack = [
        phoneText,
        leadIdText,
        campaignText,
        farmerNameText,
        districtText,
        stateText,
      ];
      if (!haystack.some((x) => x.includes(search))) return false;
    }

    return true;
  });

  const items = filteredItems.slice(skip, skip + limit);
  // Card counters should stay stable across tab clicks; compute on full scoped set.
  const hotPhones = new Set<string>();
  const missedPhones = new Set<string>();
  const allFarmerPhones = new Set<string>();
  let assignedLeadsCount = 0;
  for (const item of dedupedItems) {
    const p10 = normalizeINPhone(item.phone);
    if (p10) {
      allFarmerPhones.add(p10);
      if (item.type === "hot") hotPhones.add(p10);
      if (item.type === "missed") missedPhones.add(p10);
    }
    if (item.agent?.id != null) assignedLeadsCount += 1;
  }
  const totalForPaging = filteredItems.length;

  return {
    items,
    total: totalForPaging,
    page,
    limit,
    totalPages: Math.ceil(totalForPaging / limit) || 1,
    leadSegment: {
      total_hot_leads: hotPhones.size,
      total_missed_leads: missedPhones.size,
      total_farmers: allFarmerPhones.size,
      total_assigned_leads: assignedLeadsCount,
      total_all_leads: dedupedItems.length,
    },
  };
}

/** Paginated `ivr_campaigns` (optional filters: leadid, start, end on created_at). */
export async function listIvrCampaigns(query: Record<string, unknown>) {
  const page = clampPage(query.page);
  const limit = clampLimit(query.limit, 200);
  const skip = (page - 1) * limit;
  const leadid =
    typeof query.leadid === "string" && query.leadid.trim()
      ? query.leadid.trim()
      : undefined;

  let start: Date | undefined;
  let end: Date | undefined;
  if (query.start || query.end || query.start_date || query.end_date) {
    const r = parseDateRange(query);
    start = r.start;
    end = r.end;
  }

  const where: Prisma.IvrCampaignWhereInput = {};
  if (leadid) where.leadid = leadid;
  if (start && end) where.createdAt = { gte: start, lte: end };

  const [total, items] = await Promise.all([
    prisma.ivrCampaign.count({ where }),
    prisma.ivrCampaign.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip,
      take: limit,
    }),
  ]);

  return {
    items,
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit) || 1,
  };
}

/** Orders attributed to IVR phones (assigned calls in range) with confirm in range — B2C schema snapshot. */
export async function getIvrOrderReport(query: Record<string, unknown>) {
  const { start, end } = parseDateRange(query);

  const rows = await prisma.$queryRaw<
    Array<{
      id: number;
      code: string | null;
      status: string;
      total_amount: number;
      createdAt: Date;
      confirmedAt: Date | null;
      shipping_phone_last10: string | null;
    }>
  >(Prisma.sql`
    WITH ivr_phones AS (
      SELECT DISTINCT RIGHT(REGEXP_REPLACE(REPLACE(phone, '+91', ''), '[^0-9]', '', 'g'), 10) AS p10
      FROM ivr_marketing_calls
      WHERE agent_id IS NOT NULL
        AND created_at >= ${start}
        AND created_at <= ${end}
    )
    SELECT o.id,
           o.code,
           o.status,
           o.total_amount::double precision AS total_amount,
           o."createdAt",
           o."confirmedAt",
           RIGHT(REGEXP_REPLACE(REPLACE(COALESCE(o.shipping_address->>'phone', ''), '+91', ''), '[^0-9]', '', 'g'), 10) AS shipping_phone_last10
    FROM "Order" o
    INNER JOIN ivr_phones i
      ON i.p10 = RIGHT(REGEXP_REPLACE(REPLACE(COALESCE(o.shipping_address->>'phone', ''), '+91', ''), '[^0-9]', '', 'g'), 10)
     AND LENGTH(i.p10) = 10
    WHERE o."confirmedAt" IS NOT NULL
      AND o."confirmedAt" >= ${start}
      AND o."confirmedAt" <= ${end}
    ORDER BY o.id DESC
  `);

  const orderIds = rows.map((r) => r.id);
  const items =
    orderIds.length === 0
      ? []
      : await prisma.orderItem.findMany({
          where: { orderId: { in: orderIds } },
          include: {
            order: { select: { id: true, code: true } },
            farmer: { select: { id: true, name: true, mobile: true } },
          },
        });

  return {
    orders: rows,
    order_items: items,
    meta: { start, end, order_count: rows.length },
  };
}

export async function getIvrOrdersSummary(query: Record<string, unknown>) {
  const { start, end } = parseDateRange(query);

  const agg = await prisma.$queryRaw<
    Array<{ cnt: bigint; revenue: number }>
  >(Prisma.sql`
    WITH ivr_phones AS (
      SELECT DISTINCT RIGHT(REGEXP_REPLACE(REPLACE(phone, '+91', ''), '[^0-9]', '', 'g'), 10) AS p10
      FROM ivr_marketing_calls
      WHERE agent_id IS NOT NULL
        AND created_at >= ${start}
        AND created_at <= ${end}
    )
    SELECT COUNT(DISTINCT o.id)::bigint AS cnt,
           COALESCE(SUM(o.total_amount), 0)::double precision AS revenue
    FROM "Order" o
    INNER JOIN ivr_phones i
      ON i.p10 = RIGHT(REGEXP_REPLACE(REPLACE(COALESCE(o.shipping_address->>'phone', ''), '+91', ''), '[^0-9]', '', 'g'), 10)
     AND LENGTH(i.p10) = 10
    WHERE o."confirmedAt" IS NOT NULL
      AND o."confirmedAt" >= ${start}
      AND o."confirmedAt" <= ${end}
  `);

  const row = agg[0] ?? { cnt: BigInt(0), revenue: 0 };
  return {
    total_orders: Number(row.cnt),
    total_revenue: row.revenue,
    start,
    end,
  };
}

export async function assignIvrLead(ivrMarketingId: number, agentId: number) {
  const updated = await prisma.ivrMarketingCall.updateMany({
    where: { id: ivrMarketingId },
    data: { agentId },
  });
  if (updated.count === 0) {
    throw new Error("IVR lead not found");
  }
  return { updated: updated.count };
}

/** Match `User.mobile` to IVR `phone` (10-digit IN variants). */
async function findUserIdByIvrPhone(
  phone: string | null | undefined,
): Promise<number | null> {
  const last10 = normalizeINPhone(phone);
  if (!last10 || !/^\d{10}$/.test(last10)) return null;
  const variants = [last10, `91${last10}`, `+91${last10}`];
  const user = await prisma.user.findFirst({
    where: { OR: variants.map((mobile) => ({ mobile })) },
    select: { id: true },
  });
  return user?.id ?? null;
}

/**
 * Oldest order for `userId` → `source = MARKETING`; link `ivrMarketingCall.orderId`
 * (same idea as Facebook lead closure).
 */
async function linkOldestOrderMarketingToIvrLead(
  userId: number,
  ivrMarketingId: number,
): Promise<{ updated: true; orderId: number } | { updated: false }> {
  const first = await prisma.order.findFirst({
    where: { userId },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  if (!first) return { updated: false };

  await prisma.$transaction([
    prisma.order.update({
      where: { id: first.id },
      data: { source: SourceType.MARKETING },
    }),
    prisma.ivrMarketingCall.update({
      where: { id: ivrMarketingId },
      data: { orderId: first.id },
    }),
  ]);
  return { updated: true, orderId: first.id };
}

export async function setIvrLeadClosed(
  ivrMarketingId: number,
  isLeadClosed: boolean,
): Promise<{
  updated: number;
  isLeadClosed: boolean;
  /** When closing: set if we flipped an order to MARKETING (0 or 1 for single lead). */
  ordersSourceUpdated?: number;
  /** Present when closing; mirrors Facebook closure diagnostics. */
  marketing?: {
    userId: number | null;
    firstOrderId: number | null;
    sourceSetToMarketing: boolean;
  };
}> {
  const updated = await prisma.ivrMarketingCall.updateMany({
    where: { id: ivrMarketingId },
    data: { isLeadClosed },
  });
  if (updated.count === 0) {
    throw new Error("IVR lead not found");
  }

  if (!isLeadClosed) {
    return { updated: updated.count, isLeadClosed };
  }

  const lead = await prisma.ivrMarketingCall.findFirst({
    where: { id: ivrMarketingId },
    select: { id: true, phone: true, orderId: true },
  });
  if (!lead) {
    return { updated: updated.count, isLeadClosed };
  }

  if (lead.orderId != null) {
    return {
      updated: updated.count,
      isLeadClosed,
      ordersSourceUpdated: 0,
      marketing: {
        userId: null,
        firstOrderId: lead.orderId,
        sourceSetToMarketing: false,
      },
    };
  }

  const userId = await findUserIdByIvrPhone(lead.phone);
  if (userId == null) {
    return {
      updated: updated.count,
      isLeadClosed,
      ordersSourceUpdated: 0,
      marketing: {
        userId: null,
        firstOrderId: null,
        sourceSetToMarketing: false,
      },
    };
  }

  const res = await linkOldestOrderMarketingToIvrLead(userId, lead.id);
  if (res.updated) {
    return {
      updated: updated.count,
      isLeadClosed,
      ordersSourceUpdated: 1,
      marketing: {
        userId,
        firstOrderId: res.orderId,
        sourceSetToMarketing: true,
      },
    };
  }

  return {
    updated: updated.count,
    isLeadClosed,
    ordersSourceUpdated: 0,
    marketing: {
      userId,
      firstOrderId: null,
      sourceSetToMarketing: false,
    },
  };
}

export async function bulkAssignIvrLeads(params: {
  start: Date;
  end: Date;
  agentId: number;
  bulk: number;
}) {
  const ids = await prisma.ivrMarketingCall.findMany({
    where: {
      createdAt: { gte: params.start, lte: params.end },
      agentId: null,
      dtmf: { not: null },
      NOT: { dtmf: "" },
    },
    orderBy: { createdAt: "asc" },
    take: params.bulk,
    select: { id: true },
  });
  if (ids.length === 0) {
    return { updated: 0, ids: [] as number[] };
  }
  const idList = ids.map((x) => x.id);
  await prisma.ivrMarketingCall.updateMany({
    where: { id: { in: idList } },
    data: { agentId: params.agentId },
  });
  return { updated: idList.length, ids: idList };
}
