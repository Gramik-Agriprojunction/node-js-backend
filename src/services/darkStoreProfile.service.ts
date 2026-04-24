import { type Prisma, DarkStoreCommissionType } from "@prisma/client";
import { prisma } from "../prisma";
import { resolveDarkStoreWarehouseAsLocationId } from "./darkStoreOrder.service";

const normalizeRole = (raw: string) =>
  String(raw ?? "")
    .trim()
    .toUpperCase()
    .replace(/[\s_-]+/g, "");

const toNumber = (v: any): number => {
  const n = typeof v === "number" ? v : Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

export const getDarkStoreProfileService = async (userId: number) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: userId, deletedAt: null },
      include: {
        role: true,
        location: true,
      },
    });

    if (!user) {
      return {
        status: false,
        statusCode: 404,
        data: null,
        msg: "User not found",
      };
    }

    const roleNormalized = normalizeRole(user.role?.name ?? "");
    const isDarkStoreRole = new Set([
      "DARKSTORE",
      // Legacy / fallback support
      "DSO",
      "BSO",
    ]).has(roleNormalized);

    if (!isDarkStoreRole) {
      return {
        status: false,
        statusCode: 403,
        data: null,
        msg: "Dark store profile is not allowed for this role",
      };
    }

    const unreadNotifications = await prisma.notification.count({
      where: { userId, isRead: false },
    });

    const businessLocationId =
      await resolveDarkStoreWarehouseAsLocationId(userId);
    const orderScope: Prisma.OrderWhereInput | null =
      businessLocationId != null
        ? {
            businessLocationId,
            items: { some: {} },
          }
        : null;

    const [totalOrders, delivered, pending, cancelled] =
      orderScope != null
        ? await Promise.all([
            prisma.order.count({ where: orderScope }),
            prisma.order.count({
              where: { ...orderScope, status: "DELIVERED" },
            }),
            prisma.order.count({
              where: { ...orderScope, status: "PENDING" },
            }),
            prisma.order.count({
              where: {
                ...orderScope,
                status: { in: ["CANCELLED", "PICKUP_CANCELLED"] },
              },
            }),
          ])
        : [0, 0, 0, 0];

    const directSaleAgg = await prisma.darkStoreCommission.aggregate({
      where: {
        userId,
        commissionType: DarkStoreCommissionType.DIRECT_SALE,
      },
      _sum: { commissionAmount: true },
      _count: true,
    });
    const direct_farmer_sale_commission = toNumber(
      directSaleAgg._sum.commissionAmount,
    );
    const direct_farmer_sale_total_walk_in = Number(directSaleAgg._count ?? 0);

    let grower_order_commission = 0;
    let grower_order_total_orders = 0;
    if (businessLocationId != null) {
      const growerRows = await prisma.darkStoreCommission.findMany({
        where: {
          commissionType: DarkStoreCommissionType.GROWER,
          order: { businessLocationId },
        },
        select: { orderId: true, commissionAmount: true },
      });
      grower_order_commission = growerRows.reduce(
        (s, r) => s + toNumber(r.commissionAmount),
        0,
      );
      grower_order_total_orders = new Set(
        growerRows.map((r) => r.orderId).filter(Boolean),
      ).size;
    }

    const payableBalance =
      grower_order_commission + direct_farmer_sale_commission;

    const address = await prisma.address.findFirst({
      where: { userId, isDefault: true },
      select: {
        city: true,
        stateName: true,
      },
    });

    const city = address?.city ?? user.location?.village ?? null;
    const state = address?.stateName ?? user.location?.state ?? null;
    const locationStr = city ?? state ?? null;

    const revenue_earned_by_platform =
      grower_order_commission + direct_farmer_sale_commission;

    return {
      status: true,
      statusCode: 200,
      data: {
        id: user.id,
        name: user.name,
        phone: user.mobile,
        retailer_id: `RET-${String(user.id).padStart(3, "0")}`,
        location: locationStr,
        city,
        state,
        notification_count: unreadNotifications,
        total_orders: totalOrders,
        delivered,
        pending,
        cancelled,
        payable_balance: payableBalance,
        grower_order_commission,
        grower_order_total_orders,
        direct_farmer_sale_commission,
        direct_farmer_sale_total_walk_in,
        revenue_earned_by_platform,
      },
      msg: "Profile fetched",
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      data: null,
      msg: error?.message || "Internal server error",
    };
  }
};

