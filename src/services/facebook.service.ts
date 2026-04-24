import type { Prisma } from "@prisma/client";
import { SourceType } from "@prisma/client";
import { prisma } from "../prisma";
import { parseDateRange } from "./ivr.service";

const clampLimit = (n: unknown, max = 100) => {
  const v = Math.floor(Number(n) || 20);
  return Math.min(Math.max(1, v), max);
};

const clampPage = (n: unknown) => Math.max(1, Math.floor(Number(n) || 1));

const isEmptyWhere = (w: Prisma.FacebookAdsLeadWhereInput) =>
  !w ||
  (typeof w === "object" &&
    !Array.isArray(w) &&
    Object.keys(w as Record<string, unknown>).length === 0);

const andLeadWhere = (
  base: Prisma.FacebookAdsLeadWhereInput,
  extra: Prisma.FacebookAdsLeadWhereInput,
): Prisma.FacebookAdsLeadWhereInput =>
  isEmptyWhere(base) ? extra : { AND: [base, extra] };

/** Uppercased permission strings as attached on `req.user.permissions`. */
const normalizeViewerPermissionSet = (viewerPermissions: unknown) =>
  new Set(
    (Array.isArray(viewerPermissions) ? viewerPermissions : []).map((entry) =>
      String(entry ?? "")
        .trim()
        .toUpperCase(),
    ),
  );

/**
 * When the user has "View own Facebook leads" (and not "View all"), API responses
 * must be limited to leads assigned to them. `viewerUserId` must be a positive int.
 */
const getFacebookLeadViewerAgentScope = (
  query: Record<string, unknown>,
): number | null => {
  const normalized = normalizeViewerPermissionSet(query.viewerPermissions);
  const hasAllLeads =
    normalized.has("VIEW ALL FACEBOOK LEADS") ||
    normalized.has("FACEBOOK:VIEW:ALL_LEADS");
  if (hasAllLeads) return null;

  const hasOwnLeads =
    normalized.has("VIEW OWN FACEBOOK LEADS") ||
    normalized.has("FACEBOOK:VIEW:OWN_LEADS");
  if (!hasOwnLeads) return null;

  const raw = query.viewerUserId;
  const viewerUserId =
    typeof raw === "number" ? raw : Number(raw ?? Number.NaN);
  if (!Number.isInteger(viewerUserId) || viewerUserId <= 0) return null;

  return viewerUserId;
};

export const listFacebookAds = async (query: Record<string, unknown>) => {
  const page = clampPage(query.page);
  const limit = clampLimit(query.limit);
  const campaignId =
    typeof query.campaign_id === "string"
      ? query.campaign_id
      : typeof query.campaignId === "string"
        ? query.campaignId
        : undefined;

  const where: Prisma.FacebookAdWhereInput = campaignId
    ? { campaignId: { contains: campaignId, mode: "insensitive" } }
    : {};

  const [items, total] = await Promise.all([
    prisma.facebookAd.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.facebookAd.count({ where }),
  ]);

  return {
    items,
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit) || 1,
  };
};

/** Lead filters: dates, campaign, phone, assign dates — no agent / closed / order link. */
const buildFacebookLeadBaseWhere = (
  query: Record<string, unknown>,
): Prisma.FacebookAdsLeadWhereInput => {
  const where: Prisma.FacebookAdsLeadWhereInput = {};
  const campaignId =
    typeof query.campaign_id === "string"
      ? query.campaign_id
      : typeof query.campaignId === "string"
        ? query.campaignId
        : undefined;
  const campaignName =
    typeof query.campaign_name === "string"
      ? query.campaign_name
      : typeof query.campaign === "string"
        ? query.campaign
        : typeof query.campaignName === "string"
          ? query.campaignName
          : undefined;
  const phone =
    typeof query.phone === "string" && query.phone.trim()
      ? query.phone.trim()
      : undefined;

  if (campaignId) {
    where.campaignId = { contains: campaignId, mode: "insensitive" };
  }
  if (campaignName?.trim()) {
    where.campaignName = { contains: campaignName.trim(), mode: "insensitive" };
  }
  if (phone) {
    where.phoneNumber = { contains: phone, mode: "insensitive" };
  }

  const dateFrom =
    query.date_from ?? query.start ?? query.start_date ?? query.dateFrom;
  const dateTo = query.date_to ?? query.end ?? query.end_date ?? query.dateTo;
  const hasLeadDateRange =
    (typeof dateFrom === "string" && dateFrom.trim()) ||
    (typeof dateTo === "string" && dateTo.trim());
  if (hasLeadDateRange) {
    const { start, end } = parseDateRange({
      start: dateFrom,
      end: dateTo,
    } as Record<string, unknown>);
    where.AND = [
      ...(Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : []),
      {
        OR: [
          { createdTime: { gte: start, lte: end } },
          {
            AND: [
              { createdTime: null },
              { createdAt: { gte: start, lte: end } },
            ],
          },
        ],
      },
    ];
  }

  const assignedFrom =
    query.assigned_from ?? query.assignedFrom ?? query.assign_date_from;
  const assignedTo =
    query.assigned_to ?? query.assignedTo ?? query.assign_date_to;
  const hasAssignedRange =
    (typeof assignedFrom === "string" && assignedFrom.trim()) ||
    (typeof assignedTo === "string" && assignedTo.trim());
  if (hasAssignedRange) {
    const { start, end } = parseDateRange({
      start: assignedFrom,
      end: assignedTo,
    } as Record<string, unknown>);
    where.assignedDate = { gte: start, lte: end };
  }

  return where;
};

/** Panel-only: assignment + lead open/closed from Filter panel (not stat tile). */
const applyFacebookLeadPanelFilters = (
  base: Prisma.FacebookAdsLeadWhereInput,
  query: Record<string, unknown>,
): Prisma.FacebookAdsLeadWhereInput => {
  const w = { ...base } as Prisma.FacebookAdsLeadWhereInput;

  const panelAssignment =
    typeof query.panel_assignment === "string"
      ? query.panel_assignment.trim()
      : "";
  const panelAgentRaw =
    query.panel_agent_id ?? query.panelAgentId ?? query.panel_agent_id;
  const panelAgentId =
    typeof panelAgentRaw === "string" || typeof panelAgentRaw === "number"
      ? Number(panelAgentRaw)
      : undefined;

  if (Number.isFinite(panelAgentId) && (panelAgentId as number) > 0) {
    w.agentId = Math.floor(panelAgentId as number);
  } else if (panelAssignment.toLowerCase() === "unassigned") {
    w.agentId = null;
  } else if (panelAssignment.toLowerCase() === "assigned") {
    w.agentId = { not: null };
  }

  const pls =
    typeof query.panel_lead_status === "string"
      ? query.panel_lead_status.trim().toLowerCase()
      : typeof query.panelLeadStatus === "string"
        ? query.panelLeadStatus.trim().toLowerCase()
        : "";
  if (pls === "open" || pls === "false" || pls === "active") {
    w.isLeadClosed = false;
  } else if (pls === "closed" || pls === "true") {
    w.isLeadClosed = true;
  }

  return w;
};

const applyViewerScope = (
  where: Prisma.FacebookAdsLeadWhereInput,
  query: Record<string, unknown>,
): Prisma.FacebookAdsLeadWhereInput => {
  const agentScope = getFacebookLeadViewerAgentScope(query);
  if (agentScope != null) {
    return { ...where, agentId: agentScope };
  }
  return where;
};

/** Stat tile: filters list only; tile stats use `wherePanel` without this. */
const mergeTileIntoListWhere = (
  baseWithViewer: Prisma.FacebookAdsLeadWhereInput,
  tile: string,
): Prisma.FacebookAdsLeadWhereInput => {
  const t = tile.trim().toLowerCase();
  if (!t || t === "all") return baseWithViewer;

  if (t === "assigned") {
    return andLeadWhere(baseWithViewer, { agentId: { not: null } });
  }
  if (t === "unassigned") {
    return andLeadWhere(baseWithViewer, { agentId: null });
  }
  if (t === "closed") {
    return andLeadWhere(baseWithViewer, { isLeadClosed: true });
  }
  if (t === "open") {
    return andLeadWhere(baseWithViewer, { isLeadClosed: false });
  }
  if (t === "orders" || t === "revenue") {
    return andLeadWhere(baseWithViewer, { orderId: { not: null } });
  }
  return baseWithViewer;
};

/** Legacy single-where mode (no `tile` / `panel_*`). */
const buildLegacyFacebookLeadWhere = (
  query: Record<string, unknown>,
): Prisma.FacebookAdsLeadWhereInput => {
  const where = buildFacebookLeadBaseWhere(query);

  const agentFilterRaw = query.agent_id ?? query.agentId;
  const agentFilter =
    typeof agentFilterRaw === "string" || typeof agentFilterRaw === "number"
      ? Number(agentFilterRaw)
      : undefined;
  if (Number.isFinite(agentFilter)) {
    where.agentId = Math.floor(Number(agentFilter));
  } else {
    const assignment =
      typeof query.assignment === "string"
        ? query.assignment.trim().toLowerCase()
        : "";
    if (assignment === "unassigned") {
      where.agentId = null;
    } else if (assignment === "assigned") {
      where.agentId = { not: null };
    }
  }

  const leadStatus =
    typeof query.lead_status === "string"
      ? query.lead_status.trim().toLowerCase()
      : typeof query.leadStatus === "string"
        ? query.leadStatus.trim().toLowerCase()
        : "";
  if (leadStatus === "open" || leadStatus === "active") {
    where.isLeadClosed = false;
  } else if (leadStatus === "closed") {
    where.isLeadClosed = true;
  }

  const hasOrderRaw =
    typeof query.has_order === "string"
      ? query.has_order.trim().toLowerCase()
      : typeof query.hasOrder === "string"
        ? query.hasOrder.trim().toLowerCase()
        : "";
  if (hasOrderRaw === "yes" || hasOrderRaw === "true" || hasOrderRaw === "1") {
    where.orderId = { not: null };
  } else if (
    hasOrderRaw === "no" ||
    hasOrderRaw === "false" ||
    hasOrderRaw === "0"
  ) {
    where.orderId = null;
  }

  const agentScope = getFacebookLeadViewerAgentScope(query);
  if (agentScope != null) {
    where.agentId = agentScope;
  }

  return where;
};

export const listFacebookLeads = async (query: Record<string, unknown>) => {
  const page = clampPage(query.page);
  const limit = clampLimit(query.limit);

  const tileRaw =
    typeof query.tile === "string"
      ? query.tile.trim().toLowerCase()
      : typeof query.stat_tile === "string"
        ? query.stat_tile.trim().toLowerCase()
        : "";
  const useSplitMode =
    typeof query.tile === "string" ||
    typeof query.stat_tile === "string" ||
    typeof query.panel_lead_status === "string" ||
    typeof query.panel_assignment === "string" ||
    query.panel_agent_id != null ||
    query.panelAgentId != null;

  let wherePanel: Prisma.FacebookAdsLeadWhereInput;
  let whereList: Prisma.FacebookAdsLeadWhereInput;

  if (useSplitMode) {
    const base = buildFacebookLeadBaseWhere(query);
    const panel = applyFacebookLeadPanelFilters(base, query);
    wherePanel = applyViewerScope(panel, query);
    const tile = !tileRaw || tileRaw === "all" ? "all" : tileRaw;
    const baseWithViewer = applyViewerScope(
      buildFacebookLeadBaseWhere(query),
      query,
    );
    /** List: full panel when tile is "all"; else base (dates/campaign/phone/assign) + viewer + tile only */
    if (tile === "all") {
      whereList = wherePanel;
    } else {
      whereList = mergeTileIntoListWhere(baseWithViewer, tile);
    }
  } else {
    const legacy = buildLegacyFacebookLeadWhere(query);
    wherePanel = legacy;
    whereList = legacy;
  }

  const [
    items,
    total,
    totalAssigned,
    totalUnassigned,
    totalClosed,
    totalOpen,
    totalOrders,
    orderIdGroups,
  ] = await Promise.all([
    prisma.facebookAdsLead.findMany({
      where: whereList,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
      include: {
        agent: { select: { id: true, name: true, mobile: true } },
        order: { select: { id: true, code: true, totalAmount: true } },
      },
    }),
    prisma.facebookAdsLead.count({ where: whereList }),
    prisma.facebookAdsLead.count({
      where: andLeadWhere(wherePanel, { agentId: { not: null } }),
    }),
    prisma.facebookAdsLead.count({
      where: andLeadWhere(wherePanel, { agentId: null }),
    }),
    prisma.facebookAdsLead.count({
      where: andLeadWhere(wherePanel, { isLeadClosed: true }),
    }),
    prisma.facebookAdsLead.count({
      where: andLeadWhere(wherePanel, { isLeadClosed: false }),
    }),
    prisma.facebookAdsLead.count({
      where: andLeadWhere(wherePanel, { orderId: { not: null } }),
    }),
    prisma.facebookAdsLead.groupBy({
      by: ["orderId"],
      where: andLeadWhere(wherePanel, { orderId: { not: null } }),
    }),
  ]);

  const linkedOrderIds = orderIdGroups
    .map((g) => g.orderId)
    .filter(
      (id): id is number => typeof id === "number" && Number.isFinite(id),
    );
  let totalRevenue = 0;
  if (linkedOrderIds.length > 0) {
    const revAgg = await prisma.order.aggregate({
      where: { id: { in: linkedOrderIds } },
      _sum: { totalAmount: true },
    });
    const raw = Number(revAgg._sum?.totalAmount ?? 0);
    totalRevenue = Number.isFinite(raw) ? raw : 0;
  }

  const dateFrom =
    query.date_from ?? query.start ?? query.start_date ?? query.dateFrom;
  const dateTo = query.date_to ?? query.end ?? query.end_date ?? query.dateTo;
  const hasOrderDateRange =
    (typeof dateFrom === "string" && dateFrom.trim()) ||
    (typeof dateTo === "string" && dateTo.trim());
  const marketingAgentScope = getFacebookLeadViewerAgentScope(query);
  const marketingOrderWhere: Prisma.OrderWhereInput = {
    source: SourceType.MARKETING,
    ...(marketingAgentScope != null
      ? {
          facebookAdsLeads: {
            some: { agentId: marketingAgentScope },
          },
        }
      : {}),
  };
  if (hasOrderDateRange) {
    const { start, end } = parseDateRange({
      start: dateFrom,
      end: dateTo,
    } as Record<string, unknown>);
    marketingOrderWhere.createdAt = { gte: start, lte: end };
  }

  const [marketingOrderCount, marketingRevAgg] = await Promise.all([
    prisma.order.count({ where: marketingOrderWhere }),
    prisma.order.aggregate({
      where: marketingOrderWhere,
      _sum: { totalAmount: true },
    }),
  ]);
  const marketingRevenue = Number.isFinite(
    Number(marketingRevAgg._sum?.totalAmount ?? 0),
  )
    ? Number(marketingRevAgg._sum?.totalAmount ?? 0)
    : 0;

  const itemsWithOrderCode = items.map((row) => {
    const o = row.order;
    return {
      ...row,
      /** Flat + nested so clients can use `orderCode` or `order.code` */
      orderCode: o?.code ?? null,
      order: o
        ? {
            id: o.id,
            code: o.code ?? null,
            totalAmount: o.totalAmount,
          }
        : null,
    };
  });

  return {
    items: itemsWithOrderCode,
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit) || 1,
    totalAssigned,
    totalUnassigned,
    totalClosed,
    totalOpen,
    totalOrders,
    totalRevenue,
    marketingOrderCount,
    marketingRevenue,
  };
};

const positiveIntegers = (raw: unknown): number[] => {
  if (!Array.isArray(raw)) return [];
  const out: number[] = [];
  for (const x of raw) {
    const n = typeof x === "number" ? x : Number(x);
    if (Number.isInteger(n) && n > 0) out.push(n);
  }
  return out;
};

const nonEmptyStrings = (raw: unknown): string[] => {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((x) => (typeof x === "string" ? x.trim() : String(x).trim()))
    .filter((s) => s.length > 0);
};

const digitsOnly = (s: string) => s.replace(/\D/g, "");

const FB_CLOSE_LOG = "[facebook/leads/closure]";

/** Resolve `User.mobile` from a Facebook lead phone (10-digit IN variants). */
async function findUserIdByLeadPhone(
  phone: string | null | undefined,
): Promise<number | null> {
  if (phone == null || !String(phone).trim()) {
    console.log(FB_CLOSE_LOG, "findUser: empty phone");
    return null;
  }
  const d = digitsOnly(String(phone));
  const last10 = d.length >= 10 ? d.slice(-10) : d;
  if (last10.length !== 10 || !/^\d{10}$/.test(last10)) {
    console.log(FB_CLOSE_LOG, "findUser: cannot derive 10-digit mobile", {
      raw: phone,
      digitsLen: d.length,
      last10,
    });
    return null;
  }
  const variants = [last10, `91${last10}`, `+91${last10}`];
  const user = await prisma.user.findFirst({
    where: { OR: variants.map((mobile) => ({ mobile })) },
    select: { id: true, mobile: true },
  });
  console.log(FB_CLOSE_LOG, "findUser: lookup", {
    raw: phone,
    variantsTried: variants,
    userId: user?.id ?? null,
    matchedMobile: user?.mobile ?? null,
  });
  return user?.id ?? null;
}

/** Oldest order for `userId` gets `source = MARKETING`; link `facebookAdsLead.orderId` to that order. */
async function setFirstOrderSourceMarketing(
  userId: number,
  facebookAdsLeadId: number,
): Promise<{ updated: true; orderId: number } | { updated: false }> {
  const first = await prisma.order.findFirst({
    where: { userId },
    orderBy: { createdAt: "asc" },
    select: { id: true, source: true },
  });
  if (!first) {
    console.log(FB_CLOSE_LOG, "setFirstOrderMarketing: no order for userId", {
      userId,
      facebookAdsLeadId,
    });
    return { updated: false };
  }
  console.log(FB_CLOSE_LOG, "setFirstOrderMarketing: updating", {
    userId,
    facebookAdsLeadId,
    orderId: first.id,
    previousSource: first.source ?? null,
    nextSource: SourceType.MARKETING,
  });
  await prisma.$transaction([
    prisma.order.update({
      where: { id: first.id },
      data: { source: SourceType.MARKETING },
    }),
    prisma.facebookAdsLead.update({
      where: { id: facebookAdsLeadId },
      data: { orderId: first.id },
    }),
  ]);
  console.log(FB_CLOSE_LOG, "setFirstOrderMarketing: done", {
    orderId: first.id,
    facebookAdsLeadId,
    source: SourceType.MARKETING,
  });
  return { updated: true, orderId: first.id };
}

/**
 * Assign many CRM rows to one agent (`agent_id`), or unassign when `unassign: true`
 * (clears `agent_id` and `assigned_date`).
 */
export async function assignFacebookLeads(params: {
  leadIds?: number[];
  facebookLeadIds?: string[];
  agentId?: number;
  unassign?: boolean;
}): Promise<{ updated: number }> {
  const dbIds = positiveIntegers(params.leadIds);
  const fbIds = nonEmptyStrings(params.facebookLeadIds);
  if (dbIds.length === 0 && fbIds.length === 0) {
    throw new Error("lead_ids or facebook_lead_ids required (non-empty array)");
  }

  const idClause: Prisma.FacebookAdsLeadWhereInput =
    dbIds.length && fbIds.length
      ? { OR: [{ id: { in: dbIds } }, { leadId: { in: fbIds } }] }
      : dbIds.length
        ? { id: { in: dbIds } }
        : { leadId: { in: fbIds } };

  if (params.unassign === true) {
    const result = await prisma.facebookAdsLead.updateMany({
      where: idClause,
      data: { agentId: null, assignedDate: null },
    });
    return { updated: result.count };
  }

  const rawAgentId = params.agentId;
  if (rawAgentId === undefined) {
    throw new Error(
      "agent_id must be a positive integer (or set unassign: true to clear agent)",
    );
  }
  if (!Number.isInteger(rawAgentId) || rawAgentId < 1) {
    throw new Error(
      "agent_id must be a positive integer (or set unassign: true to clear agent)",
    );
  }

  const agent = await prisma.user.findUnique({
    where: { id: rawAgentId },
    select: { id: true },
  });
  if (!agent) {
    throw new Error("Agent user not found");
  }

  const now = new Date();
  const result = await prisma.facebookAdsLead.updateMany({
    where: idClause,
    data: { agentId: rawAgentId, assignedDate: now },
  });

  return { updated: result.count };
}

/** Set is_lead_closed for many rows (open vs closed). */
export async function setFacebookLeadsClosed(params: {
  leadIds?: number[];
  facebookLeadIds?: string[];
  isLeadClosed: boolean;
}): Promise<{
  updated: number;
  /** When closing: first order per matched user → `source = MARKETING` */
  ordersSourceUpdated?: number;
  /** Per lead: mobile → `userId` (if found); then first order update result */
  marketingByLead?: Array<{
    phone: string | null;
    userId: number | null;
    firstOrderId: number | null;
    sourceSetToMarketing: boolean;
  }>;
}> {
  console.log(FB_CLOSE_LOG, "setFacebookLeadsClosed: input", params);
  const dbIds = positiveIntegers(params.leadIds);
  const fbIds = nonEmptyStrings(params.facebookLeadIds);
  if (dbIds.length === 0 && fbIds.length === 0) {
    throw new Error("lead_ids or facebook_lead_ids required (non-empty array)");
  }

  const idClause: Prisma.FacebookAdsLeadWhereInput =
    dbIds.length && fbIds.length
      ? { OR: [{ id: { in: dbIds } }, { leadId: { in: fbIds } }] }
      : dbIds.length
        ? { id: { in: dbIds } }
        : { leadId: { in: fbIds } };

  const result = await prisma.facebookAdsLead.updateMany({
    where: idClause,
    data: { isLeadClosed: params.isLeadClosed },
  });
  console.log(FB_CLOSE_LOG, "lead rows updated (is_lead_closed)", {
    updated: result.count,
    isLeadClosed: params.isLeadClosed,
  });

  let ordersSourceUpdated = 0;
  const marketingByLead: Array<{
    phone: string | null;
    userId: number | null;
    firstOrderId: number | null;
    sourceSetToMarketing: boolean;
  }> = [];

  if (params.isLeadClosed) {
    const leads = await prisma.facebookAdsLead.findMany({
      where: idClause,
      select: { id: true, phoneNumber: true },
    });
    console.log(FB_CLOSE_LOG, "leads for marketing pass", {
      count: leads.length,
      leadIds: leads.map((l) => l.id),
    });

    /** First order id per user after we run marketing update once; duplicate leads only get `orderId` linked. */
    const userIdToFirstOrderId = new Map<number, number>();

    for (const lead of leads) {
      const phone = lead.phoneNumber ?? null;
      const leadId = lead.id;
      const userId = await findUserIdByLeadPhone(lead.phoneNumber);
      if (userId == null) {
        marketingByLead.push({
          phone,
          userId: null,
          firstOrderId: null,
          sourceSetToMarketing: false,
        });
        continue;
      }
      if (userIdToFirstOrderId.has(userId)) {
        const orderId = userIdToFirstOrderId.get(userId)!;
        await prisma.facebookAdsLead.update({
          where: { id: leadId },
          data: { orderId },
        });
        marketingByLead.push({
          phone,
          userId,
          firstOrderId: orderId,
          sourceSetToMarketing: false,
        });
        continue;
      }
      const res = await setFirstOrderSourceMarketing(userId, leadId);
      if (res.updated) {
        userIdToFirstOrderId.set(userId, res.orderId);
        ordersSourceUpdated += 1;
        marketingByLead.push({
          phone,
          userId,
          firstOrderId: res.orderId,
          sourceSetToMarketing: true,
        });
      } else {
        marketingByLead.push({
          phone,
          userId,
          firstOrderId: null,
          sourceSetToMarketing: false,
        });
      }
    }
  }

  return {
    updated: result.count,
    ordersSourceUpdated,
    ...(params.isLeadClosed ? { marketingByLead } : {}),
  };
}

export const getLatestFacebookToken = async () => {
  const row = await prisma.facebookToken.findFirst({
    orderBy: { id: "desc" },
    select: {
      id: true,
      expiresAt: true,
      createdAt: true,
      updatedAt: true,
    },
  });
  return row;
};
