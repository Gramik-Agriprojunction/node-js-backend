import { promises } from "node:dns";
import { prisma } from "../prisma";

interface PaginationParams {
  page?: number;
  limit?: number;
  search?: string;
}
interface PaginationResult<T> {
  diseases?: T[];
  total?: number;
  page?: number;
  limit?: number;
  totalPages?: number;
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
  const search = (params.search ?? "").toString().trim();

  let where: any = { deletedAt: null };
  if (limit > 10) {
    where = { ...where, status: "ACTIVE" };
  }
  if (search) {
    where = {
      ...where,
      diseaseName: { contains: search, mode: "insensitive" },
    };
  }

  const [diseases, total] = await Promise.all([
    prisma.disease.findMany({
      skip,
      where,
      take: limit,
      orderBy: { id: "desc" },
    }),
    prisma.disease.count({ where }),
  ]);

  return {
    diseases: diseases,
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
  };
};

export const create = async (body: CreateDiseaseBody) => {
  const existingDisease = await prisma.disease.findFirst({
    where: {
      diseaseName: body.diseaseName.trim(),
    },
  });

  if (existingDisease) {
    return {
      status: false,
      statusCode: 400,
      data: null,
      msg: "Disease name already exists",
    };
  }
  const disease = await prisma.disease.create({
    data: {
      diseaseName: body?.diseaseName,
      createdBy: body?.createdBy,
      status: body?.status ? "INACTIVE" : "ACTIVE",
    },
  });

  if (disease) {
    return {
      status: true,
      statusCode: 200,
      data: disease,
      msg: "Disease Create",
    };
  } else {
    return {
      status: false,
      statusCode: 500,
      data: null,
      msg: "Internal server error",
    };
  }
};

export const update = async (id: number, body: CreateDiseaseBody) => {
  const existingDisease = await prisma.disease.findFirst({
    where: {
      diseaseName: body.diseaseName.trim(),
      NOT: {
        id: id,
      },
    },
  });

  if (existingDisease) {
    return {
      status: false,
      statusCode: 400,
      data: null,
      msg: "Disease name already exists",
    };
  }
  const disease = await prisma.disease.update({
    where: { id },
    data: {
      diseaseName: body?.diseaseName,
      createdBy: body?.createdBy,
      status: body?.status ? "ACTIVE" : "INACTIVE",
    },
  });

  if (disease) {
    return {
      status: true,
      statusCode: 200,
      data: disease,
      msg: "Disease Update",
    };
  } else {
    return {
      status: false,
      statusCode: 500,
      data: null,
      msg: "Internal server error",
    };
  }
};

export const deleteDisease = async (id: number) => {
  const res = prisma.disease.updateMany({
    where: { id: id },
    data: {
      deletedAt: new Date(),
    },
  });
  if (res) {
    return {
      status: true,
      statusCode: 200,
      data: res,
      msg: "Disease deleted",
    };
  } else {
    return {
      status: false,
      statusCode: 500,
      data: null,
      msg: "Internal server error",
    };
  }
};

export const updateDiseaseStatus = async (
  id: number,
  status: "ACTIVE" | "INACTIVE",
) => {
  try {
    const disease = await prisma.disease.update({
      where: { id },
      data: { status },
    });
    return {
      status: true,
      statusCode: 200,
      data: disease,
      msg: "Disease status updated",
    };
  } catch {
    return {
      status: false,
      statusCode: 404,
      data: null,
      msg: "Disease not found",
    };
  }
};
