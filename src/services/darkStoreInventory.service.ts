import { prisma } from "../prisma";
import { getImageUrl } from "../config/helper";

type DarkStoreInventoryPayload = {
  sellerId: number;
  categoryId?: number | null;
  search?: string;
};

export const getDarkStoreInventoryService = async ({
  sellerId,
  categoryId,
  search,
}: DarkStoreInventoryPayload) => {
  const userDetails = await prisma.userDetails.findUnique({
    where: { userId: sellerId },
    select: { warehouseId: true },
  });

  const businessLocationId = userDetails?.warehouseId ?? null;
  if (!businessLocationId) {
    return {
      status: false,
      statusCode: 400,
      msg: "Data not found",
      data: null,
    };
  }

  const products = await prisma.product.findMany({
    where: {
      brand: { name: { equals: "Gramik", mode: "insensitive" } },
      category: { status: "ACTIVE" },
      ...(categoryId ? { categoryId } : {}),
      ...(search
        ? {
            name: { contains: search, mode: "insensitive" },
          }
        : {}),
    },
    select: {
      id: true,
      name: true,
      price: true,
      thumbnail: { select: { file: true } },
      category: {
        select: {
          id: true,
          name: true,
          bannerImage: { select: { file: true } },
        },
      },
      variants: {
        select: {
          id: true,
          sku: true,
          variantValues: {
            select: {
              attributeValue: { select: { name: true } },
            },
          },
          locationPrices: {
            where: {
              isAvailable: true,
              status: "ACTIVE",
              farmerPrice: { not: null },
            },
            select: { farmerPrice: true },
          },
        },
      },
    },
    orderBy: { id: "desc" },
  });

  const variantIds = products.flatMap((p) =>
    (p.variants ?? []).map((v: any) => Number(v?.id)),
  );

  const inventories = variantIds.length
    ? await prisma.variantInventory.findMany({
        where: {
          variantId: { in: variantIds },
          businessLocationId,
        },
        select: { variantId: true, quantity: true },
      })
    : [];

  const quantityByVariantId = new Map<number, number>(
    inventories.map((inv) => [inv.variantId, Number(inv.quantity ?? 0)]),
  );

  const groupedMap = new Map<
    number,
    {
      id: number;
      name: string;
      brand: string;
      new_icon: string | null;
      total_units: number;
      products: Array<{
        product_id: number;
        variant_id: number | null;
        name: string;
        thumbnail: string | null;
        variant: string | null;
        price: number;
        quantity: number;
        low_stock: "out" | "low" | "in";
        unit: string;
        total_value: number;
      }>;
    }
  >();

  for (const product of products) {
    const variants = product.variants ?? [];
    if (variants.length === 0) continue;

    /** Har variant = alag row (2 variants → 2 items); product-level fields same. */
    for (const v of variants) {
      const variantLabel =
        v.variantValues
          ?.map((item) => item.attributeValue?.name)
          .filter(Boolean)
          .join(" x ") ||
        v.sku ||
        null;

      // Stock per variant: `VariantInventory` for this dark store business location.
      const quantity = Number(quantityByVariantId.get(Number(v.id)) ?? 0);
      const firstFarmerPrice = v.locationPrices?.find(
        (item) => item.farmerPrice != null,
      )?.farmerPrice;
      if (firstFarmerPrice == null) continue;
      const price = Number(firstFarmerPrice);
      const lowStock: "out" | "low" | "in" =
        quantity === 0 ? "out" : quantity < 10 ? "low" : "in";

      const categoryIdKey = product.category.id;
      if (!groupedMap.has(categoryIdKey)) {
        groupedMap.set(categoryIdKey, {
          id: product.category.id,
          name: product.category.name,
          brand: "Gramik",
          new_icon: getImageUrl(product.category.bannerImage?.file ?? null, true),
          total_units: 0,
          products: [],
        });
      }
      const grouped = groupedMap.get(categoryIdKey)!;

      grouped.total_units += quantity;
      grouped.products.push({
        product_id: product.id,
        variant_id: v.id,
        name: product.name,
        thumbnail: getImageUrl(product.thumbnail?.file ?? null, true),
        variant: variantLabel,
        price,
        quantity,
        low_stock: lowStock,
        unit: "Pcs",
        total_value: price * quantity,
      });
    }
  }

  const category = Array.from(groupedMap.values());

  const allProducts = category.flatMap((item) => item.products);
  const totalSkus = allProducts.length;
  const totalQuantity = allProducts.reduce(
    (sum, item) => sum + Number(item.quantity ?? 0),
    0,
  );
  const totalValue = allProducts.reduce(
    (sum, item) => sum + Number(item.total_value ?? 0),
    0,
  );
  const lowStockProducts = allProducts.filter(
    (item) => Number(item.quantity ?? 0) < 10,
  ).length;

  const [user, unreadNotifications] = await Promise.all([
    prisma.user.findUnique({
      where: { id: sellerId },
      select: {
        name: true,
        userDetails: { select: { photo: true } },
      },
    }),
    prisma.notification.count({
      where: { userId: sellerId, isRead: false },
    }),
  ]);

  return {
    status: true,
    statusCode: 200,
    msg: "List Retrieved",
    data: {
      category,
      summary: {
        total_skus: totalSkus,
        total_quantity: totalQuantity,
        total_value: totalValue,
        low_stock: lowStockProducts,
        notification_count: unreadNotifications,
        user_name: user?.name ?? null,
        profile_image: getImageUrl(user?.userDetails?.photo ?? null, true),
      },
    },
  };
};

