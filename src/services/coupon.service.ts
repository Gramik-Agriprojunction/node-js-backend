import { prisma } from "../prisma";
import { isPPUser } from "./peerPartner/cart.service";

const cartWithItemsInclude = {
  items: {
    include: {
      locationPrice: true,
    },
  },
} as const;

type CartWithItems = NonNullable<
  Awaited<
    ReturnType<
      typeof prisma.cart.findFirst<{
        include: typeof cartWithItemsInclude;
      }>
    >
  >
>;

/**
 * Farmer carts use `cart.userId` = farmer. PP/BSO/DSO builds that cart with `createdBy` = manager login id.
 * Coupon APIs must resolve the same row the cart GET uses, not `where: { userId: managerId }`.
 */
async function resolveCartForActor(
  actorUserId: number,
  explicitCartOwnerUserId: number | undefined | null,
  options: { requireNonEmptyItems: boolean },
): Promise<
  | { ok: true; cart: CartWithItems }
  | { ok: false; statusCode: number; msg: string }
> {
  const pp = await isPPUser(actorUserId);
  const ownerNum =
    explicitCartOwnerUserId != null &&
    Number.isFinite(Number(explicitCartOwnerUserId))
      ? Number(explicitCartOwnerUserId)
      : null;

  if (!pp && ownerNum != null && ownerNum !== actorUserId) {
    return { ok: false, statusCode: 403, msg: "Invalid farmerId" };
  }

  if (pp && ownerNum != null) {
    const cart = await prisma.cart.findFirst({
      where: {
        userId: ownerNum,
        createdBy: actorUserId,
      } as any,
      include: cartWithItemsInclude,
    });
    if (!cart) {
      return {
        ok: false,
        statusCode: 404,
        msg: "Cart not found for this farmer",
      };
    }
    if (options.requireNonEmptyItems && !cart.items.length) {
      return { ok: false, statusCode: 400, msg: "Cart is empty" };
    }
    return { ok: true, cart: cart as CartWithItems };
  }

  let cart = await prisma.cart.findFirst({
    where: { userId: actorUserId },
    include: cartWithItemsInclude,
  });

  if (
    cart &&
    (!options.requireNonEmptyItems || cart.items.length > 0)
  ) {
    return { ok: true, cart: cart as CartWithItems };
  }

  if (!pp) {
    return {
      ok: false,
      statusCode: 400,
      msg: options.requireNonEmptyItems ? "Cart is empty" : "Cart not found",
    };
  }

  const ppCarts = await prisma.cart.findMany({
    where: { createdBy: actorUserId } as any,
    include: cartWithItemsInclude,
  });

  const candidates = options.requireNonEmptyItems
    ? ppCarts.filter((c) => c.items.length > 0)
    : ppCarts;

  if (candidates.length === 0) {
    return {
      ok: false,
      statusCode: 400,
      msg: options.requireNonEmptyItems ? "Cart is empty" : "Cart not found",
    };
  }

  if (candidates.length > 1) {
    return {
      ok: false,
      statusCode: 400,
      msg: "Multiple carts found. Send farmerId (or cartOwnerUserId) in the request body.",
    };
  }

  return { ok: true, cart: candidates[0] as CartWithItems };
}

const couponBaseSelect = {
  id: true,
  code: true,
  description: true,
  value: true,
  minAmount: true,
  maxDiscount: true,
  expiryDate: true,
  status: true,
  usageLimit: true,
  usedCount: true,
  createdBy: true,
  updatedBy: true,
  createdAt: true,
  updatedAt: true,
  type: true,
} as const;

const isCouponDescriptionColumnMissing = (error: any) => {
  const message = String(error?.message ?? "").toLowerCase();
  return (
    message.includes("does not exist in the current database") ||
    message.includes("column `(not available)` does not exist") ||
    (message.includes("description") &&
      (message.includes("coupon") || message.includes("coupons")))
  );
};

export const listActiveCoupons = async () => {
  try {
    const now = new Date();

    const coupons = await prisma.coupon.findMany({
      where: {
        status: "ACTIVE",
        OR: [{ expiryDate: null }, { expiryDate: { gte: now } }],
      },
      orderBy: { id: "asc" },
      select: couponBaseSelect,
    });

    return {
      status: true,
      statusCode: 200,
      msg: "Coupons fetched successfully",
      data: coupons,
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      msg: error?.message || "Failed to fetch coupons",
      data: null,
    };
  }
};

export type CouponCartOptions = {
  /** Farmer / cart owner user id when PP/BSO/DSO is logged in (same as add-to-cart `farmer_id`). */
  cartOwnerUserId?: number | null;
};

export const applyCouponForCart = async (
  actorUserId: number,
  couponCode: string,
  options?: CouponCartOptions,
) => {
  try {
    if (!actorUserId) {
      return {
        status: false,
        statusCode: 401,
        msg: "Authorization required",
        data: null,
      };
    }

    const resolved = await resolveCartForActor(
      actorUserId,
      options?.cartOwnerUserId,
      { requireNonEmptyItems: true },
    );
    if (!resolved.ok) {
      return {
        status: false,
        statusCode: resolved.statusCode,
        msg: resolved.msg,
        data: null,
      };
    }
    const cart = resolved.cart;

    const cartOwnerId = cart.userId;
    if (cartOwnerId == null) {
      return {
        status: false,
        statusCode: 400,
        msg: "Invalid cart",
        data: null,
      };
    }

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

    if (coupon.expiryDate && coupon.expiryDate < new Date()) {
      return {
        status: false,
        statusCode: 400,
        msg: "Coupon expired",
        data: null,
      };
    }

    // One-time per cart owner (order.userId), same as order placement.
    const existingUse = await (prisma as any).couponUse.findFirst({
      where: {
        couponId: coupon.id,
        userId: cartOwnerId,
        NOT: { orderId: null },
      },
    });

    if (existingUse) {
      return {
        status: false,
        statusCode: 400,
        msg: "You have already used this coupon",
        data: null,
      };
    }

    // Match cart.service `recalculateCart` / `cart.totalAmount`: use prices stored on
    // cart lines (what customer actually pays). `locationPrice` can differ (e.g. list vs effective).
    let subtotal = 0;
    for (const item of cart.items) {
      const lineUnit = Number(item.sellerPrice ?? item.farmerPrice ?? 0);
      const locUnit = Number(
        item.locationPrice?.sellerPrice ?? item.locationPrice?.farmerPrice ?? 0,
      );
      const price = lineUnit > 0 ? lineUnit : locUnit;
      subtotal += price * item.quantity;
    }

    const minAmount = Number(coupon.minAmount ?? 0);
    if (subtotal < minAmount) {
      return {
        status: false,
        statusCode: 400,
        msg: `Min cart amount ₹${minAmount} required for this coupon`,
        data: null,
      };
    }

    let couponDiscount = 0;
    if (coupon.type === "PERCENTAGE") {
      couponDiscount = (subtotal * coupon.value) / 100;
      if (coupon.maxDiscount) {
        couponDiscount = Math.min(couponDiscount, coupon.maxDiscount);
      }
    } else {
      couponDiscount = coupon.value;
    }

    // Coupon discount cannot exceed current payable subtotal.
    if (couponDiscount > subtotal) {
      return {
        status: false,
        statusCode: 400,
        msg: "Coupon amount cannot be greater than order amount",
        data: null,
      };
    }

    const updatedCart = await prisma.cart.update({
      where: { id: cart.id },
      data: {
        // Coupon value should live only in `couponDiscount`.
        discount: 0,
        couponCode,
        couponDiscount,
      } as any,
      include: {
        items: true,
      },
    });

    // Track coupon use immediately (orderId null until order is placed)
    await (prisma as any).couponUse.create({
      data: {
        couponId: coupon.id,
        userId: cartOwnerId,
        orderId: null,
        discountAmount: couponDiscount,
      },
    });

    return {
      status: true,
      statusCode: 200,
      msg: "Coupon applied successfully",
      data: {
        cart: updatedCart,
        subtotal,
        couponCode,
        couponDiscount,
      },
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      msg: error?.message || "Failed to apply coupon",
      data: null,
    };
  }
};

export const removeCouponFromCart = async (
  actorUserId: number,
  options?: CouponCartOptions,
) => {
  try {
    if (!actorUserId) {
      return {
        status: false,
        statusCode: 401,
        msg: "Authorization required",
        data: null,
      };
    }

    const resolved = await resolveCartForActor(
      actorUserId,
      options?.cartOwnerUserId,
      { requireNonEmptyItems: false },
    );
    if (!resolved.ok) {
      return {
        status: false,
        statusCode: resolved.statusCode,
        msg: resolved.msg,
        data: null,
      };
    }
    const cart = resolved.cart;

    if (!(cart as any).couponCode) {
      return {
        status: false,
        statusCode: 400,
        msg: "No coupon applied on cart",
        data: null,
      };
    }

    const coupon = await prisma.coupon.findUnique({
      where: { code: (cart as any).couponCode },
    });

    const updatedCart = await prisma.cart.update({
      where: { id: cart.id },
      data: {
        discount: 0,
        couponCode: null,
        couponDiscount: 0,
      } as any,
    });

    // Remove pending couponUse entry (orderId null) for this user & coupon
    const cartOwnerId = cart.userId;
    if (coupon && cartOwnerId != null) {
      await (prisma as any).couponUse.deleteMany({
        where: {
          couponId: coupon.id,
          userId: cartOwnerId,
          orderId: null,
        },
      });
    }

    return {
      status: true,
      statusCode: 200,
      msg: "Coupon removed successfully",
      data: updatedCart,
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      msg: error?.message || "Failed to remove coupon",
      data: null,
    };
  }
};
