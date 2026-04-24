import { prisma } from "../prisma";

import {
  Category,
  SubCategory,
  SubSubCategory,
  CategoryStatus,
  SubCategoryStatus,
  SubSubCategoryStatus,
  Prisma,
} from "@prisma/client";
import {
  PaginationResult,
  PaginationParams,
  CreateCategoryBody,
  CreateSubCategoryBody,
  CreateSubSubCategoryBody,
} from "../types/categoryDto";

export enum Status {
  ACTIVE = "ACTIVE",
  INACTIVE = "INACTIVE",
}

export const findAll = async (
  params: PaginationParams = {},
): Promise<PaginationResult<Category>> => {
  const { status, page = "1", limit = "10", search } = params;

  const pageNum = Math.max(1, parseInt(page as string) || 1);
  const limitNum = Math.min(100, Math.max(1, parseInt(limit as string) || 10));
  const skip = (pageNum - 1) * limitNum;

  const where: Prisma.CategoryWhereInput = {};
  if (status) where.status = status as CategoryStatus;
  if (search) where.name = { contains: search, mode: "insensitive" };

  const [data, total] = await Promise.all([
    prisma.category.findMany({
      where,
      skip,
      take: limitNum,
      include: {
        subCategories: true,
        bannerImage: {
          select: {
            id: true,
            file: true,
          },
        },
      },
      orderBy: { id: "desc" },
    }),
    prisma.category.count({ where }),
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

export const create = async (body: CreateCategoryBody) => {
  const existing = await prisma.category.findFirst({
    where: { name: body.name.trim() },
  });

  if (existing) {
    return {
      status: false,
      statusCode: 409,
      data: null,
      msg: "Category name already exists",
    };
  }

  const category = await prisma.category.create({
    data: {
      name: body.name,
      banner: body.banner,
      status: body.status ? "ACTIVE" : "INACTIVE",
    },
  });

  return category
    ? { status: true, statusCode: 201, data: category, msg: "Category created" }
    : {
        status: false,
        statusCode: 500,
        data: null,
        msg: "Internal server error",
      };
};

export const update = async (id: number, body: CreateCategoryBody) => {
  const existing = await prisma.category.findFirst({
    where: { name: body.name.trim(), NOT: { id } },
  });

  if (existing) {
    return {
      status: false,
      statusCode: 409,
      data: null,
      msg: "Category name already exists",
    };
  }

  const category = await prisma.category.update({
    where: { id },
    data: {
      name: body.name,
      banner: body.banner,
      status: body.status ?? "ACTIVE",
    },
  });

  return category
    ? { status: true, statusCode: 200, data: category, msg: "Category updated" }
    : {
        status: false,
        statusCode: 500,
        data: null,
        msg: "Internal server error",
      };
};

export const allSubCategory = async (
  params: PaginationParams = {},
): Promise<PaginationResult<any>> => {
  const { status, page = "1", limit = "10", search } = params;

  const pageNum = Math.max(1, parseInt(page as string) || 1);
  const limitNum = Math.min(100, Math.max(1, parseInt(limit as string) || 10));
  const skip = (pageNum - 1) * limitNum;

  const where: Prisma.SubCategoryWhereInput = {};
  if (status) where.status = status as CategoryStatus;
  if (search) where.name = { contains: search, mode: "insensitive" };

  const [data, total] = await Promise.all([
    prisma.subCategory.findMany({
      where,
      skip,
      take: limitNum,
      include: {
        category: true,
        subSubCategories: true,
      },
      orderBy: { id: "desc" },
    }),
    prisma.subCategory.count({ where }),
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

export const subCategoryCreate = async (body: CreateSubCategoryBody) => {
  const existing = await prisma.subCategory.findFirst({
    where: { name: body.name.trim() },
  });

  if (existing) {
    return {
      status: false,
      statusCode: 409,
      data: null,
      msg: "SubCategory name already exists",
    };
  }

  const parentCategory = await prisma.category.findUnique({
    where: { id: body.categoryId },
  });

  if (!parentCategory) {
    return {
      status: false,
      statusCode: 404,
      data: null,
      msg: "Parent category not found",
    };
  }

  const subCategory = await prisma.subCategory.create({
    data: {
      name: body.name,
      status: body.status ?? "ACTIVE",
      category: {
        connect: { id: body.categoryId },
      },
    },
  });
  return subCategory
    ? {
        status: true,
        statusCode: 201,
        data: subCategory,
        msg: "SubCategory created",
      }
    : {
        status: false,
        statusCode: 500,
        data: null,
        msg: "Internal server error",
      };
};

export const subCategoryUpdate = async (
  id: number,
  body: CreateSubCategoryBody,
) => {
  const existing = await prisma.category.findFirst({
    where: { name: body.name.trim(), NOT: { id } },
  });

  if (existing) {
    return {
      status: false,
      statusCode: 409,
      data: null,
      msg: "Category name already exists",
    };
  }

  const subCategory = await prisma.subCategory.update({
    where: { id },
    data: {
      name: body.name,
      status: body.status,
      ...(body.categoryId && {
        category: {
          connect: { id: body.categoryId },
        },
      }),
    },
  });

  return subCategory
    ? {
        status: true,
        statusCode: 200,
        data: subCategory,
        msg: "SubCategory updated",
      }
    : {
        status: false,
        statusCode: 500,
        data: null,
        msg: "Internal server error",
      };
};

export const allSubSubCategory = async (
  params: PaginationParams = {},
): Promise<PaginationResult<any>> => {
  const { status, page = "1", limit = "10", search } = params;

  const pageNum = Math.max(1, parseInt(page as string) || 1);
  const limitNum = Math.min(100, Math.max(1, parseInt(limit as string) || 10));
  const skip = (pageNum - 1) * limitNum;

  const where: Prisma.SubSubCategoryWhereInput = {};
  if (status) where.status = status as SubSubCategoryStatus;
  if (search) where.name = { contains: search, mode: "insensitive" };

  const [data, total] = await Promise.all([
    prisma.subSubCategory.findMany({
      where,
      skip,
      take: limitNum,
      include: {
        subCategory: {
          include: { category: true },
        },
      },
      orderBy: { id: "desc" },
    }),
    prisma.subSubCategory.count({ where }),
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

export const subSubCategoryCreate = async (body: CreateSubSubCategoryBody) => {
  const existing = await prisma.subSubCategory.findFirst({
    where: { name: body.name.trim() },
  });

  if (existing) {
    return {
      status: false,
      statusCode: 409,
      data: null,
      msg: "SubSubCategory name already exists",
    };
  }

  const parentSubCategory = await prisma.subCategory.findUnique({
    where: { id: body.subCategoryId },
  });

  if (!parentSubCategory) {
    return {
      status: false,
      statusCode: 404,
      data: null,
      msg: "Parent SubCategory not found",
    };
  }

  const subSubCategory = await prisma.subSubCategory.create({
    data: {
      name: body.name,
      status: body.status ?? "ACTIVE",
      subCategory: {
        connect: { id: body.subCategoryId },
      },
    },
  });

  return subSubCategory
    ? {
        status: true,
        statusCode: 201,
        data: subSubCategory,
        msg: "SubSubCategory created",
      }
    : {
        status: false,
        statusCode: 500,
        data: null,
        msg: "Internal server error",
      };
};

export const subSubCategoryUpdate = async (
  id: number,
  body: CreateSubSubCategoryBody,
) => {
  const existing = await prisma.subSubCategory.findFirst({
    where: { name: body.name?.trim(), NOT: { id } },
  });

  if (existing) {
    return {
      status: false,
      statusCode: 409,
      data: null,
      msg: "SubSubCategory name already exists",
    };
  }

  if (body.subCategoryId) {
    const parentSubCategory = await prisma.subCategory.findUnique({
      where: { id: body.subCategoryId },
    });
    if (!parentSubCategory) {
      return {
        status: false,
        statusCode: 404,
        data: null,
        msg: "Parent SubCategory not found",
      };
    }
  }

  const subSubCategory = await prisma.subSubCategory.update({
    where: { id },
    data: {
      name: body.name,
      status: body.status,
      ...(body.subCategoryId && {
        subCategory: {
          connect: { id: body.subCategoryId },
        },
      }),
    },
  });

  return subSubCategory
    ? {
        status: true,
        statusCode: 200,
        data: subSubCategory,
        msg: "SubSubCategory updated",
      }
    : {
        status: false,
        statusCode: 500,
        data: null,
        msg: "Internal server error",
      };
};

export const updateCategoryStatus = async (
  id: number,
  status: "ACTIVE" | "INACTIVE",
) => {
  try {
    const category = await prisma.category.update({
      where: { id },
      data: { status: status as CategoryStatus },
    });
    return {
      status: true,
      statusCode: 200,
      data: category,
      msg: "Category status updated",
    };
  } catch {
    return {
      status: false,
      statusCode: 404,
      data: null,
      msg: "Category not found",
    };
  }
};

export const updateSubCategoryStatus = async (
  id: number,
  status: "ACTIVE" | "INACTIVE",
) => {
  try {
    const subCategory = await prisma.subCategory.update({
      where: { id },
      data: { status: status as SubCategoryStatus },
    });
    return {
      status: true,
      statusCode: 200,
      data: subCategory,
      msg: "SubCategory status updated",
    };
  } catch {
    return {
      status: false,
      statusCode: 404,
      data: null,
      msg: "SubCategory not found",
    };
  }
};
