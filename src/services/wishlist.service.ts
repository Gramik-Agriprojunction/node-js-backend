import { getImageUrl } from "../config/helper";
import { prisma } from "../prisma";

type ToggleWishlistBody = {
  userId: number;
  productId: number;
};

export const toggleWishlist = async (body: ToggleWishlistBody) => {
  const { userId, productId } = body;

  if (!userId || !productId) {
    return {
      status: false,
      statusCode: 400,
      msg: "User and product are required",
      data: null,
    };
  }

  const existing = await prisma.wishlist.findUnique({
    where: {
      userId_productId: {
        userId,
        productId,
      },
    },
  });

  if (existing) {
    await prisma.wishlist.delete({ where: { id: existing.id } });
    return {
      status: true,
      statusCode: 200,
      msg: "Removed from wishlist",
      data: { isWishlisted: false },
    };
  }

  await prisma.wishlist.create({
    data: {
      userId,
      productId,
    },
  });

  return {
    status: true,
    statusCode: 200,
    msg: "Added to wishlist",
    data: { isWishlisted: true },
  };
};

const buildVariantDisplayName = (variant: {
  sku: string;
  variantValues: { attributeValue: { name: string } | null }[];
}) => {
  const fromValues = variant.variantValues
    ?.map((vv) => vv.attributeValue?.name)
    .filter(Boolean)
    .join(" x ");
  if (fromValues) return fromValues;
  return variant.sku || null;
};

export const getWishlist = async (userId: number) => {
  if (!userId) {
    return {
      status: false,
      statusCode: 401,
      msg: "Authorization required",
      data: null,
    };
  }

  const userWithLocation = await prisma.user.findUnique({
    where: { id: userId },
    select: { name: true, location: true },
  });
  const stateName = (userWithLocation?.location?.state ?? "").trim();
  let stateId: number | null = null;
  if (stateName) {
    const state = await prisma.state.findUnique({
      where: { name: stateName },
      select: { id: true },
    });
    stateId = state?.id ?? null;
  }

  const items = await prisma.wishlist.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    include: {
      product: {
        select: {
          id: true,
          name: true,
          benefits: true,
          thumbnail: { select: { file: true } },
          variants: {
            where: { status: "ACTIVE" },
            orderBy: { id: "asc" },
            select: {
              id: true,
              sku: true,
              variantValues: {
                select: {
                  attributeValue: { select: { name: true } },
                },
              },
              locationPrices: {
                where:
                  stateId != null
                    ? { stateId, status: "ACTIVE" }
                    : { status: "ACTIVE" },
                take: 1,
                select: { sellerPrice: true, farmerPrice: true },
              },
            },
          },
        },
      },
    },
  });

  const cart = await prisma.cart.findFirst({
    where: { userId },
    select: {
      items: {
        select: {
          id: true,
          productId: true,
          variantId: true,
          quantity: true,
          sellerPrice: true,
          farmerPrice: true,
          product: {
            select: {
              name: true,
              thumbnail: { select: { file: true } },
            },
          },
          variant: {
            select: {
              sku: true,
              variantValues: {
                select: {
                  attributeValue: { select: { name: true } },
                },
              },
            },
          },
        },
      },
    },
  });

  const cartProductIds = new Set<number>((cart?.items ?? []).map((i) => i.productId));
  const cartQtyByProductId = new Map<number, number>();
  type WishlistCartItem = NonNullable<typeof cart>["items"][number];
  const cartItemByProductId = new Map<number, WishlistCartItem>();
  for (const item of cart?.items ?? []) {
    const pid = Number(item.productId);
    const qty = Number(item.quantity ?? 0);
    cartQtyByProductId.set(pid, (cartQtyByProductId.get(pid) ?? 0) + qty);
    if (!cartItemByProductId.has(pid)) {
      cartItemByProductId.set(pid, item);
    }
  }

  const data = items.map((row) => {
    const variants = (row.product.variants ?? []).map((variant) => {
      const loc = variant.locationPrices?.[0];
      return {
        variantId: variant.id,
        packSize: buildVariantDisplayName(variant),
        sellerPrice: loc?.sellerPrice ?? null,
        originalPrice: loc?.farmerPrice ?? loc?.sellerPrice ?? null,
      };
    });
    const first = variants[0] ?? null;
    const cartItem = cartItemByProductId.get(Number(row.product.id)) ?? null;
    const cartPackSize =
      cartItem?.variant?.variantValues
        ?.map((vv: any) => vv?.attributeValue?.name)
        .filter(Boolean)
        .join(" ") ||
      cartItem?.variant?.sku ||
      null;
    const cartUnitPrice = Number(
      cartItem?.sellerPrice ?? cartItem?.farmerPrice ?? 0,
    );
    const inCart = cartItem
      ? {
          id: cartItem.id,
          productId: cartItem.productId,
          variantId: cartItem.variantId,
          productName: cartItem.product?.name ?? row.product.name,
          image: cartItem.product?.thumbnail?.file
            ? getImageUrl(cartItem.product.thumbnail.file)
            : (row.product.thumbnail?.file
                ? getImageUrl(row.product.thumbnail.file)
                : null),
          variant_name: cartPackSize,
          quantity: Number(cartItem.quantity ?? 0),
          price: cartUnitPrice,
          total: cartUnitPrice * Number(cartItem.quantity ?? 0),
          farmerId: Number(userId ?? 0),
          farmerName: userWithLocation?.name ?? null,
          isWishlist: true,
        }
      : null;

    return {
      id: row.product.id,
      name: row.product.name,
      benefits: String(row.product?.benefits ?? "")
        .split(/[\n,]/)
        .map((b: string) => b.trim())
        .filter(Boolean)
        .slice(0, 2),
      price: first?.sellerPrice ?? first?.originalPrice ?? null,
      image:
        row.product.thumbnail?.file
          ? getImageUrl(row.product.thumbnail.file)
          : "https://gramik.in/assets/products/placeholder.png",
      variants,
      isCartAdded: cartProductIds.has(row.product.id),
      cartAddedQty: cartQtyByProductId.get(row.product.id) ?? 0,
      inCart,
      isWishlist: true,
    };
  });

  return {
    status: true,
    statusCode: 200,
    msg: "Wishlist fetched successfully",
    data,
  };
};

/** Product ids the user has wishlisted (for `isWishlist` on listings). */
export const getWishlistedProductIdSet = async (
  userId: number | undefined | null,
): Promise<Set<number>> => {
  if (!userId) return new Set();
  const rows = await prisma.wishlist.findMany({
    where: { userId },
    select: { productId: true },
  });
  return new Set(rows.map((r) => r.productId));
};

