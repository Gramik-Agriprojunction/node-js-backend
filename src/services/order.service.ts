import { prisma } from "../prisma";
import { getImageUrl, APP_SUPPORT_PHONE } from "../config/helper";
import { getWishlistedProductIdSet } from "./wishlist.service";
import { fetchAndUpdateRazorpayPayment } from "./payment.service";
import { sendAndStoreNotification } from "./pushNotification.service";
import {
  cancelEkartPackage,
  downloadEkartLabel,
  loginEkart,
  uploadEkartLabelToS3,
} from "./ekart.service";

/** Must match `cart.service.ts` so Razorpay / getCart total === placeOrder total. */
const GST_PERCENT = 0;

/** Logistics / DB values that map to the app “PENDING” tab. */
const ORDER_APP_PENDING_RAW_STATUSES = [
  "PENDING",
  "CONFIRMED",
  "PICKUPCANCELLED",
  "PICKUP_CANCELLED",
  "REJECTED",
] as const;

/** Logistics / DB values that map to the app “OUT_FOR_DELIVERY” tab. */
const ORDER_APP_OUT_FOR_DELIVERY_RAW_STATUSES = [
  "MANIFESTED",
  "PICKUP",
  "RESCHEDULE",
  "IN_TRANSIT",
  "OUT_FOR_DELIVERY",
  "INTRANSIT",
] as const;

const ORDER_APP_PENDING_SET = new Set<string>(
  ORDER_APP_PENDING_RAW_STATUSES.map((s) => s.toUpperCase()),
);
const ORDER_APP_OUT_FOR_DELIVERY_SET = new Set<string>(
  ORDER_APP_OUT_FOR_DELIVERY_RAW_STATUSES.map((s) => s.toUpperCase()),
);

/**
 * In these raw statuses user cancel is not allowed.
 * `IN_TRANSIT` kept alongside `INTRANSIT` for DB spelling variants.
 */
const ORDER_NO_USER_CANCEL_STATUSES = new Set<string>([
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "PICKUP",
  "INTRANSIT",
  "IN_TRANSIT",
  "MANIFESTED",
  "RESCHEDULE",
]);

function normalizeOrderStatusKey(raw: string | null | undefined): string {
  return String(raw ?? "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "_");
}

/** Canonical code for list/detail (`PENDING`, `OUT_FOR_DELIVERY`, or raw upper status). */
export function mapOrderStatusForApp(raw: string | null | undefined): string {
  const key = normalizeOrderStatusKey(raw);
  if (ORDER_APP_PENDING_SET.has(key)) return "PENDING";
  if (ORDER_APP_OUT_FOR_DELIVERY_SET.has(key)) return "OUT_FOR_DELIVERY";
  return key || "PENDING";
}

/** e.g. `OUT_FOR_DELIVERY` → `OUT FOR DELIVERY` */
export function formatOrderStatusLabelForApp(
  canonicalOrRaw: string | null | undefined,
): string {
  const code = String(canonicalOrRaw ?? "")
    .trim()
    .toUpperCase();
  if (!code) return "—";
  return code.replace(/_/g, " ");
}

function canFarmerCancelOrder(raw: string | null | undefined): boolean {
  const key = normalizeOrderStatusKey(raw);
  if (!key || key === "CANCELLED") return false;
  if (ORDER_NO_USER_CANCEL_STATUSES.has(key)) return false;
  return true;
}

const generateOrderOtp = (): string =>
  Math.floor(10000 + Math.random() * 90000).toString();

type DirectOrderItem = {
  productId: number;
  variantId: number;
  quantity: number;
};

type EkartLocationInput = {
  name: string;
  phone: string;
  address: string;
  city: string;
  state: string;
  pin: string | number;
  country?: string;
};

const generateOrderCode = async (tx: any) => {
  const lastOrder = await tx.order.findFirst({
    orderBy: { id: "desc" },
    select: { id: true },
  });
  const orderId = lastOrder ? lastOrder.id : 1;
  const random = Math.floor(10000000 + Math.random() * 90000000);
  return `AGRI${random}${orderId}`;
};

let orderOtpColumnAvailableCache: boolean | null = null;
const hasOrderOtpColumn = async (): Promise<boolean> => {
  if (orderOtpColumnAvailableCache != null) return orderOtpColumnAvailableCache;
  try {
    const rows = (await prisma.$queryRawUnsafe(`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'Order'
        AND column_name = 'otp'
      LIMIT 1
    `)) as { column_name: string }[];
    orderOtpColumnAvailableCache = rows.length > 0;
    return orderOtpColumnAvailableCache;
  } catch {
    orderOtpColumnAvailableCache = false;
    return false;
  }
};

const toNumber = (value: unknown): number | null => {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

const findStateByAddressStateName = async (
  address: any,
): Promise<{ id: number; name: string } | null> => {
  const raw = (address?.stateName ?? address?.state ?? "")
    .toString()
    .trim();
  if (!raw) return null;

  return prisma.state.findFirst({
    where: { name: { equals: raw, mode: "insensitive" } },
    select: { id: true, name: true },
  });
};

const distanceInKm = (
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number => {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

export const resolveBusinessLocationId = async (
  address: any,
): Promise<number | null> => {
  const firstLocation = await prisma.businessLocation.findFirst({
    orderBy: { id: "asc" },
    select: { id: true },
  });
  return firstLocation?.id ?? null;
};

export const placeOrder = async ({
  userId,
  addressId,
  paymentMode,
  couponCode,
  paymentInfo,
  cartId,
}: {
  userId: number;
  addressId: number;
  paymentMode: string;
  couponCode?: string;
  cartId?: number;
  /** Razorpay payment id – only for payment_mode "online" */
  paymentInfo?: string;
}): Promise<any> => {
  try {
    // `userId` is the acting user (login user).
    // For PP flow, we will use `cartId` to derive the target farmer and set:
    // - order.userId = cart.userId (farmer)
    // - order.createdBy = acting user id (PP)
    const actingUserId = userId;

    const address = await prisma.address.findUnique({
      where: { id: addressId },
    });

    if (!address) {
      return {
        status: false,
        statusCode: 404,
        msg: "Address not found",
        data: null,
      };
    }

    const state = await findStateByAddressStateName(address);

    if (!state) {
      return {
        status: false,
        statusCode: 404,
        msg: "State not found",
        data: null,
      };
    }

    const stateId = state.id;

    // Farmer app order: disabled — pehle yahan se delivery address ke basis par nearest dark store
    // dhundh kar `business_location_id` set hoti thi (`resolveBusinessLocationId`).
    // const businessLocationId = await resolveBusinessLocationId(address);
    // if (!businessLocationId) {
    //   // return {
    //   //   status: false,
    //   //   statusCode: 400,
    //   //   data: null, msg: "business location is required",
    //   // };
    // }

    // Cart selection logic:
    // - If `cartId` provided: fetch it directly and place ONE order for ONE cart.
    // - Else:
    //   - FARMER: fetch by `cart.userId = actingUserId` (ONE cart -> ONE order)
    //   - PP/BSO/DSO: fetch ALL carts createdBy = actingUserId and place ONE order per cart
    let cart: any = null;
    if (cartId) {
      cart = await prisma.cart.findUnique({
        where: { id: cartId },
        include: {
          items: {
            include: {
              variant: true,
            },
          },
        },
      });
    } else {
      const actingUser = await prisma.user.findUnique({
        where: { id: actingUserId },
        select: {
          source: true,
          role: { select: { name: true } },
        },
      });

      const actingRoleName = (actingUser?.role?.name ?? "")
        .toString()
        .trim()
        .toUpperCase();
      const allowedPeerRoles = ["PP", "BSO", "DSO"];
      const isPeerPartner =
        allowedPeerRoles.includes(actingRoleName) ||
        actingUser?.source === "PP";

      if (isPeerPartner) {
        const ppCarts = await prisma.cart.findMany({
          where: { createdBy: actingUserId } as any,
          orderBy: { createdAt: "desc" },
          include: {
            items: { include: { variant: true } },
          },
        });

        if (!ppCarts.length) {
          return {
            status: false,
            statusCode: 400,
            msg: "Cart is empty",
            data: null,
          };
        }

        const orders: any[] = [];
        for (const c of ppCarts) {
          const r: any = await placeOrder({
            userId: actingUserId,
            addressId,
            paymentMode,
            couponCode,
            paymentInfo,
            cartId: c.id,
          });

          if (!r.status) return r;
          orders.push(r.data);
        }

        return {
          status: true,
          statusCode: 201,
          msg: "Orders placed successfully",
          data: orders.length === 1 ? orders[0] : { orders },
        };
      }

      cart = await prisma.cart.findUnique({
        where: { userId: actingUserId },
        include: {
          items: { include: { variant: true } },
        },
      });
    }

    if (!cart || cart.items.length === 0) {
      return {
        status: false,
        statusCode: 400,
        msg: "Cart is empty",
        data: null,
      };
    }

    const orderUserId = cart.userId ?? actingUserId;
    const createdBy = orderUserId !== actingUserId ? actingUserId : null;

    // Only use this loop to validate availability & build order items
    const orderItemsData: any[] = [];

    for (const item of cart.items) {
      const locationPrice = await prisma.productVariantLocationPrice.findUnique(
        {
          where: {
            variantId_stateId: {
              variantId: item.variantId,
              // Use cart-item's stateId so pricing/availability matches what was added to cart
              stateId: item.stateId ?? stateId,
            },
          },
        },
      );

      if (!locationPrice || !locationPrice.isAvailable) {
        return {
          status: false,
          statusCode: 400,
          msg: `Product not available in your state`,
          data: null,
        };
      }

      if (locationPrice.stock < item.quantity) {
        return {
          status: false,
          statusCode: 400,
          msg: `Insufficient stock`,
          data: null,
        };
      }

      // Match cart line snapshot (getCart / cart.totalAmount), not list price on master row.
      const lineUnit = Number(item.sellerPrice ?? item.farmerPrice ?? 0);
      const locUnit = Number(
        locationPrice.sellerPrice ?? locationPrice.farmerPrice ?? 0,
      );
      const price = lineUnit > 0 ? lineUnit : locUnit;
      if (Number(price) <= 0) {
        return {
          status: false,
          statusCode: 400,
          msg: `Product amount is invalid`,
          data: null,
        };
      }
      const total = price * item.quantity;

      orderItemsData.push({
        productId: item.productId,
        variantId: item.variantId,
        quantity: item.quantity,
        price,
        total,
      });
    }

    // Use same subtotal & discount logic as cart service so values match exactly
    const rawSubtotal = Number(cart.totalAmount);
    const subtotal = Math.round(rawSubtotal);
    const deliveryFee = 0;
    const gstAmount = Math.round((subtotal * GST_PERCENT) / 100);
    const rawDiscount = Number(
      (cart as any).couponDiscount ?? (cart as any).discount ?? 0,
    );
    const couponDiscount = Math.round(rawDiscount);
    const isOnlinePayment =
      String(paymentMode ?? "")
        .trim()
        .toLowerCase() === "online";
    const onlinePaymentDiscount = isOnlinePayment ? 20 : 0;
    const totalAmount =
      subtotal -
      couponDiscount -
      onlinePaymentDiscount +
      deliveryFee +
      gstAmount;
    if (Number(totalAmount) <= 0) {
      return {
        status: false,
        statusCode: 400,
        msg: "Order amount must be greater than 0",
        data: null,
      };
    }

    // Prefer coupon code coming from cart; fall back to request body
    const couponCodeToUse = (cart as any).couponCode || couponCode || null;

    // Fetch coupon record (if any) to attach usage to order later
    const couponRecord = couponCodeToUse
      ? await prisma.coupon.findUnique({
          where: { code: couponCodeToUse },
        })
      : null;

    const order = await prisma.$transaction(async (tx) => {
      const orderCode = await generateOrderCode(tx);
      const otp = generateOrderOtp();
      const createdOrder = await tx.order.create({
        data: {
          code: orderCode,
          otp,
          userId: orderUserId,
          ...(createdBy != null ? { createdBy } : {}),
          businessLocationId: null,
          addressId,
          shippingAddress: address as any,
          billingAddress: address as any,
          subtotal,
          discount: onlinePaymentDiscount,
          couponCode: couponCodeToUse,
          couponDiscount,
          deliveryFee,
          totalAmount,
          paymentMode,
          items: {
            create: orderItemsData,
          },
        } as any,
        include: { items: true },
      });

      for (const item of cart.items) {
        await tx.productVariantLocationPrice.update({
          where: {
            variantId_stateId: {
              variantId: item.variantId,
              // Use cart-item's stateId so stock decrement matches the correct state pricing record
              stateId: item.stateId ?? stateId,
            },
          },
          data: {
            stock: { decrement: item.quantity },
          },
        });
      }

      // cart ke saare items delete karo
      await tx.cartItem.deleteMany({ where: { cartId: cart.id } });

      // aur khud cart row bhi hata do
      await tx.cart.delete({ where: { id: cart.id } });

      if (couponCodeToUse) {
        await tx.coupon.updateMany({
          where: { code: couponCodeToUse },
          data: { usedCount: { increment: 1 } },
        });

        // Mark coupon use entry for this user+coupon as attached to this order
        if (couponRecord) {
          await (tx as any).couponUse.updateMany({
            where: {
              couponId: couponRecord.id,
              userId: orderUserId,
              orderId: null,
            },
            data: {
              orderId: createdOrder.id,
            },
          });
        }
      }

      return createdOrder;
    });

    const isOnline = String(paymentMode).toLowerCase() === "online";
    if (isOnline && paymentInfo) {
      await fetchAndUpdateRazorpayPayment({
        userId: Number(orderUserId),
        paymentId: String(paymentInfo),
        orderId: order.id,
      });
    }

    await sendAndStoreNotification({
      userId: orderUserId,
      title: "Order placed successfully",
      message: `Aapka order #${order.code ?? order.id} ₹${Math.round(
        Number((order as any).totalAmount ?? 0),
      )} ka place ho gaya hai`,
      type: "ORDER_PLACED",
      data: {
        screen: "OrderDetail",
        orderId: String(order.id),
      },
      meta: {
        screen: "OrderDetail",
        entityType: "ORDER",
        entityId: order.id,
      },
    });

    return {
      status: true,
      statusCode: 201,
      msg: "Order placed successfully",
      data: order,
    };
  } catch (error: any) {
    console.error("Order Error:", error?.message);
    return {
      status: false,
      statusCode: 500,
      msg: "Internal server error",
      data: null,
    };
  }
};

export const calculateOrder = async ({
  userId,
  cartId,
  items,
  couponCode,
  addressId,
}: {
  userId?: number;
  cartId?: number;
  items?: DirectOrderItem[];
  couponCode?: string;
  addressId: number;
}) => {
  if (!addressId) {
    return {
      status: false,
      statusCode: 400,
      msg: "Address ID is required",
      data: null,
    };
  }

  const address = await prisma.address.findUnique({ where: { id: addressId } });
  if (!address) {
    return {
      status: false,
      statusCode: 404,
      msg: "Address not found",
      data: null,
    };
  }

  const state = await findStateByAddressStateName(address);
  if (!state) {
    return {
      status: false,
      statusCode: 404,
      msg: "State not found",
      data: null,
    };
  }

  const stateId = state.id;

  if (cartId) {
    const cart = await prisma.cart.findUnique({
      where: { id: cartId },
      include: { items: true },
    });
    if (!cart || cart.items.length === 0) {
      return {
        status: false,
        statusCode: 400,
        msg: "Cart is empty",
        data: null,
      };
    }
    items = cart.items.map((i) => ({
      productId: i.productId,
      variantId: i.variantId,
      quantity: i.quantity,
    }));
  }

  if (!items || items.length === 0) {
    return {
      status: false,
      statusCode: 400,
      msg: "No items provided",
      data: null,
    };
  }

  let subtotal = 0;
  const orderItems: any[] = [];

  for (const item of items) {
    if (!item.quantity || item.quantity <= 0) {
      return {
        status: false,
        statusCode: 400,
        msg: "Quantity must be greater than 0",
        data: null,
      };
    }

    const locationPrice = await prisma.productVariantLocationPrice.findUnique({
      where: {
        variantId_stateId: {
          variantId: item.variantId,
          stateId,
        },
      },
    });

    if (!locationPrice || !locationPrice.isAvailable) {
      return {
        status: false,
        statusCode: 400,
        msg: `Product ${item.variantId} not available in this state`,
        data: null,
      };
    }

    if (locationPrice.stock < item.quantity) {
      return {
        status: false,
        statusCode: 400,
        msg: `Insufficient stock for variant ${item.variantId}`,
        data: null,
      };
    }

    const price = locationPrice.farmerPrice || 0;
    const total = price * item.quantity;
    subtotal += total;

    orderItems.push({
      productId: item.productId,
      variantId: item.variantId,
      quantity: item.quantity,
      price,
      total,
    });
  }

  let couponDiscount = 0;
  if (couponCode) {
    const coupon = await prisma.coupon.findUnique({
      where: { code: couponCode },
    });
    if (!coupon) {
      return {
        status: false,
        statusCode: 400,
        msg: "Coupon not found",
        data: null,
      };
    }
    if (coupon.status !== "ACTIVE") {
      return {
        status: false,
        statusCode: 400,
        msg: "Coupon is not active",
        data: null,
      };
    }

    if (coupon.type === "PERCENTAGE") {
      couponDiscount = (subtotal * coupon.value) / 100;
      if (coupon.maxDiscount)
        couponDiscount = Math.min(couponDiscount, coupon.maxDiscount);
    } else {
      couponDiscount = coupon.value;
    }
  }

  const deliveryFee = 0;
  const totalAmount = subtotal - couponDiscount + deliveryFee;

  return {
    status: true,
    statusCode: 200,
    msg: "Order calculation successful",
    data: {
      items: orderItems,
      subtotal,
      couponDiscount,
      deliveryFee,
      totalAmount,
    },
  };
};

export const directCheckout = async ({
  userId,
  addressId,
  paymentMode,
  items,
  couponCode,
}: {
  userId: number;
  addressId: number;
  paymentMode: string;
  items: DirectOrderItem[];
  couponCode?: string;
}) => {
  try {
    const address = await prisma.address.findUnique({
      where: { id: addressId },
    });
    if (!address) {
      return {
        status: false,
        statusCode: 404,
        msg: "Address not found",
        data: null,
      };
    }

    const state = await findStateByAddressStateName(address);
    if (!state) {
      return {
        status: false,
        statusCode: 404,
        msg: "State not found",
        data: null,
      };
    }

    const stateId = state.id;
    let subtotal = 0;
    const orderItemsData: any[] = [];

    for (const item of items) {
      const locationPrice = await prisma.productVariantLocationPrice.findUnique(
        {
          where: { variantId_stateId: { variantId: item.variantId, stateId } },
        },
      );

      if (!locationPrice || !locationPrice.isAvailable) {
        return {
          status: false,
          statusCode: 400,
          msg: "Product not available in your state",
          data: null,
        };
      }

      if (locationPrice.stock < item.quantity) {
        return {
          status: false,
          statusCode: 400,
          msg: "Insufficient stock",
          data: null,
        };
      }

      const price = locationPrice.farmerPrice || 0;
      const total = price * item.quantity;
      subtotal += total;

      orderItemsData.push({
        productId: item.productId,
        variantId: item.variantId,
        quantity: item.quantity,
        price,
        total,
      });
    }

    let couponDiscount = 0;
    let couponRecord: any = null;
    if (couponCode) {
      const coupon = await prisma.coupon.findUnique({
        where: { code: couponCode },
      });
      if (!coupon || coupon.status !== "ACTIVE") {
        return {
          status: false,
          statusCode: 400,
          msg: "Invalid coupon",
          data: null,
        };
      }

      couponRecord = coupon;

      if (coupon.type === "PERCENTAGE") {
        couponDiscount = (subtotal * coupon.value) / 100;
        if (coupon.maxDiscount)
          couponDiscount = Math.min(couponDiscount, coupon.maxDiscount);
      } else {
        couponDiscount = coupon.value;
      }
    }

    const deliveryFee = 0;
    const totalAmount = subtotal - couponDiscount + deliveryFee;

    const order = await prisma.$transaction(async (tx) => {
      const orderCode = await generateOrderCode(tx);
      const otp = generateOrderOtp();
      const createdOrder = await tx.order.create({
        data: {
          code: orderCode,
          otp,
          userId,
          addressId,
          shippingAddress: address as any,
          billingAddress: address as any,
          subtotal,
          discount: 0,
          couponCode: couponCode || null,
          deliveryFee,
          totalAmount,
          paymentMode,
          items: { create: orderItemsData },
        } as any,
        include: { items: true },
      });

      for (const item of items) {
        await tx.productVariantLocationPrice.update({
          where: { variantId_stateId: { variantId: item.variantId, stateId } },
          data: { stock: { decrement: item.quantity } },
        });
      }

      if (couponCode) {
        await tx.coupon.update({
          where: { code: couponCode },
          data: { usedCount: { increment: 1 } },
        });

        if (couponRecord) {
          await (tx as any).couponUse.updateMany({
            where: {
              couponId: couponRecord.id,
              userId,
              orderId: null,
            },
            data: {
              orderId: createdOrder.id,
            },
          });
        }
      }

      return createdOrder;
    });

    await sendAndStoreNotification({
      userId,
      title: "Order placed successfully",
      message: `Aapka order #${order.code ?? order.id} ₹${Math.round(
        Number((order as any).totalAmount ?? 0),
      )} ka place ho gaya hai`,
      type: "ORDER_PLACED",
      data: {
        screen: "OrderDetail",
        orderId: String(order.id),
      },
      meta: {
        screen: "OrderDetail",
        entityType: "ORDER",
        entityId: order.id,
      },
    });

    return {
      status: true,
      statusCode: 201,
      msg: "Order placed successfully",
      data: order,
    };
  } catch (error) {
    return {
      status: false,
      statusCode: 500,
      msg: "Internal server error",
      data: null,
    };
  }
};

export const getUserOrders = async (userId: number, statusFilter?: string) => {
  try {
    const whereUser: { userId: number; status?: string } = { userId };
    const statusNorm = statusFilter?.toString().trim().toUpperCase();
    if (
      statusNorm &&
      statusNorm !== "ALL" &&
      statusNorm !== "UNDEFINED" &&
      statusNorm !== "NULL"
    ) {
      whereUser.status = statusNorm;
    }

    const orders = await prisma.order.findMany({
      where: whereUser,
      orderBy: { createdAt: "desc" },
      include: { items: true },
    });

    const allItems = orders.flatMap((order) => order.items);

    let productMap = new Map<number, { id: number; name: string }>();
    let variantMap = new Map<
      number,
      { id: number; sku: string; variantName: string }
    >();

    if (allItems.length > 0) {
      const productIds = Array.from(
        new Set(
          allItems.map((item) => item.productId).filter((id) => id != null),
        ),
      ) as number[];
      const variantIds = Array.from(
        new Set(
          allItems.map((item) => item.variantId).filter((id) => id != null),
        ),
      ) as number[];

      if (productIds.length > 0) {
        const products = await prisma.product.findMany({
          where: { id: { in: productIds } },
          select: { id: true, name: true },
        });
        productMap = new Map(products.map((p) => [p.id, p]));
      }

      if (variantIds.length > 0) {
        const variants = await prisma.productVariant.findMany({
          where: { id: { in: variantIds } },
          include: {
            variantValues: {
              include: {
                attributeValue: {
                  include: {
                    attribute: true,
                  },
                },
              },
            },
          },
        });

        variantMap = new Map(
          variants.map((v: any) => {
            const names =
              v.variantValues?.map(
                (vv: any) => vv.attributeValue?.name ?? "",
              ) ?? [];
            const variantName = names.filter(Boolean).join(", ");
            return [
              v.id,
              {
                id: v.id,
                sku: v.sku,
                variantName,
              },
            ];
          }),
        );
      }
    }

    const enrichedOrders = orders.map((order) => ({
      ...order,
      items: order.items.map((item: any) => {
        const product = productMap.get(item.productId);
        const variant = variantMap.get(item.variantId);
        const farmer = null;
        return {
          ...item,
          productName: product?.name ?? null,
          variantSku: variant?.sku ?? null,
          variantName: variant?.variantName ?? null,
          farmer,
        };
      }),
    }));

    return {
      status: true,
      statusCode: 200,
      msg: "Orders fetched successfully",
      data: enrichedOrders,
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

export const getUserOrdersApp = async (userId: number, rawStatus?: string) => {
  try {
    const normalizedStatus = rawStatus
      ?.toString()
      .trim()
      .toUpperCase()
      .replace(/\s+/g, "_");
    // For FARMER: list by `Order.userId`
    // For PP/BSO/DSO: list by `Order.createdBy`
    const where: any = {};
    if (
      normalizedStatus &&
      normalizedStatus !== "ALL" &&
      normalizedStatus !== "UNDEFINED" &&
      normalizedStatus !== "NULL"
    ) {
      if (normalizedStatus === "PENDING") {
        where.status = { in: [...ORDER_APP_PENDING_RAW_STATUSES] };
      } else if (normalizedStatus === "OUT_FOR_DELIVERY") {
        where.status = { in: [...ORDER_APP_OUT_FOR_DELIVERY_RAW_STATUSES] };
      } else {
        where.status = normalizedStatus;
      }
    }

    const currentUser = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        source: true,
        role: { select: { name: true } },
      },
    });

    const roleName = (currentUser?.role?.name ?? "")
      .toString()
      .trim()
      .toUpperCase();
    const allowedRoles = ["PP", "BSO", "DSO"];
    const isPP =
      allowedRoles.includes(roleName) || currentUser?.source === "PP";

    where[isPP ? "createdBy" : "userId"] = userId;

    const hasOtpColumn = await hasOrderOtpColumn();
    const ordersUser = await prisma.order.findMany({
      where,
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        code: true,
        ...(hasOtpColumn ? { otp: true } : {}),
        status: true,
        totalAmount: true,
        couponCode: true,
        couponDiscount: true,
        userId: true,
        createdAt: true,
        paymentStatus: true,
        paymentMode: true,
        items: isPP
          ? ({
              select: {
                id: true,
                productId: true,
                variantId: true,
                quantity: true,
                price: true,
                total: true,
              },
            } as any)
          : false,
        _count: {
          select: {
            items: true,
          },
        },
      } as any,
    });

    if (!isPP) {
    }

    let orders = ordersUser;
    // No extra merging based on `OrderItem.farmerId`.
    // FARMER: only `Order.userId = loginUserId`
    // PP/BSO/DSO: only `Order.createdBy = loginUserId`

    const couponCodes = [
      ...new Set(orders.map((o: any) => o.couponCode).filter(Boolean)),
    ] as string[];

    const couponsRaw = couponCodes.length
      ? await prisma.coupon.findMany({
          where: { code: { in: couponCodes } },
        })
      : [];

    const couponMap = new Map(couponsRaw.map((c: any) => [c.code, c]));

    const getCouponResponse = (o: any) => {
      const couponCode = o.couponCode ?? null;
      if (!couponCode) {
        return { isCouponApplied: false, coupon: null };
      }

      const couponRecord = couponMap.get(couponCode);
      if (!couponRecord) {
        return { isCouponApplied: false, coupon: null };
      }

      const discountApplied = Math.round(
        Number(o.couponDiscount ?? o.discount ?? 0),
      );

      return {
        isCouponApplied: true,
        coupon: {
          code: couponCode,
          type: couponRecord.type,
          value: couponRecord.value,
          minAmount: couponRecord.minAmount,
          maxDiscount: couponRecord.maxDiscount,
          discountApplied,
        },
      };
    };

    if (!isPP) {
      const list = orders.map((o: any) => {
        const appStatus = mapOrderStatusForApp(o.status);
        return {
          id: o.id,
          code: o.code,
          otp: o.otp ?? null,
          status: appStatus,
          statusLabel: formatOrderStatusLabelForApp(appStatus),
          paymentStatus: o.paymentStatus,
          paymentMode: o.paymentMode,
          createdAt: o.createdAt,
          totalAmount: o.totalAmount,
          itemsCount: o._count.items,
          ...getCouponResponse(o),
        };
      });

      return {
        status: true,
        statusCode: 200,
        msg: "Orders fetched successfully",
        data: list,
      };
    }

    const allItems = orders.flatMap((o: any) => o.items ?? []);

    const productIds = [
      ...new Set(allItems.map((i: any) => i.productId).filter(Boolean)),
    ] as number[];
    const variantIds = [
      ...new Set(allItems.map((i: any) => i.variantId).filter(Boolean)),
    ] as number[];
    const farmerIds = [
      ...new Set([...orders.map((o: any) => o.userId).filter(Boolean)]),
    ] as number[];

    const [productsRaw, variantsRaw, farmersRaw] = await Promise.all([
      productIds.length
        ? prisma.product.findMany({
            where: { id: { in: productIds } },
            select: {
              id: true,
              name: true,
              thumbnail: { select: { file: true } },
            },
          })
        : [],
      variantIds.length
        ? prisma.productVariant.findMany({
            where: { id: { in: variantIds } },
            include: { variantValues: { include: { attributeValue: true } } },
          })
        : [],
      farmerIds.length
        ? prisma.user.findMany({
            where: { id: { in: farmerIds } },
            select: {
              id: true,
              name: true,
              mobile: true,
              email: true,
              addresses: {
                where: { isDefault: true },
                take: 1,
                select: {
                  address: true,
                  city: true,
                  stateName: true,
                  district: true,
                  block: true,
                  village: true,
                  pinCode: true,
                  landMark: true,
                },
              },
            },
          })
        : [],
    ]);

    const productMap = new Map(productsRaw.map((p) => [p.id, p]));
    const variantMap = new Map(
      variantsRaw.map((v: any) => {
        const variantName =
          v.variantValues
            ?.map((vv: any) => vv.attributeValue?.name)
            .filter(Boolean)
            .join(" ") ||
          v.sku ||
          "";
        return [v.id, { sku: v.sku, variantName }];
      }),
    );
    const farmerMap = new Map(farmersRaw.map((f) => [f.id, f]));

    const list = orders.map((o: any) => {
      const itemsArr = (o.items ?? []) as any[];
      const farmerGroupMap = new Map<
        number,
        { farmer: any; products: any[] }
      >();

      for (const item of itemsArr) {
        const farmerId = (o.userId ?? null) as number | null;
        if (!farmerId) continue;
        const product = productMap.get(item.productId);
        const variant = variantMap.get(item.variantId);

        if (!farmerGroupMap.has(farmerId)) {
          const farmerRaw = farmerMap.get(farmerId);
          const addr = farmerRaw?.addresses?.[0] ?? null;
          farmerGroupMap.set(farmerId, {
            farmer: farmerRaw
              ? {
                  id: farmerRaw.id,
                  name: farmerRaw.name ?? null,
                  mobile: farmerRaw.mobile ?? null,
                  email: farmerRaw.email ?? null,
                  address: addr?.address ?? null,
                  landMark: addr?.landMark ?? null,
                  city: addr?.city ?? null,
                  state: addr?.stateName ?? null,
                  district: addr?.district ?? null,
                  block: addr?.block ?? null,
                  village: addr?.village ?? null,
                  pinCode: addr?.pinCode ?? null,
                }
              : { id: farmerId, name: null },
            products: [],
          });
        }

        farmerGroupMap.get(farmerId)!.products.push({
          id: item.id,
          productId: item.productId,
          variantId: item.variantId,
          productName: product?.name ?? null,
          variant: variant?.variantName ?? variant?.sku ?? null,
          image: (product as any)?.thumbnail?.file
            ? getImageUrl((product as any).thumbnail.file)
            : null,
          quantity: item.quantity,
          price: item.price,
          total: item.total,
        });
      }

      const farmers = Array.from(farmerGroupMap.values());

      const appStatus = mapOrderStatusForApp(o.status);
      return {
        id: o.id,
        code: o.code,
        otp: o.otp ?? null,
        status: appStatus,
        statusLabel: formatOrderStatusLabelForApp(appStatus),
        paymentStatus: o.paymentStatus,
        paymentMode: o.paymentMode,
        createdAt: o.createdAt,
        totalAmount: o.totalAmount,
        itemsCount: o._count.items,
        farmers,
        ...getCouponResponse(o),
      };
    });

    return {
      status: true,
      statusCode: 200,
      msg: "Orders fetched successfully",
      data: list,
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
const paymentModeLabel = (code: string) => {
  const c = (code || "").toLowerCase();
  if (c === "online") return "Online Payment";
  if (c === "cash_on_delivery" || c === "cod") return "Cash On Delivery";
  return code || "—";
};

export const getOrderDetail = async (userId: number, orderId: number) => {
  try {
    const hasOtpColumn = await hasOrderOtpColumn();
    const currentUser = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        source: true,
        role: { select: { name: true } },
      },
    });

    const roleName = (currentUser?.role?.name ?? "")
      .toString()
      .trim()
      .toUpperCase();
    const isLoginUserFarmer = roleName === "FARMER";
    const allowedPeerRoles = ["PP", "BSO", "DSO"];
    const isPeerPartner =
      allowedPeerRoles.includes(roleName) || currentUser?.source === "PP";

    const where: any = { id: orderId };
    // PP/BSO/DSO: order.createdBy = login user id
    // FARMER: order.userId = login user id
    where[isPeerPartner ? "createdBy" : "userId"] = userId;

    const order: any = await prisma.order.findFirst({
      where,
      select: {
        id: true,
        code: true,
        userId: true,
        businessLocationId: true,
        status: true,
        paymentStatus: true,
        paymentMode: true,
        createdAt: true,
        totalAmount: true,
        subtotal: true,
        discount: true,
        couponDiscount: true,
        couponCode: true,
        deliveryFee: true,
        shippingAddress: true,
        deliveryPartnerId: true,
        businessLocation: {
          select: {
            id: true,
            name: true,
            address: true,
            city: true,
            state: true,
            pincode: true,
            lat: true,
            long: true,
            contactPersonName: true,
            contactPersonMobile: true,
            contactPersonNumber: true,
          },
        },
        ...(hasOtpColumn ? { otp: true } : {}),
        items: true,
      } as any,
    });

    if (!order) {
      return {
        status: false,
        statusCode: 404,
        msg: "Order not found",
        data: null,
      };
    }

    const allItems = order.items;
    const deliveryPartnerRaw = order.deliveryPartnerId
      ? await prisma.user.findUnique({
          where: { id: order.deliveryPartnerId },
          select: {
            id: true,
            name: true,
            mobile: true,
          },
        })
      : null;
    let products: {
      id: number;
      name: string;
      thumbnail?: { file: string } | null;
    }[] = [];
    let variantIds: number[] = [];
    let variantMap = new Map<number, { sku: string; variantName: string }>();

    if (allItems.length > 0) {
      const productIds = [
        ...new Set(allItems.map((i: any) => i.productId).filter(Boolean)),
      ] as number[];
      variantIds = [
        ...new Set(allItems.map((i: any) => i.variantId).filter(Boolean)),
      ] as number[];

      if (productIds.length > 0) {
        products = await prisma.product.findMany({
          where: { id: { in: productIds } },
          select: {
            id: true,
            name: true,
            thumbnail: { select: { file: true } },
          },
        });
      }

      if (variantIds.length > 0) {
        const variants = await prisma.productVariant.findMany({
          where: { id: { in: variantIds } },
          include: {
            variantValues: {
              include: { attributeValue: true },
            },
          },
        });
        variantMap = new Map(
          variants.map((v: any) => {
            const variantName =
              v.variantValues
                ?.map((vv: any) => vv.attributeValue?.name)
                .filter(Boolean)
                .join(" x ") ||
              v.sku ||
              "";
            return [v.id, { sku: v.sku, variantName }];
          }),
        );
      }
    }

    const productMap = new Map(products.map((p) => [p.id, p]));
    // Now `order_items.farmer_id` removed, so farmer info is derived from `order.userId` (farmer id).
    const farmerRaw = order.userId
      ? await prisma.user.findUnique({
          where: { id: order.userId },
          select: {
            id: true,
            name: true,
            mobile: true,
            email: true,
            role: {
              select: { name: true },
            },
            addresses: {
              where: { isDefault: true },
              take: 1,
              select: {
                address: true,
                city: true,
                stateName: true,
                district: true,
                block: true,
                village: true,
                pinCode: true,
                landMark: true,
              },
            },
          },
        })
      : null;

    const orderUserRoleName = String(farmerRaw?.role?.name ?? "")
      .trim()
      .toUpperCase();
    const shouldUseFarmerPrice =
      isLoginUserFarmer || orderUserRoleName === "FARMER";

    const wishlistProductIds = await getWishlistedProductIdSet(userId);
    const shippingForPricing = (order.shippingAddress || order.billingAddress) as any;
    const stateNameForPricing = String(
      shippingForPricing?.stateName ??
        shippingForPricing?.state_name ??
        farmerRaw?.addresses?.[0]?.stateName ??
        "",
    ).trim();
    const variantPriceMap = new Map<number, number>();

    if (variantIds.length > 0 && stateNameForPricing) {
      const stateRow = await prisma.state.findFirst({
        where: { name: { equals: stateNameForPricing, mode: "insensitive" } },
        select: { id: true },
      });

      if (stateRow?.id) {
        const locationPrices = await prisma.productVariantLocationPrice.findMany({
          where: {
            variantId: { in: variantIds },
            stateId: stateRow.id,
          },
          select: {
            variantId: true,
            sellerPrice: true,
            farmerPrice: true,
          },
        });

        for (const lp of locationPrices as any[]) {
          const mapped = shouldUseFarmerPrice
            ? Number(lp.farmerPrice ?? 0)
            : Number(lp.sellerPrice ?? 0);
          if (mapped > 0) {
            variantPriceMap.set(Number(lp.variantId), mapped);
          }
        }
      }
    }

    const items = order.items.map((item: any) => {
      const product = productMap.get(item.productId);
      const variant = variantMap.get(item.variantId);
      const unitPrice = Number(
        variantPriceMap.get(Number(item.variantId)) ?? item.price ?? 0,
      );
      const totalPrice = unitPrice * item.quantity;
      const addr = farmerRaw?.addresses?.[0] ?? null;
      const farmer = farmerRaw
        ? {
            id: farmerRaw.id,
            name: farmerRaw.name ?? null,
            mobile: farmerRaw.mobile ?? null,
            email: farmerRaw.email ?? null,
            address: addr?.address ?? null,
            landMark: addr?.landMark ?? null,
            city: addr?.city ?? null,
            state: addr?.stateName ?? null,
            district: addr?.district ?? null,
            block: addr?.block ?? null,
            village: addr?.village ?? null,
            pinCode: addr?.pinCode ?? null,
          }
        : null;
      return {
        productId: item.productId,
        productName: product?.name ?? "—",
        variant: variant?.variantName ?? variant?.sku ?? "—",
        quantity: item.quantity,
        price: unitPrice,
        total: totalPrice,
        image: product?.thumbnail?.file
          ? getImageUrl(product.thumbnail.file)
          : null,
        isWishlist: wishlistProductIds.has(Number(item.productId)),
        farmer,
      };
    });

    const shipping = (order.shippingAddress || order.billingAddress) as any;

    const toCoord = (v: unknown): number | null => {
      if (v === null || v === undefined || v === "") return null;
      const n = Number(v);
      return Number.isFinite(n) ? n : null;
    };

    const deliveryAddress = shipping
      ? {
          fullName: shipping.fullName ?? shipping.full_name ?? "—",
          addressLine1: shipping.address ?? "—",
          addressLine2: shipping.landMark ?? shipping.land_mark ?? "",
          addressLine3: [
            shipping.city,
            shipping.stateName ?? shipping.state_name,
            shipping.pinCode ?? shipping.pin_code,
          ]
            .filter(Boolean)
            .join(", "),
          mobile: shipping.mobile ?? "—",
          latitude: toCoord(shipping.lat),
          longitude: toCoord(shipping.long),
        }
      : null;

    const subtotal = Number(order.subtotal);
    const gstAmount = Math.round((subtotal * GST_PERCENT) / 100);
    const deliveryCharge = Number(order.deliveryFee ?? 0);
    const couponDiscount = Math.round(Number(order.couponDiscount ?? 0));
    const discount = Math.round(Number(order.discount ?? 0));

    let isCouponApplied = false;
    let couponInfo: any = null;
    if (order.couponCode) {
      const couponRecord = await prisma.coupon.findUnique({
        where: { code: order.couponCode },
      });
      if (couponRecord) {
        isCouponApplied = true;
        couponInfo = {
          code: order.couponCode,
          type: couponRecord.type,
          value: couponRecord.value,
          minAmount: couponRecord.minAmount,
          maxDiscount: couponRecord.maxDiscount,
          discountApplied: couponDiscount,
        };
      }
    }
    const expectedDelivery = new Date(order.createdAt);
    expectedDelivery.setDate(expectedDelivery.getDate() + 2);

    const orderTotalRounded = Math.round(Number(order.totalAmount));
    const isPaymentPending =
      String(order.paymentStatus ?? "").toUpperCase() === "PENDING";
    const razorpay_data = isPaymentPending
      ? {
          description: "Jad majboot kare. peela pan khatam kare",
          image:
            "https://agrijunction.s3.ap-south-1.amazonaws.com/uploads/undefined/1773403314673_logo.webp",
          currency: "INR",
          key: process.env.RAZORPAY_KEY_ID || null,
          amount: Math.round(orderTotalRounded * 100),
          name: "Gramik",
          prefill: {
            email: farmerRaw?.email ?? "",
            contact: farmerRaw?.mobile ?? "",
            name: farmerRaw?.name ?? "",
          },
          theme: { color: "#0D7A4C" },
        }
      : null;

    const appStatus = mapOrderStatusForApp(order.status);

    const data = {
      order_id: order.id,
      orderReference: order.code ?? `ORD-${order.id}`,
      businessLocationId: order.businessLocationId ?? null,
      businessLocation: order.businessLocation
        ? {
            id: order.businessLocation.id,
            name: order.businessLocation.name ?? null,
            address: order.businessLocation.address ?? null,
            city: order.businessLocation.city ?? null,
            state: order.businessLocation.state ?? null,
            pincode: order.businessLocation.pincode ?? null,
            lat: order.businessLocation.lat ?? null,
            long: order.businessLocation.long ?? null,
            contactPersonName: order.businessLocation.contactPersonName ?? null,
            contactPersonMobile:
              order.businessLocation.contactPersonMobile ??
              order.businessLocation.contactPersonNumber ??
              null,
          }
        : null,
      otp: (order as any).otp ?? null,
      ShowProductCancelButton: canFarmerCancelOrder(order.status),
      status: appStatus,
      statusLabel: formatOrderStatusLabelForApp(appStatus),
      paymentStatus: order.paymentStatus,
      deliveryPartner: deliveryPartnerRaw
        ? {
            id: deliveryPartnerRaw.id,
            name: deliveryPartnerRaw.name ?? null,
            phone: deliveryPartnerRaw.mobile ?? null,
          }
        : null,
      support: APP_SUPPORT_PHONE,
      invoiceUrl: null,
      createdAt: order.createdAt,
      itemsCount: order.items.length,
      total: Number(order.totalAmount),
      paymentMode: paymentModeLabel(order.paymentMode),
      items,
      deliveryAddress,
      expectedDelivery,
      billSummary: {
        paymentMode: paymentModeLabel(order.paymentMode),
        paymentStatus: order.paymentStatus,
        subtotal,
        gstPercent: GST_PERCENT,
        gstAmount,
        deliveryCharge,
        discount,
        couponDiscount,
        total: Number(order.totalAmount),
      },
      isCouponApplied,
      coupon: couponInfo,
      razorpay_data,
    };

    return {
      status: true,
      statusCode: 200,
      msg: "Order detail fetched successfully",
      data,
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

export const updateOrderStatusService = async (
  orderId: number,
  status: string,
  reason?: string,
) => {
  try {
    const statusNorm = String(status).trim().toUpperCase();
    if (statusNorm !== "CANCELLED") {
      return {
        status: false,
        statusCode: 400,
        msg: "Invalid status value.",
        data: null,
      };
    }

    const cancelReason = typeof reason === "string" ? reason.trim() : "";
    if (!cancelReason) {
      return {
        status: false,
        statusCode: 400,
        msg: "reason is required when status is CANCELLED",
        data: null,
      };
    }

    const existing = await prisma.order.findUnique({
      where: { id: orderId },
    });
    if (!existing) {
      return {
        status: false,
        statusCode: 404,
        msg: "Order not found",
        data: null,
      };
    }

    if (!canFarmerCancelOrder(existing.status)) {
      const cur = normalizeOrderStatusKey(existing.status);
      let msg = "Out for delivery ke baad cancel nahi ho sakta.";
      if (cur === "DELIVERED") {
        msg =
          "Order deliver ho chuka hai — ab is order ko cancel nahi kiya ja sakta.";
      } else if (cur === "CANCELLED") {
        msg = "Ye order pehle se cancel ho chuka hai.";
      }
      return {
        status: false,
        statusCode: 400,
        msg,
        data: null,
      };
    }

    const order = await prisma.order.update({
      where: { id: orderId },
      data: {
        status: statusNorm,
        cancelReason,
        cancelledAt: new Date(),
      },
    });
    const typeByStatus: Record<string, any> = {
      CANCELLED: "ORDER_CANCELLED",
      CONFIRMED: "ORDER_CONFIRMED",
      SHIPPED: "OUT_FOR_DELIVERY",
      DELIVERED: "ORDER_DELIVERED",
    };
    const titleByStatus: Record<string, string> = {
      CANCELLED: "Order Cancelled",
      CONFIRMED: "Order Confirmed",
      SHIPPED: "Order Shipped",
      DELIVERED: "Order Delivered",
    };

    const title = titleByStatus[statusNorm] ?? "Order Updated";
    const amount = Math.round(Number((order as any).totalAmount ?? 0));
    const message = `Aapka order #${order.code ?? order.id} (₹${amount}) ka status ${statusNorm} ho gaya hai`;

    if (order.userId) {
      await sendAndStoreNotification({
        userId: Number(order.userId),
        title,
        message,
        type: typeByStatus[statusNorm] ?? "GENERAL",
        data: {
          screen: "OrderDetail",
          orderId: String(order.id),
          status: statusNorm,
        },
        meta: {
          screen: "OrderDetail",
          entityType: "ORDER",
          entityId: order.id,
          status: statusNorm,
        },
      });
    }

    return {
      status: true,
      statusCode: 200,
      msg: "Order status updated successfully",
      data: order,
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

const normalizePhone = (value: string | number | null | undefined) => {
  const digits = String(value ?? "").replace(/\D/g, "");
  return digits.length > 10 ? digits.slice(-10) : digits;
};

const toDropLocation = (shippingAddress: any): EkartLocationInput | null => {
  let addr = shippingAddress;
  if (typeof addr === "string") {
    try {
      addr = JSON.parse(addr);
    } catch {
      return null;
    }
  }
  if (!addr || typeof addr !== "object") return null;

  const name = String(addr.fullName ?? addr.full_name ?? "").trim();
  const phone = normalizePhone(addr.mobile ?? addr.phone);
  const address = String(addr.address ?? "").trim();
  const city = String(addr.city ?? "").trim();
  const state = String(addr.stateName ?? addr.state_name ?? "").trim();
  const pinRaw = addr.pinCode ?? addr.pin_code ?? "";
  const pin = String(pinRaw ?? "").trim();

  if (!name || !phone || !address || !city || !state || !pin) return null;

  return {
    name,
    phone,
    address,
    city,
    state,
    pin,
    country: "India",
  };
};

const mapLocationForEkart = (location: EkartLocationInput) => ({
  location_type: "Office",
  address: location.address,
  city: location.city,
  state: location.state,
  country: location.country ?? "India",
  name: location.name,
  phone: String(location.phone),
  pin: Number(String(location.pin).replace(/\D/g, "")),
});

export const loginEkartService = async () => {
  const result = await loginEkart();
  if (!result.success || !result.token) {
    return {
      status: false,
      statusCode: 400,
      msg: result.message || "Ekart login failed",
      data: null,
    };
  }

  return {
    status: true,
    statusCode: 200,
    msg: "Ekart login successful",
    data: {
      token: result.token,
    },
  };
};

export const createEkartShipmentService = async ({
  userId,
  orderId,
  pickupLocation,
  returnLocation,
  packageInfo,
}: {
  userId: number;
  orderId: number;
  pickupLocation: EkartLocationInput;
  returnLocation?: EkartLocationInput;
  packageInfo?: {
    weight?: number;
    length?: number;
    width?: number;
    height?: number;
  };
}) => {
  try {
    // Ekart disabled: only need order id (avoids shipping JSON / extra columns / order_items issues).
    const order = await prisma.order.findFirst({
      where: { id: orderId, userId },
      select: { id: true },
    });

    if (!order) {
      return {
        status: false,
        statusCode: 404,
        msg: "Order not found",
        data: null,
      };
    }

    // --- Ekart "create shipment" temporarily disabled: only order status → MANIFESTED ---
    /*
  const dropLocation = toDropLocation(order.shippingAddress as any);
  if (!dropLocation) {
    return {
      status: false,
      statusCode: 400,
      msg: "Order shipping address is incomplete",
      data: null,
    };
  }

  const shippingAddressRow = await prisma.address.findUnique({
    where: { id: order.addressId },
    select: { fullName: true },
  });
  const consigneeName = String(
    shippingAddressRow?.fullName ?? dropLocation.name ?? "",
  ).trim();

  const productIds = [
    ...new Set(order.items.map((item) => item.productId).filter(Boolean)),
  ] as number[];
  const products = productIds.length
    ? await prisma.product.findMany({
        where: { id: { in: productIds } },
        select: { id: true, name: true, gstTax: true },
      })
    : [];
  const productMap = new Map(products.map((p) => [p.id, p]));

  const qty = order.items.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
  const productDesc = order.items
    .map(
      (item) =>
        `${productMap.get(item.productId)?.name || "Product"} (Qty-${item.quantity})`,
    )
    .join(", ");
  const paymentModeNorm = String(order.paymentMode || "").toLowerCase();
  const isCod = paymentModeNorm === "cash_on_delivery" || paymentModeNorm === "cod";
  const totalAmount = Number(order.totalAmount ?? 0);
  const totalTaxableAmount = Number(
    order.items
      .reduce((sum, item) => {
        const lineAmount = Number(
          item.total ?? Number(item.price ?? 0) * Number(item.quantity ?? 0),
        );
        const gstTax = Number(productMap.get(item.productId)?.gstTax ?? 0);
        if (!Number.isFinite(lineAmount) || lineAmount <= 0) return sum;
        if (!Number.isFinite(gstTax) || gstTax <= 0) return sum + lineAmount;
        return sum + (lineAmount / (gstTax + 100)) * 100;
      }, 0)
      .toFixed(2),
  );
  const taxValue = Number(Math.max(0, totalAmount - totalTaxableAmount).toFixed(2));

  const payload = {
    order_number: order.code || `ORD-${order.id}`,
    invoice_number: order.code || `INV-${order.id}`,
    invoice_date: new Date().toISOString().slice(0, 10),
    payment_mode: isCod ? "COD" : "Prepaid",
    category_of_goods: "Others",
    consignee_name: consigneeName || dropLocation.name,
    products_desc: productDesc,
    total_amount: totalAmount,
    tax_value: taxValue,
    taxable_amount: totalTaxableAmount,
    commodity_value: totalTaxableAmount.toFixed(2),
    consignee_gst_amount: 0,
    cod_amount: isCod ? totalAmount : 0,
    quantity: qty || 1,
    weight: Number(packageInfo?.weight ?? 0.5),
    length: Number(packageInfo?.length ?? 10),
    width: Number(packageInfo?.width ?? 10),
    height: Number(packageInfo?.height ?? 10),
    drop_location: {
      location_type: "Home",
      address: dropLocation.address,
      city: dropLocation.city,
      state: dropLocation.state,
      country: dropLocation.country ?? "India",
      name: consigneeName || dropLocation.name,
      phone: Number(normalizePhone(dropLocation.phone)),
      pin: Number(String(dropLocation.pin).replace(/\D/g, "")),
    },
    pickup_location: mapLocationForEkart(pickupLocation),
    return_location: mapLocationForEkart(returnLocation || pickupLocation),
  };

  const ekartResponse = await createEkartPackage(payload as any);
  const responseObj = (ekartResponse?.data ?? {}) as any;
  const trackingId = String(
    responseObj?.tracking_id ??
      responseObj?.trackingId ??
      responseObj?.data?.tracking_id ??
      "",
  ).trim();

  if (!ekartResponse.success || !trackingId) {
    return {
      status: false,
      statusCode: 400,
      msg: ekartResponse.message || "Shipment not created",
      data: ekartResponse.data,
    };
  }

  const existing = await (prisma as any).ekartShipment.findUnique({
    where: { trackingId },
    select: { id: true },
  });

  if (existing) {
    await (prisma as any).ekartShipment.update({
      where: { id: existing.id },
      data: {
        orderId: order.id,
        status: "MANIFESTED",
        shipmentRequest: payload as any,
        shipmentResponse: responseObj,
      },
    });
  } else {
    await (prisma as any).ekartShipment.create({
      data: {
        orderId: order.id,
        trackingId,
        status: "MANIFESTED",
        shipmentRequest: payload as any,
        shipmentResponse: responseObj,
      },
    });
  }
  */

    void packageInfo;
    void pickupLocation;
    void returnLocation;

    await prisma.order.update({
      where: { id: order.id },
      data: { status: "MANIFESTED" },
      select: { id: true },
    });

    return {
      status: true,
      statusCode: 200,
      msg: "Shipment created successfully",
      data: {
        order_id: order.id,
        tracking_id: null,
        response: { ekartCreateDisabled: true },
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

export const cancelEkartShipmentService = async ({
  userId,
  trackingId,
}: {
  userId: number;
  trackingId: string;
}) => {
  const shipment = await (prisma as any).ekartShipment.findUnique({
    where: { trackingId },
    include: {
      order: {
        select: { id: true, userId: true },
      },
    },
  });

  if (!shipment || Number(shipment?.order?.userId) !== Number(userId)) {
    return {
      status: false,
      statusCode: 404,
      msg: "Shipment not found",
      data: null,
    };
  }

  const cancelResponse = await cancelEkartPackage(trackingId);
  if (!cancelResponse.success) {
    return {
      status: false,
      statusCode: 400,
      msg: cancelResponse.message || "Shipment cancel failed",
      data: cancelResponse.data,
    };
  }

  await (prisma as any).ekartShipment.update({
    where: { id: shipment.id },
    data: {
      status: "CANCELLED",
      cancelResponse: cancelResponse.data as any,
    },
  });

  return {
    status: true,
    statusCode: 200,
    msg: "Shipment cancelled successfully",
    data: {
      tracking_id: trackingId,
      response: cancelResponse.data,
    },
  };
};

export const downloadEkartLabelService = async ({
  userId,
  trackingId,
}: {
  userId: number;
  trackingId: string;
}) => {
  const shipment = await (prisma as any).ekartShipment.findUnique({
    where: { trackingId },
    include: {
      order: {
        select: { id: true, userId: true },
      },
    },
  });

  if (!shipment || Number(shipment?.order?.userId) !== Number(userId)) {
    return {
      status: false,
      statusCode: 404,
      msg: "Shipment not found",
      data: null,
    };
  }

  const labelResponse = await downloadEkartLabel(trackingId);
  if (!labelResponse.success || !labelResponse.data) {
    return {
      status: false,
      statusCode: 400,
      msg: labelResponse.message || "Failed to fetch label",
      data: null,
    };
  }

  let labelUrl: string | null = null;
  try {
    labelUrl = await uploadEkartLabelToS3(labelResponse.data, trackingId);
  } catch {
    labelUrl = null;
  }

  await (prisma as any).ekartShipment.update({
    where: { id: shipment.id },
    data: {
      labelUrl,
    },
  });

  return {
    status: true,
    statusCode: 200,
    msg: "Label fetched successfully",
    data: {
      tracking_id: trackingId,
      label_url: labelUrl,
      label_base64: labelUrl ? null : labelResponse.data.toString("base64"),
    },
  };
};
