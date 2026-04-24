import { prisma } from "../../prisma";
import {
  AddLandTreatmentObservationBody,
  CreateOrUpdateLandTreatmentBody,
} from "../../middleware/validations/landTreatment.validation";

const parseJsonOrNull = (raw: any) => {
  if (raw == null) return null;
  if (typeof raw === "string") {
    const t = raw.trim();
    if (!t) return null;
    try {
      return JSON.parse(t);
    } catch {
      return null;
    }
  }
  return raw;
};

const getOrCreateFarmerId = async (args: {
  farmerName: string;
  farmerMobile: string;
  createdById: number;
}) => {
  const existing = await prisma.user.findFirst({
    where: { mobile: args.farmerMobile, deletedAt: null },
    select: { id: true },
  });
  if (existing) return existing.id;

  const farmerRole = await prisma.role.findFirst({ where: { name: "FARMER" } });
  if (!farmerRole) throw new Error("Farmer role not configured");

  const created = await prisma.user.create({
    data: {
      name: args.farmerName,
      mobile: args.farmerMobile,
      roleId: farmerRole.id,
      status: "ACTIVE",
      createdBy: args.createdById,
    },
    select: { id: true },
  });
  return created.id;
};

const landTreatmentInclude = {
  farmer: { select: { id: true, name: true, mobile: true } },
  createdByUser: { select: { id: true, name: true, mobile: true } },
  product: { select: { id: true, name: true, observationDays: true } },
  crop: { select: { id: true, name: true } },
  observationEntries: {
    orderBy: { observationDay: "asc" as const },
  },
};

export const createOrUpdateLandTreatmentService = async (
  createdById: number,
  body: CreateOrUpdateLandTreatmentBody,
  initialLandImages: string[],
) => {
  try {
    const product = await (prisma as any).product.findUnique({
      where: { id: Number(body.productId) },
      select: { id: true, observationDays: true },
    });
    if (!product) {
      return { status: false, statusCode: 404, msg: "Product not found", data: null };
    }

    const crop = await (prisma as any).crop.findUnique({
      where: { id: Number(body.cropId) },
      select: { id: true },
    });
    if (!crop) {
      return { status: false, statusCode: 404, msg: "Crop not found", data: null };
    }

    const farmerId = await getOrCreateFarmerId({
      farmerName: body.farmerName,
      farmerMobile: body.farmerMobile,
      createdById,
    });

    const initialValues = parseJsonOrNull(body.initialLandValues);
    if (initialValues == null) {
      return {
        status: false,
        statusCode: 400,
        msg: "initialLandValues must be valid JSON string",
        data: null,
      };
    }

    const date = new Date(body.dateOfSowing);
    if (Number.isNaN(date.getTime())) {
      return { status: false, statusCode: 400, msg: "Invalid dateOfSowing", data: null };
    }

    if (body.demoId) {
      const existing = await (prisma as any).landTreatment.findFirst({
        where: { id: Number(body.demoId), createdBy: createdById },
        select: { id: true, initialLandImages: true },
      });
      if (!existing) {
        return { status: false, statusCode: 404, msg: "Land treatment not found", data: null };
      }

      const finalImages =
        initialLandImages.length > 0
          ? initialLandImages
          : ((existing as any).initialLandImages ?? []);

      const updated = await (prisma as any).landTreatment.update({
        where: { id: Number(body.demoId) },
        data: {
          farmerId,
          totalLandArea: Number(body.totalLandArea),
          treatedLandArea: Number(body.treatedLandArea),
          initialLandImages: finalImages,
          initialLandValues: initialValues,
          dateOfSowing: date,
          noOfDays: body.noOfDays ?? null,
          createdBy: createdById,
          productId: Number(body.productId),
          cropId: Number(body.cropId),
        },
        include: landTreatmentInclude,
      });

      return {
        status: true,
        statusCode: 200,
        msg: "Product trial updated successfully.",
        data: updated,
      };
    }

    if (initialLandImages.length === 0) {
      return {
        status: false,
        statusCode: 400,
        msg: "initialLandImages are required",
        data: null,
      };
    }

    const created = await (prisma as any).landTreatment.create({
      data: {
        farmerId,
        totalLandArea: Number(body.totalLandArea),
        treatedLandArea: Number(body.treatedLandArea),
        initialLandImages,
        initialLandValues: initialValues,
        dateOfSowing: date,
        noOfDays: body.noOfDays ?? null,
        createdBy: createdById,
        productId: Number(body.productId),
        cropId: Number(body.cropId),
      },
      include: landTreatmentInclude,
    });

    return {
      status: true,
      statusCode: 201,
      msg: "Product trial created successfully.",
      data: created,
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      msg: error?.message || "Internal server error",
      data: null,
    };
  }
};

export const addLandTreatmentObservationService = async (
  createdById: number,
  landTreatmentId: number,
  body: AddLandTreatmentObservationBody,
  observationImages: string[],
) => {
  try {
    const treatment = await (prisma as any).landTreatment.findFirst({
      where: { id: landTreatmentId, createdBy: createdById },
      select: { id: true, productId: true },
    });
    if (!treatment) {
      return { status: false, statusCode: 404, msg: "Land treatment not found", data: null };
    }

    const product = await (prisma as any).product.findUnique({
      where: { id: treatment.productId ?? undefined },
      select: { observationDays: true },
    });
    const allowedDays = Array.isArray((product as any)?.observationDays)
      ? ((product as any).observationDays as any[])
          .map((d) => Number(d))
          .filter((n) => Number.isFinite(n))
      : [];

    if (allowedDays.length > 0 && !allowedDays.includes(Number(body.observationDay))) {
      return {
        status: false,
        statusCode: 400,
        msg: `Invalid observationDay. Allowed: ${allowedDays.join(", ")}`,
        data: null,
      };
    }

    const obsDate = body.observationDate ? new Date(body.observationDate) : null;
    if (body.observationDate && obsDate && Number.isNaN(obsDate.getTime())) {
      return { status: false, statusCode: 400, msg: "Invalid observationDate", data: null };
    }

    const existing = await (prisma as any).landTreatmentObservation.findFirst({
      where: {
        demoId: landTreatmentId,
        observationDay: Number(body.observationDay),
      },
    });

    const imagesToUse =
      observationImages.length > 0
        ? observationImages
        : existing?.observationImages ?? null;

    if (existing) {
      const updated = await (prisma as any).landTreatmentObservation.update({
        where: { id: existing.id },
        data: {
          observationDate: obsDate ?? existing.observationDate,
          observationImages: imagesToUse,
          observationNotes: body.observationNotes ?? existing.observationNotes,
          fruit:
            body.fruit !== undefined && body.fruit !== null
              ? body.fruit
              : existing.fruit,
          seeds:
            body.seeds !== undefined && body.seeds !== null
              ? body.seeds
              : existing.seeds,
          flower:
            body.flower !== undefined && body.flower !== null
              ? body.flower
              : existing.flower,
          core:
            body.core !== undefined && body.core !== null
              ? body.core
              : existing.core,
        },
      });

      return {
        status: true,
        statusCode: 200,
        msg: "Observation updated successfully",
        data: updated,
      };
    }

    const created = await (prisma as any).landTreatmentObservation.create({
      data: {
        demoId: landTreatmentId,
        observationDay: Number(body.observationDay),
        observationDate: obsDate,
        observationImages: imagesToUse,
        observationNotes: body.observationNotes ?? null,
        fruit: body.fruit ?? null,
        seeds: body.seeds ?? null,
        flower: body.flower ?? null,
        core: body.core ?? null,
        createdBy: createdById,
      },
    });

    return {
      status: true,
      statusCode: 201,
      msg: "Observation added successfully",
      data: created,
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      msg: error?.message || "Internal server error",
      data: null,
    };
  }
};

export const getLandTreatmentListService = async (
  createdById: number,
  query: { page?: number; limit?: number },
) => {
  try {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(query.limit) || 10));
    const skip = (page - 1) * limit;

    const [items, total] = await Promise.all([
      (prisma as any).landTreatment.findMany({
        where: { createdBy: createdById },
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
        include: landTreatmentInclude,
      }),
      (prisma as any).landTreatment.count({ where: { createdBy: createdById } }),
    ]);

    return {
      status: true,
      statusCode: 200,
      msg: "Land treatments fetched successfully",
      data: {
        data: items,
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      msg: error?.message || "Failed to fetch land treatments",
      data: null,
    };
  }
};

