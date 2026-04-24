import { prisma } from "../../prisma";
import { Prisma } from "@prisma/client";

export const createShippingCharge = async (body: {
  chargeName: string;
  deliveryDescription?: string;
  price: number;
  cashOnDelivery?: boolean;
  prepaid?: boolean;
  outOfState?: boolean;
  minOrderPrice?: number;
  maxOrderPrice?: number;
}) => {
  if (body.minOrderPrice !== undefined && body.maxOrderPrice !== undefined) {
    if (body.minOrderPrice > body.maxOrderPrice) {
      return {
        status: false,
        statusCode: 400,
        msg: "minOrderPrice cannot be greater than maxOrderPrice",
        data: null,
      };
    }
  }

  const existing = await prisma.shippingCharge.findFirst({
    where: { chargeName: { equals: body.chargeName, mode: "insensitive" } },
  });
  if (existing) {
    return {
      status: false,
      statusCode: 409,
      msg: "Charge name already exists",
      data: null,
    };
  }

  const charge = await prisma.shippingCharge.create({
    data: {
      chargeName: body.chargeName,
      deliveryDescription: body.deliveryDescription ?? null,
      price: body.price,
      cashOnDelivery: body.cashOnDelivery ?? false,
      prepaid: body.prepaid ?? false,
      outOfState: body.outOfState ?? false,
      minOrderPrice: body.minOrderPrice ?? null,
      maxOrderPrice: body.maxOrderPrice ?? null,
    },
  });

  return {
    status: true,
    statusCode: 201,
    msg: "Shipping charge created successfully",
    data: charge,
  };
};

export const getAllShippingCharges = async (query: {
  page?: number | string;
  limit?: number | string;
  search?: string;
  cashOnDelivery?: string;
  prepaid?: string;
  outOfState?: string;
}) => {
  const page = Number(query.page) || 1;
  const limit = Number(query.limit) || 10;
  const skip = (page - 1) * limit;

  const where: Prisma.ShippingChargeWhereInput = {};

  if (query.cashOnDelivery !== undefined)
    where.cashOnDelivery = query.cashOnDelivery === "true";
  if (query.prepaid !== undefined) where.prepaid = query.prepaid === "true";
  if (query.outOfState !== undefined)
    where.outOfState = query.outOfState === "true";

  if (query.search) {
    where.OR = [
      { chargeName: { contains: query.search, mode: "insensitive" } },
      { deliveryDescription: { contains: query.search, mode: "insensitive" } },
    ];
  }

  const [data, total] = await Promise.all([
    prisma.shippingCharge.findMany({
      where,
      skip,
      take: limit,
      orderBy: { createdAt: "desc" },
    }),
    prisma.shippingCharge.count({ where }),
  ]);

  return {
    status: true,
    statusCode: 200,
    msg: "Shipping charges fetched successfully",
    data: {
      data,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    },
  };
};

export const getShippingChargeById = async (id: number) => {
  const charge = await prisma.shippingCharge.findUnique({ where: { id } });
  if (!charge) {
    return {
      status: false,
      statusCode: 404,
      msg: "Shipping charge not found",
      data: null,
    };
  }
  return {
    status: true,
    statusCode: 200,
    msg: "Shipping charge fetched",
    data: charge,
  };
};

export const resolveShippingCharge = async (params: {
  orderAmount: number;
  paymentMode: "COD" | "PREPAID";
  isOutOfState: boolean;
}) => {
  const { orderAmount, paymentMode, isOutOfState } = params;

  const where: Prisma.ShippingChargeWhereInput = {
    ...(paymentMode === "COD" && { cashOnDelivery: true }),
    ...(paymentMode === "PREPAID" && { prepaid: true }),
    ...(isOutOfState && { outOfState: true }),
    OR: [{ minOrderPrice: null }, { minOrderPrice: { lte: orderAmount } }],
    AND: [
      {
        OR: [{ maxOrderPrice: null }, { maxOrderPrice: { gte: orderAmount } }],
      },
    ],
  };

  const charge = await prisma.shippingCharge.findFirst({
    where,
    orderBy: { price: "asc" },
  });

  return {
    status: true,
    statusCode: 200,
    msg: charge
      ? "Shipping charge resolved"
      : "No shipping charge applicable (free shipping)",
    data: { charge, deliveryFee: charge ? Number(charge.price) : 0 },
  };
};

export const updateShippingCharge = async (
  id: number,
  body: Partial<{
    chargeName: string;
    deliveryDescription: string | null;
    price: number;
    cashOnDelivery: boolean;
    prepaid: boolean;
    outOfState: boolean;
    minOrderPrice: number | null;
    maxOrderPrice: number | null;
  }>,
) => {
  const existing = await prisma.shippingCharge.findUnique({ where: { id } });
  if (!existing) {
    return {
      status: false,
      statusCode: 404,
      msg: "Shipping charge not found",
      data: null,
    };
  }

  if (body.chargeName && body.chargeName !== existing.chargeName) {
    const duplicate = await prisma.shippingCharge.findFirst({
      where: {
        chargeName: { equals: body.chargeName, mode: "insensitive" },
        NOT: { id },
      },
    });
    if (duplicate) {
      return {
        status: false,
        statusCode: 409,
        msg: "Charge name already in use",
        data: null,
      };
    }
  }

  const minPrice =
    body.minOrderPrice ??
    (existing.minOrderPrice ? Number(existing.minOrderPrice) : undefined);
  const maxPrice =
    body.maxOrderPrice ??
    (existing.maxOrderPrice ? Number(existing.maxOrderPrice) : undefined);
  if (minPrice !== undefined && maxPrice !== undefined && minPrice > maxPrice) {
    return {
      status: false,
      statusCode: 400,
      msg: "minOrderPrice cannot exceed maxOrderPrice",
      data: null,
    };
  }

  const updated = await prisma.shippingCharge.update({
    where: { id },
    data: {
      ...(body.chargeName !== undefined && { chargeName: body.chargeName }),
      ...(body.deliveryDescription !== undefined && {
        deliveryDescription: body.deliveryDescription,
      }),
      ...(body.price !== undefined && { price: body.price }),
      ...(body.cashOnDelivery !== undefined && {
        cashOnDelivery: body.cashOnDelivery,
      }),
      ...(body.prepaid !== undefined && { prepaid: body.prepaid }),
      ...(body.outOfState !== undefined && { outOfState: body.outOfState }),
      ...(body.minOrderPrice !== undefined && {
        minOrderPrice: body.minOrderPrice,
      }),
      ...(body.maxOrderPrice !== undefined && {
        maxOrderPrice: body.maxOrderPrice,
      }),
    },
  });

  return {
    status: true,
    statusCode: 200,
    msg: "Shipping charge updated successfully",
    data: updated,
  };
};

export const deleteShippingCharge = async (id: number) => {
  const existing = await prisma.shippingCharge.findUnique({ where: { id } });
  if (!existing) {
    return {
      status: false,
      statusCode: 404,
      msg: "Shipping charge not found",
      data: null,
    };
  }
  await prisma.shippingCharge.delete({ where: { id } });
  return {
    status: true,
    statusCode: 200,
    msg: "Shipping charge deleted successfully",
    data: null,
  };
};
