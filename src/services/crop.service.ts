import { Prisma, Season, CropStatus } from "@prisma/client";
import { prisma } from "../prisma";
import { PaginationParams, PaginationResult } from "../types/pagination";
import { getImageUrl } from "../config/helper";

type CropStageInput = {
  stageId: number;
  stageName: string;
  datStart: number;
  datEnd: number;
  productIds: number[];
  diseaseIds?: number[];
  pop?: string;
  /** Required on admin stage-master create/update; validated before save. */
  popTitle?: string | null;
  popIcon?: number | string | null;
};

type CreateCropStageMasterBody = {
  cropId: number;
  varietyId?: number;
  stages: CropStageInput[];
};

const normalizePopTitle = (raw: unknown): string | null => {
  if (raw === undefined || raw === null) return null;
  const t = String(raw).trim();
  return t.length ? t : null;
};

/** Admin stage-master: every stage must have non-empty `popTitle` (after trim). Call after `normalizeStageInputs`. */
const validateStagesPopTitleRequired = (
  stages: CropStageInput[],
): { ok: true } | { ok: false; msg: string } => {
  for (let i = 0; i < stages.length; i++) {
    if (!stages[i].popTitle) {
      return {
        ok: false,
        msg: "pop title is required for each stage.",
      };
    }
  }
  return { ok: true };
};

const normalizeStageInputs = (
  stages: CropStageInput[] = [],
): CropStageInput[] =>
  stages.map((stage) => ({
    ...stage,
    popTitle: normalizePopTitle(stage.popTitle),
    productIds: Array.isArray(stage.productIds)
      ? stage.productIds
          .map((productId) => Number(productId))
          .filter((productId) => Number.isInteger(productId) && productId > 0)
      : [],
    diseaseIds: Array.isArray(stage.diseaseIds)
      ? stage.diseaseIds
          .map((diseaseId) => Number(diseaseId))
          .filter((diseaseId) => Number.isInteger(diseaseId) && diseaseId > 0)
      : [],
  }));

const ensureProductCropLinks = async (
  tx: Prisma.TransactionClient,
  cropId: number,
  productIds: number[],
) => {
  if (productIds.length === 0) return;

  const products = await tx.product.findMany({
    where: { id: { in: productIds } },
    select: { id: true },
  });

  const foundProductIds = new Set(products.map((product) => product.id));
  const invalidProductIds = productIds.filter(
    (productId) => !foundProductIds.has(productId),
  );

  if (invalidProductIds.length > 0) {
    throw new Error(`Product(s) not found: ${invalidProductIds.join(", ")}`);
  }

  const existingProductCrops = await tx.productCrop.findMany({
    where: {
      cropId,
      productId: { in: productIds },
    },
    select: { productId: true },
  });

  const linkedProductIds = new Set(
    existingProductCrops.map((productCrop) => productCrop.productId),
  );
  const missingLinks = productIds.filter(
    (productId) => !linkedProductIds.has(productId),
  );

  if (missingLinks.length > 0) {
    await tx.productCrop.createMany({
      data: missingLinks.map((productId) => ({
        productId,
        cropId,
      })),
      skipDuplicates: true,
    });
  }
};

type VarietyInput = {
  name: string;
  duration?: string | null;
  yieldPotential?: string | null;
  remark?: string | null;
};

export interface CreateCropBody {
  name: string;
  status?: CropStatus;
  image?: number;
  icon?: number;
  varieties?: VarietyInput[];
  areas?: string[];
  stateIds?: string[];
  seasons?: Season[];
  sowingDates?: { fromDate: string; toDate: string }[];
}

const formatAdminCropWithMediaUrls = (crop: any) => {
  const { icon, image, ...rest } = crop;
  return {
    ...rest,
    icon: icon
      ? { id: icon.id, url: getImageUrl(icon.file) }
      : null,
    image: image
      ? { id: image.id, url: getImageUrl(image.file) }
      : null,
  };
};

export const findAll = async (
  params: PaginationParams = {},
): Promise<PaginationResult<any>> => {
  const { status, page = "1", limit = "10", search } = params;
  const pageNum = Math.max(1, parseInt(page as string) || 1);
  const limitNum = Math.min(100, Math.max(1, parseInt(limit as string) || 10));
  const skip = (pageNum - 1) * limitNum;

  const where: Prisma.CropWhereInput = {};
  if (status) where.status = status as CropStatus;
  if (search) where.name = { contains: search, mode: "insensitive" };

  const [rows, total] = await Promise.all([
    prisma.crop.findMany({
      where,
      skip,
      take: limitNum,
      orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
      include: {
        varieties: true,
        seasons: true,
        states: {
          include: {
            state: {
              select: { id: true, name: true },
            },
          },
        },
        icon: {
          select: { id: true, file: true },
        },
        image: {
          select: { id: true, file: true },
        },
      },
    }),
    prisma.crop.count({ where }),
  ]);

  const data = rows.map((crop) => formatAdminCropWithMediaUrls(crop));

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

/** App `GET /crop`: active crops with at least one variety, ordered by admin drag-and-drop (`sortOrder`), then `id`. */
export const findAllForApp = async (params: any = {}): Promise<any[]> => {
  const { search } = params;
  const where: Prisma.CropWhereInput = {
    status: CropStatus.ACTIVE,
    varieties: { some: {} },
  };
  if (search) where.name = { contains: search, mode: "insensitive" };

  const data = await prisma.crop.findMany({
    where,
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    select: {
      id: true,
      name: true,
      sortOrder: true,
      varieties: {
        orderBy: { id: "asc" },
        select: {
          id: true,
          name: true,
        },
      },
      icon: {
        select: {
          file: true,
        },
      },
      image: {
        select: {
          file: true,
        },
      },
    },
  });

  return data
    .filter((crop) => {
      const n = (crop.name ?? "").toString().trim().toLowerCase();
      // Remove the UI helper crop ("All Crops") if it's present as a record.
      return !(n === "all crops ( सभी फसलें )" || n.includes("all crops"));
    })
    .map((crop) => ({
      id: crop.id,
      name: crop.name,
      sortOrder: crop.sortOrder,
      // Same key `image`: prefer crop icon (like view-farmer-crops), else banner image, else placeholder.
      image: getImageUrl(crop.icon?.file ?? crop.image?.file),
      varieties: (crop.varieties ?? []).map((v) => ({
        id: v.id,
        name: v.name,
      })),
    }));
};

export const create = async (body: CreateCropBody) => {
  try {
    const existing = await prisma.crop.findFirst({
      where: { name: body.name.trim() },
    });

    if (existing) {
      return {
        status: false,
        statusCode: 409,
        data: null,
        msg: "Crop name already exists",
      };
    }

    const uniqueStateIds = [...new Set(body.stateIds ?? [])];
    const maxSort = await prisma.crop.aggregate({
      _max: { sortOrder: true },
    });

    const crop = await prisma.crop.create({
      data: {
        name: body.name.trim(),
        status: body.status ?? "ACTIVE",
        sortOrder: Number(maxSort._max.sortOrder ?? 0) + 1,

        icon: body.icon ? { connect: { id: body.icon } } : undefined,
        image: body.image ? { connect: { id: body.image } } : undefined,

        varieties: {
          create: (body.varieties ?? []).map((v) => ({
            name: v.name,
            duration: v.duration ?? null,
            yieldPotential: v.yieldPotential ?? null,
            remark: v.remark ?? null,
          })),
        },

        seasons: {
          create: (body.seasons ?? []).map((season) => ({
            season,
          })),
        },

        states: {
          create: uniqueStateIds.map((stateId) => ({
            stateId: Number(stateId),
          })),
        },
      },

      include: {
        varieties: true,
        seasons: true,
        states: {
          include: {
            state: { select: { id: true, name: true } },
          },
        },
        icon: { select: { id: true, file: true } },
        image: { select: { id: true, file: true } },
      },
    });

    const DEFAULT_STAGES: CropStageInput[] = [
      {
        stageId: 1,
        stageName: "Nursery",
        datStart: 0,
        datEnd: 10,
        productIds: [],
      },
      {
        stageId: 2,
        stageName: "Transplant",
        datStart: 11,
        datEnd: 20,
        productIds: [],
      },
      {
        stageId: 3,
        stageName: "Vegetative",
        datStart: 21,
        datEnd: 40,
        productIds: [],
      },
      {
        stageId: 4,
        stageName: "Tillering",
        datStart: 41,
        datEnd: 60,
        productIds: [],
      },
      {
        stageId: 5,
        stageName: "Panicle Initiation",
        datStart: 61,
        datEnd: 75,
        productIds: [],
      },
      {
        stageId: 6,
        stageName: "Booting",
        datStart: 76,
        datEnd: 90,
        productIds: [],
      },
      {
        stageId: 7,
        stageName: "Flowering",
        datStart: 91,
        datEnd: 110,
        productIds: [],
      },
      {
        stageId: 8,
        stageName: "Grain Filling",
        datStart: 111,
        datEnd: 130,
        productIds: [],
      },
    ];
    await Promise.all(
      crop.varieties.map((variety) =>
        prisma.cropStageMaster.createMany({
          data: DEFAULT_STAGES.map((stage) => ({
            cropId: crop.id,
            varietyId: variety.id,
            stageId: stage.stageId,
            stageName: stage.stageName,
            datStart: stage.datStart,
            datEnd: stage.datEnd,
          })),
        }),
      ),
    );

    return {
      status: true,
      statusCode: 201,
      data: formatAdminCropWithMediaUrls(crop),
      msg: "Crop created successfully",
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

export const update = async (id: number, body: CreateCropBody) => {
  try {
    const cropExists = await prisma.crop.findUnique({ where: { id } });
    if (!cropExists) {
      return {
        status: false,
        statusCode: 404,
        data: null,
        msg: "Crop not found",
      };
    }

    const duplicate = await prisma.crop.findFirst({
      where: { name: body.name.trim(), NOT: { id } },
    });

    if (duplicate) {
      return {
        status: false,
        statusCode: 409,
        data: null,
        msg: "Crop name already exists",
      };
    }

    const uniqueStateIds = [...new Set(body.stateIds ?? [])];
        await prisma.$transaction([
      prisma.cropVariety.deleteMany({ where: { cropId: id } }),
      prisma.cropSeason.deleteMany({ where: { cropId: id } }),
      prisma.cropState.deleteMany({ where: { cropId: id } }),
    ]);

    const crop = await prisma.crop.update({
      where: { id },
      data: {
        name: body.name.trim(),
        status: body.status ?? cropExists.status,
        iconId: body.icon ? Number(body.icon) : cropExists.iconId,
        imageId: body.image ? Number(body.image) : cropExists.imageId,

        varieties: {
          create: (body.varieties ?? []).map((v) => ({
            name: v.name,
            duration: v.duration ?? null,
            yieldPotential: v.yieldPotential ?? null,
            remark: v.remark ?? null,
          })),
        },

        seasons: {
          create: (body.seasons ?? []).map((season) => ({ season })),
        },

        // ✅ FIXED HERE
        states: {
          create: uniqueStateIds.map((stateId) => ({
            stateId: Number(stateId),
          })),
        },
      },

      include: {
        varieties: true,
        seasons: true,
        states: {
          include: {
            state: { select: { id: true, name: true } },
          },
        },
        icon: { select: { id: true, file: true } },
        image: { select: { id: true, file: true } },
      },
    });

    const newVarieties = await prisma.cropVariety.findMany({
      where: { cropId: id },
    });

    for (const variety of newVarieties) {
      const stageExists = await prisma.cropStageMaster.findFirst({
        where: { cropId: id, varietyId: variety.id },
      });

      if (!stageExists) {
        const DEFAULT_STAGES: CropStageInput[] = [
          {
            stageId: 1,
            stageName: "Nursery",
            datStart: 0,
            datEnd: 10,
            productIds: [],
          },
          {
            stageId: 2,
            stageName: "Transplant",
            datStart: 11,
            datEnd: 20,
            productIds: [],
          },
          {
            stageId: 3,
            stageName: "Vegetative",
            datStart: 21,
            datEnd: 40,
            productIds: [],
          },
          {
            stageId: 4,
            stageName: "Tillering",
            datStart: 41,
            datEnd: 60,
            productIds: [],
          },
          {
            stageId: 5,
            stageName: "Panicle Initiation",
            datStart: 61,
            datEnd: 75,
            productIds: [],
          },
          {
            stageId: 6,
            stageName: "Booting",
            datStart: 76,
            datEnd: 90,
            productIds: [],
          },
          {
            stageId: 7,
            stageName: "Flowering",
            datStart: 91,
            datEnd: 110,
            productIds: [],
          },
          {
            stageId: 8,
            stageName: "Grain Filling",
            datStart: 111,
            datEnd: 130,
            productIds: [],
          },
        ];

        await prisma.cropStageMaster.createMany({
          data: DEFAULT_STAGES.map((stage) => ({
            cropId: id,
            varietyId: variety.id,
            stageId: stage.stageId,
            stageName: stage.stageName,
            datStart: stage.datStart,
            datEnd: stage.datEnd,
          })),
        });
      }
    }

    return {
      status: true,
      statusCode: 200,
      data: formatAdminCropWithMediaUrls(crop),
      msg: "Crop updated successfully",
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

export const updateCropStatus = async (
  id: number,
  status: "ACTIVE" | "INACTIVE",
) => {
  try {
    const crop = await prisma.crop.update({
      where: { id },
      data: { status: status as CropStatus },
    });
    return {
      status: true,
      statusCode: 200,
      data: crop,
      msg: "Crop status updated",
    };
  } catch {
    return {
      status: false,
      statusCode: 404,
      data: null,
      msg: "Crop not found",
    };
  }
};

export const reorderCrops = async (orderedIds: number[]) => {
  try {
    const cleanIds = [...new Set(orderedIds)].filter(
      (id) => Number.isInteger(id) && id > 0,
    );
    if (cleanIds.length === 0) {
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: "orderedIds must contain at least one crop id",
      };
    }

    const existing = await prisma.crop.findMany({
      where: { id: { in: cleanIds } },
      select: { id: true },
    });
    const found = new Set(existing.map((row) => row.id));
    const invalidIds = cleanIds.filter((id) => !found.has(id));
    if (invalidIds.length > 0) {
      return {
        status: false,
        statusCode: 404,
        data: null,
        msg: `Crop(s) not found: ${invalidIds.join(", ")}`,
      };
    }

    await prisma.$transaction(
      cleanIds.map((id, index) =>
        prisma.crop.update({
          where: { id },
          data: { sortOrder: index + 1 },
        }),
      ),
    );

    return {
      status: true,
      statusCode: 200,
      data: { reorderedCount: cleanIds.length },
      msg: "Crop order updated successfully",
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

export const createCropStageMaster = async (
  body: CreateCropStageMasterBody,
) => {
  try {
    const stages = normalizeStageInputs(body.stages ?? []);

    const popTitleCheck = validateStagesPopTitleRequired(stages);
    if (!popTitleCheck.ok) {
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: popTitleCheck.msg,
      };
    }

    const crop = await prisma.crop.findUnique({
      where: { id: body.cropId },
    });

    if (!crop) {
      return {
        status: false,
        statusCode: 404,
        data: null,
        msg: "Crop not found",
      };
    }

    if (body.varietyId) {
      const variety = await prisma.cropVariety.findFirst({
        where: { id: body.varietyId, cropId: body.cropId },
      });

      if (!variety) {
        return {
          status: false,
          statusCode: 404,
          data: null,
          msg: "Variety not found or does not belong to this crop",
        };
      }
    }

    const existingStages = await prisma.cropStageMaster.findMany({
      where: {
        cropId: body.cropId,
        varietyId: body.varietyId ?? null,
        stageId: { in: stages.map((s) => s.stageId) },
      },
    });

    if (existingStages.length > 0) {
      const duplicates = existingStages.map((s) => s.stageId).join(", ");
      return {
        status: false,
        statusCode: 409,
        data: null,
        msg: `Stage(s) already exist for this crop/variety: ${duplicates}`,
      };
    }

    const allProductIds = [...new Set(stages.flatMap((s) => s.productIds))];
    const allDiseaseIds = [
      ...new Set(
        stages.flatMap((s) =>
          Array.isArray(s.diseaseIds) ? s.diseaseIds : [],
        ),
      ),
    ];
    const allPopIconIds = [
      ...new Set(
        stages
          .map((s) => {
            if (s.popIcon === null || s.popIcon === undefined) return null;
            if (typeof s.popIcon === "number")
              return Number.isFinite(s.popIcon) ? s.popIcon : null;
            const trimmed = String(s.popIcon).trim();
            if (!trimmed || !/^\d+$/.test(trimmed)) return null;
            const parsed = Number(trimmed);
            return Number.isFinite(parsed) ? parsed : null;
          })
          .filter((id): id is number => Number.isFinite(id)),
      ),
    ];
    const allPopIconUrls = [
      ...new Set(
        stages
          .map((s) => {
            if (typeof s.popIcon !== "string") return "";
            const trimmed = s.popIcon.trim();
            if (!trimmed || /^\d+$/.test(trimmed)) return "";
            return trimmed;
          })
          .filter(Boolean),
      ),
    ];

    if (allDiseaseIds.length > 0) {
      const existingDiseases = await prisma.disease.findMany({
        where: {
          id: { in: allDiseaseIds },
          deletedAt: null,
        },
        select: { id: true },
      });

      const foundDiseaseIds = new Set(existingDiseases.map((d) => d.id));
      const invalidDiseases = allDiseaseIds.filter(
        (id) => !foundDiseaseIds.has(id),
      );

      if (invalidDiseases.length > 0) {
        return {
          status: false,
          statusCode: 404,
          data: null,
          msg: `Disease(s) not found: ${invalidDiseases.join(", ")}`,
        };
      }
    }

    if (allPopIconIds.length > 0) {
      const existingMedia = await prisma.media.findMany({
        where: { id: { in: allPopIconIds }, deleted_at: null },
        select: { id: true },
      });
      const foundPopIconIds = new Set(existingMedia.map((m) => m.id));
      const invalidPopIcons = allPopIconIds.filter(
        (id) => !foundPopIconIds.has(id),
      );

      if (invalidPopIcons.length > 0) {
        return {
          status: false,
          statusCode: 404,
          data: null,
          msg: `POP icon media not found: ${invalidPopIcons.join(", ")}`,
        };
      }
    }

    const existingPopIconUrls = allPopIconUrls.length
      ? await prisma.media.findMany({
          where: { file: { in: allPopIconUrls }, deleted_at: null },
          select: { id: true, file: true },
        })
      : [];
    const popIconUrlToId = new Map(
      existingPopIconUrls.map((item) => [item.file, item.id]),
    );
    const missingPopIconUrls = allPopIconUrls.filter(
      (url) => !popIconUrlToId.has(url),
    );

    for (const file of missingPopIconUrls) {
      const createdMedia = await prisma.media.create({
        data: { file },
        select: { id: true, file: true },
      });
      popIconUrlToId.set(createdMedia.file, createdMedia.id);
    }

    const stageMasters = await prisma.$transaction(async (tx) => {
      await ensureProductCropLinks(tx, body.cropId, allProductIds);

      const createdStages = [];

      for (const stage of stages) {
        let resolvedPopIconId: number | undefined;
        if (
          stage.popIcon !== null &&
          stage.popIcon !== undefined &&
          stage.popIcon !== ""
        ) {
          if (typeof stage.popIcon === "number") {
            resolvedPopIconId = stage.popIcon;
          } else {
            const popIconValue = String(stage.popIcon).trim();
            if (/^\d+$/.test(popIconValue)) {
              resolvedPopIconId = Number(popIconValue);
            } else {
              resolvedPopIconId = popIconUrlToId.get(popIconValue);
            }
          }
        }

        const createdStage = await tx.cropStageMaster.create({
          data: {
            stageId: stage.stageId,
            stageName: stage.stageName,
            datStart: stage.datStart,
            datEnd: stage.datEnd,
            pop: stage.pop ?? null,
            popTitle: stage.popTitle as string,
            popIcon: resolvedPopIconId
              ? { connect: { id: resolvedPopIconId } }
              : undefined,
            crop: { connect: { id: body.cropId } },
            variety: body.varietyId
              ? { connect: { id: body.varietyId } }
              : undefined,
            products: {
              create: stage.productIds.map((productId) => ({
                product: { connect: { id: productId } },
                productCrop: {
                  connect: {
                    productId_cropId: {
                      productId,
                      cropId: body.cropId,
                    },
                  },
                },
              })),
            },
            diseases: {
              create: (stage.diseaseIds ?? []).map((diseaseId) => ({
                disease: { connect: { id: diseaseId } },
              })),
            },
          },
          include: {
            popIcon: true,
            products: {
              include: { product: true },
            },
            diseases: {
              include: { disease: true },
            },
          },
        });

        createdStages.push(createdStage);
      }

      return createdStages;
    });

    return {
      status: true,
      statusCode: 201,
      data: stageMasters,
      msg: "Crop stage master created successfully",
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

export const updateCropStageMaster = async (body: any) => {
  try {
    const stages = normalizeStageInputs(
      Array.isArray(body.stages) ? (body.stages as CropStageInput[]) : [],
    );

    const popTitleCheck = validateStagesPopTitleRequired(stages);
    if (!popTitleCheck.ok) {
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: popTitleCheck.msg,
      };
    }

    const crop = await prisma.crop.findUnique({
      where: { id: body.cropId },
    });

    if (!crop) {
      return {
        status: false,
        statusCode: 404,
        data: null,
        msg: "Crop not found",
      };
    }

    if (body.varietyId) {
      const variety = await prisma.cropVariety.findFirst({
        where: { id: body.varietyId, cropId: body.cropId },
      });

      if (!variety) {
        return {
          status: false,
          statusCode: 404,
          data: null,
          msg: "Variety not found or does not belong to this crop",
        };
      }
    }

    const existingStages = await prisma.cropStageMaster.findMany({
      where: {
        cropId: body.cropId,
        varietyId: body.varietyId ?? null,
      },
      select: { id: true },
    });

    if (existingStages.length === 0) {
      return {
        status: false,
        statusCode: 404,
        data: null,
        msg: "Crop stage master not found",
      };
    }

    const allProductIds: number[] = [
      ...new Set(
        stages.flatMap((stage) =>
          Array.isArray(stage.productIds) ? stage.productIds : [],
        ),
      ),
    ];
    const allDiseaseIds: number[] = [
      ...new Set(
        stages.flatMap((stage) =>
          Array.isArray(stage.diseaseIds) ? stage.diseaseIds : [],
        ),
      ),
    ];
    const allPopIconIds: number[] = [
      ...new Set(
        stages
          .map((stage) => {
            if (stage.popIcon === null || stage.popIcon === undefined)
              return null;
            if (typeof stage.popIcon === "number") {
              return Number.isFinite(stage.popIcon) ? stage.popIcon : null;
            }
            const trimmed = String(stage.popIcon).trim();
            if (!trimmed || !/^\d+$/.test(trimmed)) return null;
            const parsed = Number(trimmed);
            return Number.isFinite(parsed) ? parsed : null;
          })
          .filter((iconId: number | null): iconId is number =>
            Number.isFinite(iconId),
          ),
      ),
    ];
    const allPopIconUrls: string[] = [
      ...new Set(
        stages
          .map((stage) => {
            if (typeof stage.popIcon !== "string") return "";
            const trimmed = stage.popIcon.trim();
            if (!trimmed || /^\d+$/.test(trimmed)) return "";
            return trimmed;
          })
          .filter((url: string) => url.length > 0),
      ),
    ];

    if (allDiseaseIds.length > 0) {
      const existingDiseases = await prisma.disease.findMany({
        where: {
          id: { in: allDiseaseIds },
          deletedAt: null,
        },
        select: { id: true },
      });

      const foundDiseaseIds = new Set(existingDiseases.map((d) => d.id));
      const invalidDiseases = allDiseaseIds.filter(
        (diseaseId) => !foundDiseaseIds.has(diseaseId),
      );

      if (invalidDiseases.length > 0) {
        return {
          status: false,
          statusCode: 404,
          data: null,
          msg: `Disease(s) not found: ${invalidDiseases.join(", ")}`,
        };
      }
    }

    if (allPopIconIds.length > 0) {
      const existingMedia = await prisma.media.findMany({
        where: { id: { in: allPopIconIds }, deleted_at: null },
        select: { id: true },
      });
      const foundPopIconIds = new Set(existingMedia.map((m) => m.id));
      const invalidPopIcons = allPopIconIds.filter(
        (iconId) => !foundPopIconIds.has(iconId),
      );

      if (invalidPopIcons.length > 0) {
        return {
          status: false,
          statusCode: 404,
          data: null,
          msg: `POP icon media not found: ${invalidPopIcons.join(", ")}`,
        };
      }
    }

    const existingPopIconUrls = allPopIconUrls.length
      ? await prisma.media.findMany({
          where: { file: { in: allPopIconUrls }, deleted_at: null },
          select: { id: true, file: true },
        })
      : [];
    const popIconUrlToId = new Map(
      existingPopIconUrls.map((item) => [item.file, item.id]),
    );
    const missingPopIconUrls = allPopIconUrls.filter(
      (url) => !popIconUrlToId.has(url),
    );

    for (const file of missingPopIconUrls) {
      const createdMedia = await prisma.media.create({
        data: { file },
        select: { id: true, file: true },
      });
      popIconUrlToId.set(createdMedia.file, createdMedia.id);
    }

    const updatedStageMasters = await prisma.$transaction(async (tx) => {
      await ensureProductCropLinks(tx, body.cropId, allProductIds);

      const existingStageMasters = await tx.cropStageMaster.findMany({
        where: {
          cropId: body.cropId,
          varietyId: body.varietyId ?? null,
        },
        select: { id: true },
      });

      const existingStageMasterIds = existingStageMasters.map((stage) => stage.id);

      if (existingStageMasterIds.length > 0) {
        await tx.cropStageProduct.deleteMany({
          where: {
            stageMasterId: { in: existingStageMasterIds },
          },
        });
      }

      await tx.cropStageMaster.deleteMany({
        where: {
          cropId: body.cropId,
          varietyId: body.varietyId ?? null,
        },
      });

      const createdStages = [];

      for (const stage of stages) {
        let resolvedPopIconId: number | undefined;
        if (
          stage.popIcon !== null &&
          stage.popIcon !== undefined &&
          stage.popIcon !== ""
        ) {
          if (typeof stage.popIcon === "number") {
            resolvedPopIconId = stage.popIcon;
          } else {
            const popIconValue = String(stage.popIcon).trim();
            if (/^\d+$/.test(popIconValue)) {
              resolvedPopIconId = Number(popIconValue);
            } else {
              resolvedPopIconId = popIconUrlToId.get(popIconValue);
            }
          }
        }

        const createdStage = await tx.cropStageMaster.create({
          data: {
            stageId: stage.stageId,
            stageName: stage.stageName,
            datStart: stage.datStart,
            datEnd: stage.datEnd,
            pop: stage.pop ?? null,
            popTitle: stage.popTitle as string,
            popIcon: resolvedPopIconId
              ? { connect: { id: resolvedPopIconId } }
              : undefined,
            crop: { connect: { id: body.cropId } },
            variety: body.varietyId
              ? { connect: { id: body.varietyId } }
              : undefined,
            products: {
              create: (stage.productIds ?? []).map((productId) => ({
                product: { connect: { id: productId } },
                productCrop: {
                  connect: {
                    productId_cropId: {
                      productId,
                      cropId: body.cropId,
                    },
                  },
                },
              })),
            },
            diseases: {
              create: (stage.diseaseIds ?? []).map((diseaseId) => ({
                disease: { connect: { id: diseaseId } },
              })),
            },
          },
          include: {
            popIcon: true,
            products: {
              include: { product: true },
            },
            diseases: {
              include: { disease: true },
            },
          },
        });

        createdStages.push(createdStage);
      }

      return createdStages;
    });

    return {
      status: true,
      statusCode: 200,
      data: updatedStageMasters,
      msg: "Crop stage master updated successfully",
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

export const getCropCurrentStage = async (
  userId?: number,
  cropId?: number,
  varietyId?: number,
  sowingDate?: string,
) => {
  try {
    if (!userId && !cropId && !varietyId && !sowingDate) {
      const crops = await prisma.crop.findMany({
        where: { status: "ACTIVE" },
        include: {
          varieties: true,
          seasons: true,
          image: true,
          icon: true,
          stageMasters: {
            include: {
              popIcon: true,
              products: {
                include: { product: true },
              },
              diseases: {
                include: { disease: true },
              },
            },
          },
        },
        orderBy: { createdAt: "desc" },
      });

      return {
        status: true,
        statusCode: 200,
        data: crops,
        msg: "All crops fetched successfully",
      };
    }

    if (cropId && !userId && !varietyId && !sowingDate) {
      const crop = await prisma.crop.findUnique({
        where: { id: cropId },
        include: {
          varieties: true,
          seasons: true,
          image: true,
          icon: true,
          stageMasters: {
            include: {
              popIcon: true,
              products: {
                include: { product: true },
              },
              diseases: {
                include: { disease: true },
              },
            },
          },
        },
      });

      if (!crop) {
        return {
          status: false,
          statusCode: 404,
          data: null,
          msg: "Crop not found",
        };
      }

      return {
        status: true,
        statusCode: 200,
        data: crop,
        msg: "Crop data fetched successfully",
      };
    }

    if (cropId && varietyId && !userId && !sowingDate) {
      const crop = await prisma.crop.findUnique({ where: { id: cropId } });
      if (!crop) {
        return {
          status: false,
          statusCode: 404,
          data: null,
          msg: "Crop not found",
        };
      }

      const variety = await prisma.cropVariety.findFirst({
        where: { id: varietyId, cropId },
      });

      if (!variety) {
        return {
          status: false,
          statusCode: 404,
          data: null,
          msg: "Variety not found",
        };
      }

      const stages = await prisma.cropStageMaster.findMany({
        where: { cropId, varietyId },
        include: {
          popIcon: true,
          products: {
            include: { product: true },
          },
          diseases: {
            include: { disease: true },
          },
        },
      });

      return {
        status: true,
        statusCode: 200,
        data: {
          crop: { id: crop.id, name: crop.name },
          variety: { id: variety.id, name: variety.name },
          stages,
        },
        msg: "Crop stages fetched successfully",
      };
    }

    if (userId && cropId && varietyId && sowingDate) {
      const user = await prisma.user.findUnique({ where: { id: userId } });
      if (!user) {
        return {
          status: false,
          statusCode: 404,
          data: null,
          msg: "User not found",
        };
      }

      const crop = await prisma.crop.findUnique({ where: { id: cropId } });
      if (!crop) {
        return {
          status: false,
          statusCode: 404,
          data: null,
          msg: "Crop not found",
        };
      }

      const variety = await prisma.cropVariety.findFirst({
        where: { id: varietyId, cropId },
      });

      if (!variety) {
        return {
          status: false,
          statusCode: 404,
          data: null,
          msg: "Variety not found",
        };
      }

      const sowing = new Date(sowingDate);
      const today = new Date();
      sowing.setHours(0, 0, 0, 0);
      today.setHours(0, 0, 0, 0);

      const dat = Math.floor(
        (today.getTime() - sowing.getTime()) / (1000 * 60 * 60 * 24),
      );

      if (dat < 0) {
        return {
          status: false,
          statusCode: 400,
          data: null,
          msg: "Sowing date cannot be in the future",
        };
      }

      const currentStage = await prisma.cropStageMaster.findFirst({
        where: {
          cropId,
          varietyId,
          datStart: { lte: dat },
          datEnd: { gte: dat },
        },
        include: {
          popIcon: true,
          products: {
            include: { product: true },
          },
          diseases: {
            include: { disease: true },
          },
        },
      });

      if (!currentStage) {
        return {
          status: false,
          statusCode: 404,
          data: null,
          msg: `No active stage found for DAT: ${dat} days`,
        };
      }

      return {
        status: true,
        statusCode: 200,
        data: {
          user: { id: user.id, name: user.name },
          crop: { id: crop.id, name: crop.name },
          variety: { id: variety.id, name: variety.name },
          sowingDate,
          dat,
          currentStage,
        },
        msg: "Current stage fetched successfully",
      };
    }

    return {
      status: false,
      statusCode: 400,
      data: null,
      msg: "Invalid combination of parameters",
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
