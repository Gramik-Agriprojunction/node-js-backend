import { prisma } from "../prisma";
import { getImageUrl, isOrderPaymentPaidStatus } from "../config/helper";

/** Dark store API: payment type as capital words (COD, ONLINE, …). */
const paymentLabel = (mode?: string | null): string => {
  const value = String(mode ?? "").toLowerCase();
  if (value === "cash_on_delivery" || value === "cod") return "COD";
  if (value === "online") return "ONLINE";
  const raw = String(mode ?? "").trim();
  if (!raw) return "—";
  return raw.toUpperCase().replace(/_/g, " ");
};

const statusLabel = (status?: string | null): string => {
  const raw = String(status ?? "").trim();
  const value = raw.toUpperCase();
  const map: Record<string, string> = {
    PENDING: "PENDING",
    DELIVERED: "DELIVERED",
    RESCHEDULE: "RESCHEDULE",
    PICKUP: "PICKUP",
    CANCELLED: "CANCELLED",
    PICKUP_CANCELLED: "PICKUPCANCELLED",
    REJECTED: "REJECTED",
    IN_TRANSIT: "INTRANSIT",
    RTO: "RTO",
  };

  return map[value] ?? (raw || "PENDING");
};

const formatDarkStoreRetailerId = (userId: number) =>
  `RET-${String(userId).padStart(3, "0")}`;

const STATIC_DEFAULT_FARMER_AVATAR =
  "https://cdn.gramik.in/static/default-avatar.png";

const paymentStatusDisplay = (order: {
  paymentStatus: string;
  payments?: { status: string }[];
}): string => {
  const paidByPayment = order.payments?.some((p) => {
    const s = String(p.status ?? "").toUpperCase();
    return ["SUCCESS", "PAID", "COMPLETED", "CAPTURED"].includes(s);
  });
  if (paidByPayment) return "PAID";
  return isOrderPaymentPaidStatus(order.paymentStatus) ? "PAID" : "UNPAID";
};

const orderMatchesStatusQuery = (
  orderStatus: string,
  queryStatus: string | undefined,
): boolean => {
  if (!queryStatus?.trim()) return true;
  const q = queryStatus.trim().toUpperCase().replace(/[\s_]+/g, "");
  return statusLabel(orderStatus).toUpperCase().replace(/[\s_]+/g, "") === q;
};

const orderMatchesSearch = (
  order: { code: string | null; shippingAddress: unknown },
  search: string | undefined,
): boolean => {
  if (!search?.trim()) return true;
  const s = search.trim().toLowerCase();
  if (order.code?.toLowerCase().includes(s)) return true;
  if (!order.shippingAddress || typeof order.shippingAddress !== "object") {
    return false;
  }
  try {
    return JSON.stringify(order.shippingAddress).toLowerCase().includes(s);
  } catch {
    return false;
  }
};

export type DarkStoreOrderListQuery = {
  status?: string;
  search?: string;
  page?: number;
  limit?: number;
};

/** `user_details.warehouse_id` points to `business_locations.id`; orders match `Order.businessLocationId`. */
export const resolveDarkStoreWarehouseAsLocationId = async (
  userId: number,
): Promise<number | null> => {
  const userDetails = await prisma.userDetails.findFirst({
    where: { userId, deletedAt: null },
    select: { warehouseId: true },
  });
  const w = userDetails?.warehouseId;
  if (w == null) return null;
  const n = Number(w);
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** Order customer (`order.userId`) ke `addresses.full_name` — default address prefer, phir latest id. */
const fetchCustomerAddressFullNamesByUserIds = async (
  userIds: (number | null | undefined)[],
): Promise<Map<number, string>> => {
  const ids = [
    ...new Set(
      userIds
        .map((x) => (x == null ? null : Number(x)))
        .filter(
          (x): x is number =>
            x != null && Number.isFinite(x) && x > 0,
        ),
    ),
  ];
  if (ids.length === 0) return new Map();
  const rows = await prisma.address.findMany({
    where: { userId: { in: ids } },
    select: { userId: true, fullName: true, isDefault: true, id: true },
  });
  const best = new Map<
    number,
    { fullName: string; isDefault: boolean; id: number }
  >();
  for (const r of rows) {
    const cur = best.get(r.userId);
    if (
      !cur ||
      (r.isDefault && !cur.isDefault) ||
      (r.isDefault === cur.isDefault && r.id > cur.id)
    ) {
      best.set(r.userId, {
        fullName: r.fullName,
        isDefault: r.isDefault,
        id: r.id,
      });
    }
  }
  return new Map(
    [...best.entries()].map(([uid, v]) => [uid, v.fullName]),
  );
};

/** Dark store: `shipping_address.name` = saved address `fullName` when available. */
const mergeDarkStoreShippingNameFromUserAddress = (
  shippingJson: Record<string, unknown> | null,
  customerUserId: number | null | undefined,
  fullNameByUserId: Map<number, string>,
): Record<string, unknown> | null => {
  const fromBook =
    customerUserId != null
      ? fullNameByUserId.get(customerUserId)
      : undefined;
  const name =
    fromBook && String(fromBook).trim() !== ""
      ? String(fromBook).trim()
      : null;
  if (!shippingJson || typeof shippingJson !== "object") {
    return name ? { name } : null;
  }
  const o = { ...shippingJson };
  if (name) {
    o.name = name;
  }
  return o;
};

/**
 * Laravel `list()`-style response: `data.order` + `count`, message "List Retrieved".
 * Orders scoped by `Order.businessLocationId` = logged-in user's `user_details.warehouseId`.
 */
export const getDarkStoreOrderListService = async (
  userId: number,
  query: DarkStoreOrderListQuery = {},
) => {
  const page = Math.max(1, query.page ?? 1);
  const limit = Math.min(100, Math.max(1, query.limit ?? 20));
  const statusQ = query.status?.trim();
  const searchQ = query.search?.trim();

  const businessLocationId = await resolveDarkStoreWarehouseAsLocationId(userId);
  if (businessLocationId == null) {
    return {
      status: false,
      statusCode: 400,
      msg: "Warehouse not set for user",
      data: null,
      count: null,
    };
  }

  const baseWhere = {
    businessLocationId,
    items: { some: {} } as const,
  };

  const [totalOrder, pendingCount, totalValueAgg, unreadNotifications] =
    await Promise.all([
      prisma.order.count({ where: baseWhere }),
      prisma.order.count({
        where: { ...baseWhere, status: "PENDING" },
      }),
      prisma.order.aggregate({
        where: baseWhere,
        _sum: { totalAmount: true },
      }),
      prisma.notification.count({
        where: { userId, isRead: false },
      }),
    ]);

  const orders = await prisma.order.findMany({
    where: baseWhere,
    orderBy: { id: "desc" },
    include: {
      items: true,
      payments: { orderBy: { id: "desc" }, take: 10 },
    },
  });

  const productIds = [
    ...new Set(orders.flatMap((o) => o.items.map((i) => i.productId))),
  ];
  const products = productIds.length
    ? await prisma.product.findMany({
        where: { id: { in: productIds } },
        select: {
          id: true,
          name: true,
          thumbnail: { select: { file: true } },
        },
      })
    : [];
  const productMap = new Map(products.map((p) => [p.id, p]));

  const filtered = orders.filter(
    (o) =>
      orderMatchesStatusQuery(o.status, statusQ) &&
      orderMatchesSearch(o, searchQ),
  );

  const offset = (page - 1) * limit;
  const pageRows = filtered.slice(offset, offset + limit);

  const addressFullNamesForCustomers =
    await fetchCustomerAddressFullNamesByUserIds(
      pageRows.map((o) => o.userId),
    );

  const orderList = pageRows.map((order) => {
    const shippingAddress =
      order.shippingAddress && typeof order.shippingAddress === "object"
        ? (order.shippingAddress as Record<string, unknown>)
        : null;

    const shipping_address = mergeDarkStoreShippingNameFromUserAddress(
      shippingAddress,
      order.userId,
      addressFullNamesForCustomers,
    );

    const productsForOrder = order.items.map((item) => {
      const product = productMap.get(item.productId);
      return {
        order_id: item.orderId,
        product_id: item.productId,
        name: product?.name ?? "—",
        thumbnail_img: getImageUrl(product?.thumbnail?.file ?? null, true),
        quantity: item.quantity,
        price: Number(item.price ?? 0),
        shipment_tracking_status: null as number | null,
      };
    });

    const sumQuantity = order.items.reduce(
      (sum, item) => sum + Number(item.quantity ?? 0),
      0,
    );

    return {
      id: order.id,
      code: order.code,
      otp: order.otp ?? null,
      grand_total: Number(order.totalAmount ?? 0),
      created_at: order.createdAt,
      payment_type: paymentLabel(order.paymentMode),
      shipping_address,
      payment_status: paymentStatusDisplay(order),
      order_status: statusLabel(order.status),
      sum_quantity: sumQuantity,
      products: productsForOrder,
      first_product_image: productsForOrder[0]?.thumbnail_img ?? null,
    };
  });

  return {
    status: true,
    statusCode: 200,
    msg: "List Retrieved",
    data: {
      order: orderList,
    },
    count: {
      total_order: totalOrder,
      pending: pendingCount,
      total_value: Number(totalValueAgg._sum.totalAmount ?? 0),
      notification_count: unreadNotifications,
      retailer_id: formatDarkStoreRetailerId(userId),
    },
  };
};

export const getDarkStoreOrderDetailService = async (
  orderId: number,
  userId: number,
) => {
  const warehouseLocationId = await resolveDarkStoreWarehouseAsLocationId(userId);
  if (warehouseLocationId == null) {
    return {
      status: false,
      statusCode: 400,
      msg: "Warehouse not set for user",
    };
  }

  const order = await prisma.order.findFirst({
    where: {
      id: orderId,
      businessLocationId: warehouseLocationId,
    },
    include: {
      items: true,
      payments: { orderBy: { id: "desc" }, take: 5 },
    },
  });

  if (!order) {
    return {
      status: false,
      statusCode: 404,
      msg: "Order not found or unauthorized access",
    };
  }

  const orderItemsSource =
    order.items.length > 0
      ? order.items
      : await prisma.orderItem.findMany({
          where: { orderId: order.id },
        });

  const productIds = [
    ...new Set(orderItemsSource.map((item) => item.productId).filter(Boolean)),
  ];
  const products = productIds.length
    ? await prisma.product.findMany({
        where: { id: { in: productIds } },
        select: {
          id: true,
          name: true,
          thumbnail: { select: { file: true } },
        },
      })
    : [];
  const productMap = new Map(products.map((product) => [product.id, product]));

  const shippingAddress =
    order.shippingAddress && typeof order.shippingAddress === "object"
      ? (order.shippingAddress as Record<string, any>)
      : null;

  const customerAddressNames = await fetchCustomerAddressFullNamesByUserIds([
    order.userId,
  ]);
  const nameFromUserAddress =
    order.userId != null
      ? customerAddressNames.get(order.userId)
      : undefined;

  const normalizeShippingAddress = (
    sa: Record<string, any> | null,
    nameOverride?: string,
  ) => {
    const resolvedName =
      nameOverride && String(nameOverride).trim() !== ""
        ? String(nameOverride).trim()
        : (sa?.name as string) ?? null;
    if (!sa) {
      return {
        name: resolvedName,
        phone: null as string | null,
        address: null as string | null,
        city: null as string | null,
        state: null as string | null,
        pincode: null as string | null,
      };
    }
    return {
      name: resolvedName,
      phone: (sa.phone ?? sa.mobile) as string | null,
      address: (sa.address as string) ?? null,
      city: (sa.city as string) ?? null,
      state: (sa.state ?? sa.stateName) as string | null,
      pincode: (sa.pincode ?? sa.postal_code) as string | null,
    };
  };

  const formatDateTimeSqlStyle = (d: Date): string => {
    const x = new Date(d);
    const p = (n: number) => String(n).padStart(2, "0");
    return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())} ${p(x.getHours())}:${p(x.getMinutes())}:${p(x.getSeconds())}`;
  };

  const firstPayment = order.payments?.[0];
  const transaction_id = firstPayment?.paymentId ?? "";
  const utr = firstPayment?.txnId ?? "";

  const orderProductsPayload = orderItemsSource.map((item) => {
    const product = productMap.get(item.productId);
    const thumb = getImageUrl(product?.thumbnail?.file ?? null, true);
    return {
      name: product?.name ?? "—",
      quantity: item.quantity,
      price: Number(item.price ?? 0),
      thumbnail_img:
        thumb && String(thumb).trim() !== ""
          ? thumb
          : STATIC_DEFAULT_FARMER_AVATAR,
    };
  });

  const sum_quantity = orderItemsSource.reduce(
    (sum, item) => sum + Number(item.quantity ?? 0),
    0,
  );

  return {
    status: true,
    statusCode: 200,
    msg: "Order details fetched",
    data: {
      order: {
        id: order.id,
        code: order.code ?? "",
        retailer_id: formatDarkStoreRetailerId(userId),
        grand_total: Number(order.totalAmount ?? 0),
        subtotal: Number(order.subtotal ?? 0),
        discount: Number(order.discount ?? 0),
        shipping_cost: Number(order.deliveryFee ?? 0),
        created_at: formatDateTimeSqlStyle(order.createdAt),
        updated_at: formatDateTimeSqlStyle(order.updatedAt),
        delivered_at: null,
        payment_type: paymentLabel(order.paymentMode),
        payment_status: paymentStatusDisplay(order),
        order_status: String(statusLabel(order.status)).toUpperCase(),
        otp: order.otp ?? "1234",
        transaction_id,
        utr,
        shipping_address: normalizeShippingAddress(
          shippingAddress,
          nameFromUserAddress,
        ),
        sum_quantity,
        products: orderProductsPayload,
      },
    },
  };
};

const haversineDistanceKm = (lat1: number, lon1: number, lat2: number, lon2: number) => {
  const toRad = (v: number) => (v * Math.PI) / 180;
  const R = 6371; // Earth radius in kilometers
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
};

const getNearestLmdDeliveryPartnerId = async (darkStoreLat: number, darkStoreLong: number) => {
  const lmds = await prisma.user.findMany({
    where: { role: { name: "LMD" } },
    select: {
      id: true,
      location: { select: { lat: true, long: true } },
    },
  });

  let best: { id: number; dist: number } | null = null;

  for (const lmd of lmds) {
    const lat = lmd.location?.lat;
    const lon = lmd.location?.long;
    if (lat == null || lon == null) continue;

    const dist = haversineDistanceKm(darkStoreLat, darkStoreLong, lat, lon);
    if (!best || dist < best.dist) {
      best = { id: lmd.id, dist };
    }
  }

  return best?.id ?? null;
};

const getAnyLmdDeliveryPartnerId = async () => {
  const lmd = await prisma.user.findFirst({
    where: { role: { name: "LMD" } },
    select: { id: true },
  });
  return lmd?.id ?? null;
};

export const updateDarkStoreOrderStatusService = async ({
  orderId,
  status,
  reason,
  confirmedByUserId,
}: {
  orderId: number;
  status: string;
  reason?: string;
  /** Dark store staff user id (JWT) — stored on Order.confirmedBy when confirming */
  confirmedByUserId: number;
}) => {
  const statusNorm = String(status ?? "").trim().toLowerCase();

  if (!orderId || Number.isNaN(orderId)) {
    return { status: false, statusCode: 400, msg: "Valid order id required", data: null };
  }
  if (statusNorm !== "confirm" && statusNorm !== "cancel") {
    return { status: false, statusCode: 400, msg: "Invalid status value.", data: null };
  }
  if (
    statusNorm === "confirm" &&
    (!Number.isFinite(confirmedByUserId) || confirmedByUserId <= 0)
  ) {
    return { status: false, statusCode: 401, msg: "Unauthorized", data: null };
  }

  const order = await prisma.order.findFirst({
    where: { id: orderId },
    select: {
      id: true,
      userId: true,
      addressId: true,
      status: true,
      cancelReason: true,
      items: { select: { id: true } }, // ensures order has items relation (optional sanity)
    },
  });

  if (!order) {
    return { status: false, statusCode: 404, msg: "Order not found", data: null };
  }

  const cancelReason = typeof reason === "string" ? reason.trim() : "";

  // Confirm -> CONFIRMED + assign delivery partner (if column exists)
  if (statusNorm === "confirm") {
    // Abhi ke liye band: confirm par nearest / fallback LMD auto-assign.
    // const darkStoreUser =
    //   order.userId != null
    //     ? await prisma.user.findUnique({
    //         where: { id: order.userId },
    //         select: {
    //           id: true,
    //           location: { select: { lat: true, long: true } },
    //         },
    //       })
    //     : null;
    //
    // const darkStoreLat = darkStoreUser?.location?.lat ?? null;
    // const darkStoreLong = darkStoreUser?.location?.long ?? null;
    //
    // const deliveryPartnerId =
    //   darkStoreLat != null && darkStoreLong != null
    //     ? await getNearestLmdDeliveryPartnerId(darkStoreLat, darkStoreLong)
    //     : await getAnyLmdDeliveryPartnerId();

    // Confirm: who confirmed = dark store login user; `deliveryPartnerId` manual / baad me.
    const updated = await prisma.order.update({
      where: { id: orderId },
      data: {
        status: "CONFIRMED",
        confirmedBy: confirmedByUserId,
        confirmedAt: new Date(),
        // ...(deliveryPartnerId ? { deliveryPartnerId } : {}),
      },
    });

    return {
      status: true,
      statusCode: 200,
      msg: "Dark store order status updated successfully",
      data: updated,
    };
  }

  // Cancel -> CANCELLED + cancelReason + cancelledAt
  if (statusNorm === "cancel") {
    if (!cancelReason) {
      return {
        status: false,
        statusCode: 400,
        msg: "reason is required when status is cancel",
        data: null,
      };
    }

    const updated = await prisma.order.update({
      where: { id: orderId },
      data: {
        status: "CANCELLED",
        cancelReason,
        cancelledAt: new Date(),
      },
    });

    return {
      status: true,
      statusCode: 200,
      msg: "Dark store order cancelled successfully",
      data: updated,
    };
  }

  return {
    status: false,
    statusCode: 400,
    msg: "Invalid status value.",
    data: null,
  };
};

