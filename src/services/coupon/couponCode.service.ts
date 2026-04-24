import { prisma } from "../../prisma";
import { CouponType, CouponStatus, Prisma } from "@prisma/client";

const couponBaseSelect = {
  id: true,
  code: true,
  value: true,
  minAmount: true,
  maxDiscount: true,
  expiryDate: true,
  status: true,
  description: true,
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

export const createCoupon = async (body: {
  code: string;
  description?: string | null;
  type: CouponType;
  value: number;
  minAmount?: number;
  maxDiscount?: number;
  expiryDate?: string;
  status?: CouponStatus;
  usageLimit?: number;
  userId: number;
}) => {
  const existing = await prisma.coupon.findFirst({
    where: { code: body.code.toUpperCase().trim() },
  });
  if (existing) {
    return {
      status: false,
      statusCode: 409,
      msg: "Coupon code already exists",
      data: null,
    };
  }

  if (body.value <= 0) {
    return {
      status: false,
      statusCode: 400,
      msg: "Coupon value must be greater than 0",
      data: null,
    };
  }

  if (body.type === CouponType.PERCENTAGE && body.value > 100) {
    return {
      status: false,
      statusCode: 400,
      msg: "Percentage value cannot exceed 100",
      data: null,
    };
  }

  if (body.expiryDate && new Date(body.expiryDate) <= new Date()) {
    return {
      status: false,
      statusCode: 400,
      msg: "Expiry date must be in the future",
      data: null,
    };
  }

  let coupon;
  try {
    coupon = await prisma.coupon.create({
      data: {
        code: body.code.toUpperCase().trim(),
        description: body.description?.trim() || null,
        type: body.type ?? CouponType.PERCENTAGE,
        value: body.value,
        minAmount: body.minAmount ?? 0,
        maxDiscount: body.maxDiscount ?? null,
        expiryDate: body.expiryDate ? new Date(body.expiryDate) : null,
        status: body.status ?? CouponStatus.ACTIVE,
        usageLimit: body.usageLimit ?? null,
        usedCount: 0,
        createdBy: body.userId,
        updatedBy: body.userId,
      },
    });
  } catch (error: any) {
    if (!isCouponDescriptionColumnMissing(error)) throw error;

    coupon = await prisma.coupon.create({
      data: {
        code: body.code.toUpperCase().trim(),
        type: body.type ?? CouponType.PERCENTAGE,
        value: body.value,
        minAmount: body.minAmount ?? 0,
        maxDiscount: body.maxDiscount ?? null,
        expiryDate: body.expiryDate ? new Date(body.expiryDate) : null,
        status: body.status ?? CouponStatus.ACTIVE,
        usageLimit: body.usageLimit ?? null,
        usedCount: 0,
        createdBy: body.userId,
        updatedBy: body.userId,
      },
      select: couponBaseSelect,
    });
  }

  return {
    status: true,
    statusCode: 201,
    msg: "Coupon created successfully",
    data: coupon,
  };
};

export const getAllCoupons = async (query: {
  page?: number | string;
  limit?: number | string;
  search?: string;
  status?: string;
  type?: string;
}) => {
  const page = Number(query.page) || 1;
  const limit = Number(query.limit) || 10;
  const skip = (page - 1) * limit;

  const where: Prisma.CouponWhereInput = {};

  if (
    query.status &&
    Object.values(CouponStatus).includes(query.status as CouponStatus)
  ) {
    where.status = query.status as CouponStatus;
  }
  if (
    query.type &&
    Object.values(CouponType).includes(query.type as CouponType)
  ) {
    where.type = query.type as CouponType;
  }
  if (query.search) {
    where.OR = [{ code: { contains: query.search, mode: "insensitive" } }];
  }

  const [data, total] = await Promise.all([
    prisma.coupon.findMany({
      where,
      skip,
      take: limit,
      orderBy: { createdAt: "desc" },
      select: {
        ...couponBaseSelect,
        uses: true,
      },
    }),
    prisma.coupon.count({ where }),
  ]);

  return {
    status: true,
    statusCode: 200,
    msg: "Coupons fetched successfully",
    data: {
      data,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    },
  };
};

export const getCouponById = async (id: number) => {
  const coupon = await prisma.coupon.findUnique({
    where: { id },
    select: {
      ...couponBaseSelect,
      uses: true,
    },
  });

  if (!coupon) {
    return {
      status: false,
      statusCode: 404,
      msg: "Coupon not found",
      data: null,
    };
  }

  return {
    status: true,
    statusCode: 200,
    msg: "Coupon fetched successfully",
    data: coupon,
  };
};

export const validateCoupon = async (code: string, orderAmount: number) => {
  const coupon = await prisma.coupon.findFirst({
    where: { code: code.toUpperCase().trim() },
    select: couponBaseSelect,
  });

  if (!coupon) {
    return {
      status: false,
      statusCode: 404,
      msg: "Invalid coupon code",
      data: null,
    };
  }
  if (coupon.status === CouponStatus.INACTIVE) {
    return {
      status: false,
      statusCode: 400,
      msg: "Coupon is inactive",
      data: null,
    };
  }
  if (coupon.expiryDate && new Date() > coupon.expiryDate) {
    return {
      status: false,
      statusCode: 400,
      msg: "Coupon has expired",
      data: null,
    };
  }
  if (orderAmount < coupon.minAmount) {
    return {
      status: false,
      statusCode: 400,
      msg: `Minimum order amount of ${coupon.minAmount} is required`,
      data: null,
    };
  }
  if (coupon.usageLimit !== null && coupon.usedCount >= coupon.usageLimit) {
    return {
      status: false,
      statusCode: 400,
      msg: "Coupon usage limit reached",
      data: null,
    };
  }

  let discountAmount =
    coupon.type === CouponType.PERCENTAGE
      ? (orderAmount * coupon.value) / 100
      : coupon.value;

  if (coupon.type === CouponType.PERCENTAGE && coupon.maxDiscount) {
    discountAmount = Math.min(discountAmount, coupon.maxDiscount);
  }

  discountAmount = Math.min(discountAmount, orderAmount);

  return {
    status: true,
    statusCode: 200,
    msg: "Coupon applied successfully",
    data: { coupon, discountAmount },
  };
};

export const updateCoupon = async (
  id: number,
  body: Partial<{
    code: string;
    description: string | null;
    type: CouponType;
    value: number;
    minAmount: number;
    maxDiscount: number | null;
    expiryDate: string | null;
    status: CouponStatus;
    usageLimit: number | null;
    userId: number;
  }>,
) => {
  const existing = await prisma.coupon.findUnique({
    where: { id },
    select: couponBaseSelect,
  });
  if (!existing) {
    return {
      status: false,
      statusCode: 404,
      msg: "Coupon not found",
      data: null,
    };
  }

  if (body.code && body.code.toUpperCase().trim() !== existing.code) {
    const duplicate = await prisma.coupon.findFirst({
      where: { code: body.code.toUpperCase().trim(), NOT: { id } },
      select: { id: true },
    });
    if (duplicate) {
      return {
        status: false,
        statusCode: 409,
        msg: "Coupon code already in use",
        data: null,
      };
    }
  }

  const type = body.type ?? existing.type;
  const value = body.value ?? existing.value;

  if (value <= 0) {
    return {
      status: false,
      statusCode: 400,
      msg: "Coupon value must be greater than 0",
      data: null,
    };
  }
  if (type === CouponType.PERCENTAGE && value > 100) {
    return {
      status: false,
      statusCode: 400,
      msg: "Percentage value cannot exceed 100",
      data: null,
    };
  }
  if (body.expiryDate && new Date(body.expiryDate) <= new Date()) {
    return {
      status: false,
      statusCode: 400,
      msg: "Expiry date must be in the future",
      data: null,
    };
  }

  let updated;
  try {
    updated = await prisma.coupon.update({
      where: { id },
      data: {
        ...(body.code !== undefined && {
          code: body.code.toUpperCase().trim(),
        }),
        ...(body.description !== undefined && {
          description: body.description?.trim() || null,
        }),
        ...(body.type !== undefined && { type: body.type }),
        ...(body.value !== undefined && { value: body.value }),
        ...(body.minAmount !== undefined && { minAmount: body.minAmount }),
        ...(body.maxDiscount !== undefined && {
          maxDiscount: body.maxDiscount,
        }),
        ...(body.expiryDate !== undefined && {
          expiryDate: body.expiryDate ? new Date(body.expiryDate) : null,
        }),
        ...(body.status !== undefined && { status: body.status }),
        ...(body.usageLimit !== undefined && { usageLimit: body.usageLimit }),
        ...(body.userId !== undefined && { updatedBy: body.userId }),
      },
    });
  } catch (error: any) {
    if (!isCouponDescriptionColumnMissing(error)) throw error;

    updated = await prisma.coupon.update({
      where: { id },
      data: {
        ...(body.code !== undefined && {
          code: body.code.toUpperCase().trim(),
        }),
        ...(body.type !== undefined && { type: body.type }),
        ...(body.value !== undefined && { value: body.value }),
        ...(body.minAmount !== undefined && { minAmount: body.minAmount }),
        ...(body.maxDiscount !== undefined && {
          maxDiscount: body.maxDiscount,
        }),
        ...(body.expiryDate !== undefined && {
          expiryDate: body.expiryDate ? new Date(body.expiryDate) : null,
        }),
        ...(body.status !== undefined && { status: body.status }),
        ...(body.usageLimit !== undefined && { usageLimit: body.usageLimit }),
        ...(body.userId !== undefined && { updatedBy: body.userId }),
      },
      select: couponBaseSelect,
    });
  }

  return {
    status: true,
    statusCode: 200,
    msg: "Coupon updated successfully",
    data: updated,
  };
};

export const deleteCoupon = async (id: number) => {
  const existing = await prisma.coupon.findUnique({ where: { id } });
  if (!existing) {
    return {
      status: false,
      statusCode: 404,
      msg: "Coupon not found",
      data: null,
    };
  }

  await prisma.coupon.delete({ where: { id } });

  return {
    status: true,
    statusCode: 200,
    msg: "Coupon deleted successfully",
    data: null,
  };
};
