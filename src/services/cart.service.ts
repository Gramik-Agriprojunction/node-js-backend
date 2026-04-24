import { prisma } from "../prisma";
import { getImageUrl } from "../config/helper";
import { getWishlistedProductIdSet } from "./wishlist.service";
import { resolveAppVariantDisplayPrices } from "./products.service";

function packSizeLabelFromVariant(variant: {
  sku?: string | null;
  variantValues?: { attributeValue?: { name?: string | null } | null }[];
}): string {
  return (
    variant.variantValues
      ?.map((vv: any) => vv.attributeValue?.name)
      .filter(Boolean)
      .join(" ") ||
    String(variant.sku ?? "").trim() ||
    ""
  );
}

/**
 * Unit price column for cart (add-to-cart snapshot + GET /cart variant list).
 * - Cart owner role FARMER: always farmer LP first (no isUserFormer check).
 * - PP/BSO/DSO किसी non-farmer के लिए order: isUserFormer true → farmer, else seller.
 * - Baaki sab non-farmer: wahi isUserFormer rule.
 */
function cartOwnerPicksFarmerUnitPrice(
  roleName: string | null | undefined,
  isUserFormer: boolean | null | undefined,
): boolean {
  const r = String(roleName ?? "").trim().toUpperCase();
  if (r === "FARMER") return true;
  return isUserFormer === true;
}

function normalizePaymentMethodToken(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

/** COD orders should not drive `recentPaymentMethod` — UI keeps Google Pay as recent. */
function isCashOnDeliveryPaymentToken(normalized: string): boolean {
  if (!normalized) return false;
  const n = normalized.replace(/[\s-]+/g, "_");
  return (
    n === "cod" ||
    n === "cash_on_delivery" ||
    n === "cashondelivery"
  );
}

type AddToCartBody = {
  userId: number;
  variantId: number;
  quantity: number;
  createdBy?: number | null;
};

export const addToCart = async (body: AddToCartBody) => {
  const { userId, variantId, quantity, createdBy } = body;

  if (!userId) {
    return {
      status: false,
      statusCode: 401,
      msg: "Authorization required",
      data: null,
    };
  }

  if (variantId == null || variantId === (undefined as any) || !Number.isFinite(Number(variantId))) {
    return {
      status: false,
      statusCode: 400,
      msg: "variantId is required",
      data: null,
    };
  }

  if (!quantity || quantity <= 0) {
    return {
      status: false,
      statusCode: 400,
      msg: "Invalid quantity",
      data: null,
    };
  }

  const currentUser = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, isUserFormer: true, role: { select: { name: true } } },
  });

  if (!currentUser) {
    return {
      status: false,
      statusCode: 404,
      msg: "User not found",
      data: null,
    };
  }

  // Requirement: `cart_items.farmer_id` remove ho chuka hai.

  const userWithLocation = await prisma.user.findUnique({
    where: { id: userId },
    include: { location: true },
  });
  const finalStateName = (userWithLocation?.location?.state ?? "").trim();

  if (!finalStateName) {
    return {
      status: false,
      statusCode: 400,
      msg: "User location state is required",
      data: null,
    };
  }

  const state = await prisma.state.findUnique({
    where: {
      name: finalStateName,
    },
  });

  if (!state) {
    return {
      status: false,
      statusCode: 404,
      msg: "State not found",
      data: null,
    };
  }

  const locationPrice = await prisma.productVariantLocationPrice.findUnique({
    where: {
      variantId_stateId: {
        variantId,
        stateId: state.id,
      },
    },
    include: {
      variant: {
        include: {
          product: true,
        },
      },
    },
  });

  if (!locationPrice || locationPrice.status !== "ACTIVE") {
                    return {
      status: false,
      statusCode: 404,
      msg: "Variant not available in this state",
      data: null,
    };
  }

  const targetRoleName = (currentUser.role?.name ?? "")
    .toString()
    .trim()
    .toUpperCase();
  const isTargetFarmerRole = targetRoleName === "FARMER";
  const actorRoleName = createdBy
    ? (
        await prisma.user.findUnique({
          where: { id: Number(createdBy) },
          select: { role: { select: { name: true } } },
        })
      )?.role?.name
        ?.toString()
        .trim()
        .toUpperCase() ?? null
    : null;
  const isManagerActor =
    actorRoleName === "PP" || actorRoleName === "BSO" || actorRoleName === "DSO";
  const minimumBulkSellingCount = Math.max(
    1,
    Number((locationPrice.variant.product as any)?.minimumBulkSellingCount ?? 1),
  );
  const shouldEnforceBulkMin = isManagerActor && !isTargetFarmerRole;
  const useFarmerUnit = cartOwnerPicksFarmerUnitPrice(
    currentUser.role?.name,
    currentUser.isUserFormer,
  );
  const payableUnitPrice = useFarmerUnit
    ? Number(locationPrice.farmerPrice ?? locationPrice.sellerPrice ?? 0)
    : Number(locationPrice.sellerPrice ?? locationPrice.farmerPrice ?? 0);
  if (Number(payableUnitPrice) <= 0) {
    return {
      status: false,
      statusCode: 400,
      msg: "This product amount is invalid",
      data: null,
    };
  }

  // ✅ Find or create cart (needed before stock check so we know merge vs new line qty)
  let cart = await prisma.cart.findFirst({
    where: { userId },
  });

  if (!cart) {
    cart = await prisma.cart.create({
      data: { userId, createdBy: createdBy ?? null } as any,
    });
  } else if (createdBy != null && (cart as any).createdBy == null) {
    // If cart already exists but createdBy was not set (farmer created earlier),
    // PP can "claim" it by setting createdBy.
    await prisma.cart.update({
      where: { id: cart.id },
      data: { createdBy: createdBy ?? null } as any,
    });
  }

  const existingItem = await prisma.cartItem.findFirst({
    where: {
      cartId: cart.id,
      variantId,
      stateId: state.id,
    },
  });

  let targetQuantity: number;
  if (existingItem) {
    let newQty = existingItem.quantity + quantity;
    if (shouldEnforceBulkMin && newQty < minimumBulkSellingCount) {
      newQty = minimumBulkSellingCount;
    }
    targetQuantity = newQty;
  } else {
    targetQuantity = shouldEnforceBulkMin
      ? Math.max(quantity, minimumBulkSellingCount)
      : quantity;
  }

  if (!locationPrice.isAvailable || locationPrice.stock < targetQuantity) {
    return {
      status: false,
      statusCode: 400,
      msg: "Insufficient stock",
      data: null,
    };
  }

  if (existingItem) {
    await prisma.cartItem.update({
      where: { id: existingItem.id },
      data: {
        quantity: targetQuantity,
        // Persist selected effective price for consistent totals.
        sellerPrice: payableUnitPrice,
        farmerPrice: payableUnitPrice,
      },
    });
  } else {
    await prisma.cartItem.create({
      data: {
        cartId: cart.id,
        productId: locationPrice.variant.product.id,
        variantId,
        locationPriceId: locationPrice.id,
        stateId: state.id,
        quantity: targetQuantity,
        // Persist selected effective price for this cart owner role.
        farmerPrice: payableUnitPrice,
        sellerPrice: payableUnitPrice,
      },
    });
  }

  await recalculateCart(cart.id);

  return {
    status: true,
    statusCode: 200,
    msg: "Item added to cart successfully",
    data: null,
  };
};
const GST_PERCENT = 0;
const DELIVERY_CHARGE: number | null = null;

export type GetCartOptions = {
  /** Defaults to `cartOwnerUserId`. Use PP login id when loading a farmer's cart. */
  wishlistForUserId?: number;
  /** If set, skips wishlist query (e.g. PP merged cart — one query for all farmers). */
  wishlistProductIds?: Set<number>;
  /** Apply extra online payment discount in response summary. */
  isOnlinePayment?: boolean;
};

export const getCart = async (
  cartOwnerUserId: number,
  options?: GetCartOptions,
) => {
  if (!cartOwnerUserId) {
    return {
      status: false,
      statusCode: 401,
      msg: "Authorization required",
      data: null,
    };
  }

  const wishlistUserId =
    options?.wishlistForUserId ?? cartOwnerUserId;

  const [cart, addresses, user] = await Promise.all([
    prisma.cart.findFirst({
      where: { userId: cartOwnerUserId },
      include: {
        items: {
          include: {
            product: {
              include: {
                thumbnail: { select: { file: true } },
              },
            },
            variant: {
              include: {
                variantValues: {
                  include: { attributeValue: true },
                },
              },
            },
            locationPrice: {
              include: { state: true },
            },
          },
        },
      },
    }),
    prisma.address.findMany({
      where: { userId: cartOwnerUserId },
      orderBy: [{ isDefault: "desc" }, { id: "asc" }],
    }),
    prisma.user.findUnique({
      where: { id: cartOwnerUserId },
      select: {
        name: true,
        email: true,
        mobile: true,
        isUserFormer: true,
        role: { select: { name: true } },
      },
    }),
  ]);

  // Try to fetch active payment methods, but don't break cart if table is missing
  let paymentMethods: any[] = [];
  try {
    paymentMethods = await prisma.paymentMethod.findMany({
      where: { status: "ACTIVE" },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        name: true,
        code: true,
        description: true,
        status: true,
        createdAt: true,
        updatedAt: true,
        imageId: true,
        image: { select: { file: true } },
      },
    });
  } catch (e) {
    // if table doesn't exist yet, just return empty array
    paymentMethods = [];
  }

  const lastOrder = await prisma.order.findFirst({
    where: {
      OR: [{ userId: cartOwnerUserId }, { createdBy: cartOwnerUserId }],
    },
    orderBy: { createdAt: "desc" },
    select: { paymentMode: true },
  });
  const rawLastPayment = normalizePaymentMethodToken(lastOrder?.paymentMode);
  const lastOrderPayment =
    rawLastPayment && !isCashOnDeliveryPaymentToken(rawLastPayment)
      ? rawLastPayment
      : "";

  const paymentMethodIndexByToken = new Map<string, number>();
  paymentMethods.forEach((pm: any, idx: number) => {
    const codeToken = normalizePaymentMethodToken(pm?.code);
    const nameToken = normalizePaymentMethodToken(pm?.name);
    if (codeToken) paymentMethodIndexByToken.set(codeToken, idx);
    if (nameToken) paymentMethodIndexByToken.set(nameToken, idx);
  });

  const googlePayCandidateTokens = [
    "google_pay",
    "googlepay",
    "gpay",
    "google_pay_upi",
  ];

  const candidateTokens = lastOrderPayment
    ? [
        lastOrderPayment,
        lastOrderPayment.replace(/^online_payment$/, "online"),
        lastOrderPayment.replace(/^cash_on_delivery$/, "cod"),
        lastOrderPayment.replace(/^cod$/, "cash_on_delivery"),
      ]
    : googlePayCandidateTokens;

  let recentIndex = -1;
  for (const token of candidateTokens) {
    const idx = paymentMethodIndexByToken.get(token);
    if (idx != null) {
      recentIndex = idx;
      break;
    }
  }
  if (recentIndex < 0) {
    for (const token of googlePayCandidateTokens) {
      const idx = paymentMethodIndexByToken.get(token);
      if (idx != null) {
        recentIndex = idx;
        break;
      }
    }
  }

  paymentMethods = paymentMethods.map((pm: any, idx: number) => {
    const { image, ...rest } = pm;
    return {
      ...rest,
      icon: image?.file ? getImageUrl(image.file) : null,
      discount: pm.code?.toLowerCase() !== "cash_on_delivery" ? "RS 20 off!" : null,
      recentPaymentMethod: idx === recentIndex,
    };
  });

  let wishlistSet = options?.wishlistProductIds ?? new Set<number>();
  if (
    cart &&
    (cart.items?.length ?? 0) > 0 &&
    options?.wishlistProductIds === undefined
  ) {
    wishlistSet = await getWishlistedProductIdSet(wishlistUserId);
  }

  if (!cart) {
    return {
      status: true,
      statusCode: 200,
      msg: "Cart is empty",
      data: {
        products: [],
        addresses: formatAddresses(addresses),
        billSummary: {
          subtotal: 0,
          gst: 0,
          gstPercent: GST_PERCENT,
          deliveryCharge: DELIVERY_CHARGE,
          couponDiscount: 0,
          onlineDiscount: 0,
          total: 0,
        },
        coupon: null,
        isCouponApplied: false,
        paymentMethods,
      },
    };
  }

  const productIds = [
    ...new Set(
      cart.items
        .map((i) => Number(i.productId))
        .filter((id) => Number.isFinite(id) && id > 0),
    ),
  ];
  const stateIds = [
    ...new Set(
      cart.items
        .map((i) => Number(i.stateId))
        .filter((id) => Number.isFinite(id) && id > 0),
    ),
  ];
  const variantRows =
    productIds.length > 0
      ? await prisma.productVariant.findMany({
          where: {
            productId: { in: productIds },
            status: "ACTIVE",
          },
          orderBy: { id: "asc" },
          select: {
            id: true,
            productId: true,
            sku: true,
            variantValues: {
              select: {
                attributeValue: { select: { name: true } },
              },
            },
            locationPrices: {
              where: {
                ...(stateIds.length > 0 ? { stateId: { in: stateIds } } : {}),
                status: "ACTIVE",
                isAvailable: true,
              },
              orderBy: { id: "asc" },
              select: {
                stateId: true,
                sellerPrice: true,
                farmerPrice: true,
                discount: true,
              },
            },
          },
        })
      : [];

  const variantsByProductId = new Map<number, typeof variantRows>();
  for (const v of variantRows) {
    const pid = Number(v.productId);
    const list = variantsByProductId.get(pid) ?? [];
    list.push(v);
    variantsByProductId.set(pid, list);
  }

  const useFarmerUnitForCartOwner = cartOwnerPicksFarmerUnitPrice(
    user?.role?.name,
    user?.isUserFormer,
  );

  const products = cart.items.map((item) => {
    const unitPrice = Number(item.sellerPrice ?? item.farmerPrice ?? 0);
    const total = unitPrice * item.quantity;

    const packSize =
      item.variant.variantValues
        ?.map((vv: any) => vv.attributeValue?.name)
        .filter(Boolean)
        .join(" ") ||
      item.variant.sku ||
      "";

    const image = getImageUrl((item.product as any)?.thumbnail?.file);

    const stateId = Number(item.stateId);
    const allVariants = variantsByProductId.get(Number(item.productId)) ?? [];
    const variants = allVariants.map((v) => {
      const lp =
        v.locationPrices?.find((row) => Number(row.stateId) === stateId) ??
        v.locationPrices?.[0] ??
        null;
      const { sellerPrice: displayPrice } = resolveAppVariantDisplayPrices(
        lp,
        useFarmerUnitForCartOwner,
      );
      const label = packSizeLabelFromVariant(v as any);
      return {
        variantId: v.id,
        variant_name: label || null,
        price: displayPrice != null ? Number(displayPrice) : null,
        isSelected: v.id === item.variantId,
      };
    });

    return {
      id: item.id,
      productId: item.productId,
      variantId: item.variantId,
      productName: item.product.name,
      image,
      variant_name: packSize || null,
      quantity: item.quantity,
      price: unitPrice,
      total,
      farmerId: cart.userId,
      farmerName: user?.name ?? null,
      isWishlist: wishlistSet.has(item.productId),
      variants,
    };
  });

  const rawSubtotal = Number(cart.totalAmount);
  const subtotal = Math.round(rawSubtotal);
  const gst = Math.round((subtotal * GST_PERCENT) / 100);
  // Use discount / couponDiscount stored on cart (if any), rounded to integer
  const rawDiscount = Number(
    (cart as any).couponDiscount ?? (cart as any).discount ?? 0,
  );
  // couponDiscount represents coupon discount only.
  const couponDiscount = Math.round(rawDiscount);
  const deliveryChargeValue = Number(DELIVERY_CHARGE ?? 0);
  const payableBeforeOnline = Math.max(
    0,
    Math.round(subtotal + gst + deliveryChargeValue - couponDiscount),
  );
  const paymentMethodDiscount =
    options?.isOnlinePayment === true && payableBeforeOnline > 0
      ? Math.min(20, payableBeforeOnline)
      : 0;
  const total = Math.max(0, Math.round(payableBeforeOnline - paymentMethodDiscount));

  const defaultAddress =
    addresses.find((a) => a.isDefault) ?? addresses[0] ?? null;

  // Attach coupon info in response (if any)
  let couponInfo: any = null;
  const couponCode = (cart as any).couponCode as string | null;
  let isCouponApplied = false;

  if (couponCode) {
    const couponRecord = await prisma.coupon.findUnique({
      where: { code: couponCode },
    });

    if (couponRecord) {
      isCouponApplied = true;
      couponInfo = {
        code: couponCode,
        type: couponRecord.type,
        value: couponRecord.value,
        minAmount: couponRecord.minAmount,
        maxDiscount: couponRecord.maxDiscount,
        discountApplied: couponDiscount,
      };
    }
  }

  const razorpayOptions = {
    description: "Jad majboot kare. peela pan khatam kare",
    image:
      "https://agrijunction.s3.ap-south-1.amazonaws.com/uploads/undefined/1773403314673_logo.webp",
    currency: "INR",
    key: process.env.RAZORPAY_KEY_ID || null,
    amount: Math.max(0, Math.round(total * 100)), // total bill * 100 (paise)
    name: "Gramik",
    prefill: {
      email: user?.email ?? "",
      contact: user?.mobile ?? "",
      name: user?.name ?? "",
    },
    theme: { color: "#0D7A4C" },
  };

  return {
    status: true,
    statusCode: 200,
    msg: "Cart fetched successfully",
    data: {
      products,
      addresses: formatAddresses(addresses),
      selectedAddress: defaultAddress ? formatOneAddress(defaultAddress) : null,
      billSummary: {
        subtotal,
        gst,
        gstPercent: GST_PERCENT,
        deliveryCharge: DELIVERY_CHARGE,
        couponDiscount,
        onlineDiscount: paymentMethodDiscount,
        total,
      },
      isCouponApplied: isCouponApplied,
      coupon: couponInfo,
      paymentMethods,
      razorpay_data: razorpayOptions,
    },
  };
};

export function formatOneAddress(addr: {
  id: number;
  fullName: string;
  mobile: string;
  address: string;
  landMark: string | null;
  city: string;
  stateName: string;
  district: string | null;
  block: string | null;
  village: string | null;
  pinCode: string;
  isDefault: boolean;
}) {
  const fullAddressLine = [
    addr.address,
    addr.city,
    addr.stateName,
    addr.pinCode,
  ]
    .filter(Boolean)
    .join(", ");
  return {
    id: addr.id,
    fullName: addr.fullName,
    mobile: addr.mobile,
    address: addr.address,
    fullAddressLine,
    landMark: addr.landMark,
    city: addr.city,
    stateName: addr.stateName,
    district: addr.district,
    block: addr.block,
    village: addr.village,
    pinCode: addr.pinCode,
    isDefault: addr.isDefault,
  };
}

export function formatAddresses(
  addresses: Array<{
    id: number;
    fullName: string;
    mobile: string;
    address: string;
    landMark: string | null;
    city: string;
    stateName: string;
    district: string | null;
    block: string | null;
    village: string | null;
    pinCode: string;
    isDefault: boolean;
  }>,
) {
  return addresses.map(formatOneAddress);
}

export const updateCartItem = async (
  itemId: number,
  action: "plus" | "minus",
  userId: number,
) => {
  const item = await prisma.cartItem.findUnique({
    where: { id: itemId },
    include: {
      locationPrice: {
        include: {
          variant: { include: { product: true } },
        },
      },
      cart: {
        include: {
          user: { include: { role: { select: { name: true } } } },
        },
      },
    },
  });

  if (!item) {
    return {
      status: false,
      statusCode: 404,
      msg: "Cart item not found",
      data: null,
    };
  }

  const cartCreatedBy = (item.cart as any).createdBy as number | null | undefined;
  const isFarmerOwner = item.cart.userId === userId;
  const isPpCartCreator =
    cartCreatedBy != null && Number(cartCreatedBy) === Number(userId);
  if (!isFarmerOwner && !isPpCartCreator) {
    return {
      status: false,
      statusCode: 403,
      msg: "You can only update your own cart",
      data: null,
    };
  }

  const targetRoleName = (item.cart.user?.role?.name ?? "")
    .toString()
    .trim()
    .toUpperCase();
  const isTargetFarmerRole = targetRoleName === "FARMER";
  const actorId =
    cartCreatedBy != null ? Number(cartCreatedBy) : null;
  const actorRoleName = actorId
    ? (
        await prisma.user.findUnique({
          where: { id: actorId },
          select: { role: { select: { name: true } } },
        })
      )?.role?.name
        ?.toString()
        .trim()
        .toUpperCase() ?? null
    : null;
  const isManagerActor =
    actorRoleName === "PP" ||
    actorRoleName === "BSO" ||
    actorRoleName === "DSO";
  const minimumBulkSellingCount = Math.max(
    1,
    Number(
      (item.locationPrice.variant.product as any)?.minimumBulkSellingCount ?? 1,
    ),
  );
  const shouldEnforceBulkMin = isManagerActor && !isTargetFarmerRole;

  let newQuantity = item.quantity;
  if (action === "plus") {
    newQuantity += 1;
    // Check stock
    if (item.locationPrice.stock < newQuantity) {
      return {
        status: false,
        statusCode: 400,
        msg: "Insufficient stock",
        data: null,
      };
    }
  } else if (action === "minus") {
    newQuantity -= 1;
  }

  const removeBecauseBelowBulkMin =
    shouldEnforceBulkMin &&
    newQuantity > 0 &&
    newQuantity < minimumBulkSellingCount;

  const itemRemoved = newQuantity < 1 || removeBecauseBelowBulkMin;

  if (itemRemoved) {
    await prisma.cartItem.delete({
      where: { id: itemId },
    });
  } else {
    await prisma.cartItem.update({
      where: { id: itemId },
      data: { quantity: newQuantity },
    });
  }

  const { couponAutoRemoved } = await recalculateCart(item.cartId);

  const cart = await prisma.cart.findFirst({
    where: { id: item.cartId },
    select: {
      id: true,
      totalItems: true,
      totalAmount: true,
    },
  });

  const baseMsg = `Cart item ${itemRemoved ? "removed" : "updated"} successfully`;
  const msg = couponAutoRemoved
    ? `${baseMsg} Coupon was removed because the cart no longer meets the offer rules.`
    : baseMsg;

  return {
    status: true,
    statusCode: 200,
    msg,
    data: cart
      ? {
          cartId: cart.id,
          totalItems: cart.totalItems,
          totalAmount: Number(cart.totalAmount),
        }
      : null,
  };
};

export const removeCartItem = async (itemId: number) => {
  const item = await prisma.cartItem.findUnique({
    where: { id: itemId },
  });

  if (!item) {
    return {
      status: false,
      statusCode: 404,
      msg: "Cart item not found",
      data: null,
    };
  }

  await prisma.cartItem.delete({
    where: { id: itemId },
  });

  const { couponAutoRemoved } = await recalculateCart(item.cartId);

  return {
    status: true,
    statusCode: 200,
    msg: couponAutoRemoved
      ? "Item removed from cart. Coupon was removed because the cart no longer meets the offer rules."
      : "Item removed from cart",
    data: null,
  };
};

/** Recomputes totals and drops applied coupon if subtotal is below coupon min or discount would exceed subtotal. */
const recalculateCart = async (
  cartId: number,
): Promise<{ couponAutoRemoved: boolean }> => {
  const items = await prisma.cartItem.findMany({
    where: { cartId },
  });

  if (items.length === 0) {
    await prisma.cart.delete({
      where: { id: cartId },
    });
    return { couponAutoRemoved: false };
  }

  const totalItems = items.reduce((sum, item) => sum + item.quantity, 0);

  const subtotal = items.reduce((sum, item) => {
    const price = item.sellerPrice ?? item.farmerPrice ?? 0;
    return sum + price * item.quantity;
  }, 0);

  const existingCart = await prisma.cart.findUnique({
    where: { id: cartId },
    select: {
      couponCode: true,
      couponDiscount: true,
      discount: true,
      userId: true,
    } as any,
  });

  const cartOwnerId =
    existingCart?.userId != null ? Number(existingCart.userId) : null;
  let couponCodeOut =
    ((existingCart as any)?.couponCode as string | null) ?? null;
  let couponDiscountOut = Number((existingCart as any)?.couponDiscount ?? 0);
  let discountOut = Number((existingCart as any)?.discount ?? 0);

  let couponAutoRemoved = false;

  if (couponCodeOut) {
    const coupon = await prisma.coupon.findUnique({
      where: { code: couponCodeOut },
    });
    const expired =
      coupon?.expiryDate != null && coupon.expiryDate < new Date();

    if (!coupon || coupon.status !== "ACTIVE" || expired) {
      if (coupon && cartOwnerId != null) {
        await (prisma as any).couponUse.deleteMany({
          where: {
            couponId: coupon.id,
            userId: cartOwnerId,
            orderId: null,
          },
        });
      }
      couponCodeOut = null;
      couponDiscountOut = 0;
      discountOut = 0;
    } else {
      const minAmount = Number(coupon.minAmount ?? 0);
      let computed = 0;
      if (coupon.type === "PERCENTAGE") {
        computed = (subtotal * coupon.value) / 100;
        if (coupon.maxDiscount != null) {
          computed = Math.min(computed, Number(coupon.maxDiscount));
        }
      } else {
        computed = Number(coupon.value);
      }

      if (subtotal < minAmount || computed > subtotal) {
        if (cartOwnerId != null) {
          await (prisma as any).couponUse.deleteMany({
            where: {
              couponId: coupon.id,
              userId: cartOwnerId,
              orderId: null,
            },
          });
        }
        couponCodeOut = null;
        couponDiscountOut = 0;
        discountOut = 0;
        couponAutoRemoved = true;
      } else {
        couponDiscountOut = computed;
        discountOut = 0;
      }
    }
  }

  await prisma.cart.update({
    where: { id: cartId },
    data: {
      totalItems,
      totalAmount: subtotal,
      couponCode: couponCodeOut,
      couponDiscount: couponDiscountOut,
      discount: discountOut,
    } as any,
  });

  return { couponAutoRemoved };
};
