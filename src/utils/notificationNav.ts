type NavResult = {
  nav: string | null;
  navId: string | null;
};

type NotificationNavInput = {
  type?: string | null;
  data?: any;
  meta?: any;
};

const toStringOrNull = (v: unknown): string | null => {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s.length ? s : null;
};

const pickFirstString = (...values: unknown[]): string | null => {
  for (const v of values) {
    const s = toStringOrNull(v);
    if (s) return s;
  }
  return null;
};

/**
 * Resolves nav + navId for frontend notification deep-linking.
 *
 * Rules:
 * - Primary: notification `type` (ORDER_*, PRODUCT, POP, etc.)
 * - Fallback for feed notifications: when type is `GENERAL`, use `meta.action`
 */
export const resolveNotificationNav = (input: NotificationNavInput): NavResult => {
  const typeRaw = (input.type ?? "").toString().trim().toUpperCase();
  const actionRaw = (input.meta?.action ?? "").toString().trim().toUpperCase();
  const resolvedType = typeRaw === "GENERAL" && actionRaw ? actionRaw : typeRaw;

  const data = input.data ?? {};
  const meta = input.meta ?? {};

  const navIdFromCommonFields = () =>
    pickFirstString(
      data?.navId,
      data?.entityId,
      data?.orderId,
      data?.order_id,
      data?.orderCode,
      data?.order_code,
      data?.productId,
      data?.product_id,
      data?.cropId,
      data?.crop_id,
      data?.postId,
      data?.post_id,
      data?.userId,
      data?.user_id,
      data?.code, // promo code fallback
      data?.couponCode,
      meta?.navId,
      meta?.entityId,
      meta?.orderId,
      meta?.order_id,
      meta?.productId,
      meta?.product_id,
      meta?.cropId,
      meta?.crop_id,
      meta?.postId,
      meta?.post_id,
      meta?.userId,
      meta?.user_id,
      meta?.code,
      meta?.couponCode,
      meta?.screenNavId,
      meta?.entityCode,
    );

  // Nav mapping as per provided JSON example.
  switch (resolvedType) {
    case "ORDER_PLACED":
    case "ORDER_PICKED":
    case "ORDER_CONFIRMED":
    case "OUT_FOR_DELIVERY":
    case "ORDER_DELIVERED":
    case "ORDER_CANCELLED":
    case "PAYMENT_FAILED":
      return {
        nav: "OrderDetail",
        navId: pickFirstString(
          data?.navId,
          data?.orderId,
          data?.order_code,
          data?.orderCode,
          meta?.entityId,
        ),
      };

    case "WEATHER_ALERT":
      return { nav: "Weather", navId: null };

    case "PRODUCT":
      return { nav: "ProductDetail", navId: pickFirstString(data?.productId, meta?.entityId) };

    case "POP":
      return { nav: "FasalDetail", navId: pickFirstString(data?.cropId, meta?.entityId) };

    case "CART_REMINDER":
      return { nav: "Cart", navId: null };

    case "WISHLIST_REMINDER":
      return { nav: "Wishlist", navId: null };

    case "PROMO_CODE":
      return {
        nav: "AllProducts",
        navId: pickFirstString(data?.couponCode, data?.code, meta?.entityId),
      };

    case "FOLLOW":
      return {
        nav: "FarmerProfile",
        navId: pickFirstString(data?.userId, data?.user_id, meta?.entityId),
      };

    case "LIKE":
    case "NEW_POST":
    case "COMMENT":
      return {
        nav: "Community",
        navId: pickFirstString(data?.postId, data?.post_id, meta?.entityId),
      };

    case "DPP_APPROVED":
    case "DPP_DISAPPROVED":
      return { nav: "DPP", navId: pickFirstString(data?.dppId, meta?.entityId) };

    case "ACHIEVED_TARGET":
      return { nav: "SalesOverview", navId: null };

    // General fallback:
    // If we can't map nav, keep nulls so app can ignore.
    default:
      return {
        nav: pickFirstString(meta?.screen, data?.screen) ?? "Dashboard",
        navId: navIdFromCommonFields(),
      };
  }
};

