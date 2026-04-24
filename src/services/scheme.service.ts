import { prisma } from "../prisma";
import { Prisma, Status } from "@prisma/client";
import { PaginationResult, PaginationParams } from "../types/attributeDto";
import {
  getImageUrl,
  APP_SUPPORT_PHONE,
  APP_SUPPORT_WHATSAPP_PHONE,
  DR_KRANTI_NAME,
} from "../config/helper";

export interface CreateSchemeBody {
  name: string;
  title?: string;
  description?: string;
  benefit?: string;
  videoLink?: string;
  videoUrl?: string;
  icon?: number;
  websiteUrl?: string;
  schemeUrl?: string;
  applyRequirements?: Prisma.JsonValue;
  video?: Prisma.JsonValue;
  status?: Status;
  userId?: number;
}

const normalizeSchemeBody = (body: CreateSchemeBody) => {
  const resolvedName = String(body.name ?? body.title ?? "").trim();
  const resolvedTitle = String(body.title ?? body.name ?? "").trim();
  const resolvedWebsiteUrl = body.websiteUrl ?? body.schemeUrl ?? null;
  const resolvedSchemeUrl = body.schemeUrl ?? body.websiteUrl ?? null;
  const resolvedVideoLink = body.videoLink ?? body.videoUrl ?? null;
  const resolvedVideoUrl = body.videoUrl ?? body.videoLink ?? null;
  return {
    resolvedName,
    resolvedTitle,
    resolvedWebsiteUrl,
    resolvedSchemeUrl,
    resolvedVideoLink,
    resolvedVideoUrl,
  };
};

const toNullableJsonInput = (value: Prisma.JsonValue | undefined) => {
  if (value === undefined) return undefined;
  if (value === null) return Prisma.JsonNull;
  return value;
};

const toSchemeCard = (scheme: any) => ({
  id: scheme.id,
  name: scheme.name,
  title: scheme.title ?? scheme.name,
  description: scheme.description ?? null,
  benefit: scheme.benefit ?? null,
  schemeUrl: scheme.schemeUrl ?? scheme.websiteUrl ?? null,
  websiteUrl: scheme.websiteUrl ?? scheme.schemeUrl ?? null,
  icon: scheme?.media?.file ? getImageUrl(scheme.media.file, true) : null,
  videoUrl: scheme.videoUrl ?? scheme.videoLink ?? null,
  videoLink: scheme.videoLink ?? scheme.videoUrl ?? null,
  applyRequirements: scheme.applyRequirements ?? null,
  video: scheme.video ?? null,
  status: scheme.status,
});

export const findAll = async (
  params: PaginationParams = {},
): Promise<PaginationResult<any>> => {
  const { status, page = "1", limit = "10", search } = params;

  const pageNum = Math.max(1, parseInt(page as string) || 1);
  const limitNum = Math.min(100, Math.max(1, parseInt(limit as string) || 10));
  const skip = (pageNum - 1) * limitNum;

  const where: Prisma.SchemeWhereInput = {
    deletedAt: null,
  };
  if (status) where.status = status as Status;
  if (search) where.name = { contains: search, mode: "insensitive" };

  const [data, total] = await Promise.all([
    prisma.scheme.findMany({
      where,
      skip,
      take: limitNum,
      include: { media: true },
      orderBy: { id: "desc" },
    }),
    prisma.scheme.count({ where }),
  ]);

  const mappedData = data.map((item: any) => ({
    ...toSchemeCard(item),
    iconId: item.icon ?? null,
  }));

  return {
    data: mappedData as any,
    meta: {
      total,
      page: pageNum,
      limit: limitNum,
      totalPages: Math.ceil(total / limitNum),
    },
  };
};

export const create = async (body: CreateSchemeBody) => {
  try {
    const {
      resolvedName,
      resolvedTitle,
      resolvedWebsiteUrl,
      resolvedSchemeUrl,
      resolvedVideoLink,
      resolvedVideoUrl,
    } =
      normalizeSchemeBody(body);

    if (!resolvedName) {
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: "Scheme title/name is required",
      };
    }

    const existing = await prisma.scheme.findFirst({
      where: { name: resolvedName, deletedAt: null },
    });

    if (existing) {
      return {
        status: false,
        statusCode: 409,
        data: null,
        msg: "Scheme name already exists",
      };
    }

    const scheme = await prisma.scheme.create({
      data: {
        name: resolvedName,
        title: resolvedTitle || null,
        description: body.description ?? null,
        benefit: body.benefit ?? null,
        videoLink: resolvedVideoLink,
        videoUrl: resolvedVideoUrl,
        icon:
          body.icon != null && Number.isFinite(Number(body.icon))
            ? Number(body.icon)
            : null,
        schemeUrl: resolvedSchemeUrl,
        websiteUrl: resolvedWebsiteUrl,
        applyRequirements: toNullableJsonInput(body.applyRequirements),
        video: toNullableJsonInput(body.video),
        status: body.status ?? "ACTIVE",
        createdBy: body.userId ?? null,
      },
      include: { media: true },
    });

    return {
      status: true,
      statusCode: 201,
      data: toSchemeCard(scheme),
      msg: "Scheme created",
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

export const update = async (id: number, body: CreateSchemeBody) => {
  const {
    resolvedName,
    resolvedTitle,
    resolvedWebsiteUrl,
    resolvedSchemeUrl,
    resolvedVideoLink,
    resolvedVideoUrl,
  } =
    normalizeSchemeBody(body);

  if (!resolvedName) {
    return {
      status: false,
      statusCode: 400,
      data: null,
      msg: "Scheme title/name is required",
    };
  }

  const scheme = await prisma.scheme.findFirst({
    where: { id, deletedAt: null },
  });

  if (!scheme) {
    return {
      status: false,
      statusCode: 404,
      data: null,
      msg: "Scheme not found",
    };
  }

  const existing = await prisma.scheme.findFirst({
    where: { name: resolvedName, deletedAt: null, NOT: { id } },
  });

  if (existing) {
    return {
      status: false,
      statusCode: 409,
      data: null,
      msg: "Scheme name already exists",
    };
  }

  const updated = await prisma.scheme.update({
    where: { id },
    data: {
      name: resolvedName,
      title: resolvedTitle || null,
      description: body.description ?? null,
      benefit: body.benefit ?? null,
      videoLink: resolvedVideoLink,
      videoUrl: resolvedVideoUrl,
      icon:
        body.icon != null && Number.isFinite(Number(body.icon))
          ? Number(body.icon)
          : null,
      schemeUrl: resolvedSchemeUrl,
      websiteUrl: resolvedWebsiteUrl,
      applyRequirements: toNullableJsonInput(body.applyRequirements),
      video: toNullableJsonInput(body.video),
      status: body.status ?? "ACTIVE",
    },
    include: { media: true },
  });

  return updated
    ? {
        status: true,
        statusCode: 200,
        data: toSchemeCard(updated),
        msg: "Scheme updated",
      }
    : {
        status: false,
        statusCode: 500,
        data: null,
        msg: "Internal server error",
      };
};

export const getGovernmentSchemesForApp = async () => {
  const schemes = await prisma.scheme.findMany({
    where: { deletedAt: null, status: "ACTIVE" },
    include: { media: true },
    orderBy: { id: "asc" },
  });

  const cards = schemes.map(toSchemeCard);
  const popular = cards.slice(0, 3);
  const important = cards.slice(3);

  return {
    heading: "Sarkari Yojana",
    subtitle: "Aapke liye upyogi sarkari yojana",
    sections: [
      {
        title: "Lokpriya Yojana",
        items: popular,
      },
      {
        key: "important",
        title: "Aapke liye mahatvapurna",
        items: important,
      },
    ],
    krishiSaathi: {
      name: DR_KRANTI_NAME,
      contact: APP_SUPPORT_PHONE,
      whatsapp: APP_SUPPORT_WHATSAPP_PHONE,
    },
  };
};

export const remove = async (id: number) => {
  const scheme = await prisma.scheme.findFirst({
    where: { id, deletedAt: null },
  });

  if (!scheme) {
    return {
      status: false,
      statusCode: 404,
      data: null,
      msg: "Scheme not found",
    };
  }

  const deleted = await prisma.scheme.update({
    where: { id },
    data: { deletedAt: new Date() },
  });

  return deleted
    ? { status: true, statusCode: 200, data: null, msg: "Scheme deleted" }
    : {
        status: false,
        statusCode: 500,
        data: null,
        msg: "Internal server error",
      };
};
