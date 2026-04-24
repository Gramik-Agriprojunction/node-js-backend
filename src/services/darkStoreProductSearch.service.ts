import { prisma } from "../prisma";
import { getImageUrl } from "../config/helper";

const normalizeRole = (raw: string) =>
  String(raw ?? "")
    .trim()
    .toUpperCase()
    .replace(/[\s_-]+/g, "");

export type DarkStoreProductSearchQuery = {
  userId: number;
  search?: string;
  categoryId?: number | null;
  limit?: number;
};

export const getDarkStoreProductSearchService = async ({
  userId,
  search,
  categoryId,
  limit: limitRaw,
}: DarkStoreProductSearchQuery) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: userId, deletedAt: null },
      select: { role: { select: { name: true } } },
    });

    const roleNormalized = normalizeRole(user?.role?.name ?? "");
    if (!new Set(["DARKSTORE", "DSO", "BSO"]).has(roleNormalized)) {
      return {
        status: false,
        statusCode: 403,
        data: null,
        msg: "Dark store product search is not allowed for this role",
      };
    }

    const userDetails = await prisma.userDetails.findUnique({
      where: { userId },
      select: { warehouseId: true },
    });

    const businessLocationId = userDetails?.warehouseId ?? null;
    if (!businessLocationId) {
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: "Data not found",
      };
    }

    const limit = Math.min(100, Math.max(1, Number(limitRaw) || 50));
    const q = String(search ?? "").trim();

    // Empty search: same catalog as `getDarkStoreInventoryService` (Gramik + optional category).
    const inventoryWhere: any = {
      brand: { name: { equals: "Gramik", mode: "insensitive" } },
      category: { status: "ACTIVE" },
    };
    if (categoryId != null && Number.isFinite(Number(categoryId))) {
      inventoryWhere.categoryId = Number(categoryId);
    }

    const searchWhere: any = {
      status: "ACTIVE",
      brand: { name: { equals: "Gramik", mode: "insensitive" } },
      category: { status: "ACTIVE" },
    };
    if (categoryId != null && Number.isFinite(Number(categoryId))) {
      searchWhere.categoryId = Number(categoryId);
    }
    searchWhere.OR = [
      { name: { contains: q, mode: "insensitive" } },
      {
        variants: {
          some: {
            status: "ACTIVE",
            sku: { contains: q, mode: "insensitive" },
          },
        },
      },
    ];

    const products = await prisma.product.findMany({
      where: q ? searchWhere : inventoryWhere,
      ...(q ? { take: 80 } : {}),
      orderBy: { id: "desc" },
      select: {
        id: true,
        name: true,
        price: true,
        thumbnail: { select: { file: true } },
        category: {
          select: { id: true, name: true },
        },
        variants: {
          ...(q ? { where: { status: "ACTIVE" } } : {}),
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
              where: { isAvailable: true, status: "ACTIVE" },
              select: { sellerPrice: true },
            },
          },
        },
      },
    });

    const variantIds = products.flatMap((p) => p.variants.map((v) => v.id));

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

    type Row = {
      product_id: number;
      product_name: string;
      thumbnail: string | null;
      category_id: number;
      category_name: string;
      variant_id: number;
      sku: string;
      variant_label: string | null;
      price: number;
      quantity: number;
      low_stock: "out" | "low" | "in";
      unit: string;
    };

    const rows: Row[] = [];

    for (const product of products) {
      for (const v of product.variants) {
        const variantLabel =
          v.variantValues
            ?.map((x) => x.attributeValue?.name)
            .filter(Boolean)
            .join(" x ") || null;
        const firstSellerPrice = v.locationPrices?.find(
          (lp) => lp.sellerPrice != null,
        )?.sellerPrice;
        const price = Number(firstSellerPrice ?? product.price ?? 0);
        const quantity = Number(quantityByVariantId.get(v.id) ?? 0);
        const low_stock: "out" | "low" | "in" =
          quantity === 0 ? "out" : quantity < 10 ? "low" : "in";

        rows.push({
          product_id: product.id,
          product_name: product.name,
          thumbnail: getImageUrl(product.thumbnail?.file ?? null, true),
          category_id: product.category.id,
          category_name: product.category.name,
          variant_id: v.id,
          sku: v.sku,
          variant_label: variantLabel || v.sku || null,
          price,
          quantity,
          low_stock,
          unit: "Pcs",
        });
      }
    }

    const items = rows.slice(0, limit);

    return {
      status: true,
      statusCode: 200,
      data: {
        items,
        meta: {
          limit,
          count: items.length,
          matched_variant_count: rows.length,
          has_more: rows.length > limit,
        },
      },
      msg: "Products fetched successfully",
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
