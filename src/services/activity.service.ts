import { promises } from "node:dns";
import { prisma } from "../prisma";
import { PaginationResult } from "../types/pagination";

interface PaginationParams {
  page?: number;
  limit?: number;
}

export enum Status {
  ACTIVE = "ACTIVE",
  INACTIVE = "INACTIVE",
}

export interface CreateDiseaseBody {
  diseaseName: string;
  status: Status;
  createdBy: number;
}

export const findAll = async (
  params: PaginationParams = {},
): Promise<PaginationResult<any>> => {
  const page = Number(params.page) || 1;
  const limit = Number(params.limit) || 10;
  const skip = (page - 1) * limit;

  let where: any = {};

  const [callKrantList, total] = await Promise.all([
    prisma.botConversation.findMany({
      skip,
      where,
      take: limit,
      include: {
        former: {
          select: { name: true, mobile: true, id: true, location: true },
        },
      },
      orderBy: { id: "desc" },
    }),
    prisma.botConversation.count({ where }),
  ]);

  return {
    data: callKrantList,
    meta: {
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    },
  };
};

export const getAllCartsAdmin = async (params: any) => {
  const page = Number(params.page) || 1;
  const limit = Number(params.limit) || 10;

  const skip = (page - 1) * limit;

  const [carts, total] = await Promise.all([
    prisma.cart.findMany({
      orderBy: { id: "desc" },
      include: {
        user: {
          select: {
            name: true,
            mobile: true,
          },
        },
        items: {
          include: {
            product: true,
            variant: {
              include: {
                variantValues: {
                  include: { attributeValue: true },
                },
              },
            },
          },
        },
      },
    }),
    prisma.cart.count(),
  ]);

  const allRows: any[] = [];

  carts.forEach((cart) => {
    cart.items.forEach((item) => {
      const unitPrice = Number(item.sellerPrice ?? item.farmerPrice ?? 0);
      const total = unitPrice * item.quantity;

      const variantName =
        item.variant.variantValues
          ?.map((v: any) => v.attributeValue?.name)
          .filter(Boolean)
          .join(" ") ||
        item.variant.sku ||
        "";

      allRows.push({
        date: cart.createdAt,
        customer: cart.user?.name ?? "",
        mobile: cart.user?.mobile ?? "",
        product: item.product?.name ?? "",
        variantPrice: unitPrice,
        qty: item.quantity,
        total,
      });
    });
  });

  const paginatedRows = allRows.slice(skip, skip + limit);

  return {
    data: paginatedRows,
    meta: {
      total: allRows.length,
      page,
      limit,
      totalPages: Math.ceil(allRows.length / limit),
    },
  };
};
