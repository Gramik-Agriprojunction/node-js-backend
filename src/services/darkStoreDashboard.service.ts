import { prisma } from "../prisma";

type DarkStoreDashboardFilters = {
  startDate?: string;
  endDate?: string;
  district?: string;
  storeId?: string | number;
};

type DashboardOrder = {
  id: number;
  code: string | null;
  odooLocationId: number | null;
  status: string;
  totalAmount: number;
  createdAt: Date;
  shippingAddress: unknown;
  items?: Array<{ productId: number }>;
};

const DARK_STORE_ROLE_NAMES = ["DARK STORE", "DARK_STORE", "DARKSTORE"];
const RECENT_ORDERS_LIMIT = 20;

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

const addDays = (date: Date, days: number) => {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
};

const parseOptionalDate = (value: unknown) => {
  if (typeof value !== "string" || !value.trim()) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

const normalizeStatus = (value: unknown) =>
  String(value ?? "")
    .trim()
    .toUpperCase();

const formatShortDay = (date: Date) =>
  date.toLocaleDateString("en-IN", { weekday: "short" });

const getDateKey = (date: Date) => startOfDay(date).toISOString().slice(0, 10);

const getShippingField = (value: unknown, keys: string[]) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "";
  const record = value as Record<string, unknown>;
  const match = keys.find((key) => {
    const current = record[key];
    return current != null && String(current).trim() !== "";
  });
  return match ? String(record[match] ?? "").trim() : "";
};

const buildOrderSlices = (orders: DashboardOrder[]) => {
  let delivered = 0;
  let pending = 0;
  let cancelled = 0;
  let revenue = 0;

  orders.forEach((order) => {
    const status = normalizeStatus(order.status);
    revenue += Number(order.totalAmount ?? 0);

    if (status === "DELIVERED") delivered += 1;
    else if (status === "CANCELLED") cancelled += 1;
    else pending += 1;
  });

  return {
    orders: orders.length,
    delivered,
    pending,
    cancelled,
    revenue: Math.round(revenue),
  };
};

const buildTrendSeries = (
  orders: DashboardOrder[],
  odooLocationId?: number | null,
) => {
  const today = endOfDay(new Date());
  const start = startOfDay(addDays(today, -6));
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = addDays(start, index);
    return {
      key: getDateKey(date),
      day: formatShortDay(date),
      revenue: 0,
      orders: 0,
    };
  });
  const map = new Map(days.map((entry) => [entry.key, entry]));

  orders.forEach((order) => {
    if (
      odooLocationId != null &&
      Number(order.odooLocationId) !== Number(odooLocationId)
    ) {
      return;
    }

    const key = getDateKey(order.createdAt);
    const bucket = map.get(key);
    if (!bucket) return;

    bucket.orders += 1;
    bucket.revenue += Math.round(Number(order.totalAmount ?? 0));
  });

  return {
    revenue: days.map(({ day, revenue }) => ({ day, revenue })),
    orders: days.map(({ day, orders }) => ({ day, orders })),
  };
};

export const getDarkStoreDashboardStats = async (
  filters: DarkStoreDashboardFilters = {},
) => {
  try {
    const today = new Date();
    const parsedStart = parseOptionalDate(filters.startDate);
    const parsedEnd = parseOptionalDate(filters.endDate);
    const currentStart = startOfDay(parsedStart ?? today);
    const currentEnd = endOfDay(parsedEnd ?? parsedStart ?? today);
    const daySpan =
      Math.max(
        1,
        Math.round(
          (currentEnd.getTime() - currentStart.getTime()) /
            (1000 * 60 * 60 * 24),
        ) + 1,
      ) || 1;
    const previousStart = startOfDay(addDays(currentStart, -daySpan));
    const previousEnd = endOfDay(addDays(currentStart, -1));

    // Store the original businessLocation ID from filter
    const businessLocationId = Number(filters.storeId ?? 0) || null;
    console.log(
      businessLocationId,
      filters.storeId,
      "businessLocationId from filter",
    );

    const districtFilter = String(filters.district ?? "")
      .trim()
      .toLowerCase();

    const darkStoreRoles = await prisma.role.findMany({
      where: { name: { in: DARK_STORE_ROLE_NAMES } },
      select: { id: true },
    });
    const darkStoreRoleIds = darkStoreRoles.map((role) => role.id);

    if (!darkStoreRoleIds.length) {
      return {
        status: true,
        statusCode: 200,
        msg: "Dark store dashboard fetched successfully",
        data: {
          summary: {
            totalStores: 0,
            totalOrders: 0,
            delivered: 0,
            pending: 0,
            cancelled: 0,
            totalRevenue: 0,
            prevRevenue: 0,
            prevOrders: 0,
            avgRevenuePerStore: 0,
            fulfillmentRate: 0,
          },
          stores: [],
          charts: {
            revenueTrend: [],
            ordersTrend: [],
            revenueByStore: [],
            fulfillment: [],
          },
          filters: {
            districts: [],
            applied: {
              district: districtFilter || "all",
              storeId: businessLocationId,
              startDate: currentStart.toISOString(),
              endDate: currentEnd.toISOString(),
            },
          },
          detail: null,
        },
      };
    }

    const darkStoreUserDetails = await prisma.userDetails.findMany({
      where: {
        warehouseId: { not: null },
        deletedAt: null,
        user: {
          deletedAt: null,
          roleId: { in: darkStoreRoleIds },
        },
      },
      select: {
        warehouseId: true,
        shopName: true,
        user: {
          select: {
            id: true,
            name: true,
            mobile: true,
          },
        },
      },
    });

    const odooLocationIds = [
      ...new Set(
        darkStoreUserDetails
          .map((item) => Number(item.warehouseId ?? 0))
          .filter((id) => id > 0),
      ),
    ];

    const businessLocations = odooLocationIds.length
      ? await prisma.businessLocation.findMany({
          where: { id: { in: odooLocationIds } },
          select: {
            id: true,
            name: true,
            city: true,
            state: true,
            code: true,
            odooLocationId: true,
            contactPersonMobile: true,
            contactPersonNumber: true,
            contactPersonName: true,
          },
        })
      : [];

    // Map businessLocation.id to odooLocationId
    let selectedOdooLocationId: number | null = null;
    if (businessLocationId) {
      const selectedBusinessLocation = businessLocations.find(
        (loc) => loc.id === businessLocationId,
      );
      selectedOdooLocationId = selectedBusinessLocation?.odooLocationId ?? null;
      console.log(
        selectedOdooLocationId,
        "mapped odooLocationId for store",
        businessLocationId,
      );
    }

    const locationMetaMap = new Map<number, any>();
    darkStoreUserDetails.forEach((item) => {
      const warehouseId = Number(item.warehouseId ?? 0);
      if (!warehouseId) return;
      const current = locationMetaMap.get(warehouseId) || {
        users: [] as any[],
      };
      current.users.push(item.user);
      current.shopName = item.shopName ?? current.shopName ?? null;
      locationMetaMap.set(warehouseId, current);
    });

    const allDistricts = Array.from(
      new Set(
        businessLocations
          .map((location) =>
            String(location.city ?? location.state ?? "").trim(),
          )
          .filter(Boolean),
      ),
    ).sort((a, b) => a.localeCompare(b));

    const filteredLocations = businessLocations.filter((location) => {
      if (
        districtFilter &&
        districtFilter !== "all" &&
        String(location.city ?? location.state ?? "")
          .trim()
          .toLowerCase() !== districtFilter
      ) {
        return false;
      }

      // Use the mapped odooLocationId for filtering
      if (
        selectedOdooLocationId &&
        location.odooLocationId !== selectedOdooLocationId
      ) {
        return false;
      }

      return true;
    });

    const filteredLocationIds = filteredLocations
      .map((location) => location.odooLocationId)
      .filter((id): id is number => id !== null && id !== undefined);

    const [currentOrders, previousOrders, trendOrders, recentOrders] =
      filteredLocationIds.length
        ? await Promise.all([
            prisma.order.findMany({
              where: {
                odooLocationId: { in: filteredLocationIds },
              },
              select: {
                id: true,
                code: true,
                businessLocationId: true,
                odooLocationId: true,
                status: true,
                totalAmount: true,
                createdAt: true,
                shippingAddress: true,
              },
            }),
            prisma.order.findMany({
              where: {
                odooLocationId: { in: filteredLocationIds },
              },
              select: {
                id: true,
                code: true,
                businessLocationId: true,
                odooLocationId: true,
                status: true,
                totalAmount: true,
                createdAt: true,
                shippingAddress: true,
              },
            }),
            prisma.order.findMany({
              where: {
                odooLocationId: { in: filteredLocationIds },
              },
              select: {
                id: true,
                code: true,
                businessLocationId: true,
                odooLocationId: true,
                status: true,
                totalAmount: true,
                createdAt: true,
                shippingAddress: true,
              },
            }),
            prisma.order.findMany({
              orderBy: { createdAt: "desc" },
              select: {
                id: true,
                code: true,
                businessLocationId: true,
                odooLocationId: true,
                status: true,
                totalAmount: true,
                createdAt: true,
                shippingAddress: true,
                items: { take: 1, select: { productId: true } },
              },
            }),
          ])
        : [[], [], [], []];

    const recentProductIds = Array.from(
      new Set(
        recentOrders.flatMap((order) =>
          Array.isArray(order.items)
            ? order.items
                .map((item) => Number(item.productId ?? 0))
                .filter(Boolean)
            : [],
        ),
      ),
    );

    const recentProducts = recentProductIds.length
      ? await prisma.product.findMany({
          where: { id: { in: recentProductIds } },
          select: { id: true, name: true },
        })
      : [];

    const productMap = new Map(
      recentProducts.map((product) => [product.id, product.name]),
    );

    const currentByStore = new Map<number, DashboardOrder[]>();
    currentOrders.forEach((order) => {
      const key = Number(order.odooLocationId ?? 0);
      if (!key) return;
      const group = currentByStore.get(key) || [];
      group.push(order as DashboardOrder);
      currentByStore.set(key, group);
    });

    const previousByStore = new Map<number, DashboardOrder[]>();
    previousOrders.forEach((order) => {
      const key = Number(order.odooLocationId ?? 0);
      if (!key) return;
      const group = previousByStore.get(key) || [];
      group.push(order as DashboardOrder);
      previousByStore.set(key, group);
    });

    const stores = filteredLocations.map((location) => {
      const odooLocationId = location.odooLocationId;
      const currentSlice = buildOrderSlices(
        currentByStore.get(odooLocationId ?? 0) || [],
      );
      console.log(
        currentSlice,
        location,
        previousByStore,
        ">>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>",
      );
      const previousSlice = buildOrderSlices(
        previousByStore.get(odooLocationId ?? 0) || [],
      );
      const locationMeta = locationMetaMap.get(location.id);
      const primaryUser = locationMeta?.users?.[0] ?? null;

      return {
        id: location.id,
        name: locationMeta?.shopName || location.name || `Store ${location.id}`,
        phone:
          primaryUser?.mobile ||
          location.contactPersonMobile ||
          location.contactPersonNumber ||
          "",
        district: location.city || location.state || "—",
        channel: "DARK_STORE",
        ...currentSlice,
        prevRevenue: previousSlice.revenue,
        prevOrders: previousSlice.orders,
        fulfillmentRate: currentSlice.orders
          ? Math.round((currentSlice.delivered / currentSlice.orders) * 100)
          : 0,
      };
    });

    const summaryCurrent = buildOrderSlices(currentOrders as DashboardOrder[]);
    const summaryPrevious = buildOrderSlices(
      previousOrders as DashboardOrder[],
    );
    const revenueTrend = buildTrendSeries(
      trendOrders as DashboardOrder[],
    ).revenue;
    const ordersTrend = buildTrendSeries(
      trendOrders as DashboardOrder[],
    ).orders;

    const detailLocation = businessLocationId
      ? (filteredLocations.find(
          (location) => location.id === businessLocationId,
        ) ?? null)
      : null;

    const detailStore = businessLocationId
      ? (stores.find((store) => store.id === businessLocationId) ?? null)
      : null;

    console.log(
      businessLocationId,
      stores,
      ">>>>>>>>>>>>>>>>>>>>>>AAAAAAAAAAAAAAAAAA",
    );

    const detail = detailStore
      ? {
          store: detailStore,
          trends: buildTrendSeries(
            trendOrders as DashboardOrder[],
            selectedOdooLocationId ?? undefined,
          ),
          recentOrders: recentOrders.map((order) => {
            const shippingAddress = order.shippingAddress;
            return {
              id: order.code || `ORD-${order.id}`,
              farmer:
                getShippingField(shippingAddress, ["fullName", "name"]) ||
                "Customer",
              village:
                getShippingField(shippingAddress, [
                  "village",
                  "city",
                  "district",
                ]) ||
                detailLocation?.city ||
                detailLocation?.state ||
                "—",
              product:
                productMap.get(Number(order.items?.[0]?.productId ?? 0)) || "—",
              amount: Math.round(Number(order.totalAmount ?? 0)),
              status: normalizeStatus(order.status)
                .toLowerCase()
                .replace(/_/g, " ")
                .replace(/\b\w/g, (match) => match.toUpperCase()),
              date: order.createdAt.toLocaleDateString("en-IN", {
                day: "2-digit",
                month: "short",
                year: "numeric",
              }),
            };
          }),
        }
      : null;

    return {
      status: true,
      statusCode: 200,
      msg: "Dark store dashboard fetched successfully",
      data: {
        summary: {
          totalStores: stores.length,
          totalOrders: summaryCurrent.orders,
          delivered: summaryCurrent.delivered,
          pending: summaryCurrent.pending,
          cancelled: summaryCurrent.cancelled,
          totalRevenue: summaryCurrent.revenue,
          prevRevenue: summaryPrevious.revenue,
          prevOrders: summaryPrevious.orders,
          avgRevenuePerStore: stores.length
            ? Math.round(summaryCurrent.revenue / stores.length)
            : 0,
          fulfillmentRate: summaryCurrent.orders
            ? Math.round(
                (summaryCurrent.delivered / summaryCurrent.orders) * 100,
              )
            : 0,
        },
        stores,
        charts: {
          revenueTrend,
          ordersTrend,
          revenueByStore: [...stores]
            .sort((a, b) => b.revenue - a.revenue)
            .slice(0, 6)
            .map((store) => ({
              name: String(store.name).split(" ").slice(0, 2).join(" "),
              revenue: store.revenue,
            })),
          fulfillment: [...stores]
            .map((store) => ({
              name: String(store.name).split(" ")[0],
              rate: store.fulfillmentRate,
            }))
            .sort((a, b) => b.rate - a.rate),
        },
        filters: {
          districts: allDistricts,
          applied: {
            district: districtFilter || "all",
            storeId: businessLocationId,
            startDate: currentStart.toISOString(),
            endDate: currentEnd.toISOString(),
          },
        },
        detail,
      },
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      msg: error?.message || "Failed to fetch dark store dashboard",
      data: null,
    };
  }
};
