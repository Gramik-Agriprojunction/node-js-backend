import { prisma } from "../prisma";

import {
  Attribute,
  AttributeStatus,
  AttributeValue,
  Prisma,
} from "@prisma/client";
import {
  PaginationResult,
  PaginationParams,
  CreateAttributeBody,
} from "../types/attributeDto";

export enum Status {
  ACTIVE = "ACTIVE",
  INACTIVE = "INACTIVE",
}

export const findAll = async (
  params: PaginationParams = {},
): Promise<PaginationResult<Attribute>> => {
  const { status, page = "1", limit = "10", search } = params;

  const pageNum = Math.max(1, parseInt(page as string) || 1);
  const limitNum = Math.min(100, Math.max(1, parseInt(limit as string) || 10));
  const skip = (pageNum - 1) * limitNum;

  const where: Prisma.AttributeWhereInput = {};
  if (status) where.status = status as AttributeStatus;
  if (search) where.name = { contains: search, mode: "insensitive" };

  const [data, total] = await Promise.all([
    prisma.attribute.findMany({
      where,
      skip,
      take: limitNum,
      orderBy: { id: "desc" },
    }),
    prisma.attribute.count({ where }),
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

export const create = async (body: CreateAttributeBody) => {
  const existing = await prisma.attribute.findFirst({
    where: { name: body.name.trim() },
  });

  if (existing) {
    return {
      status: false,
      statusCode: 409,
      data: null,
      msg: "Attribute name already exists",
    };
  }

  const attribute = await prisma.attribute.create({
    data: {
      name: body.name,
      status: body.status ?? "ACTIVE",
    },
  });

  return attribute
    ? {
        status: true,
        statusCode: 201,
        data: attribute,
        msg: "attribute created",
      }
    : {
        status: false,
        statusCode: 500,
        data: null,
        msg: "Internal server error",
      };
};

export const update = async (id: number, body: CreateAttributeBody) => {
  const existing = await prisma.attribute.findFirst({
    where: { name: body.name.trim(), NOT: { id } },
  });

  if (existing) {
    return {
      status: false,
      statusCode: 409,
      data: null,
      msg: "Attribute name already exists",
    };
  }

  const attribute = await prisma.attribute.update({
    where: { id },
    data: {
      name: body.name,
      status: body.status ?? "ACTIVE",
    },
  });

  return attribute
    ? {
        status: true,
        statusCode: 200,
        data: attribute,
        msg: "Attribute updated",
      }
    : {
        status: false,
        statusCode: 500,
        data: null,
        msg: "Internal server error",
      };
};

export const findAllValue = async (
  params: PaginationParams & { attributeId?: string } = {},
): Promise<PaginationResult<AttributeValue>> => {
  const { status, page = "1", limit = "10", search, attributeId } = params;

  const pageNum = Math.max(1, parseInt(page as string) || 1);
  const limitNum = Math.min(100, Math.max(1, parseInt(limit as string) || 10));
  const skip = (pageNum - 1) * limitNum;

  const where: Prisma.AttributeValueWhereInput = {};
  if (search) where.name = { contains: search, mode: "insensitive" };
  if (attributeId) where.attributeId = parseInt(attributeId);

  const [data, total] = await Promise.all([
    prisma.attributeValue.findMany({
      where,
      skip,
      take: limitNum,
      orderBy: { id: "desc" },
      include: {
        attribute: true, // includes parent attribute data
      },
    }),
    prisma.attributeValue.count({ where }),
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

export const createValue = async (body: {
  name: string;
  attributeId: number;
}) => {
  try {
    const existing = await prisma.attributeValue.findFirst({
      where: { name: body.name.trim(), attributeId: body.attributeId },
    });

    if (existing) {
      return {
        status: false,
        statusCode: 409,
        data: null,
        msg: "Attribute value already exists for this attribute",
      };
    }

    const value = await prisma.attributeValue.create({
      data: {
        name: body.name.trim(),
        attributeId: body.attributeId,
      },
      include: { attribute: true },
    });

    return {
      status: true,
      statusCode: 201,
      data: value,
      msg: "Attribute value created",
    };
  } catch (error: any) {
    
    if (error.code === "P2003") {
      return {
        status: false,
        statusCode: 404,
        data: null,
        msg: "Attribute not found",
      };
    }

    if (error.code === "P2002") {
      return {
        status: false,
        statusCode: 409,
        data: null,
        msg: "Attribute value already exists",
      };
    }

    return {
      status: false,
      statusCode: 500,
      data: null,
      msg: error?.message || "Internal server error",
    };
  }
};

export const updateValue = async (
  id: number,
  body: { name: string; attributeId: number },
) => {
  const existing = await prisma.attributeValue.findFirst({
    where: {
      name: body.name.trim(),
      attributeId: body.attributeId,
      NOT: { id },
    },
  });

  if (existing) {
    return {
      status: false,
      statusCode: 409,
      data: null,
      msg: "Attribute value already exists for this attribute",
    };
  }

  const value = await prisma.attributeValue.update({
    where: { id },
    data: {
      name: body.name.trim(),
      attributeId: body.attributeId,
    },
    include: { attribute: true },
  });

  return value
    ? {
        status: true,
        statusCode: 200,
        data: value,
        msg: "Attribute value updated",
      }
    : {
        status: false,
        statusCode: 500,
        data: null,
        msg: "Internal server error",
      };
};
