import { Response } from "express";
import { apiResponse } from "../../config/helper";
import { getPpPerformanceDashboardService } from "../../services/peerPartner/ppPerformanceDashboard.service";
import { prisma } from "../../prisma";

const parsePositiveInt = (v: unknown): number | null => {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.trunc(n);
};

const parseDateQuery = (v: unknown): Date | null => {
  if (typeof v !== "string" || !v.trim()) return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return null;
  return d;
};

/**
 * Gramik Peer Partner Performance Dashboard — admin route, PP role only.
 * GET /admin/peer-partner/performance-dashboard
 */
export const getPpPerformanceDashboard = async (
  req: any,
  res: Response,
): Promise<void> => {
  try {
    const userId = req.user?.userId;
    const roleName = req.user?.role?.name;

    if (!userId) {
      apiResponse(res, 401, null, "Authorization required");
      return;
    }

    if (roleName !== "PP") {
      apiResponse(
        res,
        403,
        null,
        "Only Peer Partner (PP) role can access this dashboard",
      );
      return;
    }

    const yearRaw = req.query?.year;
    const monthRaw = req.query?.month;
    const year =
      typeof yearRaw === "string" ? parseInt(yearRaw, 10) : undefined;
    const month =
      typeof monthRaw === "string" ? parseInt(monthRaw, 10) : undefined;

    const page = req.query?.page;
    const limit = req.query?.limit;
    const stateId = parsePositiveInt(req.query?.state) ?? undefined;
    const startDate = parseDateQuery(req.query?.start_date) ?? undefined;
    const endDate = parseDateQuery(req.query?.end_date) ?? undefined;
    if ((startDate && !endDate) || (!startDate && endDate)) {
      apiResponse(
        res,
        400,
        null,
        "Both start_date and end_date are required together",
      );
      return;
    }
    if (startDate && endDate && startDate > endDate) {
      apiResponse(res, 400, null, "start_date cannot be after end_date");
      return;
    }

    const result = await getPpPerformanceDashboardService(Number(userId), {
      year: Number.isFinite(year) ? year : undefined,
      month: Number.isFinite(month) ? month : undefined,
      page: page != null ? Number(page) : undefined,
      limit: limit != null ? Number(limit) : undefined,
      stateId,
      startDate,
      endDate,
    });

    apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (_error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

/**
 * Admin testing/reference endpoint:
 * GET /admin/peer-partner/performance-dashboard-reference
 * Optional query: pp_user_id (or ppUserId), year, month, page, limit
 * - with pp_user_id: single PP dashboard
 * - without pp_user_id: all PP dashboards (testing/reference)
 */
export const getPpPerformanceDashboardReference = async (
  req: any,
  res: Response,
): Promise<void> => {
  try {
    const authUserId = req.user?.userId;
    if (!authUserId) {
      apiResponse(res, 401, null, "Authorization required");
      return;
    }

    const rawPpId = req.query?.pp_user_id ?? req.query?.ppUserId;
    let ppUserId = parsePositiveInt(rawPpId);

    if (rawPpId != null && ppUserId == null) {
      apiResponse(res, 400, null, "Invalid pp_user_id");
      return;
    }

    const year = parsePositiveInt(req.query?.year) ?? undefined;
    const month = parsePositiveInt(req.query?.month) ?? undefined;
    const page = parsePositiveInt(req.query?.page) ?? undefined;
    const limit = parsePositiveInt(req.query?.limit) ?? undefined;
    const stateId = parsePositiveInt(req.query?.state) ?? undefined;
    const startDate = parseDateQuery(req.query?.start_date) ?? undefined;
    const endDate = parseDateQuery(req.query?.end_date) ?? undefined;
    if ((startDate && !endDate) || (!startDate && endDate)) {
      apiResponse(
        res,
        400,
        null,
        "Both start_date and end_date are required together",
      );
      return;
    }
    if (startDate && endDate && startDate > endDate) {
      apiResponse(res, 400, null, "start_date cannot be after end_date");
      return;
    }

    if (ppUserId != null) {
      const result = await getPpPerformanceDashboardService(ppUserId, {
        year,
        month,
        page,
        limit,
        stateId,
        startDate,
        endDate,
      });
      apiResponse(
        res,
        result.statusCode,
        result.data
          ? {
              pp_user_id: ppUserId,
              ...result.data,
            }
          : null,
        result.msg,
      );
      return;
    }

    const ppUsers = await prisma.user.findMany({
      where: { deletedAt: null, role: { name: "PP" } },
      select: { id: true, name: true, mobile: true },
      orderBy: { id: "asc" },
    });
    if (ppUsers.length === 0) {
      apiResponse(res, 404, null, "No peer partner found");
      return;
    }

    const dashboards = await Promise.all(
      ppUsers.map(async (pp) => {
        const result = await getPpPerformanceDashboardService(pp.id, {
          year,
          month,
          page,
          limit,
          stateId,
          startDate,
          endDate,
        });
        return {
          pp_user_id: pp.id,
          pp_name: pp.name ?? null,
          pp_mobile: pp.mobile ?? null,
          status: result.status,
          status_code: result.statusCode,
          message: result.msg,
          data: result.data,
        };
      }),
    );

    const okRows = dashboards.filter(
      (d) => d.status && d.status_code === 200 && d.data?.kpis,
    );
    const num = (v: unknown) => {
      const n = Number(v ?? 0);
      return Number.isFinite(n) ? n : 0;
    };
    type SparkKey =
      | "totalSales"
      | "totalOrders"
      | "newFarmersPerDay"
      | "incentivePayout";
    const sumSeries = (rows: typeof okRows, key: SparkKey) => {
      const maxLen = rows.reduce(
        (m, r) => Math.max(m, (r.data?.kpis?.sparklines?.[key] ?? []).length),
        0,
      );
      const out = Array.from({ length: maxLen }, () => 0);
      for (const r of rows) {
        const arr = r.data?.kpis?.sparklines?.[key] ?? [];
        for (let i = 0; i < arr.length; i++) out[i] += num(arr[i]);
      }
      return out;
    };

    const totalSales = okRows.reduce(
      (sum, r) => sum + num(r.data?.kpis?.totalSales),
      0,
    );
    const totalOrders = okRows.reduce(
      (sum, r) => sum + num(r.data?.kpis?.totalOrders),
      0,
    );
    const totalFarmers = okRows.reduce(
      (sum, r) => sum + num(r.data?.kpis?.totalFarmers),
      0,
    );
    const incentivePayout = okRows.reduce(
      (sum, r) => sum + num(r.data?.kpis?.incentivePayout),
      0,
    );
    const activePeerPartners = okRows.length;

    const round2 = (n: number) => Math.round(n * 100) / 100;
    const items = {
      role: "PP",
      period: okRows[0]?.data?.period ?? null,
      kpis: {
        totalSales: round2(totalSales),
        totalOrders,
        activePeerPartners,
        totalFarmers,
        avgOrderValue: totalOrders > 0 ? round2(totalSales / totalOrders) : 0,
        incentivePayout: round2(incentivePayout),
        salesPerPartner:
          activePeerPartners > 0
            ? round2(totalSales / activePeerPartners)
            : 0,
        farmersPerPartner:
          activePeerPartners > 0
            ? Math.round(totalFarmers / activePeerPartners)
            : 0,
        conversionRate:
          totalOrders > 0
            ? round2(
                (okRows.reduce(
                  (sum, r) =>
                    sum +
                    num(r.data?.kpis?.conversionRate) *
                      num(r.data?.kpis?.totalOrders),
                  0,
                ) /
                  totalOrders) *
                  1,
              )
            : 0,
        repeatOrderPercent:
          totalFarmers > 0
            ? round2(
                okRows.reduce(
                  (sum, r) =>
                    sum +
                    num(r.data?.kpis?.repeatOrderPercent) *
                      num(r.data?.kpis?.totalFarmers),
                  0,
                ) / totalFarmers,
              )
            : 0,
        conversionPercent:
          totalFarmers > 0
            ? round2(
                okRows.reduce(
                  (sum, r) =>
                    sum +
                    num(r.data?.kpis?.conversionPercent) *
                      num(r.data?.kpis?.totalFarmers),
                  0,
                ) / totalFarmers,
              )
            : 0,
        sparklines: {
          totalSales: sumSeries(okRows, "totalSales"),
          totalOrders: sumSeries(okRows, "totalOrders"),
          newFarmersPerDay: sumSeries(okRows, "newFarmersPerDay"),
          incentivePayout: sumSeries(okRows, "incentivePayout"),
        },
      },
    };

    const salesTrendLabels = ["Week 1", "Week 2", "Week 3", "Week 4"];
    const salesTrendCurrent = [0, 0, 0, 0];
    const salesTrendPrevious = [0, 0, 0, 0];
    for (const row of okRows) {
      const trend = row.data?.charts?.salesTrend;
      const cur = Array.isArray(trend?.currentMonth) ? trend.currentMonth : [];
      const prevArr = Array.isArray(trend?.lastMonth) ? trend.lastMonth : [];
      for (let i = 0; i < salesTrendLabels.length; i++) {
        salesTrendCurrent[i] += num(cur[i]);
        salesTrendPrevious[i] += num(prevArr[i]);
      }
    }
    const salesTrend = salesTrendLabels.map((week, i) => ({
      week,
      current: round2(salesTrendCurrent[i]),
      previous: round2(salesTrendPrevious[i]),
    }));

    const categorySales = new Map<string, number>();
    for (const row of okRows) {
      const mix = Array.isArray(row.data?.charts?.categoryMix)
        ? row.data.charts.categoryMix
        : [];
      for (const c of mix) {
        const name = String(c?.name ?? "Other").trim() || "Other";
        categorySales.set(name, (categorySales.get(name) ?? 0) + num(c?.value));
      }
    }
    const categoryTotal = [...categorySales.values()].reduce((s, v) => s + v, 0);
    const categoryMix = [...categorySales.entries()]
      .map(([name, value]) => ({
        name,
        value:
          categoryTotal > 0 ? round2((value / categoryTotal) * 100) : 0,
      }))
      .sort((a, b) => b.value - a.value);

    const channelSalesLakhs = new Map<string, number>();
    for (const row of okRows) {
      const channels = Array.isArray(row.data?.charts?.channelComparison)
        ? row.data.charts.channelComparison
        : [];
      for (const c of channels) {
        const channelName = String(c?.channel ?? "Other").trim() || "Other";
        channelSalesLakhs.set(
          channelName,
          (channelSalesLakhs.get(channelName) ?? 0) + num(c?.salesLakhs),
        );
      }
    }
    const channelComparison = [...channelSalesLakhs.entries()]
      .map(([name, value]) => ({
        name,
        value: round2(value),
      }))
      .sort((a, b) => b.value - a.value);

    const partnerPerformance = okRows
      .map((row) => {
        const p = row.data?.partners?.data?.[0];
        return {
          name: p?.peerPartner ?? row.pp_name ?? "—",
          village: p?.village ?? "—",
          farmers: num(p?.farmers),
          orders: num(p?.orders),
          sales: round2(num(p?.sales)),
          incentive: round2(num(p?.incentive)),
          lastOrder: p?.lastOrder ?? "—",
          status: p?.status ?? "ACTIVE",
        };
      })
      .sort((a, b) => b.orders - a.orders || b.sales - a.sales);

    const farmersOrdered = Math.round(
      (num(items.kpis.totalFarmers) * num(items.kpis.conversionPercent)) / 100,
    );
    const repeatFarmers = Math.round(
      (farmersOrdered * num(items.kpis.repeatOrderPercent)) / 100,
    );
    const farmerFunnel = [
      { label: "Total Farmers", value: num(items.kpis.totalFarmers), color: "#1f6f54" },
      { label: "Farmers Ordered", value: farmersOrdered, color: "#245846" },
      { label: "Repeat Farmers", value: repeatFarmers, color: "#2f8f67" },
      { label: "Active Partners", value: num(items.kpis.activePeerPartners), color: "#4db68b" },
    ];

    const totalPartnerSales = partnerPerformance.reduce((s, p) => s + num(p.sales), 0);
    const incentiveSummary = partnerPerformance.map((p) => ({
      partner: p.name,
      sales: p.sales,
      pct:
        totalPartnerSales > 0
          ? `${round2((num(p.sales) / totalPartnerSales) * 100)}%`
          : "0%",
      earned: p.incentive,
    }));

    apiResponse(
      res,
      200,
      {
        total_pp: dashboards.length,
        items,
        salesTrend,
        categoryMix,
        channelComparison,
        partnerPerformance,
        farmerFunnel,
        incentiveSummary,
      },
      "Peer partner performance dashboard",
    );
  } catch (_error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};
