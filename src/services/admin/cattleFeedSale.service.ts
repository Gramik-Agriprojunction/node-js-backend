import { prisma } from "../../prisma";
import type { CreateCattleFeedSaleBody } from "../../middleware/validations/cattleFeedSale.validation";

const itemInclude = {
  product: { select: { id: true, name: true } },
  variant: { select: { id: true, sku: true, productId: true } },
} as const;

export const createCattleFeedSaleService = async (
  body: CreateCattleFeedSaleBody,
  adminUserId: number | undefined,
) => {
  const subject = await prisma.user.findFirst({
    where: { id: body.user_id, deletedAt: null },
    select: { id: true },
  });
  if (!subject) {
    return {
      status: false,
      statusCode: 404,
      data: null,
      msg: "user_id not found",
    };
  }

  const variantIds = body.items.map((i) => i.variant_id);
  const productIds = body.items.map((i) => i.product_id);
  const variants = await prisma.productVariant.findMany({
    where: { id: { in: variantIds } },
    select: { id: true, productId: true },
  });
  const variantById = new Map(variants.map((v) => [v.id, v]));

  for (let i = 0; i < body.items.length; i++) {
    const line = body.items[i];
    const v = variantById.get(line.variant_id);
    if (!v || v.productId !== line.product_id) {
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: `items[${i}]: variant_id ${line.variant_id} does not belong to product_id ${line.product_id}`,
      };
    }
  }

  const products = await prisma.product.findMany({
    where: { id: { in: [...new Set(productIds)] } },
    select: { id: true },
  });
  if (products.length !== new Set(productIds).size) {
    return {
      status: false,
      statusCode: 404,
      data: null,
      msg: "One or more product_id values were not found",
    };
  }

  const headerQty = body.items.reduce((s, it) => s + it.quantity, 0);

  const row = await prisma.$transaction(async (tx) => {
    const sale = await tx.cattleFeedSale.create({
      data: {
        userId: body.user_id,
        pickupLocation: body.pickup_location.trim(),
        quantity: headerQty,
        paymentMode: body.payment_mode.trim(),
        paymentStatus: body.payment_status.trim(),
        customerName: body.customer_name.trim(),
        ...(adminUserId != null ? { createdByAdminId: adminUserId } : {}),
        items: {
          create: body.items.map((it) => ({
            productId: it.product_id,
            variantId: it.variant_id,
            price: it.price,
            quantity: it.quantity,
            totalPrice: it.total_price,
          })),
        },
      },
      include: {
        user: { select: { id: true, name: true, mobile: true } },
        createdByAdmin: { select: { id: true, name: true, mobile: true } },
        items: { include: itemInclude },
      },
    });
    return sale;
  });

  return {
    status: true,
    statusCode: 201,
    data: row,
    msg: "Cattle feed sale recorded",
  };
};

export const listCattleFeedSalesService = async (query: {
  page?: string;
  limit?: string;
  user_id?: string;
}) => {
  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(query.limit) || 20));
  const skip = (page - 1) * limit;
  const userIdFilter =
    query.user_id != null && String(query.user_id).trim() !== ""
      ? Number(query.user_id)
      : NaN;
  const where =
    Number.isFinite(userIdFilter) && userIdFilter > 0
      ? { userId: userIdFilter }
      : {};

  const [rows, total] = await Promise.all([
    prisma.cattleFeedSale.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip,
      take: limit,
      include: {
        user: { select: { id: true, name: true, mobile: true } },
        createdByAdmin: { select: { id: true, name: true, mobile: true } },
        items: { include: itemInclude, orderBy: { id: "asc" } },
      },
    }),
    prisma.cattleFeedSale.count({ where }),
  ]);

  return {
    status: true,
    statusCode: 200,
    data: {
      items: rows,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 0,
      },
    },
    msg: "Cattle feed sales list",
  };
};
