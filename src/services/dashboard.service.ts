import { Prisma } from "@prisma/client";
import { prisma } from "../prisma";
import { getOdooProductStockByLocation } from "./odooCrm.service";

const DASHBOARD_MONTH_COUNT = 6;
const DASHBOARD_DEFAULT_DAY_RANGE = 30;

const monthNamesShort = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

const monthNamesLong = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const normalizeStatus = (value: string | null | undefined) =>
  String(value ?? "")
    .trim()
    .toUpperCase();

const safeNumber = (value: unknown) => {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
};

const toPercent = (part: number, total: number) => {
  if (!total) return 0;
  return Number(((part / total) * 100).toFixed(2));
};

const ADMIN_GEO_PIE_LIMIT = 10;
const TOP_FARMERS_BY_ORDERS_LIMIT = 10;
/** Pool size for groupBy before filtering to FARMER role + state (avoids non-farmer userIds). */
const TOP_FARMERS_CANDIDATE_POOL = 300;

const startOfDay = (date: Date) => {
  const next = new Date(date);
  next.setHours(0, 0, 0, 0);
  return next;
};

const endOfDay = (date: Date) => {
  const next = new Date(date);
  next.setHours(23, 59, 59, 999);
  return next;
};

const shiftDay = (date: Date, offset: number) => {
  const next = new Date(date);
  next.setDate(next.getDate() + offset);
  return next;
};

const startOfMonth = (date: Date) => {
  const next = new Date(date);
  next.setDate(1);
  next.setHours(0, 0, 0, 0);
  return next;
};

const shiftMonth = (date: Date, offset: number) => {
  const next = new Date(date);
  next.setMonth(next.getMonth() + offset);
  return next;
};

const getMonthKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;

const parseOptionalDate = (value: unknown) => {
  if (typeof value !== "string" || !value.trim()) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};
const INSENSITIVE_MODE: Prisma.QueryMode = "insensitive";

/** Matches DB role names like AGRONOMIST, MANAGER AGRONOMIST, MANAGER_AGRONOMIST. */
const isAgronomistFamilyRole = (raw: string | null | undefined) => {
  const k = String(raw ?? "")
    .trim()
    .toUpperCase()
    .replace(/_/g, " ")
    .replace(/\s+/g, " ");
  return k === "AGRONOMIST" || k === "MANAGER AGRONOMIST";
};

const mapOrderSourceToChannel = (
  source: string | null | undefined,
  creatorRoleName: string | null | undefined,
) => {
  const sourceKey = String(source ?? "")
    .trim()
    .toUpperCase();
  const roleKey = String(creatorRoleName ?? "")
    .trim()
    .toUpperCase();

  if (sourceKey === "APP" || !sourceKey) return "App";
  if (sourceKey === "PP" || roleKey === "PP") return "Peer Partner";
  if (
    sourceKey === "AGRONOMIST" ||
    sourceKey === "TELECALLER" ||
    isAgronomistFamilyRole(creatorRoleName)
  ) {
    return "Agronomist";
  }
  if (sourceKey === "LEADS") return "Leads";
  if (roleKey === "DSO") return "DSO";
  if (roleKey === "BSO") return "BSO";

  return sourceKey || roleKey || "App";
};

/** Admin salesChannel pie: DSO / BSO / Agronomist / PP / Direct. */
const mapToSalesChannelPie = (
  source: string | null | undefined,
  creatorRoleName: string | null | undefined,
): "dso" | "bso" | "agronomist" | "pp" | "direct" | null => {
  const sourceKey = String(source ?? "")
    .trim()
    .toUpperCase();
  const roleKey = String(creatorRoleName ?? "")
    .trim()
    .toUpperCase();

  if (roleKey === "DSO") return "dso";
  if (roleKey === "BSO") return "bso";
  if (isAgronomistFamilyRole(creatorRoleName)) return "agronomist";
  if (roleKey === "PP") return "pp";
  if (!roleKey && (sourceKey === "APP" || !sourceKey)) return "direct";
  return null;
};

const mapRevenueBuckets = (
  source: string | null | undefined,
  creatorRoleName: string | null | undefined,
) => {
  const sourceKey = String(source ?? "")
    .trim()
    .toUpperCase();
  const roleKey = String(creatorRoleName ?? "")
    .trim()
    .toUpperCase();

  if (sourceKey === "APP" || sourceKey === "PP" || roleKey === "PP") {
    return "farmer";
  }

  if (
    sourceKey === "AGRONOMIST" ||
    sourceKey === "TELECALLER" ||
    sourceKey === "LEADS" ||
    isAgronomistFamilyRole(creatorRoleName)
  ) {
    return "retail";
  }

  if (roleKey === "BSO" || roleKey === "DSO") {
    return "b2b";
  }

  return "farmer";
};

export const getDashboardStats = async (filters?: {
  startDate?: string;
  endDate?: string;
  state?: string;
}) => {
  try {
    const today = new Date();
    const parsedStartDate = parseOptionalDate(filters?.startDate);
    const parsedEndDate = parseOptionalDate(filters?.endDate);
    const hasDateFilter = Boolean(parsedStartDate || parsedEndDate);
    const currentPeriodStart = parsedStartDate
      ? startOfDay(parsedStartDate)
      : null;
    const currentPeriodEnd = parsedEndDate
      ? endOfDay(parsedEndDate)
      : parsedStartDate
        ? endOfDay(today)
        : null;
    const effectiveRangeStart =
      currentPeriodStart ??
      startOfDay(shiftDay(today, -(DASHBOARD_DEFAULT_DAY_RANGE - 1)));
    const effectiveRangeEnd = currentPeriodEnd ?? endOfDay(today);
    const selectedRangeDays =
      Math.max(
        1,
        Math.round(
          (effectiveRangeEnd.getTime() - effectiveRangeStart.getTime()) /
            (1000 * 60 * 60 * 24),
        ) + 1,
      ) || DASHBOARD_DEFAULT_DAY_RANGE;
    const previousPeriodStart =
      currentPeriodStart && currentPeriodEnd
        ? startOfDay(shiftDay(currentPeriodStart, -selectedRangeDays))
        : null;
    const previousPeriodEnd =
      currentPeriodStart && currentPeriodEnd
        ? endOfDay(shiftDay(currentPeriodStart, -1))
        : null;
    const trendWindowStart = startOfMonth(
      shiftMonth(today, -(DASHBOARD_MONTH_COUNT - 1)),
    );
    const stateRaw = String(filters?.state ?? "").trim();
    let stateNameFilter: string | null = null;

    console.log("[admin/dashboard] resolved date range", {
      rawStartDate: filters?.startDate ?? null,
      rawEndDate: filters?.endDate ?? null,
      currentPeriodStart: currentPeriodStart?.toISOString() ?? null,
      currentPeriodEnd: currentPeriodEnd?.toISOString() ?? null,
      effectiveRangeStart: effectiveRangeStart.toISOString(),
      effectiveRangeEnd: effectiveRangeEnd.toISOString(),
      selectedRangeDays,
    });

    if (stateRaw) {
      if (/^\d+$/.test(stateRaw)) {
        const stateById = await prisma.state.findUnique({
          where: { id: Number(stateRaw) },
          select: { name: true },
        });
        stateNameFilter = stateById?.name ?? null;
      } else {
        const stateByName = await prisma.state.findFirst({
          where: { name: { equals: stateRaw, mode: INSENSITIVE_MODE } },
          select: { name: true },
        });
        stateNameFilter = stateByName?.name ?? stateRaw;
      }
    }
    const hasUnresolvedStateFilter = Boolean(stateRaw) && !stateNameFilter;
    const stateAddressIds = stateNameFilter
      ? (
          await prisma.address.findMany({
            where: {
              stateName: { equals: stateNameFilter, mode: INSENSITIVE_MODE },
            },
            select: { id: true },
          })
        ).map((a) => a.id)
      : [];
    const orderStateWhere: Prisma.OrderWhereInput = hasUnresolvedStateFilter
      ? ({ addressId: -1 } as const)
      : stateNameFilter
        ? stateAddressIds.length > 0
          ? ({ addressId: { in: stateAddressIds } } as const)
          : ({ addressId: -1 } as const)
        : {};
    const farmerStateWhere: Prisma.UserWhereInput = hasUnresolvedStateFilter
      ? ({ id: -1 } as const)
      : stateNameFilter
        ? {
            OR: [
              {
                location: {
                  is: {
                    state: { equals: stateNameFilter, mode: INSENSITIVE_MODE },
                  },
                },
              },
              {
                addresses: {
                  some: {
                    stateName: {
                      equals: stateNameFilter,
                      mode: INSENSITIVE_MODE,
                    },
                  },
                },
              },
            ],
          }
        : {};

    const [
      ppRole,
      agronomistRole,
      managerAgronomistRole,
      dsoRole,
      bsoRole,
      farmerRole,
    ] = await Promise.all([
      prisma.role.findFirst({ where: { name: "PP" }, select: { id: true } }),
      prisma.role.findFirst({
        where: { name: "AGRONOMIST" },
        select: { id: true },
      }),
      prisma.role.findFirst({
        where: {
          OR: [
            {
              name: {
                equals: "MANAGER AGRONOMIST",
                mode: INSENSITIVE_MODE,
              },
            },
            {
              name: {
                equals: "MANAGER_AGRONOMIST",
                mode: INSENSITIVE_MODE,
              },
            },
          ],
        },
        select: { id: true },
      }),
      prisma.role.findFirst({ where: { name: "DSO" }, select: { id: true } }),
      prisma.role.findFirst({ where: { name: "BSO" }, select: { id: true } }),
      prisma.role.findFirst({
        where: { name: "FARMER" },
        select: { id: true },
      }),
    ]);

    const agronomistRoleIds = [
      agronomistRole?.id,
      managerAgronomistRole?.id,
    ].filter(
      (id): id is number => typeof id === "number" && Number.isFinite(id),
    );

    const [ppUsers, agronomistUsers, dsoUsers, bsoUsers] = await Promise.all([
      prisma.user.findMany({
        where: { deletedAt: null, roleId: ppRole?.id },
        select: { id: true },
      }),
      agronomistRoleIds.length > 0
        ? prisma.user.findMany({
            where: { deletedAt: null, roleId: { in: agronomistRoleIds } },
            select: { id: true },
          })
        : Promise.resolve([]),
      prisma.user.findMany({
        where: { deletedAt: null, roleId: dsoRole?.id },
        select: { id: true },
      }),
      prisma.user.findMany({
        where: { deletedAt: null, roleId: bsoRole?.id },
        select: { id: true },
      }),
    ]);

    const ppIds = ppUsers.map((u) => u.id);
    const agronomistIds = agronomistUsers.map((u) => u.id);
    const dsoIds = dsoUsers.map((u) => u.id);
    const bsoIds = bsoUsers.map((u) => u.id);
    /** Order creators with role PP, DSO, or BSO — used for `dsoBsoPpRevenue`. */
    const dsoBsoPpCreatorIds = [...new Set([...ppIds, ...dsoIds, ...bsoIds])];

    const farmerBaseWhere: any = {
      deletedAt: null,
      roleId: farmerRole?.id,
    };

    const periodWhere =
      currentPeriodStart && currentPeriodEnd
        ? { createdAt: { gte: currentPeriodStart, lte: currentPeriodEnd } }
        : {};
    const scopedPeriodWhere = {
      ...periodWhere,
      ...orderStateWhere,
    };
    const previousPeriodWhere =
      previousPeriodStart && previousPeriodEnd
        ? {
            createdAt: { gte: previousPeriodStart, lte: previousPeriodEnd },
          }
        : {};
    const scopedPreviousPeriodWhere = {
      ...previousPeriodWhere,
      ...orderStateWhere,
    };

    const [
      previousNonCancelledRevenueAgg,
      nonCancelledOrderCount,
      previousNonCancelledOrderCount,
      activeFarmers,
      pendingDeliveries,
      cancelledOrders,
      activeBSOs,
      activePPs,
      activeDSOs,
      directAppFarmers,
      ppFarmers,
      agronomistFarmers,
      dsoFarmers,
      bsoFarmers,
      directAppFarmersMTD,
      ppFarmersMTD,
      agronomistFarmersMTD,
      dsoFarmersMTD,
      bsoFarmersMTD,
      topProductsRaw,
      recentOrdersRaw,
      orderStatusGroups,
      deliveredOrdersForBlock,
      ordersForGeoBreakdown,
      deliveredOrdersForTrend,
      dashboardOrderItems,
      topOrderUsersRaw,
      ordersForSalesTrend,
      dsoBsoPpRevenueAgg,
      agronomistRevenueAgg,
      dsoBsoPpOrderCount,
      agronomistOrderCount,
      dsoRevenueAgg,
      bsoRevenueAgg,
      ppRevenueAgg,
      dsoOrderCount,
      bsoOrderCount,
      ppOrderCount,
      directOrderRevenueAgg,
      directOrderCount,
      dsoCancelledOrderCount,
      bsoCancelledOrderCount,
      ppCancelledOrderCount,
      agronomistCancelledOrderCount,
      directCancelledOrderCount,
      selfCreatedDirectOrders,
      deliveredOrdersRevenueAgg,
      previousTotalOrdersAll,
      warehousePickingTotalCount,
      warehousePickingCancelledCount,
      warehousePickingRtoCount,
      darkStorePickingTotalCount,
      darkStorePickingCancelledCount,
      darkStorePickingRtoCount,
    ] = await Promise.all([
      previousPeriodStart && previousPeriodEnd
        ? prisma.order.aggregate({
            _sum: { totalAmount: true },
            where: {
              status: { notIn: ["CANCELLED", "RTO"] },
              ...scopedPreviousPeriodWhere,
            },
          })
        : Promise.resolve({ _sum: { totalAmount: 0 } }),
      prisma.order.count({
        where: { status: { not: "CANCELLED" }, ...scopedPeriodWhere },
      }),
      previousPeriodStart && previousPeriodEnd
        ? prisma.order.count({
            where: {
              status: { notIn: ["CANCELLED", "RTO"] },
              ...scopedPreviousPeriodWhere,
            },
          })
        : Promise.resolve(0),
      prisma.user.count({
        where: {
          ...farmerBaseWhere,
          status: "ACTIVE",
          ...farmerStateWhere,
        },
      }),
      prisma.order.count({
        where: {
          status: { in: ["PENDING", "CONFIRMED", "IN_TRANSIT"] },
          ...scopedPeriodWhere,
        },
      }),
      prisma.order.count({
        where: { status: "CANCELLED", ...scopedPeriodWhere },
      }),
      prisma.user.count({
        where: {
          deletedAt: null,
          roleId: bsoRole?.id,
          status: "ACTIVE",
          ...farmerStateWhere,
        },
      }),
      prisma.user.count({
        where: {
          deletedAt: null,
          roleId: ppRole?.id,
          status: "ACTIVE",
          ...farmerStateWhere,
        },
      }),
      prisma.user.count({
        where: {
          deletedAt: null,
          roleId: dsoRole?.id,
          status: "ACTIVE",
          ...farmerStateWhere,
        },
      }),
      prisma.user.count({
        where: { ...farmerBaseWhere, createdBy: null, ...farmerStateWhere },
      }),
      prisma.user.count({
        where: {
          ...farmerBaseWhere,
          createdBy: { in: ppIds },
          ...farmerStateWhere,
        },
      }),
      prisma.user.count({
        where: {
          ...farmerBaseWhere,
          createdBy: { in: agronomistIds },
          ...farmerStateWhere,
        },
      }),
      prisma.user.count({
        where: {
          ...farmerBaseWhere,
          createdBy: { in: dsoIds },
          ...farmerStateWhere,
        },
      }),
      prisma.user.count({
        where: {
          ...farmerBaseWhere,
          createdBy: { in: bsoIds },
          ...farmerStateWhere,
        },
      }),
      prisma.user.count({
        where: {
          ...farmerBaseWhere,
          createdBy: null,
          ...periodWhere,
          ...farmerStateWhere,
        },
      }),
      prisma.user.count({
        where: {
          ...farmerBaseWhere,
          createdBy: { in: ppIds },
          ...periodWhere,
          ...farmerStateWhere,
        },
      }),
      prisma.user.count({
        where: {
          ...farmerBaseWhere,
          createdBy: { in: agronomistIds },
          ...periodWhere,
          ...farmerStateWhere,
        },
      }),
      prisma.user.count({
        where: {
          ...farmerBaseWhere,
          createdBy: { in: dsoIds },
          ...periodWhere,
          ...farmerStateWhere,
        },
      }),
      prisma.user.count({
        where: {
          ...farmerBaseWhere,
          createdBy: { in: bsoIds },
          ...periodWhere,
          ...farmerStateWhere,
        },
      }),
      prisma.orderItem.groupBy({
        by: ["productId"],
        where: { order: scopedPeriodWhere },
        _sum: { quantity: true, total: true },
        _count: { productId: true },
        orderBy: { _sum: { quantity: "desc" } },
        take: 10,
      }),
      prisma.order.findMany({
        where: scopedPeriodWhere,
        orderBy: { createdAt: "desc" },
        take: 10,
        select: {
          id: true,
          code: true,
          userId: true,
          addressId: true,
          totalAmount: true,
          status: true,
          source: true,
          createdBy: true,
          createdAt: true,
          items: {
            select: {
              productId: true,
              quantity: true,
              total: true,
            },
          },
        },
      }),
      prisma.order.groupBy({
        by: ["status"],
        where: scopedPeriodWhere,
        _count: { _all: true },
      }),
      // DELIVERED-only (block performance, etc.). Not used for `salesChannel` — that uses ordersForGeoBreakdown below.
      prisma.order.findMany({
        where: {
          status: "DELIVERED",
          ...scopedPeriodWhere,
        },
        select: {
          addressId: true,
          totalAmount: true,
          createdBy: true,
          source: true,
        },
      }),
      // Non-cancelled: geo pies + salesChannel (DELIVERED filter intentionally not applied there).
      prisma.order.findMany({
        where: {
          status: { not: "CANCELLED" },
          ...scopedPeriodWhere,
        },
        select: {
          userId: true,
          addressId: true,
          totalAmount: true,
          createdBy: true,
          source: true,
          status: true,
        },
      }),
      prisma.order.findMany({
        where: {
          status: "DELIVERED",
          createdAt: hasDateFilter
            ? { gte: effectiveRangeStart, lte: effectiveRangeEnd }
            : { gte: trendWindowStart, lte: endOfDay(today) },
          ...orderStateWhere,
        },
        select: {
          totalAmount: true,
          createdAt: true,
          source: true,
          createdBy: true,
        },
      }),
      prisma.orderItem.findMany({
        where: {
          order: scopedPeriodWhere,
        },
        select: {
          productId: true,
          quantity: true,
          total: true,
        },
      }),
      prisma.order.groupBy({
        by: ["userId"],
        where: {
          ...scopedPeriodWhere,
          userId: { not: null },
        },
        _count: { userId: true },
        _sum: { totalAmount: true },
        orderBy: { _count: { userId: "desc" } },
        take: TOP_FARMERS_CANDIDATE_POOL,
      }),
      prisma.order.findMany({
        where: {
          createdAt: hasDateFilter
            ? { gte: effectiveRangeStart, lte: effectiveRangeEnd }
            : { gte: trendWindowStart, lte: endOfDay(today) },
          ...orderStateWhere,
        },
        select: {
          createdAt: true,
          status: true,
          totalAmount: true,
        },
      }),
      dsoBsoPpCreatorIds.length > 0
        ? prisma.order.aggregate({
            _sum: { totalAmount: true },
            where: {
              status: { not: "CANCELLED" },
              createdBy: { in: dsoBsoPpCreatorIds },
              ...scopedPeriodWhere,
            },
          })
        : Promise.resolve({ _sum: { totalAmount: 0 as number | null } }),
      agronomistIds.length > 0
        ? prisma.order.aggregate({
            _sum: { totalAmount: true },
            where: {
              status: { not: "CANCELLED" },
              createdBy: { in: agronomistIds },
              ...scopedPeriodWhere,
            },
          })
        : Promise.resolve({ _sum: { totalAmount: 0 as number | null } }),
      dsoBsoPpCreatorIds.length > 0
        ? prisma.order.count({
            where: {
              status: { not: "CANCELLED" },
              createdBy: { in: dsoBsoPpCreatorIds },
              ...scopedPeriodWhere,
            },
          })
        : Promise.resolve(0),
      agronomistIds.length > 0
        ? prisma.order.count({
            where: {
              status: { not: "CANCELLED" },
              createdBy: { in: agronomistIds },
              ...scopedPeriodWhere,
            },
          })
        : Promise.resolve(0),
      dsoIds.length > 0
        ? prisma.order.aggregate({
            _sum: { totalAmount: true },
            where: {
              status: { not: "CANCELLED" },
              createdBy: { in: dsoIds },
              ...scopedPeriodWhere,
            },
          })
        : Promise.resolve({ _sum: { totalAmount: 0 as number | null } }),
      bsoIds.length > 0
        ? prisma.order.aggregate({
            _sum: { totalAmount: true },
            where: {
              status: { not: "CANCELLED" },
              createdBy: { in: bsoIds },
              ...scopedPeriodWhere,
            },
          })
        : Promise.resolve({ _sum: { totalAmount: 0 as number | null } }),
      ppIds.length > 0
        ? prisma.order.aggregate({
            _sum: { totalAmount: true },
            where: {
              status: { not: "CANCELLED" },
              createdBy: { in: ppIds },
              ...scopedPeriodWhere,
            },
          })
        : Promise.resolve({ _sum: { totalAmount: 0 as number | null } }),
      dsoIds.length > 0
        ? prisma.order.count({
            where: {
              status: { not: "CANCELLED" },
              createdBy: { in: dsoIds },
              ...scopedPeriodWhere,
            },
          })
        : Promise.resolve(0),
      bsoIds.length > 0
        ? prisma.order.count({
            where: {
              status: { not: "CANCELLED" },
              createdBy: { in: bsoIds },
              ...scopedPeriodWhere,
            },
          })
        : Promise.resolve(0),
      ppIds.length > 0
        ? prisma.order.count({
            where: {
              status: { not: "CANCELLED" },
              createdBy: { in: ppIds },
              ...scopedPeriodWhere,
            },
          })
        : Promise.resolve(0),
      prisma.order.aggregate({
        _sum: { totalAmount: true },
        where: {
          status: { not: "CANCELLED" },
          createdBy: null,
          ...scopedPeriodWhere,
        },
      }),
      prisma.order.count({
        where: {
          status: { not: "CANCELLED" },
          createdBy: null,
          ...scopedPeriodWhere,
        },
      }),
      dsoIds.length > 0
        ? prisma.order.count({
            where: {
              status: "CANCELLED",
              createdBy: { in: dsoIds },
              ...scopedPeriodWhere,
            },
          })
        : Promise.resolve(0),
      bsoIds.length > 0
        ? prisma.order.count({
            where: {
              status: "CANCELLED",
              createdBy: { in: bsoIds },
              ...scopedPeriodWhere,
            },
          })
        : Promise.resolve(0),
      ppIds.length > 0
        ? prisma.order.count({
            where: {
              status: "CANCELLED",
              createdBy: { in: ppIds },
              ...scopedPeriodWhere,
            },
          })
        : Promise.resolve(0),
      agronomistIds.length > 0
        ? prisma.order.count({
            where: {
              status: "CANCELLED",
              createdBy: { in: agronomistIds },
              ...scopedPeriodWhere,
            },
          })
        : Promise.resolve(0),
      prisma.order.count({
        where: {
          status: "CANCELLED",
          createdBy: null,
          ...scopedPeriodWhere,
        },
      }),
      prisma.order.findMany({
        where: {
          createdBy: { not: null },
          ...scopedPeriodWhere,
        },
        select: {
          userId: true,
          createdBy: true,
          status: true,
          totalAmount: true,
        },
      }),
      prisma.order.aggregate({
        _sum: { totalAmount: true },
        where: {
          status: "DELIVERED",
          ...scopedPeriodWhere,
        },
      }),
      previousPeriodStart && previousPeriodEnd
        ? prisma.order.count({
            where: { ...scopedPreviousPeriodWhere },
          })
        : Promise.resolve(0),
      /** Warehouse fulfilment: `odoo_delivery_picking_id === 2`. */
      prisma.order.count({
        where: { odooLocationId: 2, ...scopedPeriodWhere },
      }),
      prisma.order.count({
        where: {
          status: "CANCELLED",
          odooLocationId: 2,
          ...scopedPeriodWhere,
        },
      }),
      prisma.order.count({
        where: {
          status: "RTO",
          odooLocationId: 2,
          ...scopedPeriodWhere,
        },
      }),
      /** Dark store: picking id set and not warehouse id `2`. */
      prisma.order.count({
        where: {
          ...scopedPeriodWhere,
          AND: [
            { odooLocationId: { not: null } },
            { odooLocationId: { not: 2 } },
          ],
        },
      }),
      prisma.order.count({
        where: {
          status: "CANCELLED",
          ...scopedPeriodWhere,
          AND: [
            { odooLocationId: { not: null } },
            { odooLocationId: { not: 2 } },
          ],
        },
      }),
      prisma.order.count({
        where: {
          status: "RTO",
          ...scopedPeriodWhere,
          AND: [
            { odooLocationId: { not: null } },
            { odooLocationId: { not: 2 } },
          ],
        },
      }),
    ]);

    /** All statuses in scope — UI "Total Orders" (includes cancelled & RTO). */
    const totalOrdersAllStatuses = orderStatusGroups.reduce(
      (s, row) => s + safeNumber(row._count?._all),
      0,
    );

    const topFarmerCandidateIds = topOrderUsersRaw
      .map((r) => r.userId)
      .filter((id): id is number => Number.isInteger(id));

    const topProductIds = topProductsRaw.map((p) => p.productId);
    const dashboardProductIds = dashboardOrderItems.map(
      (item) => item.productId,
    );
    const recentOrderUserIds = recentOrdersRaw
      .map((order) => order.userId)
      .filter((id): id is number => Number.isInteger(id));
    const recentOrderAddressIds = recentOrdersRaw
      .map((order) => order.addressId)
      .filter((id): id is number => Number.isInteger(id));
    const recentOrderCreatorIds = recentOrdersRaw
      .map((order) => order.createdBy)
      .filter((id): id is number => Number.isInteger(id));
    const trendCreatorIds = deliveredOrdersForTrend
      .map((order) => order.createdBy)
      .filter((id): id is number => Number.isInteger(id));
    const geoCreatorIds = deliveredOrdersForBlock
      .map((order) => order.createdBy)
      .filter((id): id is number => Number.isInteger(id));
    const blockAddressIds = deliveredOrdersForBlock
      .map((order) => order.addressId)
      .filter((id): id is number => Number.isInteger(id));
    const geoAddressIds = deliveredOrdersForBlock
      .map((order) => order.addressId)
      .filter((id): id is number => Number.isInteger(id));
    const geoBreakdownAddressIds = ordersForGeoBreakdown
      .map((order) => order.addressId)
      .filter((id): id is number => Number.isInteger(id));
    const geoBreakdownCreatorIds = ordersForGeoBreakdown
      .map((order) => order.createdBy)
      .filter((id): id is number => Number.isInteger(id));

    const [
      productDetails,
      dashboardProducts,
      recentUsers,
      recentAddresses,
      creatorUsers,
      topFarmerUsersDetail,
    ] = await Promise.all([
      prisma.product.findMany({
        where: { id: { in: topProductIds } },
        select: {
          id: true,
          name: true,
          price: true,
          category: { select: { id: true, name: true } },
        },
      }),
      prisma.product.findMany({
        where: { id: { in: [...new Set(dashboardProductIds)] } },
        select: {
          id: true,
          name: true,
          category: { select: { id: true, name: true } },
          crops: {
            select: {
              crop: { select: { id: true, name: true } },
            },
          },
        },
      }),
      prisma.user.findMany({
        where: { id: { in: recentOrderUserIds } },
        select: { id: true, name: true, mobile: true },
      }),
      prisma.address.findMany({
        where: {
          id: {
            in: [
              ...new Set([
                ...recentOrderAddressIds,
                ...blockAddressIds,
                ...geoAddressIds,
                ...geoBreakdownAddressIds,
              ]),
            ],
          },
        },
        select: {
          id: true,
          village: true,
          block: true,
          city: true,
          district: true,
          stateName: true,
          fullName: true,
        },
      }),
      prisma.user.findMany({
        where: {
          id: {
            in: [
              ...new Set([
                ...recentOrderCreatorIds,
                ...trendCreatorIds,
                ...geoCreatorIds,
                ...geoBreakdownCreatorIds,
              ]),
            ],
          },
        },
        select: {
          id: true,
          role: { select: { name: true } },
        },
      }),
      topFarmerCandidateIds.length > 0 && farmerRole?.id
        ? prisma.user.findMany({
            where: {
              id: { in: topFarmerCandidateIds },
              deletedAt: null,
              roleId: farmerRole.id,
              ...farmerStateWhere,
            },
            select: {
              id: true,
              name: true,
              mobile: true,
              location: {
                select: { state: true, district: true },
              },
              addresses: {
                orderBy: [{ isDefault: "desc" }, { id: "desc" }],
                take: 1,
                select: {
                  stateName: true,
                  district: true,
                  city: true,
                },
              },
            },
          })
        : Promise.resolve([]),
    ]);

    const topProductOrderItems =
      topProductIds.length > 0
        ? await prisma.orderItem.findMany({
            where: {
              productId: { in: topProductIds },
              order: { status: { not: "CANCELLED" }, ...scopedPeriodWhere },
            },
            select: {
              productId: true,
              quantity: true,
              order: { select: { addressId: true } },
            },
          })
        : [];

    const topProductAddressIds = topProductOrderItems
      .map((i) => i.order?.addressId)
      .filter((id): id is number => Number.isInteger(id));

    const productMap = new Map(productDetails.map((p) => [p.id, p]));
    const dashboardProductMap = new Map(
      dashboardProducts.map((p) => [p.id, p]),
    );
    const userMap = new Map(recentUsers.map((u) => [u.id, u]));

    const topProductAddresses =
      topProductAddressIds.length > 0
        ? await prisma.address.findMany({
            where: { id: { in: [...new Set(topProductAddressIds)] } },
            select: {
              id: true,
              village: true,
              block: true,
              city: true,
              district: true,
              stateName: true,
              fullName: true,
            },
          })
        : [];
    const topProductAddressMap = new Map(
      topProductAddresses.map((a) => [a.id, a]),
    );

    const addressMap = new Map(recentAddresses.map((a) => [a.id, a] as const));
    for (const a of topProductAddresses) {
      if (!addressMap.has(a.id)) addressMap.set(a.id, a);
    }
    const creatorMap = new Map(creatorUsers.map((u) => [u.id, u]));
    const topFarmerUserMap = new Map(
      topFarmerUsersDetail.map((u) => [u.id, u]),
    );
    const topFarmers = topOrderUsersRaw
      .filter(
        (r): r is typeof r & { userId: number } =>
          r.userId != null &&
          Number.isInteger(r.userId) &&
          topFarmerUserMap.has(r.userId),
      )
      .slice(0, TOP_FARMERS_BY_ORDERS_LIMIT)
      .map((r) => {
        const u = topFarmerUserMap.get(r.userId)!;
        const orderCount = safeNumber(r._count?.userId);
        const totalOrderValue = Number(
          safeNumber(r._sum?.totalAmount).toFixed(2),
        );
        const avgOrderValue =
          orderCount > 0
            ? Number((totalOrderValue / orderCount).toFixed(2))
            : 0;
        const addr = u.addresses?.[0];
        const state =
          (u.location?.state ?? "").trim() ||
          (addr?.stateName ?? "").trim() ||
          null;
        const district =
          (u.location?.district ?? "").trim() ||
          (addr?.district ?? "").trim() ||
          (addr?.city ?? "").trim() ||
          null;
        return {
          userId: r.userId,
          name: u.name ?? null,
          mobile: u.mobile ?? null,
          totalOrders: orderCount,
          totalOrderValue,
          avgOrderValue,
          state,
          district,
        };
      });

    const topProductGeoMap = new Map<
      number,
      { states: Map<string, number>; districts: Map<string, number> }
    >();
    for (const item of topProductOrderItems) {
      const pid = item.productId;
      const addr = topProductAddressMap.get(item.order?.addressId ?? -1);
      if (!addr) continue;
      const qty = safeNumber(item.quantity);
      if (!topProductGeoMap.has(pid)) {
        topProductGeoMap.set(pid, { states: new Map(), districts: new Map() });
      }
      const geo = topProductGeoMap.get(pid)!;
      const state = (addr.stateName ?? "").trim() || "Unknown";
      const district =
        (addr.district ?? "").trim() || (addr.city ?? "").trim() || "Unknown";
      geo.states.set(state, (geo.states.get(state) ?? 0) + qty);
      geo.districts.set(district, (geo.districts.get(district) ?? 0) + qty);
    }

    const topProducts = topProductsRaw.map((entry) => {
      const product = productMap.get(entry.productId) ?? null;
      const geo = topProductGeoMap.get(entry.productId);
      const stateWiseProductsSold = geo
        ? [...geo.states.entries()]
            .map(([state, count]) => ({ state, count }))
            .sort((a, b) => b.count - a.count)
        : [];
      const districtWiseProductsSold = geo
        ? [...geo.districts.entries()]
            .map(([district, count]) => ({ district, count }))
            .sort((a, b) => b.count - a.count)
        : [];
      return {
        product,
        totalQuantitySold: safeNumber(entry._sum?.quantity),
        totalOrders: safeNumber((entry as any)?._count?.productId),
        totalRevenue: safeNumber(entry._sum?.total),
        stateWiseProductsSold,
        districtWiseProductsSold,
      };
    });

    const statusMap = new Map(
      orderStatusGroups.map((entry) => [
        normalizeStatus(entry.status),
        safeNumber(entry._count?._all),
      ]),
    );

    const deliveredOrders = safeNumber(statusMap.get("DELIVERED"));
    const inTransitOrders =
      safeNumber(statusMap.get("IN_TRANSIT")) +
      safeNumber(statusMap.get("SHIPPED")) +
      safeNumber(statusMap.get("OUT_FOR_DELIVERY")) +
      safeNumber(statusMap.get("CONFIRMED"));
    const pendingOrders = safeNumber(statusMap.get("PENDING"));
    const rtoOrders = safeNumber(statusMap.get("RTO"));

    /** Non-cancelled and not RTO — `totalRevenue`, Net Orders KPI, and AOV (same scope). */
    const ordersNetExclRto = ordersForGeoBreakdown.filter(
      (o) => normalizeStatus(o.status) !== "RTO",
    );
    const netOrders = ordersNetExclRto.length;
    const totalRevenue = ordersNetExclRto.reduce(
      (sum, o) => sum + safeNumber(o.totalAmount),
      0,
    );
    const netOrdersSales = Number(totalRevenue.toFixed(2));
    const deliveredNetRevenue = safeNumber(
      deliveredOrdersRevenueAgg._sum?.totalAmount,
    );
    /** Display / reporting: gross margin as % of revenue (temporary fixed rate). */
    const grossMarginPercent = 34;
    const totalGrossmargin = Number(
      ((totalRevenue * grossMarginPercent) / 100).toFixed(2),
    );
    const previousRevenue = safeNumber(
      previousNonCancelledRevenueAgg._sum?.totalAmount,
    );
    /** AOV over orders included in `totalRevenue` (non-cancelled, non-RTO). */
    const avgOrderValue =
      netOrders > 0 ? Number((totalRevenue / netOrders).toFixed(2)) : 0;
    const previousAvgOrderValue =
      previousNonCancelledOrderCount > 0
        ? Number((previousRevenue / previousNonCancelledOrderCount).toFixed(2))
        : 0;

    const ordersPlacedInPeriod = safeNumber(totalOrdersAllStatuses);
    const cancellationRate = toPercent(cancelledOrders, ordersPlacedInPeriod);
    const deliveryRate = toPercent(deliveredOrders, nonCancelledOrderCount);
    const normalizedSelfDirectOrders = (selfCreatedDirectOrders ?? []).filter(
      (order) =>
        Number.isFinite(Number(order?.userId)) &&
        Number.isFinite(Number(order?.createdBy)) &&
        Number(order.userId) === Number(order.createdBy),
    );
    const selfDirectNonCancelledOrders = normalizedSelfDirectOrders.filter(
      (order) => normalizeStatus(order.status) !== "CANCELLED",
    );
    const selfDirectCancelledCount = normalizedSelfDirectOrders.filter(
      (order) => normalizeStatus(order.status) === "CANCELLED",
    ).length;
    const selfDirectRevenue = selfDirectNonCancelledOrders.reduce(
      (sum, order) => sum + safeNumber(order.totalAmount),
      0,
    );
    const effectiveDirectOrderCount =
      safeNumber(directOrderCount) + selfDirectNonCancelledOrders.length;
    const effectiveDirectCancelledOrderCount =
      safeNumber(directCancelledOrderCount) + selfDirectCancelledCount;
    const effectiveDirectOrderRevenue =
      safeNumber(directOrderRevenueAgg._sum?.totalAmount) + selfDirectRevenue;
    const totalMTDFarmers =
      directAppFarmersMTD +
      ppFarmersMTD +
      agronomistFarmersMTD +
      dsoFarmersMTD +
      bsoFarmersMTD;

    const revenueTrendSeed = Array.from(
      { length: DASHBOARD_MONTH_COUNT },
      (_, index) => {
        const targetDate = shiftMonth(
          today,
          -(DASHBOARD_MONTH_COUNT - 1) + index,
        );
        return {
          month: monthNamesShort[targetDate.getMonth()],
          monthKey: getMonthKey(targetDate),
          farmer: 0,
          retail: 0,
          b2b: 0,
        };
      },
    );

    const revenueTrendMap = new Map(
      revenueTrendSeed.map((entry) => [entry.monthKey, entry]),
    );

    for (const order of deliveredOrdersForTrend) {
      const monthKey = getMonthKey(order.createdAt);
      const bucket = revenueTrendMap.get(monthKey);
      if (!bucket) continue;
      const creatorRole = creatorMap.get(order.createdBy ?? -1)?.role?.name;
      const revenueBucket = mapRevenueBuckets(order.source, creatorRole);
      bucket[revenueBucket] += safeNumber(order.totalAmount);
    }

    const revenueTrend = revenueTrendSeed.map(
      ({ month, farmer, retail, b2b }) => ({
        month,
        farmer: Number(farmer.toFixed(2)),
        retail: Number(retail.toFixed(2)),
        b2b: Number(b2b.toFixed(2)),
      }),
    );

    const salesTrendSeed = Array.from(
      { length: DASHBOARD_MONTH_COUNT },
      (_, index) => {
        const targetDate = shiftMonth(
          today,
          -(DASHBOARD_MONTH_COUNT - 1) + index,
        );
        return {
          month: `${monthNamesLong[targetDate.getMonth()]} ${targetDate.getFullYear()}`,
          monthKey: getMonthKey(targetDate),
          totalOrders: 0,
          rtoCount: 0,
          nonCancelledCount: 0,
          nonCancelledSalesSum: 0,
        };
      },
    );
    const salesTrendMap = new Map(
      salesTrendSeed.map((entry) => [entry.monthKey, entry]),
    );
    for (const order of ordersForSalesTrend) {
      const monthKey = getMonthKey(order.createdAt);
      const bucket = salesTrendMap.get(monthKey);
      if (!bucket) continue;
      const st = normalizeStatus(order.status);
      bucket.totalOrders += 1;
      if (st === "RTO") bucket.rtoCount += 1;
      if (st !== "CANCELLED") {
        bucket.nonCancelledCount += 1;
        bucket.nonCancelledSalesSum += safeNumber(order.totalAmount);
      }
    }
    const salesTrend = salesTrendSeed.map((b) => ({
      month: b.month,
      totalOrders: b.totalOrders,
      totalSales: Number(b.nonCancelledSalesSum.toFixed(2)),
      avgOrderValue:
        b.nonCancelledCount > 0
          ? Number((b.nonCancelledSalesSum / b.nonCancelledCount).toFixed(2))
          : 0,
      rtoPercentage: toPercent(b.rtoCount, b.totalOrders),
    }));

    const categoryAccumulator = new Map<
      string,
      { id: number | null; name: string; value: number; revenue: number }
    >();

    for (const item of dashboardOrderItems as any[]) {
      const product = dashboardProductMap.get(item.productId);
      const category = product?.category;
      const key = category?.name ?? "Others";
      const existing = categoryAccumulator.get(key) ?? {
        id: category?.id ?? null,
        name: key,
        value: 0,
        revenue: 0,
      };
      existing.value += safeNumber(item.quantity);
      existing.revenue += safeNumber(item.total);
      categoryAccumulator.set(key, existing);
    }

    const totalCategoryValue = [...categoryAccumulator.values()].reduce(
      (sum, entry) => sum + entry.value,
      0,
    );

    const categorySplit = [...categoryAccumulator.values()]
      .sort((a, b) => b.value - a.value)
      .slice(0, 5)
      .map((entry) => ({
        ...entry,
        percentage: toPercent(entry.value, totalCategoryValue),
      }));

    const cropAccumulator = new Map<
      string,
      { id: number | null; crop: string; orders: number; revenue: number }
    >();

    for (const item of dashboardOrderItems as any[]) {
      const product = dashboardProductMap.get(item.productId);
      const crop = product?.crops?.[0]?.crop;
      const key = crop?.name ?? "Others";
      const existing = cropAccumulator.get(key) ?? {
        id: crop?.id ?? null,
        crop: key,
        orders: 0,
        revenue: 0,
      };
      existing.orders += safeNumber(item.quantity);
      existing.revenue += safeNumber(item.total);
      cropAccumulator.set(key, existing);
    }

    const cropWiseOrders = [...cropAccumulator.values()]
      .sort((a, b) => b.orders - a.orders)
      .slice(0, 6)
      .map((entry) => ({
        ...entry,
        revenue: Number((entry.revenue / 100000).toFixed(2)),
      }));

    const channelAccumulator = new Map<string, number>();
    for (const order of deliveredOrdersForTrend) {
      const creatorRole = creatorMap.get(order.createdBy ?? -1)?.role?.name;
      const channel = mapOrderSourceToChannel(order.source, creatorRole);
      channelAccumulator.set(
        channel,
        safeNumber(channelAccumulator.get(channel)) +
          safeNumber(order.totalAmount),
      );
    }
    const totalChannelRevenue = [...channelAccumulator.values()].reduce(
      (sum, value) => sum + value,
      0,
    );
    const channelSplit = [...channelAccumulator.entries()]
      .map(([name, value]) => ({
        name,
        value: toPercent(value, totalChannelRevenue),
        revenue: Number(value.toFixed(2)),
      }))
      .sort((a, b) => b.revenue - a.revenue);

    const salesChannelOrder = [
      "dso",
      "bso",
      "agronomist",
      "pp",
      "direct",
    ] as const;
    const salesChannelLabels: Record<
      (typeof salesChannelOrder)[number],
      string
    > = {
      dso: "DSO",
      bso: "BSO",
      agronomist: "Agronomist",
      pp: "PP",
      direct: "Direct",
    };
    const salesChannelAccumulator = new Map<
      (typeof salesChannelOrder)[number],
      number
    >();
    for (const k of salesChannelOrder) salesChannelAccumulator.set(k, 0);

    // salesChannel: same scope as geo breakdown (non-cancelled); DELIVERED-only filter not applied.
    for (const order of ordersForGeoBreakdown) {
      const creatorRole = creatorMap.get(order.createdBy ?? -1)?.role?.name;
      const segment = mapToSalesChannelPie(order.source, creatorRole);
      if (!segment) continue;
      const prev = salesChannelAccumulator.get(segment) ?? 0;
      salesChannelAccumulator.set(
        segment,
        prev + safeNumber(order.totalAmount),
      );
    }

    const salesChannelTotal = [...salesChannelAccumulator.values()].reduce(
      (s, v) => s + v,
      0,
    );
    const salesChannel = salesChannelOrder.map((key) => {
      const sales = safeNumber(salesChannelAccumulator.get(key));
      return {
        key,
        label: salesChannelLabels[key],
        sales: Number(sales.toFixed(2)),
        percentage: toPercent(sales, salesChannelTotal),
      };
    });

    const blockAccumulator = new Map<string, number>();
    for (const order of deliveredOrdersForBlock) {
      const address = addressMap.get(order.addressId);
      const blockName =
        address?.block?.trim() ||
        address?.village?.trim() ||
        address?.city?.trim() ||
        address?.stateName?.trim() ||
        "Unknown";
      blockAccumulator.set(
        blockName,
        safeNumber(blockAccumulator.get(blockName)) +
          safeNumber(order.totalAmount),
      );
    }

    const blockPerformance = [...blockAccumulator.entries()]
      .map(([name, value]) => ({
        name,
        value: Number((value / 100000).toFixed(2)),
      }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 5);

    const recentOrders = recentOrdersRaw.map((order) => {
      const user = userMap.get(order.userId ?? -1);
      const address = addressMap.get(order.addressId);
      const creatorRole = creatorMap.get(order.createdBy ?? -1)?.role?.name;
      const productLabel =
        order.items.length === 0
          ? "—"
          : `${order.items.length} item${order.items.length > 1 ? "s" : ""}`;

      return {
        id: order.code || `ORD-${String(order.id).padStart(4, "0")}`,
        orderId: order.id,
        farmer:
          user?.name ?? address?.fullName ?? `User #${order.userId ?? "-"}`,
        village:
          address?.village ??
          address?.block ??
          address?.city ??
          address?.stateName ??
          "—",
        product: productLabel,
        amount: safeNumber(order.totalAmount),
        status: order.status,
        channel: mapOrderSourceToChannel(order.source, creatorRole),
        createdAt: order.createdAt,
        userId: order.userId,
        addressId: order.addressId,
      };
    });

    const stateOrderCount = new Map<string, number>();
    const districtBuckets = new Map<
      string,
      Readonly<{ district: string; stateName: string; orderCount: number }>
    >();

    for (const row of ordersForGeoBreakdown) {
      const a = addressMap.get(row.addressId);
      const stateName = (a?.stateName ?? "").trim() || "Unknown";
      const district =
        (a?.district ?? "").trim() || (a?.city ?? "").trim() || "Unknown";
      stateOrderCount.set(stateName, (stateOrderCount.get(stateName) ?? 0) + 1);
      const dKey = `${stateName}::${district}`;
      const prev = districtBuckets.get(dKey);
      if (prev) {
        districtBuckets.set(dKey, {
          ...prev,
          orderCount: prev.orderCount + 1,
        });
      } else {
        districtBuckets.set(dKey, { district, stateName, orderCount: 1 });
      }
    }

    const geoOrderTotal = ordersForGeoBreakdown.length;

    const stateSorted = [...stateOrderCount.entries()]
      .map(([stateName, orderCount]) => ({ stateName, orderCount }))
      .sort((a, b) => b.orderCount - a.orderCount);

    const districtSorted = [...districtBuckets.values()].sort(
      (a, b) => b.orderCount - a.orderCount,
    );

    const topStateLeader =
      geoOrderTotal && stateSorted.length > 0
        ? {
            stateName: stateSorted[0].stateName,
            orderCount: stateSorted[0].orderCount,
            percentage: toPercent(stateSorted[0].orderCount, geoOrderTotal),
          }
        : null;

    const topStateSlices =
      geoOrderTotal && stateSorted.length > 0
        ? stateSorted.length <= ADMIN_GEO_PIE_LIMIT
          ? stateSorted.map((s) => ({
              stateName: s.stateName,
              orderCount: s.orderCount,
              percentage: toPercent(s.orderCount, geoOrderTotal),
            }))
          : [
              ...stateSorted.slice(0, ADMIN_GEO_PIE_LIMIT).map((s) => ({
                stateName: s.stateName,
                orderCount: s.orderCount,
                percentage: toPercent(s.orderCount, geoOrderTotal),
              })),
              {
                stateName: "Others",
                orderCount: stateSorted
                  .slice(ADMIN_GEO_PIE_LIMIT)
                  .reduce((s, x) => s + x.orderCount, 0),
                percentage: toPercent(
                  stateSorted
                    .slice(ADMIN_GEO_PIE_LIMIT)
                    .reduce((s, x) => s + x.orderCount, 0),
                  geoOrderTotal,
                ),
              },
            ]
        : [];

    const topDistrictLeader =
      geoOrderTotal && districtSorted.length > 0
        ? {
            district: districtSorted[0].district,
            stateName: districtSorted[0].stateName,
            orderCount: districtSorted[0].orderCount,
            percentage: toPercent(districtSorted[0].orderCount, geoOrderTotal),
          }
        : null;

    const topDistrictSlices =
      geoOrderTotal && districtSorted.length > 0
        ? districtSorted.length <= ADMIN_GEO_PIE_LIMIT
          ? districtSorted.map((d) => ({
              district: d.district,
              stateName: d.stateName,
              orderCount: d.orderCount,
              percentage: toPercent(d.orderCount, geoOrderTotal),
            }))
          : [
              ...districtSorted.slice(0, ADMIN_GEO_PIE_LIMIT).map((d) => ({
                district: d.district,
                stateName: d.stateName,
                orderCount: d.orderCount,
                percentage: toPercent(d.orderCount, geoOrderTotal),
              })),
              {
                district: "Others",
                stateName: "",
                orderCount: districtSorted
                  .slice(ADMIN_GEO_PIE_LIMIT)
                  .reduce((s, x) => s + x.orderCount, 0),
                percentage: toPercent(
                  districtSorted
                    .slice(ADMIN_GEO_PIE_LIMIT)
                    .reduce((s, x) => s + x.orderCount, 0),
                  geoOrderTotal,
                ),
              },
            ]
        : [];

    const districtOrderListBuckets = new Map<
      string,
      {
        state: string;
        district: string;
        totalOrders: number;
        totalOrdersValue: number;
        totalPeerOrders: number;
        totalD2FOrders: number;
      }
    >();

    for (const order of ordersForGeoBreakdown) {
      const address = addressMap.get(order.addressId);
      const state = (address?.stateName ?? "").trim() || "Unknown";
      const district =
        (address?.district ?? "").trim() ||
        (address?.city ?? "").trim() ||
        "Unknown";
      const key = `${state}::${district}`;
      const bucket = districtOrderListBuckets.get(key) ?? {
        state,
        district,
        totalOrders: 0,
        totalOrdersValue: 0,
        totalPeerOrders: 0,
        totalD2FOrders: 0,
      };

      bucket.totalOrders += 1;
      bucket.totalOrdersValue += safeNumber(order.totalAmount);

      const creatorRole =
        creatorMap.get(order.createdBy ?? -1)?.role?.name?.toUpperCase() ??
        null;
      // Peer = PP placed; D2F = every other non-cancelled order (so peer + d2f === non-cancelled count).
      if (creatorRole === "PP") {
        bucket.totalPeerOrders += 1;
      } else {
        bucket.totalD2FOrders += 1;
      }

      districtOrderListBuckets.set(key, bucket);
    }

    const districtWiseOrderList = [...districtOrderListBuckets.values()]
      .sort(
        (a, b) =>
          b.totalOrders - a.totalOrders ||
          b.totalOrdersValue - a.totalOrdersValue,
      )
      .map((row) => ({
        state: row.state,
        district: row.district,
        totalOrders: row.totalOrders,
        totalOrdersValue: Number(row.totalOrdersValue.toFixed(2)),
        totalPeerOrders: row.totalPeerOrders,
        totalD2FOrders: row.totalD2FOrders,
      }));

    return {
      status: true,
      statusCode: 200,
      msg: "Dashboard data fetched successfully",
      data: {
        generatedAt: new Date().toISOString(),
        filters: {
          hasDateFilter,
          state: stateRaw || null,
          resolvedState: stateNameFilter,
          defaultRangeDays: hasDateFilter ? null : null,
          currentPeriodStart,
          currentPeriodEnd,
          previousPeriodStart,
          previousPeriodEnd,
        },
        revenue: {
          /** Sum of `totalAmount` for orders excluding CANCELLED and RTO (same date/state scope). */
          totalRevenue,
          /** Sum of `totalAmount` for orders with status DELIVERED (same date/state scope). */
          deliveredNetRevenue: Number(deliveredNetRevenue.toFixed(2)),
          totalGrossmargin,
          grossMarginPercent,
          previousMonthRevenue: previousRevenue,
          // TODO: restore trend vs previousNonCancelledRevenueAgg — temporarily fixed for UI.
          revenueTrendPercent: 89,
          avgOrderValue,
          previousAvgOrderValue,
          /** Sum of `totalAmount` for non-cancelled orders where `createdBy` is PP, DSO, or BSO (same date/state scope as dashboard). */
          dsoBsoPpRevenue: Number(
            safeNumber(dsoBsoPpRevenueAgg._sum?.totalAmount).toFixed(2),
          ),
          /** Non-cancelled order `totalAmount` sum where `createdBy` is AGRONOMIST or MANAGER AGRONOMIST (same scope). */
          agronomistRevenue: Number(
            safeNumber(agronomistRevenueAgg._sum?.totalAmount).toFixed(2),
          ),
          dsoBsoPpOrderCount: safeNumber(dsoBsoPpOrderCount),
          agronomistOrderCount: safeNumber(agronomistOrderCount),
          agronomistCancelledOrderCount: safeNumber(
            agronomistCancelledOrderCount,
          ),
          dsoRevenue: Number(
            safeNumber(dsoRevenueAgg._sum?.totalAmount).toFixed(2),
          ),
          dsoOrderCount: safeNumber(dsoOrderCount),
          dsoCancelledOrderCount: safeNumber(dsoCancelledOrderCount),
          bsoRevenue: Number(
            safeNumber(bsoRevenueAgg._sum?.totalAmount).toFixed(2),
          ),
          bsoOrderCount: safeNumber(bsoOrderCount),
          bsoCancelledOrderCount: safeNumber(bsoCancelledOrderCount),
          ppRevenue: Number(
            safeNumber(ppRevenueAgg._sum?.totalAmount).toFixed(2),
          ),
          ppOrderCount: safeNumber(ppOrderCount),
          ppCancelledOrderCount: safeNumber(ppCancelledOrderCount),
          directOrderRevenue: Number(
            safeNumber(effectiveDirectOrderRevenue).toFixed(2),
          ),
          directCancelledOrderCount: safeNumber(
            effectiveDirectCancelledOrderCount,
          ),
        },
        totalDeliveredOrders: deliveredOrders,
        orders: {
          totalOrders: safeNumber(totalOrdersAllStatuses),
          previousTotalOrders: safeNumber(previousTotalOrdersAll),
          /** Count of orders that are not cancelled and not RTO (same date/state scope). */
          netOrders: safeNumber(netOrders),
          /** Sum of `totalAmount` for `netOrders`. */
          netOrdersSales: Number(netOrdersSales.toFixed(2)),
          directOrderCount: safeNumber(effectiveDirectOrderCount),
          pendingDeliveries,
          cancelledOrders,
          cancellationRate,
          deliveredOrders,
          inTransitOrders,
          rtoOrders,
          deliveryRate,
          warehouseFromOdooPicking: {
            total: safeNumber(warehousePickingTotalCount),
            cancelled: safeNumber(warehousePickingCancelledCount),
            rto: safeNumber(warehousePickingRtoCount),
          },
          darkStoreFromOdooPicking: {
            total: safeNumber(darkStorePickingTotalCount),
            cancelled: safeNumber(darkStorePickingCancelledCount),
            rto: safeNumber(darkStorePickingRtoCount),
          },
        },
        users: {
          activeFarmers,
          activeBSOs,
          activePPs,
          activeDSOs,
        },
        farmersOnboarded: {
          directApp: directAppFarmers,
          peerPartner: ppFarmers,
          telecaller: agronomistFarmers,
          dso: dsoFarmers,
          bso: bsoFarmers,
          mtd: {
            directApp: directAppFarmersMTD,
            peerPartner: ppFarmersMTD,
            telecaller: agronomistFarmersMTD,
            dso: dsoFarmersMTD,
            bso: bsoFarmersMTD,
            total: totalMTDFarmers,
          },
        },
        topProducts,
        topFarmers,
        recentOrders,
        revenueTrend,
        salesTrend,
        categorySplit,
        cropWiseOrders,
        channelSplit,
        salesChannel,
        blockPerformance,
        topState: {
          totalOrders: geoOrderTotal,
          leader: topStateLeader,
          slices: topStateSlices,
        },
        topDistrict: {
          totalOrders: geoOrderTotal,
          leader: topDistrictLeader,
          slices: topDistrictSlices,
        },
        districtWiseOrderList,
        orderStatusOverview: {
          totalOrders: safeNumber(totalOrdersAllStatuses),
          delivered: deliveredOrders,
          inTransit: inTransitOrders,
          pending: pendingOrders,
          cancelled: cancelledOrders,
          rto: rtoOrders,
          deliveryRate,
          cancellationRate,
        },
      },
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      msg: error?.message || "Failed to fetch dashboard data",
      data: null,
    };
  }
};

export const getDistrictOrders = async (filters: {
  state: string;
  district: string;
  startDate?: string;
  endDate?: string;
}) => {
  try {
    const parsedStart = parseOptionalDate(filters.startDate);
    const parsedEnd = parseOptionalDate(filters.endDate);
    const dateWhere =
      parsedStart || parsedEnd
        ? {
            createdAt: {
              ...(parsedStart ? { gte: startOfDay(parsedStart) } : {}),
              ...(parsedEnd ? { lte: endOfDay(parsedEnd) } : {}),
            },
          }
        : {};

    const addressIds = (
      await prisma.address.findMany({
        where: {
          stateName: { equals: filters.state, mode: INSENSITIVE_MODE },
          OR: [
            { district: { equals: filters.district, mode: INSENSITIVE_MODE } },
            { city: { equals: filters.district, mode: INSENSITIVE_MODE } },
          ],
        },
        select: { id: true },
      })
    ).map((a) => a.id);

    if (addressIds.length === 0) {
      return {
        status: true,
        statusCode: 200,
        data: [],
        msg: "No orders found",
      };
    }

    const orders = await (prisma.order.findMany({
      where: {
        status: { not: "CANCELLED" },
        addressId: { in: addressIds },
        ...dateWhere,
      },
      orderBy: { createdAt: "desc" },
      include: {
        items: true,
      },
    }) as Promise<any[]>);

    const orderUserIds = [
      ...new Set(
        orders
          .map((o: any) => o.userId)
          .filter((id): id is number => Number.isInteger(id)),
      ),
    ];
    const orderAddressIdsSet = [
      ...new Set(
        orders
          .map((o: any) => o.addressId)
          .filter((id): id is number => Number.isInteger(id)),
      ),
    ];
    const allProductIds = [
      ...new Set(
        orders.flatMap((o: any) =>
          (o.items ?? []).map((i: any) => i.productId),
        ),
      ),
    ].filter((id): id is number => Number.isInteger(id));

    const [orderUsers, orderAddresses, productNames] = await Promise.all([
      orderUserIds.length > 0
        ? prisma.user.findMany({
            where: { id: { in: orderUserIds } },
            select: { id: true, name: true, mobile: true },
          })
        : Promise.resolve([]),
      orderAddressIdsSet.length > 0
        ? prisma.address.findMany({
            where: { id: { in: orderAddressIdsSet } },
            select: {
              id: true,
              village: true,
              block: true,
              city: true,
              district: true,
              stateName: true,
            },
          })
        : Promise.resolve([]),
      allProductIds.length > 0
        ? prisma.product.findMany({
            where: { id: { in: allProductIds } },
            select: { id: true, name: true },
          })
        : Promise.resolve([]),
    ]);

    const userLookup = new Map(orderUsers.map((u) => [u.id, u]));
    const productNameMap = new Map(productNames.map((p) => [p.id, p.name]));

    const data = orders.map((o: any) => {
      const usr = userLookup.get(o.userId);
      return {
        orderId: o.id,
        code: o.code || `ORD-${String(o.id).padStart(4, "0")}`,
        farmer: usr?.name ?? "—",
        mobile: usr?.mobile ?? "—",
        amount: Number(o.totalAmount ?? 0),
        status: o.status,
        items: (o.items ?? []).map((i: any) => ({
          product: productNameMap.get(i.productId) ?? "—",
          quantity: Number(i.quantity ?? 0),
          total: Number(i.total ?? 0),
        })),
        itemCount: (o.items ?? []).length,
        createdAt: o.createdAt,
      };
    });

    return { status: true, statusCode: 200, data, msg: "Orders fetched" };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      data: null,
      msg: error?.message || "Failed to fetch district orders",
    };
  }
};

export const getAdminProductStockByLocation = async (payload: {
  warehouseId?: string | number | null;
  productId?: string | number | null;
  locationId?: string | number | null;
}) => {
  try {
    const warehouseId = Number(payload.warehouseId ?? 0);
    const productId =
      payload.productId == null || payload.productId === ""
        ? null
        : Number(payload.productId);
    const locationId =
      payload.locationId == null || payload.locationId === ""
        ? null
        : Number(payload.locationId);

    if (!Number.isInteger(warehouseId) || warehouseId <= 0) {
      return {
        status: false,
        statusCode: 400,
        msg: "warehouse_id is required",
        data: null,
      };
    }

    if (productId != null && (!Number.isInteger(productId) || productId <= 0)) {
      return {
        status: false,
        statusCode: 400,
        msg: "product_id must be a valid positive integer",
        data: null,
      };
    }

    if (
      locationId != null &&
      (!Number.isInteger(locationId) || locationId <= 0)
    ) {
      return {
        status: false,
        statusCode: 400,
        msg: "location_id must be a valid positive integer",
        data: null,
      };
    }

    const result = await getOdooProductStockByLocation({
      warehouse_id: warehouseId,
      ...(productId != null ? { product_id: productId } : {}),
      ...(locationId != null ? { location_id: locationId } : {}),
    });

    return {
      status: result.success,
      statusCode: result.success ? 200 : 400,
      msg: result.message,
      data: result.data,
    };
  } catch (error) {
    console.error("Error in getAdminProductStockByLocation:", error);
    return {
      status: false,
      statusCode: 500,
      msg: "Internal server error",
      data: null,
    };
  }
};
