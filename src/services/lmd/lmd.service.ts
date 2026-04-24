import { type Prisma, DarkStoreCommissionType } from "@prisma/client";
import AWS from "aws-sdk";
import axios from "axios";
import sharp from "sharp";
import {
  getImageUrl,
  sendOtpSms,
  isOtpSmsSendSkipped,
  orderPaymentStatusLabelLower,
} from "../../config/helper";
import { prisma } from "../../prisma";
import {
  createUpiQrImageForAmount,
  fetchRazorpayQrCodeEntity,
} from "../payment/razorpayQR.service";
import { sendAndStoreNotification } from "../pushNotification.service";
import { distributeCommissionOnOrderDelivered } from "../adminOrder.service";

/** LMD APIs: binary payment — paid or unpaid (no partial). */
const orderPaymentPaidOrUnpaidLabel = (
  paymentStatus: string | null | undefined,
): "paid" | "unpaid" => {
  const u = String(paymentStatus ?? "")
    .trim()
    .toUpperCase();
  if (["PAID", "SUCCESS", "CAPTURED", "COMPLETED"].includes(u)) return "paid";
  return "unpaid";
};

const startOfDay = (d: Date) => {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
};
const endOfDay = (d: Date) => {
  const x = new Date(d);
  x.setHours(23, 59, 59, 999);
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

const generatePickupOtp = (): string =>
  Math.floor(10000 + Math.random() * 90000).toString();

const isCodPaymentMode = (paymentMode: string | null | undefined) =>
  ["COD", "CASH_ON_DELIVERY"].includes(
    String(paymentMode ?? "")
      .trim()
      .toUpperCase(),
  );

const buildAddressLine = (address: any) =>
  [
    address?.address,
    address?.landMark ?? address?.land_mark,
    address?.city,
    address?.district,
    address?.stateName ?? address?.state,
    address?.pinCode ?? address?.pin,
  ]
    .filter(Boolean)
    .join(", ");

const getLmdDeliverySlots = () => [
  { label: "Morning", time: "9:00 AM - 12:00 PM" },
  { label: "Afternoon", time: "12:00 PM - 3:00 PM" },
  { label: "Evening", time: "3:00 PM - 6:00 PM" },
  { label: "Night", time: "6:00 PM - 9:00 PM" },
];

const formatLmdOrderDate = (value: Date | string | null | undefined) => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";

  const month = date.toLocaleString("en-US", { month: "short" });
  const day = String(date.getDate()).padStart(2, "0");
  const year = date.getFullYear();
  const time = date.toLocaleString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });

  return `${month} ${day} ${year} ${time}`;
};

/** LMD list / counts — aligned with string Order.status (legacy PHP used shipment_tracking numeric IDs). */
const LMD_PENDING_STATUSES = ["PENDING", "CONFIRMED"] as const;
const LMD_PICKUP_STATUSES = [
  "OUT_FOR_DELIVERY",
  "PICKED_UP",
  "MANIFESTED",
] as const;

/** ~ Laravel whereIn(shipment_tracking_status, [7,8,15,2,5,14,13,16]) — all assigned orders LMD should see on home */
const LMD_HOME_PIPELINE_STATUSES = [
  ...LMD_PENDING_STATUSES,
  ...LMD_PICKUP_STATUSES,
  "IN_TRANSIT",
  "DELIVERED",
  "CANCELLED",
  "PICKUP_CANCELLED",
  "REJECTED",
  "RESCHEDULE",
  "RTO",
] as const;

async function fetchLmdLiveOrderCounts(userId: number) {
  const baseWhere = { deliveryPartnerId: userId };
  const [
    pickupOrderCount,
    pendingCount,
    deliveredCount,
    cancelledCount,
    inTransitCount,
    rescheduleCount,
    rtoCount,
  ] = await Promise.all([
    prisma.order.count({
      where: { ...baseWhere, status: { in: [...LMD_PICKUP_STATUSES] } },
    }),
    prisma.order.count({
      where: { ...baseWhere, status: { in: [...LMD_PENDING_STATUSES] } },
    }),
    prisma.order.count({ where: { ...baseWhere, status: "DELIVERED" } }),
    prisma.order.count({
      where: {
        ...baseWhere,
        status: { in: ["CANCELLED", "PICKUP_CANCELLED", "REJECTED"] },
      },
    }),
    prisma.order.count({ where: { ...baseWhere, status: "IN_TRANSIT" } }),
    prisma.order.count({ where: { ...baseWhere, status: "RESCHEDULE" } }),
    prisma.order.count({ where: { ...baseWhere, status: "RTO" } }),
  ]);
  return {
    picked_up: String(pickupOrderCount),
    pending: String(pendingCount),
    delivered: String(deliveredCount),
    cancelled: String(cancelledCount),
    reschedule_order: String(rescheduleCount),
    rto: String(rtoCount),
    in_transit: String(inTransitCount),
  };
}

/**
 * Laravel `statusLabel($shipment_tracking_status)` parity — Order.status → API string (lowercase).
 * 7 pending, 8 delivered, 14 reschedule, 15 pickup, 13 cancelled, 16 pickupcancelled,
 * 17 rejected, 2 intransit, 5 rto.
 */
function lmdPhpStatusLabel(orderStatus: string): string {
  const u = String(orderStatus ?? "")
    .trim()
    .toUpperCase();
  const map: Record<string, string> = {
    PENDING: "PENDING",
    CONFIRMED: "PENDING",
    OUT_FOR_DELIVERY: "PICKUP",
    IN_TRANSIT: "INTRANSIT",
    PICKED_UP: "PICKUP",
    MANIFESTED: "PICKUP",
    DELIVERED: "DELIVERED",
    CANCELLED: "CANCELLED",
    PICKUP_CANCELLED: "PICKUPCANCELLED",
    REJECTED: "REJECTED",
    RESCHEDULE: "RESCHEDULE",
    RTO: "RTO",
  };
  return (map[u] ?? "UNKNOWN").toLowerCase();
}

/** Order list `status` field — same strings as Laravel statusLabel */
function lmdOrderListStatusLabel(orderStatus: string): string {
  return lmdPhpStatusLabel(orderStatus);
}

/** Laravel-style rows for order list + home */
function mapOrdersToLmdListRows(
  orders: Array<{
    id: number;
    code: string | null;
    shippingAddress: unknown;
    status: string;
    userId: number | null;
    totalAmount: unknown;
    couponDiscount?: unknown;
    paymentMode: string | null;
    paymentStatus: string | null;
  }>,
  userMap: Map<
    number,
    {
      id: number;
      name: string | null;
      mobile: string | null;
      email: string | null;
    }
  >,
) {
  return orders.map((order) => {
    const user = order.userId ? (userMap.get(order.userId) ?? null) : null;
    const shipping = (order.shippingAddress ?? {}) as Record<string, unknown>;
    const addressOnly = String(
      (shipping?.address as string | undefined) ?? "",
    ).trim();
    const villageLine = [
      shipping?.village,
      shipping?.district,
      shipping?.stateName ?? shipping?.state,
      shipping?.pinCode ?? shipping?.pin,
    ]
      .filter(Boolean)
      .join(", ");

    const normalizedPaymentMode = String(order.paymentMode ?? "")
      .trim()
      .toUpperCase();

    const payModeLabel =
      normalizedPaymentMode === "COD" ||
      normalizedPaymentMode === "CASH_ON_DELIVERY"
        ? "CASH ON DELIVERY"
        : String(order.paymentMode ?? "")
            .trim()
            .toUpperCase()
            .replace(/_/g, " ");

    const grand = Number(order.totalAmount ?? 0);
    const couponDisc = Number(order.couponDiscount ?? 0);
    const amount = Math.round((grand - couponDisc) * 100) / 100;

    return {
      id: order.id,
      order_id: order.code ?? "",
      payment_status: orderPaymentStatusLabelLower(order.paymentStatus),
      payment_mode: payModeLabel,
      customer_name: String(
        (shipping?.name as string | undefined) ??
          (shipping?.fullName as string | undefined) ??
          user?.name ??
          "",
      ),
      village: addressOnly || villageLine,
      amount,
      status: lmdOrderListStatusLabel(order.status),
    };
  });
}

/** ?status= tab (strings) or legacy numeric shipment id hints from old app */
function resolveLmdHomeStatusFilter(
  raw: string,
): Record<string, unknown> | null {
  const s = raw.trim().toLowerCase();
  if (!s) return null;

  if (/^[0-9]+$/.test(s)) {
    const legacyToWhere: Record<string, Record<string, unknown>> = {
      "2": { status: "IN_TRANSIT" },
      "5": { status: "RTO" },
      "7": { status: { in: [...LMD_PENDING_STATUSES] } },
      "8": { status: "DELIVERED" },
      "13": { status: "CANCELLED" },
      "14": { status: "RESCHEDULE" },
      "15": { status: { in: [...LMD_PICKUP_STATUSES] } },
      "16": { status: "PICKUP_CANCELLED" },
      "17": { status: "REJECTED" },
    };
    const mapped = legacyToWhere[s];
    return mapped ?? null;
  }

  if (s === "pending" || s === "new") {
    return { status: { in: [...LMD_PENDING_STATUSES] } };
  }
  if (s === "pickup" || s === "picked_up" || s === "out_for_delivery") {
    return { status: { in: [...LMD_PICKUP_STATUSES] } };
  }
  if (s === "delivered") return { status: "DELIVERED" };
  if (s === "cancelled" || s === "canceled") {
    return {
      status: { in: ["CANCELLED", "PICKUP_CANCELLED", "REJECTED"] },
    };
  }
  if (s === "pickup_cancelled") return { status: "PICKUP_CANCELLED" };
  if (s === "reject" || s === "rejected") return { status: "REJECTED" };
  if (s === "in_transit" || s === "in-transit") return { status: "IN_TRANSIT" };
  if (s === "reschedule") return { status: "RESCHEDULE" };
  if (s === "rto") return { status: "RTO" };

  return { status: s.toUpperCase().replace(/-/g, "_") };
}

export interface DashboardData {
  numberOfNotifications: number;
  pp_wallet: number;
  total_earning: number;
  todaySales: number;
  totalSales: number;
  thisMonthTarget: number;
  thisMonthAchievedPercentage: number;
  lastMonthSales: number;
  lastMonthTarget: number;
  totalOrders: number;
  pendingOrders: number;
  deliveredOrders: number;
  backlogs: number;
  creditUtilized: number;
  totalMeetings: number;
  observations: number;
  totalTrails: number;
  bsoCount: number;
  ppCount: number;
  totalFarmers: number;
}

const LMD_HOME_PARTNER_RULE = "Delivery baad me, Cash same day";
const LMD_HOME_SUPPORT_PHONE = 9151222825;
/**
 * Home `today_deliveries`: must align with `live_orders.pending` (PENDING + CONFIRMED on this LMD).
 * Other statuses: only if confirmed today (Laravel confirm_at_od parity).
 */

const lmdTodayDeliveryStatusLabel = (orderStatus: string): string =>
  lmdPhpStatusLabel(orderStatus);

function mapTodayDeliveriesForHome(
  orders: Array<{
    id: number;
    shippingAddress: unknown;
    status: string;
    userId: number | null;
    totalAmount: unknown;
  }>,
  userMap: Map<number, { name: string | null }>,
) {
  return orders.map((o) => {
    const shipping = (o.shippingAddress ?? {}) as Record<string, unknown>;
    const customerName = o.userId ? (userMap.get(o.userId)?.name ?? "") : "";
    const village = String(
      (shipping?.address as string | undefined) ?? "",
    ).trim();
    return {
      id: o.id,
      customer_name: customerName,
      village,
      amount: Number(o.totalAmount ?? 0),
      status: lmdTodayDeliveryStatusLabel(o.status),
    };
  });
}

/**
 * LMD home — dashboard payload (partner, live_orders, today_deliveries, earnings, …).
 * Paginated order list remains on GET /orderList.
 */
export const getDashboardService = async (query: any) => {
  try {
    const userId =
      typeof query === "number" ? Number(query) : Number(query?.userId);

    if (!Number.isFinite(userId) || userId <= 0) {
      return {
        status: false,
        statusCode: 400,
        msg: "Valid LMD user id is required",
        data: null,
      };
    }

    const user = await prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      include: {
        role: { select: { id: true, name: true } },
        userDetails: true,
      },
    });

    if (!user) {
      return {
        status: false,
        statusCode: 404,
        msg: "User not found.",
        data: null,
      };
    }

    if (user.role?.name !== "LMD") {
      return {
        status: false,
        statusCode: 403,
        msg: "Access denied. This action is restricted to LMD users.",
        data: null,
      };
    }

    if (user.status !== "ACTIVE") {
      return {
        status: false,
        statusCode: 403,
        msg: "Your account is inactive. Please contact administrator.",
        data: null,
      };
    }

    const todayStart = startOfDay(new Date());
    const todayEnd = new Date(todayStart);
    todayEnd.setHours(23, 59, 59, 999);

    const [notificationCount, liveOrders, todayOrderRows] = await Promise.all([
      prisma.notification.count({ where: { userId } }),
      fetchLmdLiveOrderCounts(userId),
      prisma.order.findMany({
        where: {
          deliveryPartnerId: userId,
          OR: [
            {
              status: { in: [...LMD_PENDING_STATUSES] },
            },
            {
              AND: [
                {
                  status: {
                    in: [
                      ...LMD_PICKUP_STATUSES,
                      "IN_TRANSIT",
                      "CANCELLED",
                      "RESCHEDULE",
                      "RTO",
                    ],
                  },
                },
                {
                  confirmedAt: {
                    gte: todayStart,
                    lte: todayEnd,
                  },
                },
              ],
            },
          ],
        },
        orderBy: { id: "desc" },
        take: 200,
        select: {
          id: true,
          shippingAddress: true,
          status: true,
          userId: true,
          totalAmount: true,
        },
      }),
    ]);

    const customerUsers = await prisma.user.findMany({
      where: {
        id: {
          in: Array.from(
            new Set(
              todayOrderRows
                .map((o) => o.userId)
                .filter((id): id is number => id != null && id > 0),
            ),
          ),
        },
      },
      select: { id: true, name: true },
    });

    const userMap = new Map(customerUsers.map((u) => [u.id, u]));
    const todayDeliveries = mapTodayDeliveriesForHome(todayOrderRows, userMap);

    const payload = {
      partner: {
        name: user.name ?? "",
        rule: LMD_HOME_PARTNER_RULE,
      },
      live_orders: liveOrders,
      today_deliveries: todayDeliveries,
      earnings: {
        this_month: 10000,
      },
      penalties: {
        this_month: 0,
      },
      Support: LMD_HOME_SUPPORT_PHONE,
      notification_count: notificationCount,
      user_image: getImageUrl(user.userDetails?.photo ?? null, true),
    };

    return {
      status: true,
      statusCode: 200,
      msg: "data retrieved successfully",
      data: payload,
    };
  } catch (error: any) {
    
    return {
      status: false,
      statusCode: 500,
      msg: "Failed to fetch dashboard data",
      data: null,
    };
  }
};

export const getProfileLmd = async (userId: number) => {
  try {
    const user = await prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      include: {
        role: { select: { id: true, name: true } },
        location: true,
        userDetails: true,
      },
    });

    if (!user) {
      return {
        status: false,
        statusCode: 404,
        data: null,
        msg: "User not found.",
      };
    }

    if (user.role?.name !== "LMD") {
      return {
        status: false,
        statusCode: 403,
        data: null,
        msg: "Access denied. This action is restricted to LMD users.",
      };
    }

    if (user.status !== "ACTIVE") {
      return {
        status: false,
        statusCode: 403,
        data: null,
        msg: "Your account is inactive. Please contact administrator.",
      };
    }

    const [
      notificationCount,
      pickedUpCount,
      pendingCount,
      deliveredCount,
      cancelledCount,
      rescheduleCount,
      rtoCount,
      inTransitCount,
    ] = await Promise.all([
      prisma.notification.count({ where: { userId } }),
      prisma.order.count({
        where: {
          deliveryPartnerId: userId,
          status: { in: ["OUT_FOR_DELIVERY", "PICKED_UP", "MANIFESTED"] },
        },
      }),
      prisma.order.count({
        where: {
          deliveryPartnerId: userId,
          status: { in: ["PENDING", "CONFIRMED"] },
        },
      }),
      prisma.order.count({
        where: { deliveryPartnerId: userId, status: "DELIVERED" },
      }),
      prisma.order.count({
        where: { deliveryPartnerId: userId, status: "CANCELLED" },
      }),
      prisma.order.count({
        where: { deliveryPartnerId: userId, status: "RESCHEDULE" },
      }),
      prisma.order.count({
        where: { deliveryPartnerId: userId, status: "RTO" },
      }),
      prisma.order.count({
        where: { deliveryPartnerId: userId, status: "IN_TRANSIT" },
      }),
    ]);

    const phone = user.mobile ? String(user.mobile).trim() : null;

    return {
      status: true,
      statusCode: 200,
      data: {
        id: user.id,
        name: user.name ?? "",
        user_type: "delivery_partner",
        phone,
        notification_count: notificationCount,
        avatar: getImageUrl(user.userDetails?.photo ?? null, true)
          ?? "https://agrijunction.s3.ap-south-1.amazonaws.com/uploads/avatar/NJXvumv1SvuozIUCj4z1XuWBl5YNyXnSpv5w2VfL.png",
        orders: {
          picked_up: String(pickedUpCount),
          pending: String(pendingCount),
          delivered: String(deliveredCount),
          cancelled: String(cancelledCount),
          reschedule_order: String(rescheduleCount),
          rto: String(rtoCount),
          in_transit: String(inTransitCount),
        },
      },
      msg: "Profile fetched successfully.",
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

export const updateProfile = async (id: number, body: any) => {
  try {
    const existing = await prisma.user.findFirst({
      where: { id, deletedAt: null },
      include: { location: true, userDetails: true },
    });

    if (!existing) {
      return {
        status: false,
        statusCode: 404,
        data: null,
        msg: "User not found",
      };
    }

    if (body.email && body.email.toLowerCase() !== existing.email) {
      const emailTaken = await prisma.user.findFirst({
        where: {
          email: body.email.toLowerCase(),
          deletedAt: null,
          id: { not: id },
        },
      });

      if (emailTaken) {
        return {
          status: false,
          statusCode: 409,
          data: null,
          msg: "Email already exists",
        };
      }
    }

    const updated = await prisma.$transaction(async (tx) => {
      let locationId = existing.locationId;

      if (body.location) {
        if (existing.location) {
          await tx.location.update({
            where: { id: existing.location.id },
            data: {
              fullAddress:
                body.location.fullAddress ?? existing.location.fullAddress,
              state: body.location.state ?? existing.location.state,
              district: body.location.district ?? existing.location.district,
              block: body.location.block ?? existing.location.block,
              pin: body.location.pin ?? existing.location.pin,
              village: body.location.village ?? existing.location.village,
              lat:
                body.location.lat !== undefined
                  ? Number(body.location.lat)
                  : existing.location.lat,
              long:
                body.location.long !== undefined
                  ? Number(body.location.long)
                  : existing.location.long,
            },
          });
        } else {
          const loc = await tx.location.create({
            data: {
              fullAddress: body.location.fullAddress,
              state: body.location.state,
              district: body.location.district,
              block: body.location.block,
              pin: body.location.pin,
              village: body.location.village,
              lat:
                body.location.lat !== undefined
                  ? Number(body.location.lat)
                  : null,
              long:
                body.location.long !== undefined
                  ? Number(body.location.long)
                  : null,
            },
          });

          locationId = loc.id;

          await tx.user.update({
            where: { id },
            data: { locationId },
          });
        }
      }

      const detailsData: any = {
        ...(body.photo && { photo: body.photo }),

        ...(body.identity?.pan && { pan: body.identity.pan }),
        ...(body.identity?.aadhaar && { aadhaar: body.identity.aadhaar }),
        ...(body.identity?.panPhoto && {
          panPhoto: body.identity.panPhoto,
        }),
        ...(body.identity?.aadhaarPhoto && {
          aadhaarPhoto: body.identity.aadhaarPhoto,
        }),

        ...(body.bank?.accountHolder && {
          accountHolder: body.bank.accountHolder,
        }),
        ...(body.bank?.bankName && {
          bankName: body.bank.bankName,
        }),
        ...(body.bank?.accountNo && {
          accountNo: body.bank.accountNo,
        }),
        ...(body.bank?.ifsc && { ifsc: body.bank.ifsc }),

        ...(body.lmd?.licenseNo && { licenseNo: body.lmd.licenseNo }),
        ...(body.lmd?.vehicleNo && { vehicleNo: body.lmd.vehicleNo }),
      };

      if (existing.userDetails) {
        await tx.userDetails.update({
          where: { userId: id },
          data: detailsData,
        });
      } else {
        await tx.userDetails.create({
          data: {
            userId: id,
            ...detailsData,
          },
        });
      }

      return tx.user.update({
        where: { id },
        data: {
          ...(body.name && { name: body.name }),
          ...(body.mobile && { mobile: body.mobile }),
          ...(body.email && { email: body.email.toLowerCase() }),
          ...(body.source && { source: body.source }),
          ...(body.coin !== undefined && { coin: body.coin }),
        },
        include: {
          role: true,
          location: true,
          userDetails: true,
        },
      });
    });

    const { password, ...result } = updated as any;

    return {
      status: true,
      statusCode: 200,
      data: result,
      msg: "Profile updated successfully",
    };
  } catch (error: any) {
    
    if (error.code === "P2002") {
      const field = error.meta?.target?.[0];
      return {
        status: false,
        statusCode: 409,
        data: null,
        msg: `${field} already exists`,
      };
    }

    return {
      status: false,
      statusCode: 500,
      data: null,
      msg: error?.message || "Internal server error",
    };
  }
};

/** LMD orders: filter by Order.delivery_partner (Prisma: deliveryPartnerId) */
export const getOrders = async (query: any) => {
  try {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 10));
    const skip = (page - 1) * limit;
    const userId = Number(query.userId);

    if (!Number.isFinite(userId) || userId <= 0) {
      return {
        status: false,
        statusCode: 400,
        msg: "Valid LMD user id is required",
        data: null,
      };
    }

    const rawStatus = String(query.status ?? query.order_status ?? "").trim();
    const search = String(query.search ?? "").trim();

    let statusPart: Record<string, unknown>;
    if (!rawStatus) {
      statusPart = { status: { in: [...LMD_HOME_PIPELINE_STATUSES] } };
    } else {
      const resolved = resolveLmdHomeStatusFilter(rawStatus);
      statusPart = resolved ?? {
        status: rawStatus.toUpperCase().replace(/-/g, "_"),
      };
    }

    const andParts: object[] = [
      { deliveryPartnerId: userId },
      {
        NOT: {
          OR: [{ code: null }, { code: "" }],
        },
      },
      statusPart,
    ];
    if (search) {
      andParts.push({
        code: { contains: search, mode: "insensitive" },
      });
    }

    const listWhere = { AND: andParts };

    const liveCounts = await fetchLmdLiveOrderCounts(userId);

    const orderListSelect: any = {
      id: true,
      code: true,
      shippingAddress: true,
      status: true,
      userId: true,

      totalAmount: true,
      paymentMode: true,
      paymentStatus: true,
      couponDiscount: true,
      createdAt: true,
    };

    const total = await prisma.order.count({ where: listWhere });

    const orders = await prisma.order.findMany({
      where: listWhere,
      orderBy: { id: "desc" },
      skip,
      take: limit,
      select: orderListSelect,
    });

    const orderRows = orders as unknown as Array<{
      id: number;
      code: string | null;
      shippingAddress: unknown;
      status: string;
      userId: number | null;
      totalAmount: unknown;
      paymentMode: string | null;
      paymentStatus: string | null;
      createdAt: Date;
    }>;

    const [users] = await Promise.all([
      prisma.user.findMany({
        where: {
          id: {
            in: Array.from(
              new Set(
                orderRows
                  .map((o) => o.userId)
                  .filter((id): id is number => id != null && id > 0),
              ),
            ),
          },
        },
        select: { id: true, name: true, mobile: true, email: true },
      }),
    ]);

    const userMap = new Map(users.map((u) => [u.id, u]));

    const data = mapOrdersToLmdListRows(orderRows, userMap);

    return {
      status: true,
      statusCode: 200,
      msg: "Order list retrieved successfully",
      data: {
        list: data,
        live: liveCounts,
        meta: {
          total,
          page,
          limit,
          totalPages: Math.ceil(total / limit),
        },
      },
    };
  } catch (error: any) {
        return {
      status: false,
      statusCode: 500,
      msg: "Internal server error",
      data: null,
    };
  }
};

export const getOrderDetails = async (
  lmdUserId: string | number,
  orderId: string | number,
) => {
  try {
    const normalizedLmdUserId = Number(lmdUserId);
    const id = Number(orderId);

    if (!Number.isFinite(normalizedLmdUserId) || normalizedLmdUserId <= 0) {
      return {
        status: false,
        statusCode: 400,
        msg: "Invalid LMD user ID",
        data: null,
      };
    }

    if (!Number.isFinite(id) || id <= 0) {
      return {
        status: false,
        statusCode: 400,
        msg: "Invalid order ID",
        data: null,
      };
    }

    const orderSelect: any = {
      id: true,
      code: true,
      userId: true,
      shippingAddress: true,
      billingAddress: true,
      status: true,
      totalAmount: true,
      couponDiscount: true,
      paymentMode: true,
      paymentStatus: true,
      createdAt: true,
      items: true,
    };

    const lmdUser = await prisma.user.findFirst({
      where: {
        id: normalizedLmdUserId,
        deletedAt: null,
      },
      select: {
        id: true,
        name: true,
        mobile: true,
        status: true,
        role: {
          select: {
            name: true,
          },
        },
      },
    });

    if (!lmdUser || lmdUser.role?.name !== "LMD") {
      return {
        status: false,
        statusCode: 403,
        msg: "Access denied. This action is restricted to LMD users.",
        data: null,
      };
    }

    if (lmdUser.status !== "ACTIVE") {
      return {
        status: false,
        statusCode: 403,
        msg: "Your account is inactive. Please contact administrator.",
        data: null,
      };
    }

    const order: any = await prisma.order.findFirst({
      where: {
        id,
        deliveryPartnerId: normalizedLmdUserId,
        NOT: {
          OR: [{ code: null }, { code: "" }],
        },
      },
      select: orderSelect,
    });

    if (!order) {
      return {
        status: false,
        statusCode: 404,
        msg: "Order not found or unauthorized access",
        data: null,
      };
    }

    const items = Array.isArray(order.items) ? (order.items as any[]) : [];
    const productIds = new Set<number>();
    const variantIds = new Set<number>();
    const relatedUserIds = new Set<number>();

    for (const item of items) {
      const productId = Number(item.productId);
      const variantId = Number(item.variantId);

      if (Number.isFinite(productId) && productId > 0) {
        productIds.add(productId);
      }

      if (Number.isFinite(variantId) && variantId > 0) {
        variantIds.add(variantId);
      }
    }

    for (const userId of [order.userId]) {
      const normalizedUserId = Number(userId);

      if (Number.isFinite(normalizedUserId) && normalizedUserId > 0) {
        relatedUserIds.add(normalizedUserId);
      }
    }

    const [products, variants, relatedUsers] = (await Promise.all([
      productIds.size
        ? prisma.product.findMany({
            where: { id: { in: Array.from(productIds) } },
            select: {
              id: true,
              name: true,
              thumbnail: {
                select: {
                  file: true,
                },
              },
            },
          })
        : Promise.resolve([] as any[]),

      variantIds.size
        ? prisma.productVariant.findMany({
            where: { id: { in: Array.from(variantIds) } },
            select: {
              id: true,
              sku: true,
              status: true,
              variantValues: {
                select: {
                  attributeValue: {
                    select: { name: true },
                  },
                },
              },
            },
          })
        : Promise.resolve([] as any[]),

      relatedUserIds.size
        ? prisma.user.findMany({
            where: { id: { in: Array.from(relatedUserIds) } },
            select: {
              id: true,
              name: true,
              email: true,
              mobile: true,
              userDetails: {
                select: {
                  photo: true,
                },
              },
            },
          })
        : Promise.resolve([] as any[]),
    ])) as [any[], any[], any[]];

    const productMap = new Map(products.map((p) => [p.id, p]));
    const variantMap = new Map(variants.map((v) => [v.id, v]));
    const userMap = new Map(
      relatedUsers.map((relatedUser) => [relatedUser.id, relatedUser]),
    );
    const shippingAddress = (order.shippingAddress ||
      order.billingAddress) as any;

    const formattedItems = items.map((item: any) => {
      const product = productMap.get(Number(item.productId));
      const variant = variantMap.get(Number(item.variantId));
      const variantName =
        variant?.variantValues
          ?.map((value: any) => value.attributeValue?.name)
          .filter(Boolean)
          .join(", ") || null;

      return {
        ...item,
        productName: product?.name ?? null,
        productImage: product?.thumbnail?.file
          ? getImageUrl(product.thumbnail.file, true)
          : null,
        variantSku: variant?.sku ?? null,
        variantName,
      };
    });

    const customerUser = order.userId
      ? (userMap.get(order.userId) ?? null)
      : null;

    const survey =
      order.userId != null
        ? (await prisma.lmdFarmerSurvey.count({
            where: { farmerId: Number(order.userId) },
          })) > 0
          ? 1
          : 0
        : 0;

    const couponDisc = Number(order.couponDiscount ?? 0);
    const grand_total =
      Math.round((Number(order.totalAmount ?? 0) - couponDisc) * 100) / 100;

    const payStatusU = String(order.paymentStatus ?? "").toUpperCase();
    const isPaid = payStatusU === "PAID" || payStatusU === "COMPLETED";

    const normalizedPM = String(order.paymentMode ?? "")
      .trim()
      .toUpperCase();
    const payment_mode =
      normalizedPM === "COD" || normalizedPM === "CASH_ON_DELIVERY"
        ? "CASH ON DELIVERY"
        : String(order.paymentMode ?? "")
            .trim()
            .toUpperCase()
            .replace(/_/g, " ");

    const payment_status = orderPaymentStatusLabelLower(order.paymentStatus);

    const collected_amount = isPaid ? 0 : grand_total;

    const formattedOrder = {
      status: true,
      order: {
        id: order.id,
        order_code: order.code ?? "",
        invoice_url: "",
        payment_status,
        payment_mode,
        grand_total,
        order_date: formatLmdOrderDate(order.createdAt),
        total_items: formattedItems.length,
        cod_amount: grand_total,
        collected_amount,
        delivery_slot: getLmdDeliverySlots(),
        order_status: lmdPhpStatusLabel(String(order.status ?? "")),
        farmer_data: {
          id: Number(order.userId ?? 0),
          name: String(
            shippingAddress?.name ??
              shippingAddress?.fullName ??
              customerUser?.name ??
              "",
          ),
          phone: String(
            customerUser?.mobile ??
              shippingAddress?.mobile ??
              shippingAddress?.phone ??
              "",
          ),
          image: getImageUrl(customerUser?.userDetails?.photo ?? null, true),
          address: String(shippingAddress?.address ?? "").trim(),
        },
        order_items: formattedItems.map((item: any) => {
          const q = Number(item.quantity ?? 0);
          const p = Number(item.price ?? 0);
          return {
            product_id: Number(item.productId ?? 0),
            image: item.productImage,
            variant_id: Number(item.variantId ?? 0),
            variation: item.variantName ?? item.variantSku ?? "",
            product_name: item.productName ?? "",
            price: p,
            quantity: q,
            total_price: Math.round(p * q * 100) / 100,
            shipping_charged: 0,
          };
        }),
        user: {
          name: lmdUser?.name ?? "",
          mobile: lmdUser?.mobile ?? "",
        },
        survey,
      },
    };

    return {
      status: true,
      statusCode: 200,
      msg: "Order details retrieved successfully",
      data: formattedOrder,
    };
  } catch (error: any) {
    
    return {
      status: false,
      statusCode: 500,
      msg: "Internal server error",
      data: null,
    };
  }
};

export const sendPickupOtpService = async (
  lmdUserId: string | number,
  orderId: string | number,
) => {
  try {
    const normalizedLmdUserId = Number(lmdUserId);
    const normalizedOrderId = Number(orderId);

    if (!Number.isFinite(normalizedLmdUserId) || normalizedLmdUserId <= 0) {
      return {
        status: false,
        statusCode: 400,
        msg: "Invalid LMD user ID",
        data: null,
      };
    }

    if (!Number.isFinite(normalizedOrderId) || normalizedOrderId <= 0) {
      return {
        status: false,
        statusCode: 400,
        msg: "Invalid order ID",
        data: null,
      };
    }

    const order = await prisma.order.findFirst({
      where: {
        id: normalizedOrderId,
        deliveryPartnerId: normalizedLmdUserId,
      },
      select: {
        id: true,
        code: true,
        status: true,
        businessLocation: {
          select: {
            id: true,
            name: true,
            address: true,
            city: true,
            state: true,
            pincode: true,
            contactPersonName: true,
            contactPersonMobile: true,
            contactPersonNumber: true,
          },
        },
      },
    });

    if (!order) {
      return {
        status: false,
        statusCode: 404,
        msg: "Order not found for this LMD",
        data: null,
      };
    }

    const darkStoreMobile =
      order.businessLocation?.contactPersonMobile ??
      order.businessLocation?.contactPersonNumber ??
      null;

    if (!darkStoreMobile) {
      return {
        status: false,
        statusCode: 400,
        msg: "Dark store contact mobile is not available",
        data: null,
      };
    }

    const otp = generatePickupOtp();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

    await prisma.otp.deleteMany({
      where: { mobile: darkStoreMobile },
    });

    await prisma.otp.create({
      data: {
        mobile: darkStoreMobile,
        otp,
        expiresAt,
      },
    });

    await sendOtpSms(darkStoreMobile, otp);

    return {
      status: true,
      statusCode: 200,
      msg: "Pickup OTP sent successfully",
      data: {
        orderId: order.id,
        orderCode: order.code ?? null,
        otpSent: true,
        otpExpiry: expiresAt,
        ...(isOtpSmsSendSkipped() ? { otp } : {}),
        darkStore: {
          id: order.businessLocation?.id ?? null,
          name: order.businessLocation?.name ?? null,
          contactPersonName: order.businessLocation?.contactPersonName ?? null,
          mobile: darkStoreMobile,
          address: [
            order.businessLocation?.address,
            order.businessLocation?.city,
            order.businessLocation?.state,
            order.businessLocation?.pincode,
          ]
            .filter(Boolean)
            .join(", "),
        },
      },
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      msg: error?.message || "Internal server error",
      data: null,
    };
  }
};

export const verifyPickupOtpService = async (payload: {
  lmdUserId: string | number;
  orderId: string | number;
  otp: string;
}) => {
  try {
    const normalizedLmdUserId = Number(payload.lmdUserId);
    const normalizedOrderId = Number(payload.orderId);
    const otp = String(payload.otp ?? "").trim();

    if (!Number.isFinite(normalizedLmdUserId) || normalizedLmdUserId <= 0) {
      return {
        status: false,
        statusCode: 400,
        msg: "Invalid LMD user ID",
        data: null,
      };
    }

    if (!Number.isFinite(normalizedOrderId) || normalizedOrderId <= 0) {
      return {
        status: false,
        statusCode: 400,
        msg: "Invalid order ID",
        data: null,
      };
    }

    if (!/^\d{5}$/.test(otp)) {
      return {
        status: false,
        statusCode: 400,
        msg: "Valid OTP is required",
        data: null,
      };
    }

    const order = await prisma.order.findFirst({
      where: {
        id: normalizedOrderId,
        deliveryPartnerId: normalizedLmdUserId,
      },
      select: {
        id: true,
        code: true,
        userId: true,
        status: true,
        businessLocation: {
          select: {
            contactPersonMobile: true,
            contactPersonNumber: true,
          },
        },
      },
    });

    if (!order) {
      return {
        status: false,
        statusCode: 404,
        msg: "Order not found for this LMD",
        data: null,
      };
    }

    const darkStoreMobile =
      order.businessLocation?.contactPersonMobile ??
      order.businessLocation?.contactPersonNumber ??
      null;

    if (!darkStoreMobile) {
      return {
        status: false,
        statusCode: 400,
        msg: "Dark store contact mobile is not available",
        data: null,
      };
    }

    const otpRecord = await prisma.otp.findFirst({
      where: {
        mobile: darkStoreMobile,
        otp,
        expiresAt: { gt: new Date() },
      },
      orderBy: { id: "desc" },
    });

    if (!otpRecord) {
      return {
        status: false,
        statusCode: 400,
        msg: "Invalid or expired pickup OTP",
        data: null,
      };
    }

    await prisma.$transaction([
      prisma.otp.delete({
        where: { id: otpRecord.id },
      }),
      prisma.order.update({
        where: { id: order.id },
        data: {
          status: "OUT_FOR_DELIVERY",
          confirmedAt: new Date(),
        },
      }),
    ]);

    if (order.userId) {
      await sendAndStoreNotification({
        userId: Number(order.userId),
        title: "Order picked up",
        message: `Aapka order #${order.code ?? order.id} ab OUT_FOR_DELIVERY hai`,
        type: "OUT_FOR_DELIVERY",
        data: {
          screen: "OrderDetail",
          orderId: String(order.id),
          status: "OUT_FOR_DELIVERY",
        },
        meta: {
          screen: "OrderDetail",
          entityType: "ORDER",
          entityId: order.id,
          status: "OUT_FOR_DELIVERY",
        },
      });
    }

    return {
      status: true,
      statusCode: 200,
      msg: "Pickup OTP verified successfully",
      data: {
        orderId: order.id,
        orderCode: order.code ?? null,
        status: lmdPhpStatusLabel("OUT_FOR_DELIVERY"),
      },
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      msg: error?.message || "Internal server error",
      data: null,
    };
  }
};

const parseOptionalOrderStatusDate = (raw?: string): Date | null => {
  if (raw == null || String(raw).trim() === "") return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
};

const optionalTrimmed = (raw?: string): string | null => {
  const t = String(raw ?? "").trim();
  return t === "" ? null : t;
};

/**
 * Laravel `fetchQr($order_id, $type)` parity before marking delivered.
 * - upi: Razorpay QR fetch → payments_amount_received & close_reason paid → update ledger
 * - cash: upsert delivery_boy_ledger (pending / cash, grand total)
 */
const fetchQrLmdDeliver = async (params: {
  orderId: number;
  lmdUserId: number;
  type?: string;
}): Promise<
  | { ok: true }
  | {
      ok: false;
      statusCode: number;
      data: { status: boolean; message: string };
    }
> => {
  const typeNorm = String(params.type ?? "")
    .trim()
    .toLowerCase();
  if (!typeNorm) {
    return {
      ok: false,
      statusCode: 400,
      data: {
        status: false,
        message: "type is required when status is delivered (upi or cash).",
      },
    };
  }

  const order = await prisma.order.findFirst({
    where: {
      id: params.orderId,
      deliveryPartnerId: params.lmdUserId,
    },
    select: {
      id: true,
      totalAmount: true,
      couponDiscount: true,
    },
  });

  if (!order) {
    return {
      ok: false,
      statusCode: 422,
      data: { status: false, message: "No order found." },
    };
  }

  const grandTotal =
    Math.round(
      (Number(order.totalAmount ?? 0) - Number(order.couponDiscount ?? 0)) *
        100,
    ) / 100;

  if (typeNorm === "upi") {
    const ledger = await prisma.deliveryBoyLedger.findFirst({
      where: {
        orderId: params.orderId,
        deliveryBoyId: params.lmdUserId,
      },
    });

    if (!ledger?.qrId) {
      return {
        ok: false,
        statusCode: 400,
        data: {
          status: false,
          message: "Payment was not recieved",
        },
      };
    }

    try {
      const qr = await fetchRazorpayQrCodeEntity(ledger.qrId);
      const receivedPaise = Number(qr.payments_amount_received ?? 0);
      const paymentsCount = Number(qr.payments_count_received ?? 0);
      const closeReason = String(qr.close_reason ?? "").toLowerCase();

      /** Relaxed vs strict Laravel: any captured amount, or payment count, or close_reason paid. */
      const paidOk =
        receivedPaise > 0 || paymentsCount > 0 || closeReason === "paid";

      if (paidOk) {
        const rupees = receivedPaise > 0 ? receivedPaise / 100 : grandTotal;
        await prisma.deliveryBoyLedger.update({
          where: { id: ledger.id },
          data: {
            collectedAmount: rupees,
            status: "success",
            type: "upi",
          },
        });
        return { ok: true };
      }

      return {
        ok: false,
        statusCode: 400,
        data: {
          status: false,
          message: "Payment was not recieved",
        },
      };
    } catch (error: any) {
      const msg =
        error?.response?.data?.error?.description ||
        error?.response?.data?.description ||
        error?.message ||
        "Payment was not recieved";
      return {
        ok: false,
        statusCode: 400,
        data: {
          status: false,
          message: String(msg),
        },
      };
    }
  }

  if (
    typeNorm === "cash" ||
    typeNorm === "cod" ||
    typeNorm === "cash_on_delivery"
  ) {
    const existing = await prisma.deliveryBoyLedger.findFirst({
      where: { orderId: params.orderId },
    });

    const data = {
      collectedAmount: grandTotal,
      status: "pending",
      type: "cash",
      qrId: null as string | null,
      deliveryBoyId: params.lmdUserId,
    };

    if (existing) {
      await prisma.deliveryBoyLedger.update({
        where: { id: existing.id },
        data,
      });
    } else {
      await prisma.deliveryBoyLedger.create({
        data: {
          orderId: params.orderId,
          ...data,
        },
      });
    }
    return { ok: true };
  }

  return {
    ok: false,
    statusCode: 400,
    data: {
      status: false,
      message: "Invalid type. Use upi or cash.",
    },
  };
};

type LmdUpdateTransition =
  | "delivered"
  | "pickup"
  | "pickup_cancelled"
  | "reject"
  | "reschedule"
  | "cancel";

const notifyLmdOrderTransition = async (
  order: { id: number; code: string | null; userId: number | null },
  transition: LmdUpdateTransition,
) => {
  if (!order.userId) return;

  const byCase: Record<
    LmdUpdateTransition,
    { title: string; message: string; type: string; orderStatus: string }
  > = {
    delivered: {
      title: "Order delivered successfully",
      message: `Order delivered successfully for order #${order.code ?? order.id}`,
      type: "ORDER_DELIVERED",
      orderStatus: "DELIVERED",
    },
    pickup: {
      title: "Order picked up",
      message: `Order picked up for order #${order.code ?? order.id}`,
      type: "OUT_FOR_DELIVERY",
      orderStatus: "PICKED_UP",
    },
    pickup_cancelled: {
      title: "Pickup cancelled",
      message: `Pickup cancelled for order #${order.code ?? order.id}`,
      type: "ORDER_CANCELLED",
      orderStatus: "PICKUP_CANCELLED",
    },
    reject: {
      title: "Order rejected",
      message: `Order rejected for order #${order.code ?? order.id}`,
      type: "ORDER_CANCELLED",
      orderStatus: "REJECTED",
    },
    reschedule: {
      title: "Order rescheduled",
      message: `Order rescheduled for order #${order.code ?? order.id}`,
      type: "GENERAL",
      orderStatus: "RESCHEDULE",
    },
    cancel: {
      title: "Order cancelled",
      message: `Order cancelled for order #${order.code ?? order.id}`,
      type: "ORDER_CANCELLED",
      orderStatus: "CANCELLED",
    },
  };

  const n = byCase[transition];
  await sendAndStoreNotification({
    userId: Number(order.userId),
    title: n.title,
    message: n.message,
    type: n.type as any,
    data: {
      screen: "OrderDetail",
      orderId: String(order.id),
      status: n.orderStatus,
    },
    meta: {
      screen: "OrderDetail",
      entityType: "ORDER",
      entityId: order.id,
      status: n.orderStatus,
    },
  });
};

/**
 * LMD update order status — Laravel `UpdateOrderStatus` parity.
 * History rows go to `order_statuses`; current state on `Order.status`.
 */
export const updateOrderStatusByLmdService = async (payload: {
  lmdUserId: string | number;
  orderId: string | number;
  status: string;
  reason?: string;
  type?: string;
  date?: string;
  slot?: string;
}) => {
  try {
    const normalizedLmdUserId = Number(payload.lmdUserId);
    const normalizedOrderId = Number(payload.orderId);
    let requestedStatus = String(payload.status ?? "")
      .trim()
      .toLowerCase();
    if (requestedStatus === "cancelled") {
      requestedStatus = "cancel";
    }

    const reason = optionalTrimmed(payload.reason);
    const slot = optionalTrimmed(payload.slot);
    const statusDate = parseOptionalOrderStatusDate(payload.date);

    if (!Number.isFinite(normalizedLmdUserId) || normalizedLmdUserId <= 0) {
      return {
        status: false,
        statusCode: 400,
        msg: "Invalid LMD user ID",
        data: { status: false, message: "Invalid LMD user ID" },
      };
    }

    if (!Number.isFinite(normalizedOrderId) || normalizedOrderId <= 0) {
      return {
        status: false,
        statusCode: 400,
        msg: "Invalid order ID",
        data: { status: false, message: "Invalid order ID" },
      };
    }

    const allowed = new Set([
      "delivered",
      "pickup",
      "pickup_cancelled",
      "reject",
      "reschedule",
      "cancel",
    ]);

    if (!allowed.has(requestedStatus)) {
      return {
        status: false,
        statusCode: 400,
        msg: "Invalid status value",
        data: { status: false, message: "Invalid status value" },
      };
    }

    const order = await prisma.order.findFirst({
      where: {
        id: normalizedOrderId,
        deliveryPartnerId: normalizedLmdUserId,
      },
      select: {
        id: true,
        code: true,
        userId: true,
        createdBy: true,
        totalAmount: true,
        couponDiscount: true,
        status: true,
      },
    });

    if (!order) {
      return {
        status: false,
        statusCode: 422,
        msg: "No order found.",
        data: { status: false, message: "No order found." },
      };
    }

    if (requestedStatus === "delivered") {
      const pay = await fetchQrLmdDeliver({
        orderId: order.id,
        lmdUserId: normalizedLmdUserId,
        type: payload.type,
      });
      if (!pay.ok) {
        return {
          status: false,
          statusCode: pay.statusCode,
          msg: String(pay.data.message),
          data: pay.data,
        };
      }
    }

    if (requestedStatus === "delivered") {
      await prisma.$transaction(async (tx) => {
        const deliveredAt = statusDate ?? new Date();

        await tx.orderStatus.create({
          data: {
            orderId: order.id,
            status: "delivered",
            date: deliveredAt,
            reason,
            slot: null,
          },
        });

        await tx.order.update({
          where: { id: order.id },
          data: {
            status: "DELIVERED",
            confirmedAt: deliveredAt,
          },
        });

        if (String(order.status ?? "").toUpperCase() !== "DELIVERED") {
          await distributeCommissionOnOrderDelivered(tx, {
            id: order.id,
            userId: order.userId ?? null,
            createdBy: order.createdBy ?? null,
            totalAmount: Number(order.totalAmount ?? 0),
            deliveredAt,
          });

          const growerId =
            order.userId != null && Number.isFinite(Number(order.userId))
              ? Number(order.userId)
              : 0;
          if (growerId > 0) {
            const commissionConfig =
              await tx.darkStoreOrderCommissionConfig.findUnique({
                where: { id: 1 },
                select: { growerCommissionPercent: true },
              });
            const commissionPct = Math.min(
              100,
              Math.max(
                0,
                Number(commissionConfig?.growerCommissionPercent ?? 0),
              ),
            );
            const baseGrand =
              Math.round(
                (Number(order.totalAmount ?? 0) -
                  Number(order.couponDiscount ?? 0)) *
                  100,
              ) / 100;
            const commissionAmount =
              Math.round(((baseGrand * commissionPct) / 100) * 100) / 100;

            await tx.darkStoreCommission.create({
              data: {
                userId: growerId,
                orderId: order.id,
                commissionType: DarkStoreCommissionType.GROWER,
                commissionPercentage: commissionPct,
                commissionAmount,
              },
            });
          }
        }
      });
      await notifyLmdOrderTransition(order, "delivered");
    } else if (requestedStatus === "pickup") {
      await prisma.$transaction([
        prisma.orderStatus.create({
          data: {
            orderId: order.id,
            status: "pickup",
            date: statusDate,
            reason,
            slot: null,
          },
        }),
        prisma.order.update({
          where: { id: order.id },
          data: { status: "PICKED_UP" },
        }),
      ]);
      await notifyLmdOrderTransition(order, "pickup");
    } else if (requestedStatus === "pickup_cancelled") {
      await prisma.$transaction([
        prisma.orderStatus.create({
          data: {
            orderId: order.id,
            status: "pickup_cancelled",
            date: statusDate,
            reason,
            slot: null,
          },
        }),
        prisma.order.update({
          where: { id: order.id },
          data: { status: "PICKUP_CANCELLED" },
        }),
      ]);
      await notifyLmdOrderTransition(order, "pickup_cancelled");
    } else if (requestedStatus === "reject") {
      await prisma.$transaction([
        prisma.orderStatus.create({
          data: {
            orderId: order.id,
            status: "rejected",
            date: statusDate,
            reason,
            slot: null,
          },
        }),
        prisma.order.update({
          where: { id: order.id },
          data: { status: "REJECTED" },
        }),
      ]);
      await notifyLmdOrderTransition(order, "reject");
    } else if (requestedStatus === "reschedule") {
      await prisma.$transaction([
        prisma.orderStatus.create({
          data: {
            orderId: order.id,
            status: "reschedule",
            date: statusDate,
            reason,
            slot,
          },
        }),
        prisma.order.update({
          where: { id: order.id },
          data: { status: "RESCHEDULE" },
        }),
      ]);
      await notifyLmdOrderTransition(order, "reschedule");
    } else if (requestedStatus === "cancel") {
      await prisma.$transaction([
        prisma.order.update({
          where: { id: order.id },
          data: {
            status: "CANCELLED",
            cancelReason: reason,
            cancelledAt: new Date(),
          },
        }),
        prisma.orderStatus.create({
          data: {
            orderId: order.id,
            status: "cancelled",
            date: statusDate,
            reason,
            slot,
          },
        }),
      ]);
      await notifyLmdOrderTransition(order, "cancel");
    }

    return {
      status: true,
      statusCode: 200,
      msg: `Status updated as ${requestedStatus}`,
      data: {
        status: true,
        message: `Status updated as ${requestedStatus}`,
      },
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      msg: error?.message || "Something went wrong!",
      data: {
        status: false,
        message: "Something went wrong!",
        error: error?.message ?? "Unknown error",
      },
    };
  }
};

const ucfirstLedgerStatus = (s: string | null | undefined) => {
  const t = String(s ?? "").trim();
  if (!t) return "";
  return t.charAt(0).toUpperCase() + t.slice(1).toLowerCase();
};

const fmtLedgerMoneyString = (n: number | null | undefined) =>
  Number(n ?? 0).toFixed(2);

const fmtGmtSettlementCode = (settlementTableId: number) =>
  `GMT${String(settlementTableId).padStart(5, "0")}`;

/** Laravel Carbon-style ISO: `2026-03-02T09:28:36.000000Z` */
const toLaravelIsoDate = (d: Date | null | undefined): string | null => {
  if (!d) return null;
  return d.toISOString().replace(/\.\d{3}Z$/, ".000000Z");
};

/** Relative S3 keys → full URL (Laravel `config` + path parity). */
const lmdPublicAssetUrl = (path: string | null | undefined): string | null => {
  if (path == null || String(path).trim() === "") return null;
  const p = String(path).trim();
  if (/^https?:\/\//i.test(p)) return p;
  const base = (process.env.AWS_URL ?? "").replace(/\/$/, "");
  if (!base) return p;
  return `${base}/${p.replace(/^\//, "")}`;
};

const ledgerFieldNorm = (v: string | null | undefined) =>
  String(v ?? "")
    .replace(/\u200b/g, "")
    .trim()
    .toLowerCase();

/** Open / unpaid settlement rows: DB often has NULL or "" instead of literal `pending`. */
const effectiveLedgerStatus = (status: string | null | undefined): string => {
  const t = ledgerFieldNorm(status);
  return t === "" ? "pending" : t;
};

/**
 * Laravel parity:
 *   $data = DeliveryBoyLedger::where(['delivery_boy_id' => Auth::id(), 'type' => 'cash']);
 *   + optional status / search filters
 *   $data = $data->get();
 */
export const getCashSettlementListService = async (
  lmdUserId: string | number,
  query?: { status?: string; search?: string },
) => {
  try {
    const normalizedLmdUserId = Number(lmdUserId);

    if (!Number.isFinite(normalizedLmdUserId) || normalizedLmdUserId <= 0) {
      return {
        status: false,
        statusCode: 400,
        msg: "Invalid LMD user ID",
        data: null,
      };
    }

    /** Base where: delivery_boy_id = Auth::id() AND type = 'cash' */
    const baseWhere: Prisma.DeliveryBoyLedgerWhereInput = {
      deliveryBoyId: normalizedLmdUserId,
      type: "cash",
    };

    /** Counts: always from base (no status/search filter) */
    const [total, pending_count, settled_count] = await Promise.all([
      prisma.deliveryBoyLedger.count({ where: baseWhere }),
      prisma.deliveryBoyLedger.count({
        where: { ...baseWhere, status: "pending" },
      }),
      prisma.deliveryBoyLedger.count({
        where: { ...baseWhere, status: { in: ["success", "settled"] } },
      }),
    ]);

    const list_count = {
      pending_count: String(pending_count),
      settled_count: String(settled_count),
      total,
    };

    /** Build list where: base + optional status + optional search */
    const listWhere: Prisma.DeliveryBoyLedgerWhereInput = { ...baseWhere };

    const statusParam = String(query?.status ?? "").trim().toLowerCase();
    if (statusParam) {
      if (statusParam === "success" || statusParam === "settled") {
        listWhere.status = { in: ["success", "settled"] };
      } else {
        listWhere.status = statusParam;
      }
    }

    if (query?.search) {
      const search = query.search.trim();
      if (search) {
        listWhere.OR = [
          { ledgerSettlements: { some: { settlementId: { equals: Number(search) || -1 } } } },
          { collectedAmount: { equals: Number(search) || -1 } },
          { status: { contains: search, mode: "insensitive" } },
        ];
      }
    }

    const rows = await prisma.deliveryBoyLedger.findMany({
      where: listWhere,
      orderBy: { createdAt: "desc" },
      include: {
        order: {
          select: {
            code: true,
            userId: true,
            shippingAddress: true,
            totalAmount: true,
          },
        },
        ledgerSettlements: {
          orderBy: { id: "desc" },
          take: 1,
          include: {
            settlement: true,
          },
        },
      },
    });

    
    const userIds = Array.from(
      new Set(
        rows
          .map((r) => r.order?.userId)
          .filter((id): id is number => id != null && id > 0),
      ),
    );

    const users =
      userIds.length > 0
        ? await prisma.user.findMany({
            where: { id: { in: userIds } },
            select: {
              id: true,
              name: true,
              mobile: true,
              userDetails: { select: { photo: true } },
            },
          })
        : [];

    const userMap = new Map(users.map((u) => [u.id, u]));

    const items = rows.map((r) => {
      const order = r.order;
      const shipping = (order?.shippingAddress ?? {}) as Record<
        string,
        unknown
      >;
      const uid = order?.userId ?? null;
      const u = uid ? (userMap.get(uid) ?? null) : null;
      const link = r.ledgerSettlements?.[0];
      const s = link?.settlement;

      let settlement: Record<string, unknown> | null = null;
      if (s) {
        settlement = {
          id: s.id,
          settlement_id: fmtGmtSettlementCode(s.id),
          bank_list_id: s.bankListId ?? null,
          delivery_boy_id: s.deliveryBoyId,
          amount: fmtLedgerMoneyString(s.amount),
          reciept: s.reciept ?? null,
          verify_date: s.verifyDate ? toLaravelIsoDate(s.verifyDate) : null,
          verify_by: s.verifyBy ?? null,
          type: s.type ?? null,
          status: s.status != null ? String(s.status).toLowerCase() : null,
          comment: s.comment ?? null,
          created_at: toLaravelIsoDate(s.createdAt),
          updated_at: toLaravelIsoDate(s.updatedAt),
          laravel_through_key: r.id,
        };
      }

      const collectedStr = fmtLedgerMoneyString(r.collectedAmount);
      const depNum = Number(r.depositeAmount ?? 0);
      const deposite_amount =
        depNum === 0 ? 0 : fmtLedgerMoneyString(r.depositeAmount);

      return {
        id: r.id,
        settlement,
        order_code: order?.code ?? null,
        order_id: r.orderId,
        type: r.type ?? null,
        status: ucfirstLedgerStatus(r.status),
        slot: "Morning (9am-12pm)",
        farmer: {
          id: uid ?? 0,
          name: String(shipping?.name ?? shipping?.fullName ?? u?.name ?? ""),
          phone: String(u?.mobile ?? shipping?.mobile ?? shipping?.phone ?? ""),
          image: lmdPublicAssetUrl(u?.userDetails?.photo ?? null),
          address: String(shipping?.address ?? "").trim(),
        },
        collected_amount: collectedStr,
        deposite_amount,
        order_amount: Math.round(Number(order?.totalAmount ?? 0)),
      };
    });

    const dayStart = startOfDay(new Date());
    const dayEnd = endOfDay(new Date());
    const todayRows = await prisma.deliveryBoyLedger.findMany({
      where: {
        deliveryBoyId: normalizedLmdUserId,
        createdAt: { gte: dayStart, lte: dayEnd },
      },
      select: { type: true, collectedAmount: true },
    });

    let cod_collected = 0;
    let cash_deposited = 0;
    let upi_collected = 0;
    for (const tr of todayRows) {
      const amt = Number(tr.collectedAmount ?? 0);
      cod_collected += amt;
      const ty = ledgerFieldNorm(tr.type);
      if (ty === "cash") {
        cash_deposited += amt;
      } else if (ty === "upi") {
        upi_collected += amt;
      }
    }

    const todays_order = {
      total_order: todayRows.length,
      cod_collected: fmtLedgerMoneyString(cod_collected),
      cash_deposited: fmtLedgerMoneyString(cash_deposited),
      upi_collected: fmtLedgerMoneyString(upi_collected),
    };

    return {
      status: true,
      statusCode: 200,
      msg: "List retrieved successfully",
      data: {
        list_count,
        items,
        todays_order,
      },
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      msg: error?.message || "Internal server error",
      data: null,
    };
  }
};

/**
 * Laravel `POST /cash-settlement` — cashSettlementAmount parity.
 *
 * 1. checkSettlement: filter out order_ids already in `delivery_boy_ledger_settlements`
 * 2. Get ledgers for remaining order_ids (delivery_boy_id = Auth::id())
 * 3. Sum collected_amount → create DeliveryBoySettlement
 * 4. For each ledger: set deposite_amount = collected_amount, create pivot row
 * 5. Update settlement_id = 'GMT' + padded id
 */
function normalizeCashSettlementOrderIds(raw: unknown): number[] {
  let items: unknown[] = [];
  if (raw == null || raw === "") return [];
  if (Array.isArray(raw)) items = raw;
  else if (typeof raw === "number" && Number.isFinite(raw)) items = [raw];
  else if (typeof raw === "string") {
    const t = raw.trim();
    if (!t) return [];
    try {
      const p = JSON.parse(t) as unknown;
      if (Array.isArray(p)) items = p;
      else if (typeof p === "number" && Number.isFinite(p)) items = [p];
      else if (typeof p === "string" && /^\d+$/.test(p)) items = [p];
      else items = [];
    } catch {
      items = /^\d+$/.test(t) ? [t] : t.split(/[\s,]+/).filter(Boolean);
    }
  }
  return Array.from(
    new Set(
      items
        .map((x) => Number(x))
        .filter((id) => Number.isFinite(id) && id > 0),
    ),
  );
}

const settlementReceiptS3 = new AWS.S3({
  accessKeyId: process.env.AWS_ACCESS_KEY,
  secretAccessKey: process.env.AWS_SECRET_KEY,
  region: process.env.AWS_REGION,
});

async function putSettlementReceiptBuffer(
  buffer: Buffer,
  contentType: string,
): Promise<string> {
  const folderName = "uploads/media";
  const timestamp = Date.now();
  const mime = (contentType || "").split(";")[0].trim().toLowerCase();
  let key: string;
  let body: Buffer;
  let ct: string;
  if (mime.startsWith("image/")) {
    try {
      body = await sharp(buffer).webp({ lossless: true }).toBuffer();
      key = `${folderName}/${timestamp}_lmd_settlement.webp`;
      ct = "image/webp";
    } catch {
      body = buffer;
      const ext =
        mime === "image/png"
          ? ".png"
          : mime === "image/webp"
            ? ".webp"
            : ".jpg";
      key = `${folderName}/${timestamp}_lmd_settlement${ext}`;
      ct = mime || "image/jpeg";
    }
  } else {
    body = buffer;
    key = `${folderName}/${timestamp}_lmd_settlement.bin`;
    ct = mime || "application/octet-stream";
  }
  const res = await settlementReceiptS3
    .upload({
      Bucket: process.env.AWS_BUCKET as string,
      Key: key,
      Body: body,
      ContentType: ct,
    })
    .promise();
  return (res.Key ?? key) as string;
}

function parseDataUrlBase64(
  dataUrl: string,
): { mime: string; buffer: Buffer } | null {
  const m = dataUrl.trim().match(/^data:([^;]+);base64,(.+)$/s);
  if (!m) return null;
  try {
    return { mime: m[1].trim(), buffer: Buffer.from(m[2], "base64") };
  } catch {
    return null;
  }
}

/**
 * React Native often sends JSON `{ uri, type, name }` (local path — server cannot read).
 * Supported: `data:image/...;base64,...`, raw base64 string, `{ base64 }`, `{ data }`, or `https?://` uri.
 */
export async function uploadSettlementReceiptFromJson(
  reciept: unknown,
): Promise<string | null> {
  if (reciept == null) return null;
  if (typeof reciept === "string") {
    const s = reciept.trim();
    if (!s) return null;
    if (s.startsWith("data:")) {
      const p = parseDataUrlBase64(s);
      if (p) return putSettlementReceiptBuffer(p.buffer, p.mime);
      return null;
    }
    try {
      const buf = Buffer.from(s, "base64");
      if (buf.length < 32) return null;
      return putSettlementReceiptBuffer(buf, "image/jpeg");
    } catch {
      return null;
    }
  }
  if (typeof reciept === "object" && reciept !== null) {
    const o = reciept as Record<string, unknown>;
    const typeHint =
      typeof o.type === "string" && o.type.trim()
        ? o.type.trim()
        : "image/jpeg";

    const uri = typeof o.uri === "string" ? o.uri.trim() : "";
    if (uri.startsWith("http://") || uri.startsWith("https://")) {
      try {
        const resp = await axios.get<ArrayBuffer>(uri, {
          responseType: "arraybuffer",
          timeout: 45000,
        });
        const buf = Buffer.from(resp.data);
        if (buf.length === 0) return null;
        const ct =
          (resp.headers["content-type"] as string | undefined) || typeHint;
        return putSettlementReceiptBuffer(buf, ct);
      } catch {
        return null;
      }
    }

    const b64Raw = o.base64 ?? o.data;
    if (typeof b64Raw === "string" && b64Raw.trim()) {
      const s = b64Raw.trim();
      if (s.startsWith("data:")) {
        const p = parseDataUrlBase64(s);
        if (p) return putSettlementReceiptBuffer(p.buffer, p.mime);
        return null;
      }
      try {
        const buf = Buffer.from(s, "base64");
        if (buf.length < 32) return null;
        return putSettlementReceiptBuffer(buf, typeHint);
      } catch {
        return null;
      }
    }
  }
  return null;
}

export const createCashSettlementService = async (payload: {
  lmdUserId: string | number;
  orderIds?: unknown;
  type?: string;
  reciept?: string | null;
}) => {
  try {
    const normalizedLmdUserId = Number(payload.lmdUserId);
    const rawOrderIds = normalizeCashSettlementOrderIds(payload.orderIds);

    if (!Number.isFinite(normalizedLmdUserId) || normalizedLmdUserId <= 0) {
      return { status: false, statusCode: 400, msg: "Invalid LMD user ID", data: "" };
    }

    if (rawOrderIds.length === 0) {
      return { status: true, statusCode: 200, msg: "Request submited successfully", data: "" };
    }

    /**
     * Laravel `checkSettlement`: exclude orders where *this* LMD's ledger is already in the pivot
     * (`ledger_settlements` → `delivery_boy_ledger.delivery_boy_id = Auth::id()`), not any unrelated pivot row on `order_id`.
     */
    const alreadySettled = await prisma.deliveryBoyLedgerSettlement.findMany({
      where: {
        orderId: { in: rawOrderIds },
        ledger: { deliveryBoyId: normalizedLmdUserId },
      },
      select: { orderId: true },
    });
    const settledSet = new Set(alreadySettled.map((r) => r.orderId));
    const orderIds = rawOrderIds.filter((id) => !settledSet.has(id));

    if (orderIds.length === 0) {
      return { status: true, statusCode: 200, msg: "Request submited successfully", data: "" };
    }

    /** Laravel: DeliveryBoyLedger::where(['delivery_boy_id' => Auth::id()])->whereIn('order_id', $order_ids)->get() */
    const ledgers = await prisma.deliveryBoyLedger.findMany({
      where: {
        deliveryBoyId: normalizedLmdUserId,
        orderId: { in: orderIds },
      },
    });

    const amount = ledgers.reduce(
      (sum, l) => sum + Number(l.collectedAmount ?? 0),
      0,
    );

    if (!amount) {
      return { status: false, statusCode: 404, msg: "Order not found", data: "" };
    }

    /** Create settlement + pivot rows + update ledgers in transaction */
    await prisma.$transaction(async (tx) => {
      const settlement = await tx.deliveryBoySettlement.create({
        data: {
          settlementId: "APG",
          bankListId: null,
          deliveryBoyId: normalizedLmdUserId,
          amount,
          reciept: payload.reciept ?? null,
          type: payload.type ?? null,
        },
      });

      for (const ledger of ledgers) {
        await tx.deliveryBoyLedger.update({
          where: { id: ledger.id },
          data: {
            depositeAmount: Number(ledger.collectedAmount ?? 0),
            status: "settled",
          },
        });

        await tx.deliveryBoyLedgerSettlement.create({
          data: {
            ledgerId: ledger.id,
            settlementId: settlement.id,
            orderId: ledger.orderId,
          },
        });
      }

      /** Update settlement_id = 'GMT' + padded id */
      await tx.deliveryBoySettlement.update({
        where: { id: settlement.id },
        data: {
          settlementId: `GMT${String(settlement.id).padStart(5, "0")}`,
        },
      });
    });

    return { status: true, statusCode: 200, msg: "Request submited successfully", data: "" };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      msg: error?.message || "Internal server error",
      data: "",
    };
  }
};

const SETTLEMENT_STATUSES = ["success", "pending", "disputed", "settled"] as const;
const DEFAULT_SETTLEMENT_STATUS = "pending";

const normalizeSettlementStatus = (s: string | null | undefined): string => {
  const t = String(s ?? "").trim().toLowerCase();
  if ((SETTLEMENT_STATUSES as readonly string[]).includes(t)) return t;
  return DEFAULT_SETTLEMENT_STATUS;
};

/**
 * Laravel `GET /cash-settlement-history` — `delivery_boy_settlements` for this delivery boy.
 * Status options: success, pending, disputed, settled (default pending).
 */
export const getCashSettlementHistoryService = async (
  lmdUserId: string | number,
) => {
  try {
    const normalizedLmdUserId = Number(lmdUserId);

    if (!Number.isFinite(normalizedLmdUserId) || normalizedLmdUserId <= 0) {
      return {
        status: false,
        statusCode: 400,
        msg: "Invalid LMD user ID",
        data: null,
      };
    }

    const settlements = await prisma.deliveryBoySettlement.findMany({
      where: { deliveryBoyId: normalizedLmdUserId },
      orderBy: { createdAt: "desc" },
      include: {
        ledgerLinks: {
          include: {
            ledger: {
              select: { orderId: true, collectedAmount: true },
            },
            order: {
              select: { code: true, shippingAddress: true },
            },
          },
        },
      },
    });

    const data = settlements.map((s) => {
      const orderCount = s.ledgerLinks.length;
      const orderCodes = s.ledgerLinks
        .map((l) => l.order?.code)
        .filter(Boolean);

      return {
        id: s.id,
        settlement_id: s.settlementId ?? `GMT${String(s.id).padStart(5, "0")}`,
        delivery_boy_id: s.deliveryBoyId,
        amount: fmtLedgerMoneyString(s.amount),
        reciept: settlementReceiptPublicUrl(s.reciept),
        type: s.type ?? null,
        status: normalizeSettlementStatus(s.status),
        comment: s.comment ?? null,
        verify_date: s.verifyDate ? toLaravelIsoDate(s.verifyDate) : null,
        verify_by: s.verifyBy ?? null,
        created_at: toLaravelIsoDate(s.createdAt),
        updated_at: toLaravelIsoDate(s.updatedAt),
        order_count: orderCount,
        order_codes: orderCodes,
      };
    });

    return {
      status: true,
      statusCode: 200,
      msg: "Cash settlement history fetched successfully",
      data,
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      msg: error?.message || "Internal server error",
      data: null,
    };
  }
};

const settlementReceiptPublicUrl = (reciept: string | null | undefined) => {
  if (!reciept || !String(reciept).trim()) return null;
  const path = String(reciept).trim();
  if (/^https?:\/\//i.test(path)) return path;
  const base = (process.env.AWS_URL ?? "").replace(/\/$/, "");
  if (!base) return path;
  return `${base}/${path.replace(/^\//, "")}`;
};

/** Strip trailing junk quotes (e.g. `%22`, `"`) sometimes stored with paths. */
const sanitizeSettlementReceiptPath = (
  path: string | null | undefined,
): string | null => {
  if (path == null || !String(path).trim()) return null;
  return String(path)
    .trim()
    .replace(/%22$/i, "")
    .replace(/%22$/g, "")
    .replace(/["']+$/g, "")
    .trim();
};

const ucfirstStatus = (s: string | null | undefined) => {
  const t = String(s ?? "").trim();
  if (!t) return "";
  return t.charAt(0).toUpperCase() + t.slice(1).toLowerCase();
};

/** Laravel `GET /cash-settlement` — `delivery_boy_settlements` list + counts */
export const getDeliveryBoySettlementListService = async (
  lmdUserId: string | number,
  query: { status?: string; search?: string },
) => {
  try {
    const normalizedLmdUserId = Number(lmdUserId);

    if (!Number.isFinite(normalizedLmdUserId) || normalizedLmdUserId <= 0) {
      return {
        status: false,
        statusCode: 400,
        msg: "Invalid LMD user ID",
        data: null,
      };
    }

    const countsBase: Prisma.DeliveryBoySettlementWhereInput = {
      deliveryBoyId: normalizedLmdUserId,
    };

    const [total, pending_count, disputed_count, settled_count] =
      await Promise.all([
        prisma.deliveryBoySettlement.count({ where: countsBase }),
        prisma.deliveryBoySettlement.count({
          where: {
            ...countsBase,
            status: { equals: "pending", mode: "insensitive" },
          },
        }),
        prisma.deliveryBoySettlement.count({
          where: {
            ...countsBase,
            status: { equals: "disputed", mode: "insensitive" },
          },
        }),
        prisma.deliveryBoySettlement.count({
          where: {
            ...countsBase,
            OR: [
              { status: { equals: "success", mode: "insensitive" } },
              { status: { equals: "settled", mode: "insensitive" } },
            ],
          },
        }),
      ]);

    const list_count = {
      pending_count: String(pending_count),
      disputed_count: String(disputed_count),
      settled_count: String(settled_count),
      total,
    };

    const statusParam = String(query.status ?? "").trim();
    const listWhere: Prisma.DeliveryBoySettlementWhereInput = {
      deliveryBoyId: normalizedLmdUserId,
    };

    if (statusParam) {
      const s = statusParam.toLowerCase();
      if (s === "success" || s === "settled") {
        listWhere.OR = [
          { status: { equals: "success", mode: "insensitive" } },
          { status: { equals: "settled", mode: "insensitive" } },
        ];
      } else {
        listWhere.status = {
          equals: statusParam,
          mode: "insensitive",
        };
      }
    }

    let rows = await prisma.deliveryBoySettlement.findMany({
      where: listWhere,
      orderBy: { createdAt: "desc" },
    });

    const searchRaw = String(query.search ?? "").trim();
    if (searchRaw) {
      const term = searchRaw.toLowerCase();
      rows = rows.filter((r) => {
        if (fmtGmtSettlementCode(r.id).toLowerCase().includes(term))
          return true;
        if (
          String(r.settlementId ?? "")
            .toLowerCase()
            .includes(term)
        )
          return true;
        if (String(r.id).includes(term)) return true;
        if (String(r.amount).toLowerCase().includes(term)) return true;
        if (
          String(r.status ?? "")
            .toLowerCase()
            .includes(term)
        )
          return true;
        return false;
      });
    }

    const data = rows.map((r) => ({
      id: r.id,
      settlement_id: fmtGmtSettlementCode(r.id),
      bank_list_id: r.bankListId ?? null,
      delivery_boy_id: r.deliveryBoyId,
      amount: fmtLedgerMoneyString(r.amount),
      reciept: settlementReceiptPublicUrl(
        sanitizeSettlementReceiptPath(r.reciept),
      ),
      verify_date: r.verifyDate ? toLaravelIsoDate(r.verifyDate) : null,
      verify_by: r.verifyBy ?? null,
      type: r.type ?? null,
      status: ucfirstStatus(r.status),
      comment: r.comment ?? null,
      created_at: toLaravelIsoDate(r.createdAt),
    }));

    return {
      status: true,
      statusCode: 200,
      msg: "List retrieved successfully",
      data: {
        list_count,
        items: data,
      },
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      msg: error?.message || "Internal server error",
      data: null,
    };
  }
};

/**
 * LMD: Razorpay UPI QR + `delivery_boy_ledger` upsert (Laravel GenrateQr parity).
 */
export const generateLmdOrderQrService = async (
  lmdUserId: number,
  orderId: number,
) => {
  try {
    if (!Number.isFinite(lmdUserId) || lmdUserId <= 0) {
      return {
        status: false,
        statusCode: 400,
        msg: "Invalid LMD user ID",
      };
    }
    if (!Number.isFinite(orderId) || orderId <= 0) {
      return {
        status: false,
        statusCode: 400,
        msg: "Invalid order ID",
      };
    }

    const lmdUser = await prisma.user.findFirst({
      where: { id: lmdUserId, deletedAt: null },
      select: {
        id: true,
        status: true,
        role: { select: { name: true } },
      },
    });

    if (!lmdUser || lmdUser.role?.name !== "LMD") {
      return {
        status: false,
        statusCode: 403,
        msg: "Access denied. This action is restricted to LMD users.",
      };
    }

    if (lmdUser.status !== "ACTIVE") {
      return {
        status: false,
        statusCode: 403,
        msg: "Your account is inactive. Please contact administrator.",
      };
    }

    const order = await prisma.order.findFirst({
      where: {
        id: orderId,
        deliveryPartnerId: lmdUserId,
      },
      select: {
        id: true,
        code: true,
        status: true,
        totalAmount: true,
        couponDiscount: true,
        paymentStatus: true,
      },
    });

    if (!order) {
      return {
        status: false,
        statusCode: 404,
        msg: "Order not found",
      };
    }

    const orderStatus = String(order.status ?? "").trim().toUpperCase();
    if (orderStatus === "DELIVERED") {
      return {
        status: false,
        statusCode: 400,
        msg: "Order is already delivered",
      };
    }

    if (String(order.paymentStatus ?? "").toUpperCase() === "PAID") {
      return {
        status: false,
        statusCode: 400,
        msg: "Order is already paid",
      };
    }

    const grandTotal =
      Math.round(
        (Number(order.totalAmount ?? 0) - Number(order.couponDiscount ?? 0)) *
          100,
      ) / 100;

    if (!Number.isFinite(grandTotal) || grandTotal <= 0) {
      return {
        status: false,
        statusCode: 400,
        msg: "Amount cannot be zero or less than zero",
      };
    }

    const qr = await createUpiQrImageForAmount({
      orderId,
      orderCode: order.code,
      amountRupees: grandTotal,
    });

    if (!qr.ok) {
      return {
        status: false,
        statusCode: qr.statusCode,
        msg: qr.msg,
      };
    }

    const existing = await prisma.deliveryBoyLedger.findFirst({
      where: { orderId },
    });

    if (existing && String(existing.type ?? "").trim().toLowerCase() === "cash") {
      return {
        status: false,
        statusCode: 400,
        msg: "This order already has a cash settlement. Cannot switch to UPI.",
      };
    }

    const ledgerData = {
      deliveryBoyId: lmdUserId,
      qrId: qr.qrId,
      type: "upi",
      status: "pending",
      collectedAmount: grandTotal,
    };

    if (existing) {
      await prisma.deliveryBoyLedger.update({
        where: { id: existing.id },
        data: ledgerData,
      });
    } else {
      await prisma.deliveryBoyLedger.create({
        data: {
          orderId,
          ...ledgerData,
        },
      });
    }

    return {
      status: true,
      statusCode: 200,
      msg: "List retrieved successfully",
      data: "",
      qr_image_url: qr.qrImageUrl,
    };
  } catch (error: any) {
        return {
      status: false,
      statusCode: 500,
      msg: error?.message || "Internal server error",
    };
  }
};

/** Laravel parity: cancel vs reject reason key → label maps for LMD */
export const getLmdCancelReasonLists = () => {
  const cancelReasons: Record<string, string> = {
    customer_not_available: "Customer not available",
    customer_cancelled: "Customer cancelled order",
    wrong_address: "Wrong address",
    phone_switched_off: "Phone switched off",
    payment_issue: "Payment issue",
    out_of_stock: "Out of stock",
    delayed_delivery: "Delayed delivery",
    duplicate_order: "Duplicate order",
    order_by_mistake: "Order placed by mistake",
    area_not_serviceable: "Area not serviceable",
    shop_closed: "Shop closed",
    vehicle_breakdown: "Vehicle breakdown",
    weather_issue: "Weather issue",
    safety_concern: "Safety concern",
    other: "Other",
  };

  const rejectReasons: Record<string, string> = {
    order_too_far: "Order location is too far",
    area_not_serviceable: "Area not serviceable",
    vehicle_issue: "Vehicle issue",
    health_issue: "Health issue",
    heavy_load: "Order is too heavy",
    wrong_pickup_location: "Wrong pickup location",
    shop_closed: "Shop is closed",
    already_assigned_order: "Already handling another order",
    network_issue: "Network issue",
    safety_concern: "Safety concern",
    weather_issue: "Weather issue",
    low_balance: "Low wallet balance",
    shift_ended: "Shift ended",
    personal_reason: "Personal reason",
    other: "Other",
  };

  return { cancelReasons, rejectReasons };
};

export const deleteLmdUser = async (id: number) => {
  return prisma.user.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
};

const SUPPORT_PHONE = 9151222825;


export const checkCashSettlementService = async (
  lmdUserId: number,
  orderIds: Array<string | number>,
) => {
  try {
    if (!Array.isArray(orderIds) || orderIds.length === 0) {
      return {
        status: false,
        statusCode: 400,
        msg: "Order ids are required",
        data: "",
      };
    }

    const normalizedOrderIds = orderIds
      .map((id) => Number(id))
      .filter((id) => Number.isFinite(id) && id > 0);

    if (normalizedOrderIds.length === 0) {
      return {
        status: false,
        statusCode: 400,
        msg: "Order ids are required",
        data: "",
      };
    }

    const ledgers = await prisma.deliveryBoyLedger.findMany({
      where: {
        deliveryBoyId: lmdUserId,
        orderId: { in: normalizedOrderIds },
        NOT: { status: "settled" },
      },
      select: { collectedAmount: true },
    });

    const total_amount = ledgers.reduce(
      (sum, l) => sum + Number(l.collectedAmount ?? 0),
      0,
    );

    const user = await prisma.user.findUnique({
      where: { id: lmdUserId },
      select: {
        id: true,
        name: true,
        mobile: true,
        userDetails: { select: { photo: true } },
      },
    });

    const bankList = await prisma.banklist.findMany({
      select: {
        id: true,
        bankName: true,
        accountNo: true,
        ifscCode: true,
        address: true,
      },
    });

    return {
      status: true,
      statusCode: 200,
      msg: "Request submited successfully",
      data: {
        total_amount: total_amount.toFixed(2),
        total_order_count: ledgers.length,
        farmer: {
          id: user?.id ?? 0,
          name: user?.name ?? "",
          phone: user?.mobile ?? "",
          image: lmdPublicAssetUrl(user?.userDetails?.photo ?? null),
        },
        "bank-list": bankList.map((b) => ({
          id: b.id,
          bank_name: b.bankName,
          account_no: b.accountNo,
          ifsc_code: b.ifscCode,
          address: b.address,
        })),
        support_phone: SUPPORT_PHONE,
      },
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      msg: error?.message || "Internal server error",
      data: "",
    };
  }
};



export const deleteUser = async (id: number) => {
  return prisma.user.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
};

const DEFAULT_AVATAR =
  "https://agrijunction.s3.ap-south-1.amazonaws.com/uploads/avatar/NJXvumv1SvuozIUCj4z1XuWBl5YNyXnSpv5w2VfL.png";

/**
 * Laravel `GET /farmer-survey/{id}` — FarmerServey parity.
 * Loads order + items + product + farmer (user), crops by season, static lists.
 */
export const getFarmerSurveyService = async (orderId: number) => {
  try {
    if (!Number.isFinite(orderId) || orderId <= 0) {
      return { status: false, statusCode: 400, msg: "Invalid order ID", data: null };
    }

    const order = await prisma.order.findFirst({
      where: { id: orderId },
      include: {
        items: {
          include: {
            farmer: {
              select: { id: true, name: true, mobile: true },
            },
          },
        },
      },
    });

    if (!order) {
      return { status: false, statusCode: 404, msg: "Order not found", data: null };
    }

    const productIds = [...new Set(order.items.map((i) => i.productId))];
    const products = productIds.length > 0
      ? await prisma.product.findMany({
          where: { id: { in: productIds } },
          select: { id: true, name: true, description: true, thumbnailId: true, thumbnail: { select: { file: true } } },
        })
      : [];
    const productMap = new Map(products.map((p) => [p.id, p]));

    let farmerUser: { id: number; name: string | null; mobile: string | null; photo: string | null } | null = null;
    if (order.userId) {
      const u = await prisma.user.findUnique({
        where: { id: order.userId },
        select: { id: true, name: true, mobile: true, userDetails: { select: { photo: true } } },
      });
      if (u) {
        farmerUser = { id: u.id, name: u.name, mobile: u.mobile, photo: u.userDetails?.photo ?? null };
      }
    }

    const shipping = (order.shippingAddress ?? {}) as Record<string, unknown>;
    const farmer_data = {
      id: farmerUser?.id ?? 0,
      name: String(shipping?.name ?? shipping?.fullName ?? farmerUser?.name ?? ""),
      phone: String(farmerUser?.mobile ?? shipping?.mobile ?? shipping?.phone ?? ""),
      image: lmdPublicAssetUrl(farmerUser?.photo ?? null) ?? DEFAULT_AVATAR,
    };

    const orderDetails = order.items.map((item) => {
      const prod = productMap.get(item.productId);
      return {
        id: item.id,
        order_id: item.orderId,
        product_id: item.productId,
        variant_id: item.variantId,
        price: item.price,
        quantity: item.quantity,
        total: item.total,
        farmer: item.farmer
          ? { id: item.farmer.id, name: item.farmer.name, phone: item.farmer.mobile }
          : null,
        product: prod
          ? {
              id: prod.id,
              name: prod.name,
              description: prod.description,
              photos: prod.thumbnail?.file
                ? lmdPublicAssetUrl(prod.thumbnail.file)
                : null,
            }
          : null,
      };
    });

    /** Crops by CropSeason — rabi, kharif, zaid (limit 4 each) */
    const [rabiCrops, kharifCrops, zaidCrops, allCrops] = await Promise.all([
      prisma.cropSeason.findMany({
        where: { season: "RABI" },
        take: 4,
        include: { crop: { select: { id: true, name: true } } },
      }),
      prisma.cropSeason.findMany({
        where: { season: "KHARIF" },
        take: 4,
        include: { crop: { select: { id: true, name: true } } },
      }),
      prisma.cropSeason.findMany({
        where: { season: "ZAID" },
        take: 4,
        include: { crop: { select: { id: true, name: true } } },
      }),
      prisma.crop.findMany({
        take: 4,
        select: { id: true, name: true },
      }),
    ]);

    const mapCrops = (seasonRows: Array<{ crop: { id: number; name: string } }>) =>
      seasonRows.map((r) => ({ id: r.crop.id, name: r.crop.name }));

    const grand_total = Number(
      (Number(order.totalAmount ?? 0) - Number(order.couponDiscount ?? 0)).toFixed(2),
    );

    return {
      status: true,
      statusCode: 200,
      msg: "List retrieved successfully",
      data: {
        farmer_data,
        order_details: orderDetails,
        crop: allCrops.map((c) => ({ id: c.id, name: c.name })),
        rabi_season: mapCrops(rabiCrops),
        kharif_season: mapCrops(kharifCrops),
        zaid_season: mapCrops(zaidCrops),
        crop_problems: [
          { name: "Pila Pan" },
          { name: "Sukha/Jalna" },
          { name: "Keeda" },
          { name: "Fungal Daag" },
        ],
        today_fodder: [
          { name: "Green Fodder" },
          { name: "Bhusa" },
          { name: "Mix" },
        ],
        next_expense: [
          { name: "Spray" },
          { name: "Beej" },
          { name: "Khaad" },
          { name: "Storage" },
        ],
        grand_total,
      },
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      msg: error?.message || "Internal server error",
      data: null,
    };
  }
};

/**
 * Laravel `POST /create-farmer-survey` — FarmerServeyPostData parity.
 * updateOrCreate by `farmer_id`.
 */
export const createFarmerSurveyService = async (body: {
  id: number;
  current_crop?: Array<{ id: number; acre: number; stage?: string }>;
  rabi_season?: Array<{ id: number; acre: number; stage?: string }>;
  kharif_season?: Array<{ id: number; acre: number; stage?: string }>;
  zaid_season?: Array<{ id: number; acre: number; stage?: string }>;
  cows?: number;
  buffalo?: number;
  milk_litre?: number;
  crop_problems?: string[];
  today_fodder?: string[];
  next_expense?: string[];
}) => {
  try {
        const orderId = Number(body.id);
    if (!Number.isFinite(orderId) || orderId <= 0) {
      return { status: false, statusCode: 422, msg: "The id field is required.", data: null };
    }

    const order = await prisma.order.findUnique({
      where: { id: orderId },
      select: { userId: true },
    });
    if (!order?.userId) {
      return { status: false, statusCode: 404, msg: "Order not found", data: null };
    }

    const farmerId = order.userId;
    
    const surveyData = {
      currentCrop: body.current_crop ?? [],
      rabiSeason: body.rabi_season ?? [],
      kharifSeason: body.kharif_season ?? [],
      zaidSeason: body.zaid_season ?? [],
      cows: Number(body.cows ?? 0),
      buffalo: Number(body.buffalo ?? 0),
      milkLitre: Number(body.milk_litre ?? 0),
      cropProblems: body.crop_problems ?? [],
      todayFodder: body.today_fodder ?? [],
      nextExpense: body.next_expense ?? [],
    };

    const survey = await prisma.lmdFarmerSurvey.upsert({
      where: { farmerId },
      create: { farmerId, ...surveyData },
      update: surveyData,
    });

    return {
      status: true,
      statusCode: 200,
      msg: "Survey Saved Successfully",
      data: {
        id: survey.id,
        farmer_id: survey.farmerId,
        current_crop: survey.currentCrop,
        rabi_season: survey.rabiSeason,
        kharif_season: survey.kharifSeason,
        zaid_season: survey.zaidSeason,
        cows: survey.cows,
        buffalo: survey.buffalo,
        milk_litre: survey.milkLitre,
        crop_problems: survey.cropProblems,
        today_fodder: survey.todayFodder,
        next_expense: survey.nextExpense,
        created_at: survey.createdAt,
        updated_at: survey.updatedAt,
      },
    };
  } catch (error: any) {
        return {
      status: false,
      statusCode: 500,
      msg: error?.message || "Internal server error",
      data: null,
    };
  }
};
