import { prisma } from "../../prisma";
import { Prisma } from "@prisma/client";
import { collectDescendantUserIds } from "../../utils/userHierarchy";

const startOfDay = (d: Date) => {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
};
const startOfMonth = (d: Date) => {
  const x = new Date(d.getFullYear(), d.getMonth(), 1, 0, 0, 0, 0);
  return x;
};
const endOfMonth = (d: Date) => {
  const x = new Date(d.getFullYear(), d.getMonth() + 1, 0, 23, 59, 59, 999);
  return x;
};
const startOfMonthUtc = (d: Date) =>
  new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1, 0, 0, 0, 0));
const endOfMonthUtc = (d: Date) =>
  new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0, 23, 59, 59, 999),
  );

export interface DashboardData {
  numberOfNotifications: number;
  pp_wallet: number;
  total_earning: number;
  todaySales: number;
  totalSales: number;
  agriInputTarget: number;
  cattleFeedTarget: number;
  agriInputAchievedTarget: number;
  cattleFeedAchievedTarget: number;
  thisMonthTarget: {
    name: string;
    month: string;
    target: string;
    achieved: string;
    Reward: string;
    type: string;
    Incentive: string;
  }[];
  thisMonthTargetValue: number;
  thisMonthCommission: number;
  thisMonthCommissionType: "PERCENTAGE" | "FLAT" | null;
  thisMonthAchievedPercentage: number;
  lastMonthSales: number;
  lastMonthTarget: {
    name: string;
    month: string;
    target: string;
    achieved: string;
    Reward: string;
    type: string;
    Incentive: string;
  }[];
  lastMonthTargetValue: number;
  lastMonthCommission: number;
  lastMonthCommissionType: "PERCENTAGE" | "FLAT" | null;
  totalOrders: number;
  /** Orders created today (same scope as `todaySales`, excludes CANCELLED). */
  todayOrderCount: number;
  /** Orders created this calendar month (same scope as `thisMonthSales`, excludes CANCELLED). */
  thisMonthOrderCount: number;
  pendingOrders: number;
  deliveredOrders: number;
  backlogs: number;
  creditUtilized: number;
  totalMeetings: number;
  observations: number;
  totalTrails: number;
  /** Direct BSOs you created whose `createdAt` falls in this calendar month (DSO cards). */
  bsoCount: number;
  /** Direct PPs you created whose `createdAt` falls in this calendar month (BSO/DSO cards). */
  ppCount: number;
  /** Direct farmers you created whose `createdAt` falls in this calendar month (farmer card). */
  totalFarmers: number;
  /** This month `targets.incentive_earned` rolled up for dashboard cards (non-order metrics). */
  targetCardIncentives: {
    meeting: number;
    trial: number;
    /** `metricType` user_onboarding — shown only for PP; BSO/DSO see 0 on farmer card. */
    farmerOnboarding: number;
    ppOnboarding: number;
    bsoOnboarding: number;
  };
  /** Gross order value this calendar month (same scope as revenue target progress). */
  thisMonthSales: number;
  /** Sum of all `targets.incentive_earned` for this month + PP excess-sales bonus (not double-counted in rows). */
  thisMonthTotalEarning: number;
  /** This-month `targets` rows summed by onboarding metric (for dashboard cards). */
  onboardingTargetMetrics: {
    /** `farmer_onboarding` / `user_onboarding` — card `assignTarget`; achieved = `totalFarmers` (this month). */
    farmer: { target: number };
    bso: { target: number; achievedTarget: number };
    pp: { target: number; achievedTarget: number };
  };
  /** This-month `targets` rows for meeting / trial metrics (`user_meeting`, `trial_demo`, etc.). */
  meetingTrialTargetMetrics: {
    /** `achievedTarget` null = no non-null `achieved_target` in DB for that bucket — use live counts on cards. */
    meeting: { target: number; achievedTarget: number | null };
    trial: { target: number; achievedTarget: number | null };
  };
}

export const getDashboardService = async (
  userId: number,
): Promise<{
  status: boolean;
  statusCode: number;
  msg: string;
  data: any | null;
}> => {
  try {
    const now = new Date();
    const todayStart = startOfDay(now);
    const thisMonthStart = startOfMonth(now);
    const thisMonthEnd = endOfMonth(now);
    const lastMonthStart = startOfMonth(
      new Date(now.getFullYear(), now.getMonth() - 1),
    );
    const lastMonthEnd = endOfMonth(
      new Date(now.getFullYear(), now.getMonth() - 1),
    );
    const targetThisMonthStart = startOfMonthUtc(now);
    const targetThisMonthEnd = endOfMonthUtc(now);
    const targetLastMonthStart = startOfMonthUtc(
      new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)),
    );
    const targetLastMonthEnd = endOfMonthUtc(
      new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)),
    );

    const resolveRoleIds = async () => {
      const roleNames = ["PP", "BSO", "DSO", "FARMER"];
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
      };
    };

    const fetchDashboardNumbers = async (args: {
      notificationUserId: number;
      walletUserId: number;
      orderUserIds: number[];
      orderCreatedByIds: number[];
      ppCreatorIds: number[];
      /** Logged-in dashboard role — PP-only incentive display for user_onboarding / trial_demo / user_meeting. */
      actorRoleName: "PP" | "BSO" | "DSO";
      /** Farmers under this manager — include their orders when `createdBy` is null (legacy / alternate checkout). */
      farmerIdsForOrderScope?: number[];
    }) => {
      const round2 = (n: number) => Math.round(Number(n) * 100) / 100;

      const formatTargetMonthLabel = (
        value: Date | string | null | undefined,
      ) => {
        if (!value) return "";
        const parsed = new Date(value);
        if (Number.isNaN(parsed.getTime())) return "";
        return parsed.toLocaleString("en-US", {
          month: "long",
          timeZone: "UTC",
        });
      };

      const formatTargetDisplayName = (
        value: unknown,
        fallbackIndex: number,
      ) => {
        const normalized = String(value ?? "")
          .trim()
          .replace(/[_-]+/g, " ");
        if (!normalized) return `Target ${fallbackIndex + 1}`;
        return normalized.replace(/\b\w/g, (char) => char.toUpperCase());
      };

      const formatTargetItems = (rows: any[]) =>
        (Array.isArray(rows) ? rows : []).map((row: any, index: number) => ({
          name: formatTargetDisplayName(row?.metricType, index),
          month: formatTargetMonthLabel(row?.month),
          incentiveEarned: String(Number(row?.incentiveEarned ?? 0)),
          target: String(Number(row?.target ?? 0)),
          achieved: String(Number(row?.achievedTarget ?? 0)),
          Reward: String(
            Number(
              row?.targetType === "FLAT" || row?.commissionType === "FLAT"
                ? (row?.fixedReward ?? row?.commission ?? 0)
                : (row?.commission ?? 0),
            ),
          ),
          type:
            row?.targetType === "PERCENTAGE" ||
            row?.commissionType === "PERCENTAGE"
              ? "percentage"
              : row?.targetType === "FLAT" || row?.commissionType === "FLAT"
                ? "flat"
                : "",
          Incentive: String(Number(row?.extraPercentage ?? 0)),
        }));

      const aggregateTargetRows = (rows: any[]) => {
        const targetRows = Array.isArray(rows) ? rows : [];
        const latestRow = targetRows[0] ?? null;
        const percentageRows = targetRows.filter(
          (row) => row?.commissionType === "PERCENTAGE",
        );
        const flatRows = targetRows.filter(
          (row) => row?.commissionType === "FLAT",
        );

        const resolvedCommissionType =
          percentageRows.length > 0
            ? "PERCENTAGE"
            : flatRows.length > 0
              ? "FLAT"
              : (latestRow?.commissionType ?? null);

        const commissionRows =
          resolvedCommissionType === "PERCENTAGE"
            ? percentageRows
            : resolvedCommissionType === "FLAT"
              ? flatRows
              : targetRows;

        return {
          target: targetRows.reduce(
            (sum, row) => sum + Number(row?.target ?? 0),
            0,
          ),
          agriInputTarget: targetRows.reduce(
            (sum, row) => sum + Number(row?.myAgriInputTarget ?? 0),
            0,
          ),
          cattleFeedTarget: targetRows.reduce(
            (sum, row) => sum + Number(row?.myCattleFeedTarget ?? 0),
            0,
          ),
          incentiveEarned: targetRows.reduce(
            (sum, row) => sum + Number(row?.incentiveEarned ?? 0),
            0,
          ),
          commission: commissionRows.reduce(
            (sum, row) => sum + Number(row?.commission ?? 0),
            0,
          ),
          commissionType: resolvedCommissionType,
          roleId: latestRow?.roleId ?? null,
          extraPercentage: targetRows.reduce(
            (sum, row) => sum + Number(row?.extraPercentage ?? 0),
            0,
          ),
        };
      };

      const [thisMonthTargetRows, lastMonthTargetRows] = await Promise.all([
        (prisma as any).target.findMany({
          where: {
            userId: args.walletUserId,
            month: {
              gte: targetThisMonthStart,
              lt: targetThisMonthEnd,
            },
          },
          orderBy: { id: "desc" },
          select: {
            id: true,
            month: true,
            metricType: true,
            target: true,
            achievedTarget: true,
            commission: true,
            commissionType: true,
            targetType: true,
            roleId: true,
            orderTarget: true,
            fixedReward: true,
            myAgriInputTarget: true,
            myCattleFeedTarget: true,
          },
        }),
        (prisma as any).target.findMany({
          where: {
            userId: args.walletUserId,
            month: {
              gte: targetLastMonthStart,
              lt: targetLastMonthEnd,
            },
          },
          orderBy: { id: "desc" },
          select: {
            id: true,
            month: true,
            metricType: true,
            target: true,
            achievedTarget: true,
            commission: true,
            commissionType: true,
            targetType: true,
            roleId: true,
            orderTarget: true,
            fixedReward: true,
            myAgriInputTarget: true,
            myCattleFeedTarget: true,
          },
        }),
      ]);

      const targetIds = [
        ...new Set(
          [...thisMonthTargetRows, ...lastMonthTargetRows]
            .map((row: any) => Number(row?.id))
            .filter((id: number) => Number.isFinite(id) && id > 0),
        ),
      ];

      const incentiveEarnedMap = targetIds.length
        ? new Map(
            (
              await prisma.$queryRaw<
                Array<{ id: number; incentiveEarned: number | null }>
              >(Prisma.sql`
                SELECT "id", "incentive_earned" AS "incentiveEarned"
                FROM "targets"
                WHERE "id" IN (${Prisma.join(targetIds)})
              `)
            ).map((row) => [Number(row.id), Number(row.incentiveEarned ?? 0)]),
          )
        : new Map<number, number>();

      const hydratedThisMonthTargetRows = thisMonthTargetRows.map((row: any) => ({
        ...row,
        incentiveEarned: incentiveEarnedMap.get(Number(row.id)) ?? 0,
      }));
      const hydratedLastMonthTargetRows = lastMonthTargetRows.map((row: any) => ({
        ...row,
        incentiveEarned: incentiveEarnedMap.get(Number(row.id)) ?? 0,
      }));

      /**
       * Map `targets` rows (this month) to dashboard card earnings (non-order).
       * Canonical `metric_type`: trial_demo, user_meeting, farmer_onboarding, orders, pp_onboarding, bso_onboarding.
       * Meeting / trial / farmer incentives: logged-in user's rows for every role (PP/BSO/DSO).
       * DSO: hide BSO + PP onboarding card earnings. BSO: hide PP onboarding card earnings.
       */
      const normalizeMetricType = (raw: unknown) =>
        String(raw ?? "")
          .trim()
          .toLowerCase()
          .replace(/[\s-]+/g, "_");

      const sumOnboardingTargetsFromRows = (rows: any[]) => {
        let farmerTarget = 0;
        let bsoTarget = 0;
        let bsoAchieved = 0;
        let ppTarget = 0;
        let ppAchieved = 0;
        for (const row of Array.isArray(rows) ? rows : []) {
          const m = normalizeMetricType(row?.metricType);
          if (!m) continue;
          const t = Number(row?.target ?? 0);
          const a = Number(row?.achievedTarget ?? 0);
          if (
            m === "farmer_onboarding" ||
            m === "user_onboarding" ||
            (m.includes("farmer") && m.includes("onboard"))
          ) {
            farmerTarget += t;
            continue;
          }
          if (
            m === "bso_onboarding" ||
            (m.includes("bso") && m.includes("onboard"))
          ) {
            bsoTarget += t;
            bsoAchieved += a;
            continue;
          }
          if (
            m === "pp_onboarding" ||
            m === "peer_partner" ||
            m === "pp_onboard" ||
            (m.includes("pp") && m.includes("onboard"))
          ) {
            ppTarget += t;
            ppAchieved += a;
          }
        }
        return {
          farmer: { target: farmerTarget },
          bso: { target: bsoTarget, achievedTarget: bsoAchieved },
          pp: { target: ppTarget, achievedTarget: ppAchieved },
        };
      };

      /** Same metric buckets as `sumTargetIncentiveByCardKind` for meetings vs trials. */
      const sumMeetingTrialTargetsFromRows = (rows: any[]) => {
        let meetingTarget = 0;
        let meetingAchievedSum = 0;
        let meetingBucketRows = 0;
        let meetingAchievedNonNullRows = 0;

        let trialTarget = 0;
        let trialAchievedSum = 0;
        let trialBucketRows = 0;
        let trialAchievedNonNullRows = 0;

        const achievedProvided = (row: any) => {
          const v = row?.achievedTarget;
          return v != null && v !== "";
        };

        for (const row of Array.isArray(rows) ? rows : []) {
          const m = normalizeMetricType(row?.metricType);
          if (!m) continue;
          if (m === "order" || m === "orders") continue;

          const t = Number(row?.target ?? 0);

          const addMeeting = () => {
            meetingBucketRows += 1;
            meetingTarget += t;
            if (achievedProvided(row)) {
              meetingAchievedNonNullRows += 1;
              meetingAchievedSum += Number(row.achievedTarget);
            }
          };
          const addTrial = () => {
            trialBucketRows += 1;
            trialTarget += t;
            if (achievedProvided(row)) {
              trialAchievedNonNullRows += 1;
              trialAchievedSum += Number(row.achievedTarget);
            }
          };

          if (m === "user_meeting") {
            addMeeting();
            continue;
          }
          if (m === "trial_demo") {
            addTrial();
            continue;
          }
          if (
            m === "farmer_onboarding" ||
            m === "user_onboarding" ||
            (m.includes("farmer") && m.includes("onboard"))
          ) {
            continue;
          }
          if (
            m === "bso_onboarding" ||
            (m.includes("bso") && m.includes("onboard"))
          ) {
            continue;
          }
          if (
            m === "pp_onboarding" ||
            m === "peer_partner" ||
            m === "pp_onboard" ||
            (m.includes("pp") && m.includes("onboard"))
          ) {
            continue;
          }
          if (m === "meeting" || m === "meetings" || m.includes("meeting")) {
            addMeeting();
            continue;
          }
          if (
            m === "trial" ||
            m === "trials" ||
            m.includes("trial") ||
            m.includes("land_treatment")
          ) {
            addTrial();
          }
        }

        return {
          meeting: {
            target: meetingTarget,
            achievedTarget:
              meetingBucketRows > 0 && meetingAchievedNonNullRows > 0
                ? meetingAchievedSum
                : null,
          },
          trial: {
            target: trialTarget,
            achievedTarget:
              trialBucketRows > 0 && trialAchievedNonNullRows > 0
                ? trialAchievedSum
                : null,
          },
        };
      };

      const sumTargetIncentiveByCardKind = (rows: any[], actorRole: string) => {
        let meeting = 0;
        let trial = 0;
        let farmerOnboarding = 0;
        let ppOnboarding = 0;
        let bsoOnboarding = 0;

        for (const row of Array.isArray(rows) ? rows : []) {
          const inc = Number(row?.incentiveEarned ?? 0);
          if (!Number.isFinite(inc) || inc === 0) continue;
          const m = normalizeMetricType(row?.metricType);
          if (!m) continue;
          if (m === "order" || m === "orders") continue;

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
          if (
            m === "bso_onboarding" ||
            (m.includes("bso") && m.includes("onboard"))
          ) {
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

        const hidePpOnboardingEarning =
          actorRole === "BSO" || actorRole === "DSO";
        const hideBsoOnboardingEarning = actorRole === "DSO";

        return {
          meeting: round2(meeting),
          trial: round2(trial),
          farmerOnboarding: round2(farmerOnboarding),
          ppOnboarding: hidePpOnboardingEarning ? 0 : round2(ppOnboarding),
          bsoOnboarding: hideBsoOnboardingEarning
            ? 0
            : round2(bsoOnboarding),
        };
      };

      const targetCardIncentives = sumTargetIncentiveByCardKind(
        hydratedThisMonthTargetRows,
        args.actorRoleName,
      );
      const onboardingTargetMetrics = sumOnboardingTargetsFromRows(
        hydratedThisMonthTargetRows,
      );
      const meetingTrialTargetMetrics = sumMeetingTrialTargetsFromRows(
        hydratedThisMonthTargetRows,
      );

      const onlyOrderTargets = (rows: any[]) =>
        (Array.isArray(rows) ? rows : []).filter((row: any) => {
          const metricType = String(row?.metricType ?? "")
            .trim()
            .toLowerCase();
          return metricType === "order" || metricType === "orders";
        });

      const thisMonthOrderTargetRows = onlyOrderTargets(hydratedThisMonthTargetRows);
      const lastMonthOrderTargetRows = onlyOrderTargets(hydratedLastMonthTargetRows);

      const thisMonthOrderAgg = aggregateTargetRows(thisMonthOrderTargetRows);
      const lastMonthOrderAgg = aggregateTargetRows(lastMonthOrderTargetRows);
      const thisMonthTargetItems = formatTargetItems(hydratedThisMonthTargetRows);
      const lastMonthTargetItems = formatTargetItems(hydratedLastMonthTargetRows);

      const [numberOfNotifications, walletUser, lifetimeIncentiveAgg] =
        await Promise.all([
          prisma.notification.count({
            where: { userId: args.notificationUserId, isRead: false },
          }),
          prisma.user.findUnique({
            where: { id: args.walletUserId },
            select: { coin: true },
          }),
          prisma.target.aggregate({
            where: { userId: args.walletUserId },
            _sum: { incentiveEarned: true },
          }),
        ]);

      const ppWallet = Number((walletUser as any)?.coin ?? 0);
      // Count PP-booked orders: `createdBy` = manager, and farmer checkout rows where
      // `userId` is an onboarded farmer under this PP but `createdBy` stayed null.
      const farmerScope = args.farmerIdsForOrderScope?.filter(
        (id) => Number.isFinite(id) && id > 0,
      );
      const orderWhereBase =
        farmerScope && farmerScope.length > 0
          ? {
              OR: [
                { createdBy: { in: args.orderCreatedByIds } },
                { userId: { in: farmerScope }, createdBy: null },
              ],
            }
          : { createdBy: { in: args.orderCreatedByIds } };

      const [
        todaySalesAgg,
        totalSalesAgg,
        totalOrders,
        todayOrderCount,
        thisMonthOrderCount,
        pendingOrders,
        deliveredOrders,
        thisMonthSalesAgg,
        lastMonthSalesAgg,
        thisMonthDeliveredSalesAgg,
        lastMonthDeliveredSalesAgg,
        meetingsAndLandTreatments,
      ] = await Promise.all([
        prisma.order.aggregate({
          where: {
            ...orderWhereBase,
            createdAt: { gte: todayStart },
            status: { not: "CANCELLED" },
          },
          _sum: { totalAmount: true },
        }),
        prisma.order.aggregate({
          where: { ...orderWhereBase, status: { not: "CANCELLED" } },
          _sum: { totalAmount: true },
        }),
        prisma.order.count({ where: orderWhereBase }),
        prisma.order.count({
          where: {
            ...orderWhereBase,
            createdAt: { gte: todayStart },
            status: { not: "CANCELLED" },
          },
        }),
        prisma.order.count({
          where: {
            ...orderWhereBase,
            createdAt: { gte: thisMonthStart, lte: thisMonthEnd },
            status: { not: "CANCELLED" },
          },
        }),
        prisma.order.count({ where: { ...orderWhereBase, status: "PENDING" } }),
        prisma.order.count({
          where: { ...orderWhereBase, status: "DELIVERED" },
        }),
        prisma.order.aggregate({
          where: {
            ...orderWhereBase,
            createdAt: { gte: thisMonthStart, lte: thisMonthEnd },
            status: { not: "CANCELLED" },
          },
          _sum: { totalAmount: true },
        }),
        prisma.order.aggregate({
          where: {
            ...orderWhereBase,
            createdAt: { gte: lastMonthStart, lte: lastMonthEnd },
            status: { not: "CANCELLED" },
          },
          _sum: { totalAmount: true },
        }),
        prisma.order.aggregate({
          where: {
            ...orderWhereBase,
            createdAt: { gte: thisMonthStart, lte: thisMonthEnd },
            status: "DELIVERED",
          },
          _sum: { totalAmount: true },
        }),
        prisma.order.aggregate({
          where: {
            ...orderWhereBase,
            createdAt: { gte: lastMonthStart, lte: lastMonthEnd },
            status: "DELIVERED",
          },
          _sum: { totalAmount: true },
        }),
        (async () => {
          if (args.ppCreatorIds.length === 0) {
            return {
              totalMeetings: 0,
              totalTrails: 0,
              landTreatments: [],
            };
          }

          const [totalMeetings, totalTrails, landTreatments] =
            await Promise.all([
              prisma.meeting.count({
                where: { createdById: { in: args.ppCreatorIds } },
              }),
              (prisma as any).landTreatment.count({
                where: { createdBy: { in: args.ppCreatorIds } },
              }),
              (prisma as any).landTreatment.findMany({
                where: { createdBy: { in: args.ppCreatorIds } },
                select: {
                  id: true,
                  product: { select: { observationDays: true } },
                  observationEntries: { select: { observationDay: true } },
                },
              }),
            ]);

          return { totalMeetings, totalTrails, landTreatments };
        })(),
      ]);

      const todaySales = Number(todaySalesAgg._sum.totalAmount ?? 0);
      const totalSales = Number(totalSalesAgg._sum.totalAmount ?? 0);
      const thisMonthSales = Number(thisMonthSalesAgg._sum.totalAmount ?? 0);
      const lastMonthSales = Number(lastMonthSalesAgg._sum.totalAmount ?? 0);
      const thisMonthDeliveredSales = Number(
        thisMonthDeliveredSalesAgg._sum.totalAmount ?? 0,
      );
      const lastMonthDeliveredSales = Number(
        lastMonthDeliveredSalesAgg._sum.totalAmount ?? 0,
      );

      const thisMonthTarget = Number(thisMonthOrderAgg?.target ?? 0);
      const thisMonthCommissionConfig = Number(
        thisMonthOrderAgg?.commission ?? 0,
      );
      const thisMonthCommissionType =
        thisMonthOrderAgg?.commissionType === "PERCENTAGE" ||
        thisMonthOrderAgg?.commissionType === "FLAT"
          ? thisMonthOrderAgg.commissionType
          : null;
      const lastMonthTarget = Number(lastMonthOrderAgg?.target ?? 0);
      const lastMonthCommissionConfig = Number(
        lastMonthOrderAgg?.commission ?? 0,
      );
      const lastMonthCommissionType =
        lastMonthOrderAgg?.commissionType === "PERCENTAGE" ||
        lastMonthOrderAgg?.commissionType === "FLAT"
          ? lastMonthOrderAgg.commissionType
          : null;
      const thisMonthCommission =
        Math.round(
          thisMonthOrderTargetRows.reduce(
            (sum: number, row: any) => sum + Number(row?.incentiveEarned ?? 0),
            0,
          ) * 100,
        ) / 100;
      const thisMonthExtraPercentage = Number(
        thisMonthOrderAgg?.extraPercentage ?? 0,
      );
      const thisMonthExcessSales = Math.max(
        0,
        thisMonthSales - thisMonthTarget,
      );
      const thisMonthExtraCommission =
        thisMonthTarget > 0 &&
        args.actorRoleName === "PP" &&
        thisMonthExcessSales > 0 &&
        thisMonthExtraPercentage > 0
          ? Math.round(
              ((thisMonthExcessSales * thisMonthExtraPercentage) / 100) * 100,
            ) / 100
          : 0;
      const lastMonthCommission =
        Math.round(
          lastMonthOrderTargetRows.reduce(
            (sum: number, row: any) => sum + Number(row?.incentiveEarned ?? 0),
            0,
          ) * 100,
        ) / 100;
      const lastMonthExtraPercentage = Number(
        lastMonthOrderAgg?.extraPercentage ?? 0,
      );
      const lastMonthExcessSales = Math.max(
        0,
        lastMonthSales - lastMonthTarget,
      );
      const lastMonthExtraCommission =
        lastMonthTarget > 0 &&
        args.actorRoleName === "PP" &&
        lastMonthExcessSales > 0 &&
        lastMonthExtraPercentage > 0
          ? Math.round(
              ((lastMonthExcessSales * lastMonthExtraPercentage) / 100) * 100,
            ) / 100
          : 0;
      const thisMonthAchievedPercentage =
        thisMonthTarget > 0
          ? Math.min(100, Math.round((thisMonthSales / thisMonthTarget) * 100))
          : 0;

      const thisMonthAllTargetsIncentive = round2(
        hydratedThisMonthTargetRows.reduce(
          (sum: number, row: { incentiveEarned?: number | null }) =>
            sum + Number(row?.incentiveEarned ?? 0),
          0,
        ),
      );
      const thisMonthTotalEarning = round2(
        thisMonthAllTargetsIncentive + thisMonthExtraCommission,
      );
      const lifetimeCommissionFromTargets = round2(
        Number(lifetimeIncentiveAgg._sum.incentiveEarned ?? 0),
      );

      const remainingObservations = (
        meetingsAndLandTreatments.landTreatments as any[]
      ).reduce((acc: number, lt: any) => {
        const productDaysRaw = lt.product?.observationDays;
        const productDays = Array.isArray(productDaysRaw)
          ? productDaysRaw
              .map((d: any) => Number(d))
              .filter((n: number) => Number.isFinite(n))
          : [];

        if (productDays.length === 0) return acc;

        const doneDays = new Set(
          (lt.observationEntries || [])
            .map((e: any) => Number(e.observationDay))
            .filter((n: number) => Number.isFinite(n)),
        );

        const remainingForThis = productDays.filter(
          (day: number) => !doneDays.has(day),
        ).length;

        return acc + remainingForThis;
      }, 0);

      return {
        numberOfNotifications,
        pp_wallet: ppWallet,
        total_earning: lifetimeCommissionFromTargets,
        todaySales: Math.round(todaySales * 100) / 100,
        totalSales: Math.round(totalSales * 100) / 100,
        thisMonthSales: Math.round(thisMonthSales * 100) / 100,
        thisMonthTarget: thisMonthTargetItems,
        thisMonthTargetValue: thisMonthTarget,
        agriInputTarget: Number(thisMonthOrderAgg?.agriInputTarget ?? 0),
        cattleFeedTarget: Number(thisMonthOrderAgg?.cattleFeedTarget ?? 0),
        agriInputAchievedTarget: 0,
        cattleFeedAchievedTarget: 0,
        thisMonthCommission:
          Math.round((thisMonthCommission + thisMonthExtraCommission) * 100) /
          100,
        thisMonthCommissionType,
        thisMonthExtraPercentage,
        thisMonthExtraCommission,
        thisMonthAchievedPercentage,
        lastMonthSales: Math.round(lastMonthSales * 100) / 100,
        lastMonthTarget: lastMonthTargetItems,
        lastMonthTargetValue: lastMonthTarget,
        lastMonthCommission:
          Math.round((lastMonthCommission + lastMonthExtraCommission) * 100) /
          100,
        lastMonthCommissionType,
        lastMonthExtraPercentage,
        lastMonthExtraCommission,
        totalOrders,
        todayOrderCount,
        thisMonthOrderCount,
        pendingOrders,
        deliveredOrders,
        backlogs: 0,
        creditUtilized: 0,
        totalMeetings: meetingsAndLandTreatments.totalMeetings,
        observations: remainingObservations,
        totalTrails: meetingsAndLandTreatments.totalTrails,
        targetCardIncentives,
        thisMonthTotalEarning,
        onboardingTargetMetrics,
        meetingTrialTargetMetrics,
        // Sales-overview top carousel cards (as per shared UI screenshot).
      };
    };

    const userRole = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        role: { select: { name: true } },
      },
    });

    if (!userRole?.role?.name) {
      throw new Error("User role not found");
    }

    const roleIds = await resolveRoleIds();

    const createdThisMonthWhere = {
      createdAt: { gte: thisMonthStart, lte: thisMonthEnd },
    };

    /**
     * DSO / BSO / PP: direct `createdBy` only (no hierarchy roll-up).
     * Onboarding card counts (`totalFarmers`, `bsoCount`, `ppCount`) = **this calendar month** `createdAt`.
     * Order farmer scope still uses all-time direct farmers for `createdBy: null` checkout rows.
     */
    const loadPPDashboard = async (): Promise<
      Omit<DashboardData, "bsoCount" | "ppCount"> & {
        bsoCount: number;
        ppCount: number;
      }
    > => {
      const farmerUsers = await prisma.user.findMany({
        where: { createdBy: userId, roleId: roleIds.FARMER, deletedAt: null },
        select: { id: true },
      });
      const farmerIds = farmerUsers.map((u) => u.id);

      const farmersThisMonth = await prisma.user.count({
        where: {
          createdBy: userId,
          roleId: roleIds.FARMER,
          deletedAt: null,
          ...createdThisMonthWhere,
        },
      });

      const base = await fetchDashboardNumbers({
        notificationUserId: userId,
        walletUserId: userId,
        orderUserIds: [userId, ...farmerIds],
        orderCreatedByIds: [userId],
        ppCreatorIds: [userId],
        actorRoleName: "PP",
        farmerIdsForOrderScope: farmerIds,
      });

      return {
        ...base,
        totalFarmers: farmersThisMonth,
        bsoCount: 0,
        ppCount: 0,
      };
    };

    const loadBSODashboard = async (): Promise<
      Omit<DashboardData, "bsoCount" | "ppCount"> & {
        bsoCount: number;
        ppCount: number;
      }
    > => {
      // PP count: only PPs this BSO directly created.
      const ppUsers = await prisma.user.findMany({
        where: { createdBy: userId, roleId: roleIds.PP, deletedAt: null },
        select: { id: true },
      });
      const ppIds = ppUsers.map((u) => u.id);

      const farmerUsers = await prisma.user.findMany({
        where: { createdBy: userId, roleId: roleIds.FARMER, deletedAt: null },
        select: { id: true },
      });
      const farmerIds = farmerUsers.map((u) => u.id);

      const [farmersThisMonth, ppThisMonth] = await Promise.all([
        prisma.user.count({
          where: {
            createdBy: userId,
            roleId: roleIds.FARMER,
            deletedAt: null,
            ...createdThisMonthWhere,
          },
        }),
        prisma.user.count({
          where: {
            createdBy: userId,
            roleId: roleIds.PP,
            deletedAt: null,
            ...createdThisMonthWhere,
          },
        }),
      ]);

      const base = await fetchDashboardNumbers({
        notificationUserId: userId,
        walletUserId: userId,
        orderUserIds: [userId, ...ppIds, ...farmerIds],
        // Dashboard earnings/orders should be only logged-in user's own.
        orderCreatedByIds: [userId],
        // Meetings/trials: only logged-in user's own records.
        ppCreatorIds: [userId],
        actorRoleName: "BSO",
        farmerIdsForOrderScope: farmerIds,
      });

      return {
        ...base,
        totalFarmers: farmersThisMonth,
        bsoCount: 0,
        ppCount: ppThisMonth,
      };
    };

    const loadDSODashboard = async (): Promise<
      Omit<DashboardData, "bsoCount" | "ppCount"> & {
        bsoCount: number;
        ppCount: number;
      }
    > => {
      // BSO count: only BSOs this DSO directly created.
      const bsoUsers = await prisma.user.findMany({
        where: { createdBy: userId, roleId: roleIds.BSO, deletedAt: null },
        select: { id: true },
      });
      const bsoIds = bsoUsers.map((u) => u.id);

      const ppDirectUnderDso = await prisma.user.findMany({
        where: {
          createdBy: userId,
          roleId: roleIds.PP,
          deletedAt: null,
        },
        select: { id: true },
      });
      const ppIds = ppDirectUnderDso.map((u) => u.id);

      const farmerUsers = await prisma.user.findMany({
        where: { createdBy: userId, roleId: roleIds.FARMER, deletedAt: null },
        select: { id: true },
      });
      const farmerIds = farmerUsers.map((u) => u.id);

      const [farmersThisMonth, bsoThisMonth, ppThisMonth] = await Promise.all([
        prisma.user.count({
          where: {
            createdBy: userId,
            roleId: roleIds.FARMER,
            deletedAt: null,
            ...createdThisMonthWhere,
          },
        }),
        prisma.user.count({
          where: {
            createdBy: userId,
            roleId: roleIds.BSO,
            deletedAt: null,
            ...createdThisMonthWhere,
          },
        }),
        prisma.user.count({
          where: {
            createdBy: userId,
            roleId: roleIds.PP,
            deletedAt: null,
            ...createdThisMonthWhere,
          },
        }),
      ]);

      const base = await fetchDashboardNumbers({
        notificationUserId: userId,
        walletUserId: userId,
        orderUserIds: [userId, ...bsoIds, ...ppIds, ...farmerIds],
        // Dashboard earnings/orders should be only logged-in user's own.
        orderCreatedByIds: [userId],
        // Meetings/trials: only logged-in user's own records.
        ppCreatorIds: [userId],
        actorRoleName: "DSO",
        farmerIdsForOrderScope: farmerIds,
      });

      return {
        ...base,
        totalFarmers: farmersThisMonth,
        bsoCount: bsoThisMonth,
        ppCount: ppThisMonth,
      };
    };

    const roleName = userRole.role.name;

    const data: DashboardData =
      roleName === "PP"
        ? await loadPPDashboard()
        : roleName === "BSO"
          ? await loadBSODashboard()
          : roleName === "DSO"
            ? await loadDSODashboard()
            : await loadPPDashboard();

    /**
     * Downline (createdBy tree) — current calendar month order GMV + sum of `targets.incentive_earned`
     * for this UTC target month, for logged-in user and all descendants. Rest of dashboard unchanged.
     */
    const roundMoney = (n: number) => Math.round(Number(n) * 100) / 100;
    let connectionMonthSales = 0;
    let connectionMonthIncentive = 0;
    if (roleName === "PP" || roleName === "BSO" || roleName === "DSO") {
      const descendantIds = await collectDescendantUserIds(userId);
      const creatorIds = Array.from(
        new Set<number>([userId, ...descendantIds]),
      );
      let farmerDescendantIds: number[] = [];
      if (descendantIds.length > 0) {
        const farmers = await prisma.user.findMany({
          where: {
            id: { in: descendantIds },
            roleId: roleIds.FARMER,
            deletedAt: null,
          },
          select: { id: true },
        });
        farmerDescendantIds = farmers.map((f) => f.id);
      }
      const orderWhereConnectionMonth =
        farmerDescendantIds.length > 0
          ? {
              OR: [
                { createdBy: { in: creatorIds } },
                { userId: { in: farmerDescendantIds }, createdBy: null },
              ],
            }
          : { createdBy: { in: creatorIds } };

      const [monthSalesAgg, monthIncentiveAgg] = await Promise.all([
        prisma.order.aggregate({
          where: {
            ...orderWhereConnectionMonth,
            createdAt: { gte: thisMonthStart, lte: thisMonthEnd },
            status: { not: "CANCELLED" },
          },
          _sum: { totalAmount: true },
        }),
        prisma.target.aggregate({
          where: {
            userId: { in: creatorIds },
            month: {
              gte: targetThisMonthStart,
              lt: targetThisMonthEnd,
            },
          },
          _sum: { incentiveEarned: true },
        }),
      ]);

      connectionMonthSales = roundMoney(
        Number(monthSalesAgg._sum.totalAmount ?? 0),
      );
      connectionMonthIncentive = roundMoney(
        Number(monthIncentiveAgg._sum.incentiveEarned ?? 0),
      );
    }

    const cardInc = data.targetCardIncentives ?? {
      meeting: 0,
      trial: 0,
      farmerOnboarding: 0,
      ppOnboarding: 0,
      bsoOnboarding: 0,
    };

    const revenueAchieved = Number(data.thisMonthSales ?? 0);
    const farmerAchieved = Number(data.totalFarmers ?? 0);
    const onboarding = data.onboardingTargetMetrics ?? {
      farmer: { target: 0 },
      bso: { target: 0, achievedTarget: 0 },
      pp: { target: 0, achievedTarget: 0 },
    };
    /** Direct `createdBy` counts only — no downline roll-up on this API. */
    const bsoOnboardingAchieved =
      roleName === "DSO"
        ? Number(data.bsoCount ?? 0)
        : Number(onboarding.bso?.achievedTarget ?? 0);
    const ppOnboardingAchieved =
      roleName === "DSO" || roleName === "BSO"
        ? Number(data.ppCount ?? 0)
        : Number(onboarding.pp?.achievedTarget ?? 0);

    const meetingTrial = data.meetingTrialTargetMetrics ?? {
      meeting: { target: 0, achievedTarget: null },
      trial: { target: 0, achievedTarget: null },
    };
    const meetingAchievedTarget =
      meetingTrial.meeting?.achievedTarget == null
        ? Number(data.totalMeetings ?? 0)
        : Number(meetingTrial.meeting.achievedTarget);
    const trialAchievedTarget =
      meetingTrial.trial?.achievedTarget == null
        ? Number(data.totalTrails ?? 0)
        : Number(meetingTrial.trial.achievedTarget);

    /**
     * `yourTargets[].assignTarget` — हमेशा इसी महीने `targets` टेबल (`walletUserId`) से;
     * यहाँ कोई Order/User count से assign नहीं बनता।
     */
    const assignTargetFromTargetsTable = {
      /** `metric_type` order / orders — `thisMonthOrderAgg.target` */
      revenue: Number(data.thisMonthTargetValue ?? 0),
      farmer: Number(onboarding.farmer?.target ?? 0),
      bso: Number(onboarding.bso?.target ?? 0),
      pp: Number(onboarding.pp?.target ?? 0),
      meeting: Number(meetingTrial.meeting?.target ?? 0),
      trial: Number(meetingTrial.trial?.target ?? 0),
    };

    const contentDelegate = (prisma as any).motivation as
      | {
          findMany: (args: unknown) => Promise<any[]>;
        }
      | undefined;
    const [motivationRows, salesOverviewRows] = contentDelegate
      ? await Promise.all([
          contentDelegate.findMany({
            where: { type: "MOTIVATION", status: "ACTIVE" },
            orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
          }),
          contentDelegate.findMany({
            where: { type: "SALES_OVERVIEW", status: "ACTIVE" },
            orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
          }),
        ])
      : [[], []];

    const motivationItems = (Array.isArray(motivationRows) ? motivationRows : [])
      .map((row: any) => ({
        title: String(row?.title ?? ""),
        bannerText: String(row?.bannerText ?? ""),
        subText: String(row?.subtitle ?? ""),
        image: String(row?.image ?? ""),
      }))
      .filter((x: any) => x.title && x.subText && x.image);

    const salesOverviewCardsItems = (
      Array.isArray(salesOverviewRows) ? salesOverviewRows : []
    )
      .map((row: any) => ({
        id: String(row?.id ?? ""),
        title: String(row?.title ?? ""),
        description: String(row?.subtitle ?? ""),
        icon: String(row?.icon ?? ""),
        image: String(row?.image ?? ""),
      }))
      .filter((x: any) => x.id && x.title && x.description && x.icon && x.image);

    const dashboardData = {
      header: {
        title: "Ghar",
      },
      earning: {
        totalEarning: Number(data.total_earning ?? 0),
        thisMonthEarning: Number(data.thisMonthTotalEarning ?? 0),
        thisMonthTarget: assignTargetFromTargetsTable.revenue,
        totalSales: Number(data.totalSales ?? 0),
        thisMonthSales: Number(data.thisMonthSales ?? 0),
        todaySales: Number(data.todaySales ?? 0),
        cattleFeedTarget: Number(data.cattleFeedTarget ?? 0),
        agriInputTarget: Number(data.agriInputTarget ?? 0),
        agriInputAchievedTarget: Number(data.agriInputAchievedTarget ?? 0),
        cattleFeedAchievedTarget: Number(data.cattleFeedAchievedTarget ?? 0),
      },
      connectionMonthSales,
      connectionMonthIncentive,
      wallet: {
        balance: Number(data.pp_wallet ?? 0),
      },
      orders: {
        total: Number(data.totalOrders ?? 0),
        todayOrderCount: Number(data.todayOrderCount ?? 0),
        thisMonthOrderCount: Number(data.thisMonthOrderCount ?? 0),
        pending: Number(data.pendingOrders ?? 0),
        delivered: 1,
        // delivered: Number(data.deliveredOrders ?? 0),
      },
      yourTargets: {
        title: "Your Targets.",
        cards: [
          {
            key: "revenue_sales",
            title: "Revenue Sales",
            subtitle: "Achieved",
            assignTarget: assignTargetFromTargetsTable.revenue,
            achievedTarget: revenueAchieved,
            earning: Number(data.thisMonthCommission ?? 0),
          },
          {
            key: "farmer_onboarding",
            title: "Farmers Onboarded",
            subtitle: `${farmerAchieved} farmers`,
            assignTarget: assignTargetFromTargetsTable.farmer,
            achievedTarget: farmerAchieved,
            earning: Number(cardInc.farmerOnboarding ?? 0),
          },
          ...(roleName === "DSO"
            ? [
                {
                  key: "bso_onboarding",
                  title: "No. Of BSO",
                  subtitle: `${Number(data.bsoCount ?? 0)} bso`,
                  assignTarget: assignTargetFromTargetsTable.bso,
                  achievedTarget: bsoOnboardingAchieved,
                  earning: Number(cardInc.bsoOnboarding ?? 0),
                },
                {
                  key: "pp_onboarding",
                  title: "No. Of PP",
                  subtitle: `${Number(data.ppCount ?? 0)} pp`,
                  assignTarget: assignTargetFromTargetsTable.pp,
                  achievedTarget: ppOnboardingAchieved,
                  earning: Number(cardInc.ppOnboarding ?? 0),
                },
              ]
            : roleName === "BSO"
              ? [
                  {
                    key: "pp_onboarding",
                    title: "PP Onboarding",
                    subtitle: `${Number(data.ppCount ?? 0)} pp`,
                    assignTarget: assignTargetFromTargetsTable.pp,
                    achievedTarget: ppOnboardingAchieved,
                    earning: Number(cardInc.ppOnboarding ?? 0),
                  },
                ]
              : []),
          {
            key: "meetings",
            title: "Meetings",
            subtitle: `${Number(data.totalMeetings ?? 0)} meetings`,
            assignTarget: assignTargetFromTargetsTable.meeting,
            achievedTarget: meetingAchievedTarget,
            earning: Number(cardInc.meeting ?? 0),
          },
          {
            key: "trials",
            title: "Trials",
            subtitle: `${Number(data.totalTrails ?? 0)} trials`,
            assignTarget: assignTargetFromTargetsTable.trial,
            achievedTarget: trialAchievedTarget,
            earning: Number(cardInc.trial ?? 0),
          },
        ],
      },
      motivation: motivationItems,
      recommendedForVillage: {
        title: "Recommended for your village",
        items: [
          "DAP alternative fertilizer",
          "Growth booster",
          "Cattle mineral mix",
        ],
        ctaText: "View Products",
      },
      salesOverviewCards: {
        cards: salesOverviewCardsItems,
      },
    };

    return {
      status: true,
      statusCode: 200,
      msg: "Dashboard data fetched successfully",
      data: dashboardData,
    };
  } catch (error) {
    return {
      status: false,
      statusCode: 500,
      msg: "Failed to fetch dashboard data",
      data: null,
    };
  }
};

/**
 * Same payload as `getDashboardService`, but for `connectionId` after hierarchy check
 * (`GET /peer-partner/connection-targets?connection_id=`).
 */
export const getConnectionTargetsDashboardService = async (
  loggedInUserId: number,
  connectionId: number,
): Promise<{
  status: boolean;
  statusCode: number;
  msg: string;
  data: any | null;
}> => {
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
    select: { id: true },
  });

  if (!target) {
    return {
      status: false,
      statusCode: 404,
      msg: "Connection not found",
      data: null,
    };
  }

  if (connectionId !== loggedInUserId) {
    const downline = await collectDescendantUserIds(loggedInUserId);
    if (!downline.includes(connectionId)) {
      return {
        status: false,
        statusCode: 403,
        msg: "You can only view connections in your hierarchy",
        data: null,
      };
    }
  }

  return getDashboardService(connectionId);
};
