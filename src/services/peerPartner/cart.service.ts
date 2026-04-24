import { prisma } from "../../prisma";
import {
  addToCart as addToCartBase,
  getCart as getCartBase,
  updateCartItem as updateCartItemBase,
  removeCartItem as removeCartItemBase,
  formatOneAddress,
  formatAddresses,
} from "../cart.service";
import { getWishlistedProductIdSet } from "../wishlist.service";

/** Options for PP/BSO/DSO cart checkout UI (`GET /cart?address_radio=...`). */
export const PEER_RADIO_ADDRESS_KEYS = [{"my_address":"MY ADDRESS"}, {"farmer_address":"FARMER ADDRESS"}] as const;

/** Only the address with `isDefault: true` (no fallback to another row). */
async function getUserStrictDefaultFormattedAddress(
  uid: number,
): Promise<ReturnType<typeof formatOneAddress> | null> {
  const row = await prisma.address.findFirst({
    where: { userId: uid, isDefault: true },
    orderBy: { id: "asc" },
  });
  return row ? formatOneAddress(row) : null;
}

function normalizePeerAddressRadio(
  raw: string | undefined,
): "my_address" | "farmer_address" {
  const s = String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/-/g, "_");
  if (s === "farmer_address") return "farmer_address";
  if (s === "my_address") return "my_address";
  // No / unknown param → login user's default `selectedAddress`
  return "my_address";
}

async function resolvePeerSelectedAddress(
  loginUserId: number,
  cartTargetUserId: number | null,
  mode: "my_address" | "farmer_address",
): Promise<ReturnType<typeof formatOneAddress> | null> {
  if (mode === "my_address") {
    return getUserStrictDefaultFormattedAddress(loginUserId);
  }
  if (cartTargetUserId != null && cartTargetUserId > 0) {
    return getUserStrictDefaultFormattedAddress(cartTargetUserId);
  }
  return null;
}

/** PP/BSO/DSO — carts keyed by `createdBy` + farmer `userId`. */
export const isPPUser = async (userId: number) => {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      source: true,
      role: { select: { name: true } },
    },
  });

  if (!user) return false;
  const roleName = (user.role?.name ?? "").toString().trim().toUpperCase();
  const allowedRoles = ["PP", "BSO", "DSO"];
  return allowedRoles.includes(roleName) || user.source === "PP";
};

export const addToCartPeerPartnerService = async (args: {
  userId: number;
  variantId: number;
  farmers: { farmerId: number; quantity: number }[];
}) => {
  try {
    const allowed = await isPPUser(args.userId);
    if (!allowed) {
      return {
        status: false,
        statusCode: 403,
        msg: "Only PP user can access this API",
        data: null,
      };
    }

    // One request -> one target user only.
    if (!Array.isArray(args.farmers) || args.farmers.length !== 1) {
      return {
        status: false,
        statusCode: 400,
        msg: "Only one farmer_id is allowed per request",
        data: null,
      };
    }

    const targetFarmerId = Number(args.farmers[0]?.farmerId);
    if (!Number.isFinite(targetFarmerId) || targetFarmerId <= 0) {
      return {
        status: false,
        statusCode: 400,
        msg: "Invalid farmer_id",
        data: null,
      };
    }

    // One active cart-owner per PP/BSO/DSO at a time.
    const existingCreatorCartForAnotherUser = await prisma.cart.findFirst({
      where: {
        createdBy: args.userId,
        userId: { not: targetFarmerId },
      } as any,
      select: { id: true, userId: true },
    });

    if (existingCreatorCartForAnotherUser) {
      return {
        status: false,
        statusCode: 400,
        msg: "You can add to cart for only one user at a time",
        data: {
          activeUserId: Number((existingCreatorCartForAnotherUser as any).userId),
        },
      };
    }

    const errors: string[] = [];

    for (const entry of args.farmers) {
      if (!entry.farmerId || !entry.quantity || entry.quantity <= 0) {
        errors.push(`Invalid farmer_id or quantity for farmer_id: ${entry.farmerId}`);
        continue;
      }

      const farmer = await prisma.user.findUnique({
        where: { id: entry.farmerId },
        select: { id: true },
      });

      if (!farmer) {
        errors.push(`farmer_id ${entry.farmerId}: Farmer not found`);
        continue;
      }

      const result = await addToCartBase({
        // PP cart is stored against the target farmer
        // so order.userId becomes farmer id.
        userId: entry.farmerId,
        variantId: args.variantId,
        quantity: entry.quantity,
        createdBy: args.userId,
      });

      if (!result.status) {
        errors.push(String(result.msg ?? "Unable to add item to cart"));
      }
    }

    if (errors.length === args.farmers.length) {
      return {
        status: false,
        statusCode: 400,
        msg: errors[0] || "Failed to add items to cart",
        data: { errors },
      };
    }

    return {
      status: true,
      statusCode: 200,
      msg: errors.length > 0
        ? "Items partially added to cart"
        : "Items added to cart successfully",
      data: errors.length > 0 ? { errors } : null,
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

export const getCartPeerPartnerService = async (
  userId: number,
  isOnlinePayment?: boolean,
  addressRadioRaw?: string,
) => {
  try {
    const allowed = await isPPUser(userId);
    if (!allowed) {
      return {
        status: false,
        statusCode: 403,
        msg: "Only PP user can access this API",
        data: null,
      };
    }

    // PP ko carts createdBy = login user ke hisaab se dikhane hain.
    // cart.userId = target farmer, cart.createdBy = PP.
    const ppCarts = await prisma.cart.findMany({
      where: { createdBy: userId } as any,
      select: { userId: true },
      distinct: ["userId"],
    });

    const addressMode = normalizePeerAddressRadio(addressRadioRaw);

    const loginUserAddressRows = await prisma.address.findMany({
      where: { userId },
      orderBy: [{ isDefault: "desc" }, { id: "asc" }],
    });
    const addressesForLoginUser = formatAddresses(loginUserAddressRows);

    if (!ppCarts.length) {
      const selectedAddress = await resolvePeerSelectedAddress(
        userId,
        null,
        addressMode,
      );
      return {
        status: true,
        statusCode: 200,
        msg: "Cart is empty",
        data: {
          products: [],
          addresses: addressesForLoginUser,
          radioAddress: [...PEER_RADIO_ADDRESS_KEYS],
          selectedAddress,
          billSummary: {
            subtotal: 0,
            gst: 0,
            gstPercent: 0,
            deliveryCharge: null,
            couponDiscount: 0,
            onlineDiscount: 0,
            total: 0,
          },
          paymentMethods: [],
        },
      };
    }

    const wishlistProductIds = await getWishlistedProductIdSet(userId);

    // For now, if multiple farmer carts exist, merge products and totals.
    const cartResponses = await Promise.all(
      ppCarts.map((c) =>
        getCartBase(c.userId as number, {
          wishlistForUserId: userId,
          wishlistProductIds,
          isOnlinePayment,
        }),
      ),
    );

    const first = cartResponses[0];
    const products = cartResponses.flatMap((r: any) => r?.data?.products ?? []);

    const sum = cartResponses.reduce(
      (acc: any, r: any) => {
        const b = r?.data?.billSummary ?? {};
        acc.subtotal += Number(b.subtotal ?? 0);
        acc.gst += Number(b.gst ?? 0);
        acc.couponDiscount += Number(b.couponDiscount ?? 0);
        acc.onlineDiscount += Number(b.onlineDiscount ?? 0);
        acc.total += Number(b.total ?? 0);
        return acc;
      },
      { subtotal: 0, gst: 0, couponDiscount: 0, onlineDiscount: 0, total: 0 },
    );

    const cartTargetUserId = Number(ppCarts[0]?.userId ?? 0) || null;
    const selectedAddress = await resolvePeerSelectedAddress(
      userId,
      cartTargetUserId,
      addressMode,
    );

    return {
      status: true,
      statusCode: 200,
      msg: "Cart fetched successfully",
      data: {
        ...(first?.data ?? {}),
        products,
        addresses: addressesForLoginUser,
        radioAddress: [...PEER_RADIO_ADDRESS_KEYS],
        selectedAddress,
        billSummary: {
          ...(first?.data?.billSummary ?? {}),
          subtotal: sum.subtotal,
          gst: sum.gst,
          couponDiscount: sum.couponDiscount,
          onlineDiscount: sum.onlineDiscount,
          total: sum.total,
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

export const updateCartItemPeerPartnerService = async (
  itemId: number,
  action: "plus" | "minus",
  userId: number,
) => {
  try {
    const allowed = await isPPUser(userId);
    if (!allowed) {
      return {
        status: false,
        statusCode: 403,
        msg: "Only PP user can access this API",
        data: null,
      };
    }

    return await updateCartItemBase(itemId, action, userId);
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      msg: error?.message || "Internal server error",
      data: null,
    };
  }
};

export const removeCartItemPeerPartnerService = async (
  itemId: number,
  userId: number,
) => {
  try {
    const allowed = await isPPUser(userId);
    if (!allowed) {
      return {
        status: false,
        statusCode: 403,
        msg: "Only PP user can access this API",
        data: null,
      };
    }

    return await removeCartItemBase(itemId);
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      msg: error?.message || "Internal server error",
      data: null,
    };
  }
};

