import { InventoryAction } from "@prisma/client";
import { prisma } from "../prisma";

const normalizeType = (raw: any): string =>
  String(raw ?? "")
    .trim()
    .toLowerCase();

const normalizeRole = (raw: string) =>
  String(raw ?? "")
    .trim()
    .toUpperCase()
    .replace(/[\s_-]+/g, "");

const parsePositiveInt = (raw: any): number | null => {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.floor(n);
};

export const updateDarkStoreProductStockService = async ({
  loginUserId,
  body,
}: {
  loginUserId: number;
  body: any;
}) => {
  try {
    const user = await prisma.user.findFirst({
      where: { id: loginUserId, deletedAt: null },
      select: { role: { select: { name: true } } },
    });

    const roleNormalized = normalizeRole(user?.role?.name ?? "");
    const allowedRoles = new Set(["DARKSTORE", "DSO", "BSO"]);
    if (!allowedRoles.has(roleNormalized)) {
      return {
        status: false,
        statusCode: 403,
        data: null,
        msg: "Dark store access denied",
      };
    }

    const productId = parsePositiveInt(body.product_id ?? body.productId);
    const variantId = parsePositiveInt(body.variant_id ?? body.variantId);

    const type = String(body.type ?? "");
    const stockQtyRaw =
      body.stock_qty ?? body.stockQty ?? body.stock ?? body.qty;
    const stockQty = Number(stockQtyRaw);

    if (!productId || !variantId) {
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: "product_id and variant_id are required and must be valid",
      };
    }

    if (
      !type ||
      ![
        "increment",
        "decrement",
        "set",
        "increment",
        "stock_in",
        "stock_out",
      ].includes(normalizeType(type))
    ) {
      // allow even if frontend sends "increment"/"decrement" exactly; let below default adjust work
    }

    if (!Number.isFinite(stockQty) || stockQty <= 0) {
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: "stock_qty must be greater than 0",
      };
    }

    // Dark store business location (warehouse) from userDetails.
    const userDetails = await prisma.userDetails.findUnique({
      where: { userId: loginUserId },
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

    // Validate variant belongs to product.
    const variant = await prisma.productVariant.findUnique({
      where: { id: variantId },
      select: { id: true, productId: true },
    });

    if (!variant || variant.productId !== productId) {
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: "Variant does not belong to given product_id",
      };
    }

    const existing = await prisma.variantInventory.findFirst({
      where: { variantId, businessLocationId },
      select: { id: true, quantity: true },
    });

    const t = normalizeType(type);
    const qtyDelta = stockQty;

    let newQuantity: number;
    if (t === "increment") {
      newQuantity = (existing?.quantity ?? 0) + qtyDelta;
    } else if (t === "decrement") {
      newQuantity = Math.max(0, (existing?.quantity ?? 0) - qtyDelta);
    } else {
      // set/adjust
      newQuantity = qtyDelta;
    }

    const action =
      t === "increment"
        ? ("STOCK_IN" as InventoryAction)
        : t === "decrement"
          ? ("STOCK_OUT" as InventoryAction)
          : ("ADJUSTED" as InventoryAction);

    if (existing) {
      await prisma.variantInventory.update({
        where: { id: existing.id },
        data: {
          action,
          quantity: newQuantity,
          ...(body.note ? { note: String(body.note) } : {}),
        },
      });
    } else {
      await prisma.variantInventory.create({
        data: {
          variantId,
          businessLocationId,
          action,
          quantity: newQuantity,
          note: body.note ? String(body.note) : null,
        },
      });
    }

    return {
      status: true,
      statusCode: 200,
      data: {
        productId,
        variantId,
        businessLocationId,
        quantity: newQuantity,
      },
      msg: "Stock updated successfully",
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

export const deleteDarkStoreUser = async (id: number) => {
  return prisma.user.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
};
