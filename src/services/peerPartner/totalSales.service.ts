import { Prisma } from "@prisma/client";
import { prisma } from "../../prisma";

const resolveRoleIds = async () => {
  const roleNames = ["PP", "BSO", "DSO", "FARMER", "RETAILER"];
  const roles = await prisma.role.findMany({
    where: { name: { in: roleNames } },
    select: { id: true, name: true },
  });

  const byName = new Map(roles.map((r) => [r.name, r.id]));
  const requireRoleId = (name: string) => {
    const id = byName.get(name);
    if (!id) throw new Error(`Role '${name}' not found in DB`);
    return id;
  };

  return {
    PP: requireRoleId("PP"),
    BSO: requireRoleId("BSO"),
    DSO: requireRoleId("DSO"),
    FARMER: requireRoleId("FARMER"),
    RETAILER: byName.get("RETAILER") ?? null,
  };
};

export type TotalSalesTotals = {
  totalSales: number;
  totalOrders: number;
  totalEarnings: number;
  /** All-time sum of order amounts (non-cancelled) for this user’s sales scope. */
  lifetime_earning: number;
  totalPP: number;
  totalBSO: number;
  totalFarmers: number;
  totalRetailers: number;
};

/** Downline / connections only — excludes logged-in `userId` (same period rules as main `orders`). */
export type TotalSalesConnectionTotals = {
  totalSales: number;
  totalOrders: number;
  totalEarnings: number;
  lifetime_earning: number;
  total_connection: number;
};

type PublicUser = {
  id: number;
  name: string | null;
  mobile: string | null;
};

type FarmerNode = {
  farmer: PublicUser;
  farmerId: number;
  orders: Array<{
    id: number;
    code: string | null;
    status: string;
    totalAmount: number;
    createdAt: Date;
  }>;
};

type PPNode = {
  pp: PublicUser;
  ppId: number;
  farmers: FarmerNode[];
};

type BSONode = {
  bso: PublicUser;
  bsoId: number;
  pps: PPNode[];
};

type OrderLite = {
  id: number;
  totalAmount: number;
  userId: number | null;
  createdBy: number | null;
};

const uniqueOrders = (items: OrderLite[]) => {
  const map = new Map<number, OrderLite>();
  for (const o of items) {
    if (!o?.id || map.has(o.id)) continue;
    map.set(o.id, o);
  }
  return Array.from(map.values());
};

const sumOrderAmount = (items: OrderLite[]) =>
  Math.round(
    items.reduce((acc, item) => acc + Number(item?.totalAmount ?? 0), 0) * 100,
  ) / 100;

const round2 = (n: number) => Math.round(Number(n ?? 0) * 100) / 100;

type TotalSalesFilter = {
  period?: string;
  startDate?: string;
  endDate?: string;
};

const resolvePeriodRange = (filter?: TotalSalesFilter) => {
  const now = new Date();
  const period = String(filter?.period ?? "thisMonth").trim().toLowerCase();
  if (period === "all") return null;

  if (period === "lastmonth") {
    const start = new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0, 0);
    const end = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
    return { gte: start, lte: end };
  }

  if (period === "custom") {
    const start = filter?.startDate ? new Date(filter.startDate) : null;
    const end = filter?.endDate ? new Date(filter.endDate) : null;
    if (
      start &&
      end &&
      !Number.isNaN(start.getTime()) &&
      !Number.isNaN(end.getTime())
    ) {
      start.setHours(0, 0, 0, 0);
      end.setHours(23, 59, 59, 999);
      return { gte: start, lte: end };
    }
  }

  // Default: this month
  const start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
  const end = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
  return { gte: start, lte: end };
};

const resolvePeriodLabel = (period?: string) => {
  const p = String(period ?? "thisMonth").trim().toLowerCase();
  if (p === "lastmonth") return "last month";
  if (p === "custom") return "custom";
  return "this month";
};

/** `targets.month` filter — UTC month bounds like peer-partner dashboard. */
const resolveTargetMonthWhere = (
  filter?: TotalSalesFilter,
): Prisma.TargetWhereInput => {
  const now = new Date();
  const period = String(filter?.period ?? "thisMonth").trim().toLowerCase();
  if (period === "all") return {};

  if (period === "lastmonth") {
    const ref = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1),
    );
    return {
      month: {
        gte: new Date(
          Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth(), 1, 0, 0, 0, 0),
        ),
        lt: new Date(
          Date.UTC(
            ref.getUTCFullYear(),
            ref.getUTCMonth() + 1,
            0,
            23,
            59,
            59,
            999,
          ),
        ),
      },
    };
  }

  if (period === "custom" && filter?.startDate && filter?.endDate) {
    const start = new Date(filter.startDate);
    const end = new Date(filter.endDate);
    if (
      !Number.isNaN(start.getTime()) &&
      !Number.isNaN(end.getTime())
    ) {
      start.setHours(0, 0, 0, 0);
      end.setHours(23, 59, 59, 999);
      return { month: { gte: start, lte: end } };
    }
  }

  return {
    month: {
      gte: new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0),
      ),
      lt: new Date(
        Date.UTC(
          now.getUTCFullYear(),
          now.getUTCMonth() + 1,
          0,
          23,
          59,
          59,
          999,
        ),
      ),
    },
  };
};

const normalizeMetricType = (raw: unknown) =>
  String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");

/** Bucket incentives for dashboard-style cards (logged-in user, selected period). */
const sumIncentiveBucketsForRows = (
  rows: Array<{
    metricType: string | null;
    incentiveEarned: number | null;
  }>,
  actorRole: string,
) => {
  let meeting = 0;
  let trial = 0;
  let farmerOnboarding = 0;
  let ppOnboarding = 0;
  let bsoOnboarding = 0;
  let orders = 0;

  for (const row of rows) {
    const inc = Number(row.incentiveEarned ?? 0);
    if (!Number.isFinite(inc) || inc === 0) continue;
    const m = normalizeMetricType(row.metricType);
    if (!m) continue;

    if (m === "order" || m === "orders") {
      orders += inc;
      continue;
    }
    if (m === "user_meeting") {
      meeting += inc;
      continue;
    }
    if (m === "trial_demo") {
      trial += inc;
      continue;
    }
    if (
      m === "farmer_onboarding" ||
      m === "user_onboarding" ||
      (m.includes("farmer") && m.includes("onboard"))
    ) {
      farmerOnboarding += inc;
      continue;
    }
    if (m === "bso_onboarding" || (m.includes("bso") && m.includes("onboard"))) {
      bsoOnboarding += inc;
      continue;
    }
    if (
      m === "pp_onboarding" ||
      m === "peer_partner" ||
      m === "pp_onboard" ||
      (m.includes("pp") && m.includes("onboard"))
    ) {
      ppOnboarding += inc;
      continue;
    }
    if (m === "meeting" || m === "meetings" || m.includes("meeting")) {
      meeting += inc;
      continue;
    }
    if (
      m === "trial" ||
      m === "trials" ||
      m.includes("trial") ||
      m.includes("land_treatment")
    ) {
      trial += inc;
    }
  }

  const hidePpOnboarding = actorRole === "BSO" || actorRole === "DSO";
  const hideBsoOnboarding = actorRole === "DSO";

  return {
    meeting: round2(meeting),
    trial: round2(trial),
    farmerOnboarding: round2(farmerOnboarding),
    ppOnboarding: hidePpOnboarding ? 0 : round2(ppOnboarding),
    bsoOnboarding: hideBsoOnboarding ? 0 : round2(bsoOnboarding),
    orders: round2(orders),
  };
};

export const getTotalSalesService = async (
  userId: number,
  filter?: TotalSalesFilter,
): Promise<{
  status: boolean;
  statusCode: number;
  msg: string;
  data: {
    data: any;
    totals: TotalSalesTotals;
    connection: TotalSalesConnectionTotals;
  };
}> => {
  try {
    const userRole = await prisma.user.findUnique({
      where: { id: userId },
      select: { role: { select: { name: true } } },
    });

    const roleName = (userRole?.role?.name ?? "").toString().trim().toUpperCase();
    if (!roleName) {
      return {
        status: false,
        statusCode: 400,
        msg: "User role not found",
        data: null as any,
      };
    }

    const roleIds = await resolveRoleIds();

    const publicUserFrom = (u: any): PublicUser => ({
      id: u.id,
      name: u.name ?? null,
      mobile: u.mobile ?? null,
    });

    const userSelectWithCreatedBy = {
      id: true,
      name: true,
      mobile: true,
      createdBy: true,
    };

    let bsoUsers: any[] = [];
    let ppUsers: any[] = [];
    let farmerUsers: any[] = [];

    if (roleName === "DSO") {
      bsoUsers = await prisma.user.findMany({
        where: { createdBy: userId, roleId: roleIds.BSO, deletedAt: null },
        select: userSelectWithCreatedBy,
      });

      const bsoIds = bsoUsers.map((u) => u.id);
      ppUsers = bsoIds.length
        ? await prisma.user.findMany({
            where: { createdBy: { in: bsoIds }, roleId: roleIds.PP, deletedAt: null },
            select: userSelectWithCreatedBy,
          })
        : [];

      const ppIds = ppUsers.map((u) => u.id);
      farmerUsers = ppIds.length
        ? await prisma.user.findMany({
            where: { createdBy: { in: ppIds }, roleId: roleIds.FARMER, deletedAt: null },
            select: userSelectWithCreatedBy,
          })
        : [];
    } else if (roleName === "BSO") {
      ppUsers = await prisma.user.findMany({
        where: { createdBy: userId, roleId: roleIds.PP, deletedAt: null },
        select: userSelectWithCreatedBy,
      });

      const ppIds = ppUsers.map((u) => u.id);
      farmerUsers = ppIds.length
        ? await prisma.user.findMany({
            where: { createdBy: { in: ppIds }, roleId: roleIds.FARMER, deletedAt: null },
            select: userSelectWithCreatedBy,
          })
        : [];
    } else {
      // Treat PP login (or fallback)
      farmerUsers = await prisma.user.findMany({
        where: { createdBy: userId, roleId: roleIds.FARMER, deletedAt: null },
        select: userSelectWithCreatedBy,
      });
      ppUsers = [];
    }

    let farmerIds = farmerUsers.map((u) => u.id);
    // Keep dashboard-equivalent farmer count from pure hierarchy query.
    const dashboardStyleFarmerCount = new Set(farmerIds).size;
    const initialFarmerIdSet = new Set(farmerIds);

    // Orders should be attributed to the peer-creator via `Order.createdBy`.
    const visibleOrderCreatorIds =
      roleName === "DSO"
        ? [
            userId,
            ...bsoUsers.map((b: any) => b.id),
            ...ppUsers.map((p: any) => p.id),
            ...farmerUsers.map((f: any) => f.id),
          ]
        : roleName === "BSO"
          ? [userId, ...ppUsers.map((p: any) => p.id), ...farmerUsers.map((f: any) => f.id)]
          : [userId, ...farmerUsers.map((f: any) => f.id)];
    const selfOrderCreatorIds = [userId];

    const lifetimeIncentiveAgg = await prisma.target.aggregate({
      where: { userId },
      _sum: { incentiveEarned: true },
    });
    const lifetimeEarning = round2(
      Number(lifetimeIncentiveAgg._sum.incentiveEarned ?? 0),
    );

    const createdAtRange = resolvePeriodRange(filter);
    const targetMonthWhere = resolveTargetMonthWhere(filter);
    const periodLabel = resolvePeriodLabel(filter?.period);
    const allVisibleUserIds = Array.from(
      new Set<number>([
        userId,
        ...bsoUsers.map((u: any) => Number(u.id)),
        ...ppUsers.map((u: any) => Number(u.id)),
        ...farmerUsers.map((u: any) => Number(u.id)),
      ]),
    ).filter((id) => Number.isFinite(id) && id > 0);
    const connectionUserIds = allVisibleUserIds.filter((id) => id !== userId);

    const connectionLifetimeAgg =
      connectionUserIds.length > 0
        ? await prisma.target.aggregate({
            where: { userId: { in: connectionUserIds } },
            _sum: { incentiveEarned: true },
          })
        : null;
    const connectionLifetimeEarning = round2(
      Number(connectionLifetimeAgg?._sum?.incentiveEarned ?? 0),
    );

    const earningsByUserId = new Map<number, number>();
    let periodTargetRows: Array<{
      userId: number;
      metricType: string | null;
      incentiveEarned: number | null;
    }> = [];
    if (allVisibleUserIds.length > 0) {
      periodTargetRows = await prisma.target.findMany({
        where: {
          userId: { in: allVisibleUserIds },
          ...targetMonthWhere,
        },
        select: {
          userId: true,
          metricType: true,
          incentiveEarned: true,
        },
      });
      for (const row of periodTargetRows) {
        const uid = Number(row.userId);
        if (!Number.isFinite(uid) || uid <= 0) continue;
        const inc = round2(Number(row.incentiveEarned ?? 0));
        if (inc === 0) continue;
        const prev = earningsByUserId.get(uid) ?? 0;
        earningsByUserId.set(uid, round2(prev + inc));
      }
    }

    const selfPeriodBuckets = sumIncentiveBucketsForRows(
      periodTargetRows.filter((r) => Number(r.userId) === userId),
      roleName,
    );
    const orders =
      visibleOrderCreatorIds.length > 0
        ? await prisma.order.findMany({
            where: {
              createdBy: { in: visibleOrderCreatorIds } as any,
              status: { not: "CANCELLED" },
              ...(createdAtRange ? { createdAt: createdAtRange } : {}),
            },
            select: {
              id: true,
              code: true,
              status: true,
              totalAmount: true,
              createdAt: true,
              userId: true, // this is the farmer id in our new cart/order flow
              createdBy: true,
            },
            orderBy: { createdAt: "desc" },
          })
        : [];
    const selfOrders =
      selfOrderCreatorIds.length > 0
        ? await prisma.order.findMany({
            where: {
              createdBy: { in: selfOrderCreatorIds } as any,
              status: { not: "CANCELLED" },
              ...(createdAtRange ? { createdAt: createdAtRange } : {}),
            },
            select: {
              id: true,
              code: true,
              status: true,
              totalAmount: true,
              createdAt: true,
              userId: true,
              createdBy: true,
            },
            orderBy: { createdAt: "desc" },
          })
        : [];

    const orderIds = orders.map((o: any) => Number(o.id)).filter(Boolean);
    const orderItems = orderIds.length
      ? await prisma.orderItem.findMany({
          where: { orderId: { in: orderIds } },
          select: { orderId: true, farmerId: true },
        })
      : [];
    const orderItemFarmerIdsByOrderId = new Map<number, number[]>();
    for (const it of orderItems) {
      const oid = Number(it.orderId);
      const fid = Number(it.farmerId);
      if (!Number.isFinite(oid) || oid <= 0) continue;
      if (!Number.isFinite(fid) || fid <= 0) continue;
      const arr = orderItemFarmerIdsByOrderId.get(oid) ?? [];
      if (!arr.includes(fid)) arr.push(fid);
      orderItemFarmerIdsByOrderId.set(oid, arr);
    }

    const ordersByFarmerId = new Map<number, any[]>();
    const ordersByCreatorId = new Map<number, any[]>();
    const ordersByUserId = new Map<number, any[]>();
    const seenOrderIdsByFarmerId = new Map<number, Set<number>>();

    for (const o of orders) {
      const targetUserId =
        typeof (o as any).userId === "number" && (o as any).userId > 0
          ? Number((o as any).userId)
          : null;
      if (targetUserId) {
        const userOrders = ordersByUserId.get(targetUserId) ?? [];
        userOrders.push(o);
        ordersByUserId.set(targetUserId, userOrders);
      }

      const creatorId =
        typeof (o as any).createdBy === "number" && (o as any).createdBy > 0
          ? Number((o as any).createdBy)
          : null;
      if (creatorId) {
        const creatorOrders = ordersByCreatorId.get(creatorId) ?? [];
        creatorOrders.push(o);
        ordersByCreatorId.set(creatorId, creatorOrders);
      }

      const primaryFarmerId =
        typeof o.userId === "number" && o.userId > 0 ? Number(o.userId) : null;
      const fallbackFarmerIds = orderItemFarmerIdsByOrderId.get(Number(o.id)) ?? [];
      const farmerTargets = primaryFarmerId
        ? [primaryFarmerId]
        : fallbackFarmerIds;

      for (const fid of farmerTargets) {
        const seen = seenOrderIdsByFarmerId.get(fid) ?? new Set<number>();
        if (seen.has(o.id)) continue;
        seen.add(o.id);
        seenOrderIdsByFarmerId.set(fid, seen);

        const list = ordersByFarmerId.get(fid) ?? [];
        list.push(o);
        ordersByFarmerId.set(fid, list);
      }
    }

    const farmerNodesByPP = new Map<number, FarmerNode[]>();
    for (const f of farmerUsers) {
      if (!f.createdBy) continue; // farmer ko PP ke andar map karna hai
      const ppId = f.createdBy as number;
      const farmerOwnOrders = (ordersByCreatorId.get(f.id) ?? []) as OrderLite[];
      const node: FarmerNode = {
        farmer: publicUserFrom(f),
        farmerId: f.id,
        orders: farmerOwnOrders.map((o: any) => ({
          id: o.id,
          code: o.code ?? null,
          status: o.status,
          totalAmount: Number(o.totalAmount ?? 0),
          createdAt: o.createdAt,
        })),
      };

      const list = farmerNodesByPP.get(ppId) ?? [];
      list.push(node);
      farmerNodesByPP.set(ppId, list);
    }

    const ppNodes = ppUsers.map((p) => {
      const ppId = p.id;
      return {
        pp: publicUserFrom(p),
        ppId: ppId,
        farmers: farmerNodesByPP.get(ppId) ?? [],
      } as PPNode;
    });

    const bsoToPP = new Map<number, PPNode[]>();
    for (const p of ppUsers) {
      const bsoId = p.createdBy as number;
      const node = ppNodes.find((x) => x.pp.id === p.id);
      if (!node) continue;
      const list = bsoToPP.get(bsoId) ?? [];
      list.push(node);
      bsoToPP.set(bsoId, list);
    }

    const mergeUniqueOrders = (a: OrderLite[], b: OrderLite[]) =>
      uniqueOrders([...(a ?? []), ...(b ?? [])]);

    const ppSummaryById = new Map<
      number,
      {
        profile: PublicUser;
        ppId: number;
        orders: number;
        sales: number;
        earnings: number;
        orderIds: number[];
      }
    >();
    for (const pp of ppNodes) {
      const ppRelevantOrders = (ordersByCreatorId.get(pp.ppId) ?? []) as OrderLite[];
      const ppOrders = ppRelevantOrders.length;
      const ppSales = sumOrderAmount(ppRelevantOrders);
      ppSummaryById.set(pp.ppId, {
        profile: pp.pp,
        ppId: pp.ppId,
        orders: ppOrders,
        sales: Math.round(ppSales * 100) / 100,
        earnings: earningsByUserId.get(pp.ppId) ?? 0,
        orderIds: ppRelevantOrders.map((o) => Number(o?.id)).filter((id: number) => Number.isFinite(id) && id > 0),
      });
    }

    const bsoCardsForDso =
      roleName === "DSO"
        ? bsoUsers.map((b) => {
            const bsoId = Number(b.id);
            const pps = bsoToPP.get(bsoId) ?? [];
            const bsoDirectOrders = (ordersByCreatorId.get(bsoId) ?? []) as OrderLite[];
            const ppCards = pps
              .map((ppNode) => ppSummaryById.get(ppNode.ppId))
              .filter(Boolean) as Array<{
              profile: PublicUser;
              ppId: number;
              orders: number;
              sales: number;
              earnings: number;
              orderIds: number[];
            }>;
            const bsoScopedOrders = bsoDirectOrders;
            const ordersCount = bsoScopedOrders.length;
            const sales = sumOrderAmount(bsoScopedOrders);
            const earnings = earningsByUserId.get(bsoId) ?? 0;

            return {
              id: bsoId,
              name: b.name ?? null,
              phone: b.mobile ?? null,
              total_orders: ordersCount,
              total_sales: Math.round(sales * 100) / 100,
              total_earnings: Math.round(earnings * 100) / 100,
              peer_partners: ppCards.map((pp) => ({
                id: pp.ppId,
                name: pp.profile.name ?? null,
                phone: pp.profile.mobile ?? null,
                total_orders: pp.orders,
                total_sales: pp.sales,
                total_earnings: pp.earnings,
                farmers:
                  (ppNodes.find((n) => n.ppId === pp.ppId)?.farmers ?? []).map(
                    (fr) => {
                      const farmerSales = fr.orders.reduce(
                        (acc, o) => acc + Number(o.totalAmount ?? 0),
                        0,
                      );
                      return {
                        id: fr.farmerId,
                        name: fr.farmer.name ?? null,
                        phone: fr.farmer.mobile ?? null,
                        total_orders: fr.orders.length,
                        total_sales: Math.round(farmerSales * 100) / 100,
                        total_earnings: earningsByUserId.get(fr.farmerId) ?? 0,
                      };
                    },
                  ),
              })),
            };
          })
        : [];

    const bsoSelfCard =
      roleName === "BSO"
        ? [
            {
              id: userId,
              name: null,
              phone: null,
              total_orders: ((ordersByCreatorId.get(userId) ?? []) as OrderLite[]).length,
              total_sales: sumOrderAmount((ordersByCreatorId.get(userId) ?? []) as OrderLite[]),
              total_earnings: earningsByUserId.get(userId) ?? 0,
              peer_partners: Array.from(ppSummaryById.values()).map((pp) => ({
                id: pp.ppId,
                name: pp.profile.name ?? null,
                phone: pp.profile.mobile ?? null,
                total_orders: pp.orders,
                total_sales: pp.sales,
                total_earnings: pp.earnings,
                farmers:
                  (ppNodes.find((n) => n.ppId === pp.ppId)?.farmers ?? []).map(
                    (fr) => {
                      const farmerSales = fr.orders.reduce(
                        (acc, o) => acc + Number(o.totalAmount ?? 0),
                        0,
                      );
                      return {
                        id: fr.farmerId,
                        name: fr.farmer.name ?? null,
                        phone: fr.farmer.mobile ?? null,
                        total_orders: fr.orders.length,
                        total_sales: Math.round(farmerSales * 100) / 100,
                        total_earnings: earningsByUserId.get(fr.farmerId) ?? 0,
                      };
                    },
                  ),
              })),
            },
          ]
        : [];

    const ppSelfCard =
      roleName === "PP"
        ? [
            {
              id: userId,
              name: null,
              phone: null,
              total_orders: ((ordersByCreatorId.get(userId) ?? []) as OrderLite[]).length,
              total_sales: sumOrderAmount((ordersByCreatorId.get(userId) ?? []) as OrderLite[]),
              total_earnings: earningsByUserId.get(userId) ?? 0,
              peer_partners: [],
            },
          ]
        : [];

    const connectionOrderRows = uniqueOrders(
      orders.filter((o: any) => {
        const c = Number(o?.createdBy);
        return Number.isFinite(c) && c > 0 && c !== userId;
      }) as OrderLite[],
    );
    const connectionTotalSales = sumOrderAmount(connectionOrderRows);
    const connectionTotalOrders = connectionOrderRows.length;
    const connectionPeriodEarnings = round2(
      connectionUserIds.reduce(
        (sum, id) => sum + Number(earningsByUserId.get(id) ?? 0),
        0,
      ),
    );

    const totalSales = selfOrders.reduce((acc, o) => acc + Number(o.totalAmount ?? 0), 0);
    const roundedTotalSales = Math.round(totalSales * 100) / 100;
    const selfEarning = earningsByUserId.get(userId) ?? 0;
    const totalPP = roleName === "PP" ? 1 : ppUsers.length;
    const totalRetailers =
      roleIds.RETAILER && selfOrderCreatorIds.length
        ? await prisma.user.count({
            where: {
              roleId: roleIds.RETAILER,
              createdBy: { in: selfOrderCreatorIds },
              deletedAt: null,
            },
          })
        : 0;

    const dsoBsoCards = bsoCardsForDso.map((b: any) => ({
      id: Number(b.id),
      name: b.name ?? null,
      phone: b.phone ?? null,
      total_orders: Number(b.total_orders ?? 0),
      total_sales: Number(b.total_sales ?? 0),
      total_earnings: Number(b.total_earnings ?? 0),
      ppCount: Array.isArray(b.peer_partners) ? b.peer_partners.length : 0,
    }));

    const bsoPpCards = (roleName === "DSO"
      ? bsoCardsForDso.flatMap((b: any) => b.peer_partners ?? [])
      : bsoSelfCard.flatMap((b: any) => b.peer_partners ?? [])
    ).map((pp: any) => ({
      id: Number(pp.id),
      name: pp.name ?? null,
      phone: pp.phone ?? null,
      total_orders: Number(pp.total_orders ?? 0),
      total_sales: Number(pp.total_sales ?? 0),
      total_earnings: Number(pp.total_earnings ?? 0),
      farmerCount: Array.isArray(pp.farmers) ? pp.farmers.length : 0,
    }));

    const ppFarmerCards =
      roleName === "PP"
        ? farmerUsers
            .filter((f: any) => Number(f.createdBy) === userId)
            .map((f: any) => {
              const scoped = (ordersByFarmerId.get(Number(f.id)) ?? []).filter(
                (o: any) => Number(o.createdBy ?? 0) === userId,
              ) as OrderLite[];
              return {
                id: Number(f.id),
                name: f.name ?? null,
                phone: f.mobile ?? null,
                total_orders: scoped.length,
                total_sales: sumOrderAmount(scoped),
                total_earnings: earningsByUserId.get(Number(f.id)) ?? 0,
              };
            })
        : bsoPpCards.flatMap((pp: any) => {
            const full = ppNodes.find((x) => Number(x.ppId) === Number(pp.id));
            if (!full) return [];
            return (full.farmers ?? []).map((fr) => {
              const amount = fr.orders.reduce(
                (acc, o) => acc + Number(o.totalAmount ?? 0),
                0,
              );
              return {
                id: Number(fr.farmerId),
                name: fr.farmer.name ?? null,
                phone: fr.farmer.mobile ?? null,
                total_orders: fr.orders.length,
                total_sales: Math.round(amount * 100) / 100,
                total_earnings: earningsByUserId.get(Number(fr.farmerId)) ?? 0,
                ppId: Number(pp.id),
                ppName: pp.name ?? null,
              };
            });
          });

    const farmerCard = {
      key: "farmer_onboarding",
      title: "Farmer onboarding",
      value: roleName === "PP" ? ppFarmerCards.length : dashboardStyleFarmerCount,
      rateLabel: "Earnings",
      rateValue: selfPeriodBuckets.farmerOnboarding,
      amount: selfPeriodBuckets.farmerOnboarding,
      clickKey: "farmer_onboarding",
    };

    const ppCard = {
      key: "pp_onboarding",
      title: "PP onboarding",
      value: roleName === "PP" ? 0 : bsoPpCards.length,
      rateLabel: "Earnings",
      rateValue: selfPeriodBuckets.ppOnboarding,
      amount: selfPeriodBuckets.ppOnboarding,
      clickKey: "pp_onboarding",
    };

    const bsoCard = {
      key: "bso_onboarding",
      title: "BSO onboarding",
      value: roleName === "DSO" ? dsoBsoCards.length : 0,
      rateLabel: "Earnings",
      rateValue: selfPeriodBuckets.bsoOnboarding,
      amount: selfPeriodBuckets.bsoOnboarding,
      clickKey: "bso_onboarding",
    };

    const cards = [
      ...(roleName === "DSO" ? [bsoCard, ppCard, farmerCard] : []),
      ...(roleName === "BSO" ? [ppCard, farmerCard] : []),
      ...(roleName === "PP" ? [farmerCard] : []),
      {
        key: "meeting",
        title: "Meeting",
        value: 0,
        rateLabel: "Earnings",
        rateValue: selfPeriodBuckets.meeting,
        amount: selfPeriodBuckets.meeting,
      },
      {
        key: "revenue_sale",
        title: "Revenue sale",
        value: roundedTotalSales,
        rateLabel: "Earnings",
        rateValue: selfPeriodBuckets.orders,
        amount: selfPeriodBuckets.orders,
      },
      {
        key: "trial",
        title: "Trial",
        value: 0,
        rateLabel: "Earnings",
        rateValue: selfPeriodBuckets.trial,
        amount: selfPeriodBuckets.trial,
      },
    ];

    return {
      status: true,
      statusCode: 200,
      msg: "Total sales fetched successfully",
      data: {
        data: {
          screen: {
            title: "Total Earnings",
            tabs: ["This Month", "Last Month", "Custom"],
            selected: String(filter?.period ?? "thisMonth"),
          },
          motivation: [
            {
              title: "Motivation",
              bannerText: `Ram PP earned ₹${Math.round(Number(roundedTotalSales ?? 0)).toLocaleString("en-IN")} ${periodLabel}`,
              subText: "Keep going!",
        image: "https://agrijunction.s3.ap-south-1.amazonaws.com/uploads/media/1775053633533_confetti.webp",
              
            },
          ],
          cards,
          details: {
            bso_onboarding: dsoBsoCards,
            pp_onboarding: bsoPpCards,
            farmer_onboarding: ppFarmerCards,
          },
        },
        totals: {
          totalSales: roundedTotalSales,
          totalOrders: selfOrders.length,
          totalEarnings: selfEarning,
          lifetime_earning: lifetimeEarning,
          totalPP,
          totalBSO: bsoUsers.length,
          totalFarmers: dashboardStyleFarmerCount,
          totalRetailers,
        },
        connection: {
          totalSales: connectionTotalSales,
          totalOrders: connectionTotalOrders,
          totalEarnings: connectionPeriodEarnings,
          lifetime_earning: connectionLifetimeEarning,
          total_connection: connectionUserIds.length,
        },
      },
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      msg: error?.message || "Failed to fetch total sales",
      data: null as any,
    };
  }
};

