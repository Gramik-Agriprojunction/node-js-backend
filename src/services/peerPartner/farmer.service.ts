import { Prisma } from "@prisma/client";
import { prisma } from "../../prisma";
import { collectDescendantUserIds } from "../../utils/userHierarchy";
import {
  APP_SUPPORT_PHONE,
  APP_SUPPORT_WHATSAPP_PHONE,
  DR_KRANTI_NAME,
} from "../../config/helper";
import { getFarmerDetailService } from "../auth.service";

/** Aligns with default period in `total-sales` (this calendar month). */
const connectionMetricsOrderCreatedAtWhere = () => {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
  const end = new Date(
    now.getFullYear(),
    now.getMonth() + 1,
    0,
    23,
    59,
    59,
    999,
  );
  return { gte: start, lte: end };
};

/** Same UTC month window as `totalSales.service` `resolveTargetMonthWhere` default. */
const connectionMetricsTargetMonthWhere = (): Prisma.TargetWhereInput => {
  const now = new Date();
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

const roundConnectionMetrics = (n: number) =>
  Math.round(Number(n ?? 0) * 100) / 100;

const CONNECTION_ROLE_ALIASES: Record<string, string> = {
  PEER_PARTNER: "PP",
  PEER: "PP",
  PARTNER: "PP",
  PP: "PP",
  BSO: "BSO",
  DSO: "DSO",
  FARMER: "FARMER",
  RETAILER: "RETAILER",
};

const normalizeConnectionRoleName = (name: string | null | undefined) => {
  const u = (name ?? "").trim().toUpperCase();
  return CONNECTION_ROLE_ALIASES[u] ?? u;
};

/**
 * Per-connection-user metrics (same ideas as `total-sales` cards: orders by `createdBy`,
 * period target incentives sum, ppCount / farmerCount from direct `createdBy` children).
 */
const fetchBsoPpConnectionSalesMetrics = async (
  users: Array<{ id: number; role: { name: string | null } | null }>,
) => {
  const dsoIds = users
    .filter((u) => normalizeConnectionRoleName(u.role?.name) === "DSO")
    .map((u) => Number(u.id))
    .filter((id) => Number.isFinite(id) && id > 0);
  const bsoIds = users
    .filter((u) => normalizeConnectionRoleName(u.role?.name) === "BSO")
    .map((u) => Number(u.id))
    .filter((id) => Number.isFinite(id) && id > 0);
  const ppIds = users
    .filter((u) => normalizeConnectionRoleName(u.role?.name) === "PP")
    .map((u) => Number(u.id))
    .filter((id) => Number.isFinite(id) && id > 0);
  const creatorIds = Array.from(new Set([...bsoIds, ...ppIds]));

  const emptyFor = (roleName: string | null | undefined) => {
    const n = normalizeConnectionRoleName(roleName);
    if (n === "DSO") {
      return {
        agriInputTarget: 0,
        cattleFeedTarget: 0,
      };
    }
    if (n === "BSO") {
      return {
        total_sales: 0,
        total_earnings: 0,
        ppCount: 0,
        agriInputTarget: 0,
        cattleFeedTarget: 0,
        /** Peer-booked orders this month (`Order.createdBy` = this user). */
        orderCount: 0,
      };
    }
    if (n === "PP") {
      return {
        total_sales: 0,
        total_earnings: 0,
        farmerCount: 0,
        orderCount: 0,
      };
    }
    return {};
  };

  if (creatorIds.length === 0) {
    return { forUser: (_uid: number, roleName: string | null | undefined) => emptyFor(roleName) };
  }

  const roles = await prisma.role.findMany({
    where: { name: { in: ["PP", "FARMER"] } },
    select: { id: true, name: true },
  });
  const roleIdByName = new Map(
    roles.map((r) => [r.name.toUpperCase(), r.id] as const),
  );
  const ppRoleId = roleIdByName.get("PP");
  const farmerRoleId = roleIdByName.get("FARMER");

  const orders = await prisma.order.findMany({
    where: {
      createdBy: { in: creatorIds },
      status: { not: "CANCELLED" },
      createdAt: connectionMetricsOrderCreatedAtWhere(),
    },
    select: { totalAmount: true, createdBy: true },
  });

  const rawOrderAgg = new Map<number, { orders: number; sum: number }>();
  for (const id of creatorIds) rawOrderAgg.set(id, { orders: 0, sum: 0 });
  for (const o of orders) {
    const c = Number(o.createdBy);
    const row = rawOrderAgg.get(c);
    if (!row) continue;
    row.orders += 1;
    row.sum += Number(o.totalAmount ?? 0);
  }
  const orderAgg = new Map<number, { orders: number; sales: number }>();
  for (const [id, row] of rawOrderAgg) {
    orderAgg.set(id, {
      orders: row.orders,
      sales: roundConnectionMetrics(row.sum),
    });
  }

  const targets = await prisma.target.findMany({
    where: {
      userId: { in: creatorIds },
      ...connectionMetricsTargetMonthWhere(),
    },
    select: { userId: true, incentiveEarned: true },
  });
  const earnings = new Map<number, number>();
  for (const id of creatorIds) earnings.set(id, 0);
  for (const t of targets) {
    const uid = Number(t.userId);
    if (!earnings.has(uid)) continue;
    earnings.set(
      uid,
      roundConnectionMetrics(
        (earnings.get(uid) ?? 0) + Number(t.incentiveEarned ?? 0),
      ),
    );
  }

  const targetBreakdownUserIds = Array.from(new Set([...dsoIds, ...bsoIds]));
  const targetBreakdownByUser = new Map<
    number,
    { agriInputTarget: number; cattleFeedTarget: number }
  >();
  for (const uid of targetBreakdownUserIds) {
    targetBreakdownByUser.set(uid, { agriInputTarget: 0, cattleFeedTarget: 0 });
  }
  if (targetBreakdownUserIds.length > 0) {
    const targetBreakdownRows = await prisma.target.findMany({
      where: {
        userId: { in: targetBreakdownUserIds },
        ...connectionMetricsTargetMonthWhere(),
      },
      select: {
        userId: true,
        myAgriInputTarget: true,
        myCattleFeedTarget: true,
      },
    });
    for (const row of targetBreakdownRows) {
      const uid = Number(row.userId);
      if (!targetBreakdownByUser.has(uid)) continue;
      const prev = targetBreakdownByUser.get(uid)!;
      targetBreakdownByUser.set(uid, {
        agriInputTarget: roundConnectionMetrics(
          prev.agriInputTarget + Number(row.myAgriInputTarget ?? 0),
        ),
        cattleFeedTarget: roundConnectionMetrics(
          prev.cattleFeedTarget + Number(row.myCattleFeedTarget ?? 0),
        ),
      });
    }
  }

  const ppCountByBso = new Map<number, number>();
  for (const id of bsoIds) ppCountByBso.set(id, 0);
  if (bsoIds.length > 0 && ppRoleId) {
    const pps = await prisma.user.findMany({
      where: {
        createdBy: { in: bsoIds },
        roleId: ppRoleId,
        deletedAt: null,
      },
      select: { createdBy: true },
    });
    for (const row of pps) {
      const b = Number(row.createdBy);
      ppCountByBso.set(b, (ppCountByBso.get(b) ?? 0) + 1);
    }
  }

  const farmerCountByPp = new Map<number, number>();
  for (const id of ppIds) farmerCountByPp.set(id, 0);
  if (ppIds.length > 0 && farmerRoleId) {
    const farmers = await prisma.user.findMany({
      where: {
        createdBy: { in: ppIds },
        roleId: farmerRoleId,
        deletedAt: null,
      },
      select: { createdBy: true },
    });
    for (const row of farmers) {
      const p = Number(row.createdBy);
      farmerCountByPp.set(p, (farmerCountByPp.get(p) ?? 0) + 1);
    }
  }

  return {
    forUser: (uid: number, roleName: string | null | undefined) => {
      const n = normalizeConnectionRoleName(roleName);
      if (n === "DSO") {
        const breakdown = targetBreakdownByUser.get(uid) ?? {
          agriInputTarget: 0,
          cattleFeedTarget: 0,
        };
        return {
          agriInputTarget: breakdown.agriInputTarget,
          cattleFeedTarget: breakdown.cattleFeedTarget,
        };
      }
      if (n === "BSO") {
        const agg = orderAgg.get(uid) ?? { orders: 0, sales: 0 };
        const breakdown = targetBreakdownByUser.get(uid) ?? {
          agriInputTarget: 0,
          cattleFeedTarget: 0,
        };
        return {
          total_sales: agg.sales,
          total_earnings: earnings.get(uid) ?? 0,
          ppCount: ppCountByBso.get(uid) ?? 0,
          agriInputTarget: breakdown.agriInputTarget,
          cattleFeedTarget: breakdown.cattleFeedTarget,
          orderCount: agg.orders,
        };
      }
      if (n === "PP") {
        const agg = orderAgg.get(uid) ?? { orders: 0, sales: 0 };
        return {
          total_sales: agg.sales,
          total_earnings: earnings.get(uid) ?? 0,
          farmerCount: farmerCountByPp.get(uid) ?? 0,
          orderCount: agg.orders,
        };
      }
      return {};
    },
  };
};

type PaginationQuery = {
  page?: number;
  limit?: number;
  search?: string;
};

type EnrichedPP = {
  id: number;
  name: string | null; // ✅ Fix: Prisma returns string | null
  mobile: string | null; // ✅ Fix: same
  email: string | null;
  orderCount: number;
  address: { userId: number; address: string } | null;
  location: object | null;
};

type PaginatedResult = {
  data: EnrichedPP[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
};

type ServiceResponse =
  | { status: true; statusCode: 200; msg: string; data: PaginatedResult }
  | { status: false; statusCode: 500; msg: string; data: null };

export const getPeerPartnerFarmersService = async (
  createdById: number,
  query: { page?: number; limit?: number; search?: string },
) => {
  try {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(query.limit) || 10));
    const skip = (page - 1) * limit;

    const farmerRole = await prisma.role.findFirst({
      where: { name: "FARMER" },
      select: { id: true },
    });

    const where: any = {
      createdBy: createdById,
      deletedAt: null,
    };

    if (farmerRole) {
      where.roleId = farmerRole.id;
    }

    const search = (query.search ?? "").toString().trim();
    if (search) {
      where.OR = [
        { name: { contains: search, mode: "insensitive" } },
        { mobile: { contains: search } },
      ];
    }

    const [items, total] = await Promise.all([
      prisma.user.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
        include: {
          location: true,
          cattleCount: true,
          land: true,
          referral: true,
          userCrops: {
            include: {
              crop: {
                select: {
                  id: true,
                  name: true,
                  seasons: {
                    select: {
                      season: true,
                    },
                  },
                },
              },
            },
            orderBy: { id: "desc" },
          },
        },
      }),
      prisma.user.count({ where }),
    ]);

    const farmerIds = items.map((item) => item.id);

    const [addresses, orderCounts] = farmerIds.length
      ? await Promise.all([
          prisma.address.findMany({
            where: { userId: { in: farmerIds }, isDefault: true },
            orderBy: { id: "asc" },
            select: {
              userId: true,
              address: true,
            },
          }),
          prisma.order.groupBy({
            by: ["userId"],
            where: { userId: { in: farmerIds } },
            _count: { _all: true },
          }),
        ])
      : [[], []];

    const addressMap = new Map<number, any>();
    for (const addr of addresses) {
      if (!addressMap.has(addr.userId)) {
        addressMap.set(addr.userId, addr);
      }
    }

    const orderCountMap = new Map<number, number>();
    for (const row of orderCounts) {
      if (row.userId != null) {
        orderCountMap.set(row.userId, row._count._all);
      }
    }

    const enrichedItems = items.map((item: any) => {
      const addr = addressMap.get(item.id);
      return {
        id: item.id,
        name: item.name,
        mobile: item.mobile,
        email: item.email ?? null,
        source: item.source ?? null,
        status: item.status,
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
        image: null,
        orderCount: orderCountMap.get(item.id) ?? 0,
        address: addr?.address ?? null,
        location: item.location
          ? {
              lat: item.location.lat,
              long: item.location.long,
              fullAddress: item.location.fullAddress,
              state: item.location.state,
              district: item.location.district,
              block: item.location.block,
              pin: item.location.pin,
              village: item.location.village,
            }
          : null,
        cattleCount: item.cattleCount
          ? {
              cow: item.cattleCount.cow ?? 0,
              buffalo: item.cattleCount.buffalo ?? 0,
              goat: item.cattleCount.goat ?? 0,
              other: item.cattleCount.other ?? 0,
            }
          : null,
        land: item.land
          ? {
              lat: item.land.lat,
              long: item.land.long,
              crop: item.land.crop,
              sowingArea: item.land.sowingArea,
              area: item.land.area,
            }
          : null,
        referral: item.referral
          ? {
              referredBy: item.referral.referredBy
                ? Number(item.referral.referredBy)
                : null,
              code: item.referral.code ?? null,
            }
          : null,
        crops: (item.userCrops ?? []).map((crop: any) => ({
          cropId: crop.cropId,
          cropName: crop.crop?.name ?? null,
          seasons: (crop.crop?.seasons ?? []).map((s: any) => s.season),
          sowingDate: crop.sowingDate
            ? new Date(crop.sowingDate).toISOString().split("T")[0]
            : null,
          sowingArea: crop.sowingArea,
          isCurrent: crop.isCurrent,
          variety: crop.variety,
          seedRate: crop.seedRate,
        })),
      };
    });

    return {
      status: true,
      statusCode: 200,
      msg: "Farmers fetched successfully",
      data: {
        data: enrichedItems,
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      msg: error?.message || "Failed to fetch farmers",
      data: null,
    };
  }
};

export const getAllPeerPartnerPPService = async (
  query: PaginationQuery,
): Promise<ServiceResponse> => {
  try {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(query.limit) || 10));
    const skip = (page - 1) * limit;

    const ppRole = await prisma.role.findFirst({
      where: { name: "PP" },
      select: { id: true },
    });

    if (!ppRole) {
      return {
        status: true,
        statusCode: 200,
        msg: "Peer partners fetched successfully",
        data: { data: [], total: 0, page, limit, totalPages: 0 },
      };
    }

    const search = (query.search ?? "").toString().trim();

    const where = {
      deletedAt: null as null,
      roleId: ppRole.id,
      ...(search && {
        OR: [
          { name: { contains: search, mode: "insensitive" as const } },
          { mobile: { contains: search } },
        ],
      }),
    };

    const [items, total] = await Promise.all([
      prisma.user.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
        include: { location: true },
      }),
      prisma.user.count({ where }),
    ]);

    const ppIds = items.map((item) => item.id);

    const [addresses, orderCounts] =
      ppIds.length > 0
        ? await Promise.all([
            prisma.address.findMany({
              where: { userId: { in: ppIds }, isDefault: true },
              select: { userId: true, address: true },
            }),
            prisma.order.groupBy({
              by: ["userId"],
              where: { userId: { in: ppIds } },
              _count: { _all: true },
            }),
          ])
        : ([] as unknown as [
            { userId: number; address: string }[],
            { userId: number | null; _count: { _all: number } }[],
          ]);

    const addressMap = new Map(addresses.map((addr) => [addr.userId, addr]));

    const orderCountMap = new Map<number, number>(
      orderCounts
        .filter(
          (row): row is typeof row & { userId: number } => row.userId != null,
        )
        .map((row) => [row.userId, row._count._all]),
    );

    const enrichedItems: EnrichedPP[] = items.map((item) => ({
      id: item.id,
      name: item.name,
      mobile: item.mobile,
      email: item.email ?? null,
      orderCount: orderCountMap.get(item.id) ?? 0,
      address: addressMap.get(item.id) ?? null,
      location: item.location ?? null,
    }));

    return {
      status: true,
      statusCode: 200,
      msg: "Peer partners fetched successfully",
      data: {
        data: enrichedItems,
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : "Failed to fetch peer partners";
    return { status: false, statusCode: 500, msg: message, data: null };
  }
};

export const getFarmersList = async (query: {
  page?: number;
  limit?: number;
  search?: string;
  roleName?: string;
  roleId?: number;
}) => {
  try {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(10, Math.max(1, Number(query.limit) || 10));
    const skip = (page - 1) * limit;

    let creatorRoleId: number | undefined;

    if (query.roleId) {
      creatorRoleId = Number(query.roleId);
    } else if (query.roleName) {
      const role = await prisma.role.findFirst({
        where: { name: query.roleName.toUpperCase().trim() },
        select: { id: true },
      });
      creatorRoleId = role?.id;
    } else {
      const ppUserRole = await prisma.role.findFirst({
        where: { name: "PP" },
        select: { id: true },
      });
      creatorRoleId = ppUserRole?.id;
    }

    const creatorUsers = await prisma.user.findMany({
      where: { deletedAt: null, roleId: creatorRoleId },
      select: { id: true },
    });
    const creatorIds = creatorUsers.map((user) => user.id);

    const farmerRole = await prisma.role.findFirst({
      where: { name: "FARMER" },
      select: { id: true },
    });

    const baseWhere: any = {
      deletedAt: null,
      roleId: farmerRole?.id,
      createdBy: { in: creatorIds },
    };

    const where: any = { ...baseWhere };
    const search = (query.search ?? "").toString().trim();
    if (search) {
      where.OR = [
        { name: { contains: search, mode: "insensitive" } },
        { mobile: { contains: search } },
      ];
    }

    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);

    const todayEnd = new Date();
    todayEnd.setHours(23, 59, 59, 999);

    const [itemsFarmers, total, totalOnboarded, todayOnboarded] =
      await Promise.all([
        prisma.user.findMany({
          where,
          orderBy: { createdAt: "desc" },
          skip,
          take: limit,
          include: {
            location: true,
            createdByUser: {
              select: { id: true, name: true, mobile: true },
            },
          },
        }),
        prisma.user.count({ where }),
        prisma.user.count({ where: baseWhere }),
        prisma.user.count({
          where: {
            ...baseWhere,
            createdAt: { gte: todayStart, lte: todayEnd },
          },
        }),
      ]);

    return {
      status: true,
      statusCode: 200,
      msg: "Farmers fetched successfully",
      data: {
        data: itemsFarmers,
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
        totalOnboarded,
        todayOnboarded,
      },
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      msg: error?.message || "Failed to fetch farmers",
      data: null,
    };
  }
};

export const getPeerPartnerConnectionsService = async (
  createdById: number,
  userType?: string,
  opts?: { directChildrenOnly?: boolean },
) => {
  try {
    const roleRaw = String(userType ?? "")
      .trim()
      .toUpperCase();
    const roleAliasMap: Record<string, string> = {
      PEER_PARTNER: "PP",
      PEER: "PP",
      PARTNER: "PP",
      RETAILER: "RETAILER",
      DSO: "DSO",
      BSO: "BSO",
      PP: "PP",
      FARMER: "FARMER",
    };
    const roleName = roleAliasMap[roleRaw] ?? roleRaw;

    const roleClause = roleName
      ? {
          role: {
            name: { equals: roleName, mode: "insensitive" as const },
          },
        }
      : null;

    let where: Prisma.UserWhereInput;

    if (opts?.directChildrenOnly) {
      /** नेस्टेड / connection-detail: सिर्फ अगला लेवल। */
      where = {
        createdBy: createdById,
        deletedAt: null,
        ...(roleClause ?? {}),
      };
    } else {
      /** `GET /connections`: पूरी ट्री (सभी डिसेंडेंट्स)। */
      const descendantIds = await collectDescendantUserIds(createdById);
      if (descendantIds.length === 0) {
        return {
          status: true,
          statusCode: 200,
          msg: "Connections fetched successfully",
          data: [],
        };
      }
      where = {
        id: { in: descendantIds },
        deletedAt: null,
        ...(roleClause ?? {}),
      };
    }

    const users = await prisma.user.findMany({
      where,
      select: {
        id: true,
        name: true,
        mobile: true,
        email: true,
        createdBy: true,
        role: { select: { name: true } },
      },
      orderBy: { id: "desc" },
    });

    const salesMetrics = await fetchBsoPpConnectionSalesMetrics(users);

    const dataRaw = await Promise.all(
      users.map(async (u) => {
        const uid = Number(u.id);
        const roleLabel = u.role?.name ?? null;
        const salesExtra = salesMetrics.forUser(uid, roleLabel);
        const profile = await getFarmerDetailService(createdById, uid);
        if (profile?.status && profile.data) {
          return {
            userId: uid,
            role: roleLabel,
            createdBy: u.createdBy ?? null,
            ...profile.data,
            ...salesExtra,
          };
        }
        return {
          userId: uid,
          role: roleLabel,
          createdBy: u.createdBy ?? null,
          name: u.name ?? null,
          email: u.email ?? null,
          phone: u.mobile ?? null,
          isAddressAdded: false,
          location: null,
          cattleCount: null,
          land: null,
          crops: [],
          isCropAdded: false,
          notificationCount: 0,
          orderCount: 0,
          followerCount: 0,
          followingCount: 0,
          postCount: 0,
          referral: null,
          krishiSaathi: {
            name: DR_KRANTI_NAME,
            contact: APP_SUPPORT_PHONE,
            whatsapp: APP_SUPPORT_WHATSAPP_PHONE,
          },
          support: APP_SUPPORT_PHONE,
          ...salesExtra,
        };
      }),
    );
    const data = dataRaw.filter(Boolean);

    return {
      status: true,
      statusCode: 200,
      msg: "Connections fetched successfully",
      data,
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      msg: error?.message || "Failed to fetch connections",
      data: null,
    };
  }
};

export const getPeerPartnerConnectionDetailService = async (
  loggedInUserId: number,
  connectionId: number,
) => {
  try {
    if (!Number.isFinite(connectionId) || connectionId <= 0) {
      return {
        status: false,
        statusCode: 400,
        msg: "Valid connection_id is required",
        data: null,
      };
    }

    const target = await prisma.user.findFirst({
      where: { id: connectionId, deletedAt: null },
      select: {
        id: true,
        createdBy: true,
        role: { select: { name: true } },
      },
    });

    if (!target) {
      return {
        status: false,
        statusCode: 404,
        msg: "Connection not found",
        data: null,
      };
    }

    const downline = await collectDescendantUserIds(loggedInUserId);
    if (!downline.includes(connectionId)) {
      return {
        status: false,
        statusCode: 403,
        msg: "You can only view connections in your hierarchy",
        data: null,
      };
    }

    /**
     * Same HTTP body shape as `GET /peer-partner/connections`: `data` is the array only.
     * Rows = direct children of `connection_id` (nested list); caller must sit above `connection_id` in the tree.
     */
    const nested = await getPeerPartnerConnectionsService(connectionId, undefined, {
      directChildrenOnly: true,
    });
    const listData =
      nested.status && Array.isArray(nested.data) ? nested.data : [];

    return {
      status: true,
      statusCode: 200,
      msg: "Connection detail fetched successfully",
      data: listData,
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      msg: error?.message || "Failed to fetch connection detail",
      data: null,
    };
  }
};

export const deletePeerPartnerConnectionService = async (
  createdById: number,
  connectionUserId: number,
) => {
  try {
    const existing = await prisma.user.findFirst({
      where: {
        id: connectionUserId,
        deletedAt: null,
      },
      select: { id: true, createdBy: true },
    });

    if (!existing) {
      return {
        status: false,
        statusCode: 404,
        msg: "User not found",
        data: null,
      };
    }

    if (Number(existing.createdBy) !== Number(createdById)) {
      return {
        status: false,
        statusCode: 403,
        msg: "You can only remove connections that you created",
        data: null,
      };
    }

    await prisma.user.update({
      where: { id: connectionUserId },
      data: { deletedAt: new Date() },
    });

    return {
      status: true,
      statusCode: 200,
      msg: "Connection deleted successfully",
      data: null,
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      msg: error?.message || "Failed to delete connection",
      data: null,
    };
  }
};
