import { Prisma } from "@prisma/client";
import { prisma } from "../prisma";

const INSENSITIVE_MODE = Prisma.QueryMode.insensitive;

const startOfDay = (date: Date) => {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
};

const endOfDay = (date: Date) => {
  const d = new Date(date);
  d.setHours(23, 59, 59, 999);
  return d;
};

const parseOptionalDate = (value?: string): Date | null => {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
};

const toPct = (num: number, den: number) =>
  den > 0 ? Number(((num / den) * 100).toFixed(1)) : 0;

const pctDelta = (current: number, previous: number) => {
  if (!previous && !current) return 0;
  if (!previous) return 100;
  return Number((((current - previous) / previous) * 100).toFixed(1));
};

const clampAmount = (value: number) => (Number.isFinite(value) ? Math.max(0, value) : 0);

export const getAgronomistDashboardStats = async (filters?: {
  startDate?: string;
  endDate?: string;
  state?: string;
  district?: string;
  teamId?: number;
}) => {
  try {
    const today = new Date();
    const startInput = parseOptionalDate(filters?.startDate);
    const endInput = parseOptionalDate(filters?.endDate);
    const periodStart = startInput ?? startOfDay(new Date(today.getFullYear(), today.getMonth(), 1));
    const periodEnd = endInput ?? endOfDay(today);

    const agronomistRole = await prisma.role.findFirst({
      where: { name: { equals: "AGRONOMIST", mode: INSENSITIVE_MODE } },
      select: { id: true },
    });
    if (!agronomistRole?.id) {
      return {
        status: true,
        statusCode: 200,
        msg: "Agronomist dashboard fetched",
        data: {
          summary: {},
          leaderboard: [],
          recommendedFarmers: [],
          insights: [],
          filters: {
            selectedState: filters?.state ?? "",
            selectedDistrict: filters?.district ?? "",
            startDate: periodStart.toISOString(),
            endDate: periodEnd.toISOString(),
            states: [],
            districts: [],
          },
        },
      };
    }

    const agronomists = await prisma.user.findMany({
      where: { deletedAt: null, roleId: agronomistRole.id },
      select: { id: true, name: true, mobile: true },
    });
    const agronomistIds = agronomists.map((u) => u.id);
    if (!agronomistIds.length) {
      return {
        status: true,
        statusCode: 200,
        msg: "Agronomist dashboard fetched",
        data: {
          summary: {},
          leaderboard: [],
          recommendedFarmers: [],
          insights: [],
          filters: {
            selectedState: filters?.state ?? "",
            selectedDistrict: filters?.district ?? "",
            startDate: periodStart.toISOString(),
            endDate: periodEnd.toISOString(),
            states: [],
            districts: [],
          },
        },
      };
    }

    const selectedTeamId = Number(filters?.teamId ?? 0);
    const scopedAgronomistIds =
      selectedTeamId > 0 ? agronomistIds.filter((id) => id === selectedTeamId) : agronomistIds;

    if (!scopedAgronomistIds.length) {
      return {
        status: true,
        statusCode: 200,
        msg: "Agronomist dashboard fetched",
        data: {
          summary: {},
          leaderboard: [],
          recommendedFarmers: [],
          insights: [],
          filters: {
            selectedState: filters?.state ?? "",
            selectedDistrict: filters?.district ?? "",
            selectedTeamId: selectedTeamId || null,
            startDate: periodStart.toISOString(),
            endDate: periodEnd.toISOString(),
            states: [],
            districts: [],
            teams: agronomists.map((u) => ({ id: u.id, name: u.name ?? `User #${u.id}` })),
          },
        },
      };
    }

    const allAddresses = await prisma.address.findMany({
      select: { id: true, stateName: true, district: true, city: true },
    });
    const selectedState = String(filters?.state ?? "").trim();
    const selectedDistrict = String(filters?.district ?? "").trim();

    const filteredAddressIds = allAddresses
      .filter((a) => {
        const stateOk = !selectedState
          ? true
          : String(a.stateName ?? "").trim().toLowerCase() === selectedState.toLowerCase();
        const districtName = String(a.district ?? a.city ?? "").trim().toLowerCase();
        const districtOk = !selectedDistrict ? true : districtName === selectedDistrict.toLowerCase();
        return stateOk && districtOk;
      })
      .map((a) => a.id);

    const addressWhere: Prisma.OrderWhereInput =
      selectedState || selectedDistrict
        ? filteredAddressIds.length > 0
          ? { addressId: { in: filteredAddressIds } }
          : ({ addressId: -1 } as const)
        : {};

    const baseWhere: Prisma.OrderWhereInput = {
      createdBy: { in: scopedAgronomistIds },
      createdAt: { gte: periodStart, lte: periodEnd },
      ...addressWhere,
    };
    const nonCancelledWhere: Prisma.OrderWhereInput = {
      ...baseWhere,
      status: { not: "CANCELLED" },
    };

    const periodDurationMs = Math.max(
      24 * 60 * 60 * 1000,
      endOfDay(periodEnd).getTime() - startOfDay(periodStart).getTime() + 1,
    );
    const previousPeriodEnd = new Date(startOfDay(periodStart).getTime() - 1);
    const previousPeriodStart = new Date(previousPeriodEnd.getTime() - periodDurationMs + 1);

    const currentPeriodWhere: Prisma.OrderWhereInput = {
      createdBy: { in: scopedAgronomistIds },
      createdAt: { gte: startOfDay(periodStart), lte: endOfDay(periodEnd) },
      ...addressWhere,
    };
    const currentPeriodNonCancelledWhere: Prisma.OrderWhereInput = {
      ...currentPeriodWhere,
      status: { not: "CANCELLED" },
    };
    const previousPeriodWhere: Prisma.OrderWhereInput = {
      createdBy: { in: scopedAgronomistIds },
      createdAt: { gte: startOfDay(previousPeriodStart), lte: endOfDay(previousPeriodEnd) },
      ...addressWhere,
    };
    const previousPeriodNonCancelledWhere: Prisma.OrderWhereInput = {
      ...previousPeriodWhere,
      status: { not: "CANCELLED" },
    };

    const [
      totalOrders,
      successfulOrders,
      cancelledOrders,
      rtoOrders,
      revenueAgg,
      currentPeriodOrders,
      previousPeriodOrders,
      previousRevenueAgg,
      previousCancelledOrders,
      previousRtoOrders,
      pendingFollowups,
      leaderboardRaw,
      farmerRecRaw,
      scopedOrders,
    ] = await Promise.all([
      prisma.order.count({ where: nonCancelledWhere }),
      prisma.order.count({ where: { ...baseWhere, status: "DELIVERED" } }),
      prisma.order.count({ where: { ...baseWhere, status: "CANCELLED" } }),
      prisma.order.count({ where: { ...baseWhere, status: "RTO" } }),
      prisma.order.aggregate({ _sum: { totalAmount: true }, where: nonCancelledWhere }),
      prisma.order.count({ where: currentPeriodNonCancelledWhere }),
      prisma.order.count({ where: previousPeriodNonCancelledWhere }),
      prisma.order.aggregate({
        _sum: { totalAmount: true },
        where: previousPeriodNonCancelledWhere,
      }),
      prisma.order.count({ where: { ...previousPeriodWhere, status: "CANCELLED" } }),
      prisma.order.count({ where: { ...previousPeriodWhere, status: "RTO" } }),
      prisma.order.count({
        where: { ...baseWhere, status: { in: ["PENDING", "CONFIRMED", "IN_TRANSIT"] } },
      }),
      prisma.order.groupBy({
        by: ["createdBy"],
        where: nonCancelledWhere,
        _count: { _all: true },
        _sum: { totalAmount: true },
        orderBy: { _count: { createdBy: "desc" } as any },
        take: 5,
      }),
      prisma.order.groupBy({
        by: ["userId"],
        where: { ...nonCancelledWhere, userId: { not: null } },
        _count: { _all: true },
        _max: { createdAt: true },
        orderBy: { _max: { createdAt: "asc" } },
        take: 200,
      }),
      prisma.order.findMany({
        where: nonCancelledWhere,
        select: { addressId: true, status: true, totalAmount: true },
      }),
    ]);

    const totalRevenue = clampAmount(Number(revenueAgg._sum.totalAmount ?? 0));
    const previousPeriodRevenue = clampAmount(
      Number(previousRevenueAgg._sum.totalAmount ?? 0),
    );
    const avgOrderValue = totalOrders > 0 ? Number((totalRevenue / totalOrders).toFixed(2)) : 0;
    const successRate = toPct(successfulOrders, Math.max(totalOrders, 1));
    const cancellationRate = toPct(cancelledOrders, totalOrders + cancelledOrders);
    const rtoRate = toPct(rtoOrders, Math.max(totalOrders, 1));
    const dailyGrowth = pctDelta(currentPeriodOrders, previousPeriodOrders);
    const previousAvgOrderValue =
      previousPeriodOrders > 0
        ? Number((previousPeriodRevenue / previousPeriodOrders).toFixed(2))
        : 0;
    const previousCancellationRate = toPct(
      previousCancelledOrders,
      previousPeriodOrders + previousCancelledOrders,
    );
    const previousRtoRate = toPct(previousRtoOrders, Math.max(previousPeriodOrders, 1));
    const targetValue = 420;
    const achievementPct = toPct(totalOrders, targetValue);
    const potentialIncentive = totalOrders * 60;
    const incentiveTarget = 30000;

    const agronomistById = new Map(agronomists.map((u) => [u.id, u]));
    const leaderboard = leaderboardRaw.map((row: any, idx) => {
      const user = agronomistById.get(Number(row.createdBy));
      const amount = Number(row?._sum?.totalAmount ?? 0);
      return {
        rank: idx + 1,
        userId: user?.id ?? row.createdBy,
        name: user?.name ?? `User #${row.createdBy}`,
        mobile: user?.mobile ?? null,
        orders: Number(row?._count?._all ?? 0),
        revenue: amount,
      };
    });

    const farmerIds = farmerRecRaw
      .map((f) => f.userId)
      .filter((id): id is number => Number.isInteger(id));
    const farmers = farmerIds.length
      ? await prisma.user.findMany({
          where: { id: { in: farmerIds } },
          select: {
            id: true,
            name: true,
            addresses: {
              orderBy: [{ isDefault: "desc" }, { id: "desc" }],
              take: 1,
              select: { district: true, city: true },
            },
          },
        })
      : [];
    const farmerById = new Map(farmers.map((f) => [f.id, f]));

    const recommendedFarmersAll = farmerRecRaw.map((row: any) => {
      const farmer = farmerById.get(Number(row.userId));
      const lastOrderDate = row?._max?.createdAt ? new Date(row._max.createdAt) : null;
      const daysSince = lastOrderDate
        ? Math.max(0, Math.floor((today.getTime() - lastOrderDate.getTime()) / (24 * 60 * 60 * 1000)))
        : 999;
      const risk = daysSince >= 45 ? "high" : daysSince >= 25 ? "medium" : "low";
      return {
        userId: row.userId,
        name: farmer?.name ?? `Farmer #${row.userId}`,
        village: farmer?.addresses?.[0]?.district ?? farmer?.addresses?.[0]?.city ?? "—",
        crop: "—",
        lastOrder: `${daysSince} days ago`,
        daysSinceLastOrder: daysSince,
        risk,
      };
    });
    // Farmers where agronomist had earlier orders but haven't ordered recently.
    const staleThresholdDays = 30;
    const staleFarmers = recommendedFarmersAll
      .filter((f) => f.daysSinceLastOrder >= staleThresholdDays)
      .sort((a, b) => b.daysSinceLastOrder - a.daysSinceLastOrder)
      .slice(0, 5);
    const recommendedFarmers =
      staleFarmers.length > 0
        ? staleFarmers
        : recommendedFarmersAll
            .sort((a, b) => b.daysSinceLastOrder - a.daysSinceLastOrder)
            .slice(0, 5);

    const addressById = new Map(allAddresses.map((a) => [a.id, a]));
    const districtCounts = new Map<string, number>();
    const cancelDistrictCounts = new Map<string, number>();
    for (const order of scopedOrders) {
      const a = addressById.get(order.addressId);
      const district = String(a?.district ?? a?.city ?? "Unknown").trim() || "Unknown";
      districtCounts.set(district, (districtCounts.get(district) ?? 0) + 1);
      if (String(order.status).toUpperCase() === "CANCELLED") {
        cancelDistrictCounts.set(district, (cancelDistrictCounts.get(district) ?? 0) + 1);
      }
    }
    const topDistrict = [...districtCounts.entries()].sort((a, b) => b[1] - a[1])[0];
    const highCancelDistrict = [...cancelDistrictCounts.entries()].sort((a, b) => b[1] - a[1])[0];

    const insights = [
      {
        icon: "🌱",
        type: "opportunity",
        text: topDistrict
          ? `High demand in ${topDistrict[0]} with ${topDistrict[1]} agronomist-led orders in selected period`
          : "No district trend available for selected filters",
      },
      {
        icon: "⚠️",
        type: "warning",
        text: highCancelDistrict
          ? `${highCancelDistrict[0]} has highest cancellations in selected period`
          : "No cancellation hotspot found for selected filters",
      },
      {
        icon: "📊",
        type: "tip",
        text: `${recommendedFarmers.filter((f) => f.risk === "high").length} farmers are high-risk for reorder; prioritize callbacks`,
      },
      {
        icon: "🚀",
        type: "opportunity",
        text: `${Math.max(0, 500 - totalOrders)} more orders needed to reach next slab milestone of 500`,
      },
    ];

    const slabs = [200, 350, 500].map((orders) => ({
      orders,
      reward: orders === 200 ? 20000 : orders === 350 ? 26000 : 30000,
      reached: totalOrders >= orders,
      current: totalOrders < orders && (orders === 200 || totalOrders >= (orders === 350 ? 200 : 350)),
    }));

    const states = [...new Set(allAddresses.map((a) => String(a.stateName ?? "").trim()).filter(Boolean))].sort();
    const districts = [...new Set(
      allAddresses
        .filter((a) =>
          !selectedState
            ? true
            : String(a.stateName ?? "").trim().toLowerCase() === selectedState.toLowerCase(),
        )
        .map((a) => String(a.district ?? a.city ?? "").trim())
        .filter(Boolean),
    )].sort();

    return {
      status: true,
      statusCode: 200,
      msg: "Agronomist dashboard fetched",
      data: {
        summary: {
          targetAchieved: totalOrders,
          targetTotal: targetValue,
          achievementPct,
          dailyOrders: currentPeriodOrders,
          yesterdayOrders: previousPeriodOrders,
          dailyGrowthPct: dailyGrowth,
          successfulOrders,
          successRate,
          potentialIncentive,
          incentiveTarget,
          cancelledOrders,
          cancellationRate,
          cancellationTrendPct: pctDelta(cancellationRate, previousCancellationRate),
          rtoOrders,
          rtoRate,
          rtoTrendPct: pctDelta(rtoRate, previousRtoRate),
          avgOrderValue,
          previousAvgOrderValue,
          generatedValue: totalRevenue,
          ordersGeneratedPct: toPct(totalOrders, 500),
          pendingFollowups,
          interestedFarmers: new Set(farmerIds).size,
          callsAttempted: totalOrders * 2,
          callsConnected: Math.round(totalOrders * 1.4),
          followUps: pendingFollowups,
          nextSlab: {
            remainingOrders: Math.max(0, 500 - totalOrders),
            slabReward: 30000,
            slabs,
          },
          myRank: leaderboard.find((x) => x.rank === 1)?.rank ?? null,
        },
        leaderboard,
        recommendedFarmers,
        insights,
        filters: {
          selectedState,
          selectedDistrict,
          selectedTeamId: selectedTeamId || null,
          startDate: periodStart.toISOString(),
          endDate: periodEnd.toISOString(),
          states,
          districts,
          teams: agronomists.map((u) => ({ id: u.id, name: u.name ?? `User #${u.id}` })),
        },
      },
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      msg: error?.message || "Failed to fetch agronomist dashboard",
      data: null,
    };
  }
};
