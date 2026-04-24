import { prisma } from "../prisma";

import { Brand, BrandStatus, Prisma } from "@prisma/client";
import {
  PaginationResult,
  PaginationParams,
  CreateBrandBody,
} from "../types/brandDto";

export enum Status {
  ACTIVE = "ACTIVE",
  INACTIVE = "INACTIVE",
}

export const findAll = async (
  params: PaginationParams = {},
): Promise<PaginationResult<Brand>> => {
  const { status, page = "1", limit = "10", search } = params;

  const pageNum = Math.max(1, parseInt(page as string) || 1);
  const limitNum = Math.min(100, Math.max(1, parseInt(limit as string) || 10));
  const skip = (pageNum - 1) * limitNum;

  const where: Prisma.BrandWhereInput = {};
  if (status) where.status = status as BrandStatus;
  if (search) where.name = { contains: search, mode: "insensitive" };

  const [data, total] = await Promise.all([
    prisma.brand.findMany({
      where,
      skip,
      take: limitNum,
      include: {
        logoImage: { select: { id: true, file: true } },
      },
      orderBy: { id: "desc" },
    }),
    prisma.brand.count({ where }),
  ]);

  return {
    data,
    meta: {
      total,
      page: pageNum,
      limit: limitNum,
      totalPages: Math.ceil(total / limitNum),
    },
  };
};

export const create = async (body: CreateBrandBody) => {
  const existing = await prisma.brand.findFirst({
    where: { name: body.name.trim() },
  });

  if (existing) {
    return {
      status: false,
      statusCode: 409,
      data: null,
      msg: "Brand name already exists",
    };
  }

  const brand = await prisma.brand.create({
    data: {
      name: body.name,
      logo: body.logo,
      address: body.address,
      status: body.status ? "ACTIVE" : "INACTIVE",
    },
  });

  return brand
    ? { status: true, statusCode: 201, data: brand, msg: "Brand created" }
    : {
        status: false,
        statusCode: 500,
        data: null,
        msg: "Internal server error",
      };
};

export const update = async (id: number, body: CreateBrandBody) => {
  const existing = await prisma.brand.findFirst({
    where: { name: body.name.trim(), NOT: { id } },
  });

  if (existing) {
    return {
      status: false,
      statusCode: 409,
      data: null,
      msg: "Brand name already exists",
    };
  }

  const brand = await prisma.brand.update({
    where: { id },
    data: {
      name: body.name,
      logo: body.logo,
      address: body.address,
      status: body.status ?? "ACTIVE",
    },
  });

  return brand
    ? { status: true, statusCode: 200, data: brand, msg: "Brand updated" }
    : {
        status: false,
        statusCode: 500,
        data: null,
        msg: "Internal server error",
      };
};

export const updateBrandStatus = async (
  id: number,
  status: "ACTIVE" | "INACTIVE",
) => {
  try {
    const existing = await prisma.brand.findUnique({ where: { id } });
    if (!existing) {
      return {
        status: false,
        statusCode: 404,
        data: null,
        msg: "Brand not found",
      };
    }

    const brand = await prisma.brand.update({
      where: { id },
      data: { status: status as BrandStatus },
    });

    return {
      status: true,
      statusCode: 200,
      data: brand,
      msg: "Brand status updated",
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
