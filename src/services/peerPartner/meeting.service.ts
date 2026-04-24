import { prisma } from "../../prisma";
import { getImageUrl } from "../../config/helper";
import {
  CreateMeetingBody,
  UpdateMeetingBody,
} from "../../middleware/validations/meeting.validation";

const attendanceUserSelect = {
  id: true,
  name: true,
  mobile: true,
  email: true,
  status: true,
  isUserFormer: true,
  location: {
    select: {
      id: true,
      fullAddress: true,
      state: true,
      district: true,
      block: true,
      pin: true,
      village: true,
    },
  },
  land: {
    select: {
      id: true,
      lat: true,
      long: true,
      crop: true,
      sowingArea: true,
    },
  },
  userDetails: {
    select: {
      id: true,
      photo: true,
      shopName: true,
    },
  },
};

/** `YYYY-MM-DD` → UTC midnight for that calendar day. */
function parseQueryDateOnly(raw: unknown): Date | null {
  const s = String(raw ?? "").trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1;
  const d = Number(m[3]);
  if (![y, mo, d].every((n) => Number.isFinite(n))) return null;
  const dt = new Date(Date.UTC(y, mo, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== mo ||
    dt.getUTCDate() !== d
  ) {
    return null;
  }
  return dt;
}

/** Inclusive UTC calendar-day window on `createdAt` (upper bound exclusive `lt`). */
function buildCreatedAtRangeFilter(
  startDate?: string,
  endDate?: string,
): { gte?: Date; lt?: Date } | undefined {
  const start = parseQueryDateOnly(startDate);
  const end = parseQueryDateOnly(endDate);
  const nextUtcMidnight = (d: Date) => {
    const y = d.getUTCFullYear();
    const mo = d.getUTCMonth();
    const day = d.getUTCDate();
    return new Date(Date.UTC(y, mo, day + 1, 0, 0, 0, 0));
  };
  if (start && end) {
    let gte = start;
    let endDay = end;
    if (gte.getTime() > endDay.getTime()) {
      const t = gte;
      gte = endDay;
      endDay = t;
    }
    return { gte, lt: nextUtcMidnight(endDay) };
  }
  if (start) return { gte: start };
  if (end) return { lt: nextUtcMidnight(end) };
  return undefined;
}

const meetingInclude = {
  primaryAgenda: true,
  meetingType: true,
  associateCentre: true,
  compProducts: true,
  createdByUser: { select: { id: true, name: true, mobile: true } },
  attendances: {
    include: {
      user: { select: attendanceUserSelect },
    },
  },
};

function parseFarmerCropIds(raw: unknown): number[] {
  if (raw == null) return [];
  if (!Array.isArray(raw)) return [];
  return raw.map((x) => Number(x)).filter((n) => !Number.isNaN(n) && n > 0);
}

/** Replaces stored `farmerCrops` ID list with `{ id, name, icon }` per crop. Order preserved. */
async function enrichMeetingsWithCropDetails(
  rows: Record<string, any>[],
): Promise<void> {
  const ids = new Set<number>();
  for (const row of rows) {
    for (const id of parseFarmerCropIds(row.farmerCrops)) {
      ids.add(id);
    }
  }
  if (ids.size === 0) {
    for (const row of rows) {
      row.farmerCrops = [];
    }
    return;
  }

  const crops = await prisma.crop.findMany({
    where: { id: { in: [...ids] } },
    select: {
      id: true,
      name: true,
      icon: { select: { id: true, file: true, name: true } },
    },
  });
  const byId = new Map(crops.map((c) => [c.id, c]));

  for (const row of rows) {
    const order = parseFarmerCropIds(row.farmerCrops);
    row.farmerCrops = order.map((cropId) => {
      const c = byId.get(cropId);
      if (c) {
        return {
          id: c.id,
          name: c.name,
          icon: c.icon,
        };
      }
      return {
        id: cropId,
        name: null,
        icon: null,
        notFound: true,
      };
    });
  }
}

function shapeMeetingRow(m: Record<string, any>): Record<string, any> {
  const { createdByUser, attendances, status, ...rest } = m;
  const shaped: Record<string, any> = {
    ...rest,
    createdBy: createdByUser,
  };
  if (status != null) {
    shaped.meeting_status = status === "COMPLETE" ? "complete" : "pending";
  }
  if (Array.isArray(attendances)) {
    shaped.attendances = attendances.map((a: Record<string, any>) => {
      const { user, ...att } = a;
      return { ...att, farmer: user ?? null };
    });
  }
  return shaped;
}

async function enrichMeetingPayloadList(rows: Record<string, any>[]) {
  const shaped = rows.map((m) => shapeMeetingRow(m));
  await enrichMeetingsWithCropDetails(shaped);
  return shaped;
}

export const getMeetingListService = async (
  createdById: number,
  query: { page?: number; limit?: number; startDate?: string; endDate?: string },
): Promise<{
  status: boolean;
  statusCode: number;
  msg: string;
  data: {
    data: any[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  } | null;
}> => {
  try {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(query.limit) || 10));
    const skip = (page - 1) * limit;

    const createdAtRange = buildCreatedAtRangeFilter(
      query.startDate,
      query.endDate,
    );
    const where: {
      createdById: number;
      createdAt?: { gte?: Date; lt?: Date };
    } = {
      createdById,
      ...(createdAtRange ? { createdAt: createdAtRange } : {}),
    };

    const [meetings, total] = await Promise.all([
      prisma.meeting.findMany({
        where,
        orderBy: createdAtRange
          ? { createdAt: "desc" }
          : { date: "desc" },
        skip,
        take: limit,
        include: meetingInclude,
      }),
      prisma.meeting.count({ where }),
    ]);

    const data = await enrichMeetingPayloadList(
      meetings as Record<string, any>[],
    );

    return {
      status: true,
      statusCode: 200,
      msg: "Meetings fetched successfully",
      data: {
        data,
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
      msg: error?.message || "Failed to fetch meetings",
      data: null,
    };
  }
};

function resolveFarmersForSync(
  body: CreateMeetingBody,
): CreateMeetingBody["farmers"] {
  const fromIds =
    body.farmerIds !== undefined
      ? body.farmerIds.map((id) => ({ userId: id, avgCattle: null }))
      : undefined;

  if (body.farmers !== undefined && body.farmers.length > 0) {
    return body.farmers;
  }
  if (fromIds !== undefined) {
    return fromIds;
  }
  if (body.farmers !== undefined) {
    return body.farmers;
  }
  return undefined;
}

async function syncFarmerAttendancesForMeeting(
  meetingId: number,
  createdById: number,
  farmers: CreateMeetingBody["farmers"],
) {
  if (farmers === undefined) return;
  await prisma.farmerMeetingAttendance.deleteMany({ where: { meetingId } });
  if (!farmers.length) return;
  await prisma.farmerMeetingAttendance.createMany({
    data: farmers.map((f) => ({
      meetingId,
      userId: f.farmer_id ?? f.userId ?? null,
      farmerName: f.farmerName ?? null,
      mobileNumber: f.mobileNumber ?? null,
      land: f.land ?? null,
      attendance: f.attendance ?? "PRESENT",
      createdById,
      avgCattle: f.avgCattle ?? null,
    })),
  });
}

function buildUpdateBodyFromCreatePayload(
  body: CreateMeetingBody,
): UpdateMeetingBody {
  const { meetingId: _mid, farmers: _f, farmerIds: _farmerIds, ...rest } = body;
  return rest as UpdateMeetingBody;
}

async function insertMeetingRecord(
  body: CreateMeetingBody,
  createdById: number,
): Promise<{ status: boolean; statusCode: number; msg: string; data: any }> {
  const { meetingId: _m, farmers: _fa, farmerIds: _fi, ...b } = body;
  const date = new Date(b.date!);
  if (isNaN(date.getTime())) {
    return {
      status: false,
      statusCode: 400,
      msg: "Invalid date",
      data: null,
    };
  }

  const [meetingType, associateCentre] = await Promise.all([
    prisma.meetingType.findFirst({
      where: { id: b.meetingTypeId!, status: "ACTIVE" },
    }),
    prisma.associateMeetingCentre.findFirst({
      where: { id: b.associateCentreId!, status: "ACTIVE" },
    }),
  ]);

  if (!meetingType) {
    return {
      status: false,
      statusCode: 404,
      msg: "Meeting type not found",
      data: null,
    };
  }
  if (!associateCentre) {
    return {
      status: false,
      statusCode: 404,
      msg: "Associate centre not found",
      data: null,
    };
  }

  if (b.primaryAgendaId) {
    const primaryAgenda = await prisma.meetingAgenda.findFirst({
      where: { id: b.primaryAgendaId, status: "ACTIVE" },
    });
    if (!primaryAgenda) {
      return {
        status: false,
        statusCode: 404,
        msg: "Primary agenda not found",
        data: null,
      };
    }
  }
  if (b.compProductsId) {
    const compProducts = await prisma.meetingAgenda.findFirst({
      where: { id: b.compProductsId, status: "ACTIVE" },
    });
    if (!compProducts) {
      return {
        status: false,
        statusCode: 404,
        msg: "Comp products agenda not found",
        data: null,
      };
    }
  }

  const meeting = await prisma.meeting.create({
    data: {
      date,
      primaryAgendaId: b.primaryAgendaId ?? undefined,
      meetingTypeId: b.meetingTypeId!,
      associateCentreId: b.associateCentreId!,
      farmerCrops:
        b.farmerCrops && b.farmerCrops.length > 0 ? b.farmerCrops : undefined,
      pincode: b.pincode ?? undefined,
      state: b.state ?? undefined,
      district: b.district ?? undefined,
      block: b.block ?? undefined,
      village: b.village ?? undefined,
      meetingImages:
        b.meetingImages && b.meetingImages.length > 0
          ? b.meetingImages
          : undefined,
      createdById,
      compProductsId: b.compProductsId ?? undefined,
      avgCattle: b.avgCattle ?? undefined,
      ...(b.meeting_status !== undefined ? { status: b.meeting_status } : {}),
    },
    include: meetingInclude,
  });

  const [payload] = await enrichMeetingPayloadList([
    meeting as Record<string, any>,
  ]);
  return {
    status: true,
    statusCode: 201,
    msg: "Meeting created successfully",
    data: payload,
  };
}

/** `POST /create-meeting` — bina `meetingId` create; `meetingId` par update. `farmers` / `farmerIds` par attendance sync. */
export const createMeetingService = async (
  body: CreateMeetingBody,
  createdById: number,
): Promise<{ status: boolean; statusCode: number; msg: string; data: any }> => {
  try {
    const meetingIdToUpdate = body.meetingId;

    let meetingResult: {
      status: boolean;
      statusCode: number;
      msg: string;
      data: any;
    };

    if (meetingIdToUpdate != null) {
      meetingResult = await updateMeetingService(
        meetingIdToUpdate,
        createdById,
        buildUpdateBodyFromCreatePayload(body),
      );
    } else {
      const inserted = await insertMeetingRecord(body, createdById);
      if (!inserted.status) {
        return inserted;
      }
      meetingResult = inserted;
    }

    if (!meetingResult.status || meetingResult.data?.id == null) {
      return meetingResult;
    }

    const finalId = Number(meetingResult.data.id);
    const farmersPayload = resolveFarmersForSync(body);
    await syncFarmerAttendancesForMeeting(finalId, createdById, farmersPayload);

    if (farmersPayload === undefined) {
      return meetingResult;
    }

    const refreshed = await prisma.meeting.findFirst({
      where: { id: finalId },
      include: meetingInclude,
    });
    if (!refreshed) {
      return meetingResult;
    }
    const [payload] = await enrichMeetingPayloadList([
      refreshed as Record<string, any>,
    ]);
    return {
      status: true,
      statusCode: meetingResult.statusCode,
      msg: meetingResult.msg,
      data: payload,
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      msg: error?.message || "Failed to save meeting",
      data: null,
    };
  }
};

export const updateMeetingService = async (
  meetingId: number,
  createdById: number,
  body: UpdateMeetingBody,
): Promise<{ status: boolean; statusCode: number; msg: string; data: any }> => {
  try {
    const existing = await prisma.meeting.findFirst({
      where: { id: meetingId, createdById },
    });
    if (!existing) {
      return {
        status: false,
        statusCode: 404,
        msg: "Meeting not found",
        data: null,
      };
    }

    if (body.meetingTypeId != null) {
      const meetingType = await prisma.meetingType.findFirst({
        where: { id: body.meetingTypeId, status: "ACTIVE" },
      });
      if (!meetingType) {
        return {
          status: false,
          statusCode: 404,
          msg: "Meeting type not found",
          data: null,
        };
      }
    }
    if (body.associateCentreId != null) {
      const centre = await prisma.associateMeetingCentre.findFirst({
        where: { id: body.associateCentreId, status: "ACTIVE" },
      });
      if (!centre) {
        return {
          status: false,
          statusCode: 404,
          msg: "Associate centre not found",
          data: null,
        };
      }
    }
    if (body.primaryAgendaId != null) {
      const agenda = await prisma.meetingAgenda.findFirst({
        where: { id: body.primaryAgendaId, status: "ACTIVE" },
      });
      if (!agenda) {
        return {
          status: false,
          statusCode: 404,
          msg: "Primary agenda not found",
          data: null,
        };
      }
    }
    if (body.compProductsId != null) {
      const comp = await prisma.meetingAgenda.findFirst({
        where: { id: body.compProductsId, status: "ACTIVE" },
      });
      if (!comp) {
        return {
          status: false,
          statusCode: 404,
          msg: "Comp products agenda not found",
          data: null,
        };
      }
    }

    const updateData: Record<string, any> = {};
    if (body.date !== undefined) {
      const d = new Date(body.date);
      if (!isNaN(d.getTime())) updateData.date = d;
    }
    if (body.primaryAgendaId !== undefined)
      updateData.primaryAgendaId = body.primaryAgendaId;
    if (body.meetingTypeId !== undefined)
      updateData.meetingTypeId = body.meetingTypeId;
    if (body.associateCentreId !== undefined)
      updateData.associateCentreId = body.associateCentreId;
    if (body.farmerCrops !== undefined)
      updateData.farmerCrops =
        body.farmerCrops.length > 0 ? body.farmerCrops : null;
    if (body.pincode !== undefined) updateData.pincode = body.pincode;
    if (body.state !== undefined) updateData.state = body.state;
    if (body.district !== undefined) updateData.district = body.district;
    if (body.block !== undefined) updateData.block = body.block;
    if (body.village !== undefined) updateData.village = body.village;
    if (body.meetingImages !== undefined)
      updateData.meetingImages =
        body.meetingImages.length > 0 ? body.meetingImages : null;
    if (body.compProductsId !== undefined)
      updateData.compProductsId = body.compProductsId;
    if (body.avgCattle !== undefined) updateData.avgCattle = body.avgCattle;
    if (body.meeting_status !== undefined)
      updateData.status = body.meeting_status;

    let meeting;
    if (Object.keys(updateData).length === 0) {
      meeting = await prisma.meeting.findFirst({
        where: { id: meetingId, createdById },
        include: meetingInclude,
      });
      if (!meeting) {
        return {
          status: false,
          statusCode: 404,
          msg: "Meeting not found",
          data: null,
        };
      }
    } else {
      meeting = await prisma.meeting.update({
        where: { id: meetingId },
        data: updateData,
        include: meetingInclude,
      });
    }

    const [payload] = await enrichMeetingPayloadList([
      meeting as Record<string, any>,
    ]);
    return {
      status: true,
      statusCode: 200,
      msg: "Meeting updated successfully",
      data: payload,
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      msg: error?.message || "Failed to update meeting",
      data: null,
    };
  }
};

export const getAllMeetingListService = async (query: {
  page?: number;
  limit?: number;
}): Promise<{
  status: boolean;
  statusCode: number;
  msg: string;
  data: {
    data: any[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  } | null;
}> => {
  try {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(query.limit) || 10));
    const skip = (page - 1) * limit;

    const [meetings, total] = await Promise.all([
      prisma.meeting.findMany({
        orderBy: { date: "desc" },
        skip,
        take: limit,
        include: meetingInclude,
      }),
      prisma.meeting.count(),
    ]);

    const data = await enrichMeetingPayloadList(
      meetings as Record<string, any>[],
    );

    return {
      status: true,
      statusCode: 200,
      msg: "Meetings fetched successfully",
      data: {
        data,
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
      msg: error?.message || "Failed to fetch meetings",
      data: null,
    };
  }
};

export type MeetingDropdownData = {
  meetingAgendas: { id: number; agenda: string; status: string }[];
  meetingTypes: { id: number; type: string; status: string }[];
  associateMeetingCentres: { id: number; centreName: string; status: string }[];
  farmers: { id: number; name: string | null; mobile: string | null }[];
  crops: { id: number; name: string; icon: string | null }[];
  products: {
    id: number;
    name: string;
    category_id: number | null;
    variant_id: number | null;
    variant_name: string | null;
    image: string | null;
    variants: {
      variantId: number;
      unit: string | null;
      sellerPrice: number | null;
      originalPrice: number | null;
    }[];
  }[];
};

export const getMeetingDropdownDataService = async (
  createdById: number,
): Promise<{
  status: boolean;
  statusCode: number;
  msg: string;
  data: MeetingDropdownData | null;
}> => {
  try {
    if (!createdById) {
      return {
        status: false,
        statusCode: 401,
        msg: "Authorization required",
        data: null,
      };
    }

    const [ppUser, baseDropdowns] = await Promise.all([
      prisma.user.findUnique({
        where: { id: createdById },
        select: {
          isUserFormer: true,
          location: { select: { state: true } },
        },
      }),
      Promise.resolve(
        (async () => {
          const [
            meetingAgendas,
            meetingTypes,
            associateMeetingCentres,
            crops,
            farmers,
          ] = await Promise.all([
            prisma.meetingAgenda.findMany({
              where: { status: "ACTIVE" },
              orderBy: { id: "asc" },
              select: { id: true, agenda: true, status: true },
            }),
            prisma.meetingType.findMany({
              where: { status: "ACTIVE" },
              orderBy: { id: "asc" },
              select: { id: true, type: true, status: true },
            }),
            prisma.associateMeetingCentre.findMany({
              where: { status: "ACTIVE" },
              orderBy: { id: "asc" },
              select: { id: true, centreName: true, status: true },
            }),
            prisma.crop.findMany({
              where: { status: "ACTIVE" },
              orderBy: { id: "asc" },
              select: {
                id: true,
                name: true,
                icon: { select: { file: true } },
              },
            }),
            (async () => {
              const farmerRole = await prisma.role.findFirst({
                where: { name: "FARMER" },
                select: { id: true },
              });
              if (!farmerRole) return [];
              const items = await prisma.user.findMany({
                where: {
                  createdBy: createdById,
                  deletedAt: null,
                  roleId: farmerRole.id,
                },
                orderBy: { createdAt: "desc" },
                select: { id: true, name: true, mobile: true },
              });
              return items.map((u) => ({
                id: u.id,
                name:
                  u.name && u.mobile
                    ? `${String(u.name).trim()}(${String(u.mobile).trim()})`
                    : u.name
                      ? String(u.name).trim()
                      : null,
                mobile: u.mobile ?? null,
              }));
            })(),
          ]);

          return {
            meetingAgendas,
            meetingTypes,
            associateMeetingCentres,
            crops,
            farmers,
          };
        })(),
      ),
    ]);

    const stateFromLocationRaw = ppUser?.location?.state?.trim?.() ?? "";
    const candidateStates = [
      stateFromLocationRaw,
      stateFromLocationRaw.split(",")[0]?.trim(),
    ].filter((v): v is string => !!v);

    const normalize = (v: string) =>
      v.toLowerCase().replace(/\s+/g, " ").trim();
    const states = candidateStates.length
      ? await prisma.state.findMany({
          select: { id: true, name: true },
        })
      : [];

    const matchedState = states.find((s) => {
      const db = normalize(s.name);
      return candidateStates.some((c) => {
        const q = normalize(c);
        return db === q || db.includes(q) || q.includes(db);
      });
    });

    const resolvedStateId = matchedState?.id;
    const isUserFarmer = ppUser?.isUserFormer === true;

    const locationPricesSelect: any = {
      take: 1,
      orderBy: { id: "asc" },
      select: { sellerPrice: true, farmerPrice: true, discount: true },
    };
    if (resolvedStateId) {
      locationPricesSelect.where = { stateId: resolvedStateId };
    }

    // Match `/product` object shape (variants pricing depends on user's isUserFormer + state)
    const rawProducts = await prisma.product.findMany({
      where: { status: "ACTIVE" },
      orderBy: { id: "asc" },
      take: 50,
      select: {
        id: true,
        name: true,
        categoryId: true,
        thumbnail: { select: { file: true } },
        variants: {
          select: {
            id: true,
            sku: true,
            variantValues: {
              select: {
                attributeValue: { select: { name: true } },
              },
            },
            locationPrices: locationPricesSelect,
          },
        },
      },
    });

    const products = rawProducts.map((p: any) => {
      const image = getImageUrl(p.thumbnail?.file);
      const variants = (p.variants ?? []).map((v: any) => {
        const loc = v.locationPrices?.[0] ?? null;
        const packSize =
          v.variantValues
            ?.map((vv: any) => vv.attributeValue?.name)
            .filter(Boolean)
            .join(" ") ||
          v.sku ||
          "";

        const baseRaw = isUserFarmer
          ? (loc?.farmerPrice ?? loc?.sellerPrice ?? null)
          : (loc?.sellerPrice ?? loc?.farmerPrice ?? null);

        const base = baseRaw != null ? Number(baseRaw) : null;
        const disc = loc?.discount != null ? Number(loc.discount) : 0;
        const sellerPrice = base;
        const originalPrice = base != null ? Math.max(base - disc, 0) : null;

        return {
          variantId: v.id,
          unit: packSize || null,
          sellerPrice,
          originalPrice,
        };
      });

      const first = variants[0] ?? null;
      return {
        id: p.id,
        name: p.name,
        category_id: p.categoryId ?? null,
        variant_id: first?.variantId ?? null,
        variant_name: first?.unit ?? null,
        image,
        variants,
      };
    });

    return {
      status: true,
      statusCode: 200,
      msg: "Meeting dropdown data fetched successfully",
      data: {
        meetingAgendas: baseDropdowns.meetingAgendas,
        meetingTypes: baseDropdowns.meetingTypes,
        associateMeetingCentres: baseDropdowns.associateMeetingCentres,
        farmers: baseDropdowns.farmers,
        crops: baseDropdowns.crops.map((c: any) => ({
          id: c.id,
          name: c.name,
          icon: getImageUrl(c?.icon?.file, true),
        })),
        products,
      },
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      msg: error?.message || "Failed to fetch meeting dropdown data",
      data: null,
    };
  }
};
