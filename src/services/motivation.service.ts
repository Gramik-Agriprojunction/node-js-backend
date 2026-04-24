import { prisma } from "../prisma";

type MotivationType = "MOTIVATION" | "SALES_OVERVIEW";
type MotivationStatus = "ACTIVE" | "INACTIVE";

type UpsertBody = {
  id?: number;
  type?: MotivationType;
  title?: string;
  bannerText?: string;
  subtitle?: string;
  subText?: string;
  icon?: string;
  image?: string;
  sortOrder?: number;
  status?: MotivationStatus;
  userId?: number;
};

const motivationDelegate = () => (prisma as any).motivation;

export const listMotivations = async (query: any) => {
  const delegate = motivationDelegate();
  const page = Math.max(1, Number(query?.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(query?.limit) || 20));
  const skip = (page - 1) * limit;
  const type = String(query?.type ?? "").trim().toUpperCase();
  const status = String(query?.status ?? "").trim().toUpperCase();

  const where: any = {};
  if (type === "MOTIVATION" || type === "SALES_OVERVIEW") {
    where.type = type;
  }
  if (status === "ACTIVE" || status === "INACTIVE") {
    where.status = status;
  }

  const [items, total] = await Promise.all([
    delegate.findMany({
      where,
      skip,
      take: limit,
      orderBy: [{ type: "asc" }, { sortOrder: "asc" }, { id: "asc" }],
    }),
    delegate.count({ where }),
  ]);

  return {
    status: true,
    statusCode: 200,
    data: {
      items,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    },
    msg: "Motivation list",
  };
};

export const upsertMotivation = async (body: UpsertBody) => {
  const delegate = motivationDelegate();

  if (body.id) {
    const existing = await delegate.findUnique({ where: { id: body.id } });
    if (!existing) {
      return {
        status: false,
        statusCode: 404,
        data: null,
        msg: "Motivation not found",
      };
    }

    const updateData: any = {
      updatedBy: body.userId ?? null,
    };

    if (body.type !== undefined) updateData.type = body.type;
    if (body.title !== undefined) updateData.title = body.title;
    if (body.bannerText !== undefined) updateData.bannerText = body.bannerText;
    if (body.subtitle !== undefined || body.subText !== undefined) {
      updateData.subtitle = body.subtitle ?? body.subText;
    }
    if (body.icon !== undefined) updateData.icon = body.icon;
    if (body.image !== undefined) updateData.image = body.image;
    if (body.sortOrder !== undefined) updateData.sortOrder = body.sortOrder;
    if (body.status !== undefined) updateData.status = body.status;

    const updated = await delegate.update({
      where: { id: body.id },
      data: updateData,
    });
    return {
      status: true,
      statusCode: 200,
      data: updated,
      msg: "Motivation updated successfully",
    };
  }

  const createData: any = {
    type: body.type,
    title: body.title,
    bannerText: body.bannerText ?? null,
    subtitle: body.subtitle ?? body.subText ?? null,
    icon: body.icon ?? null,
    image: body.image,
    sortOrder: body.sortOrder ?? 0,
    status: body.status ?? "ACTIVE",
    createdBy: body.userId ?? null,
    updatedBy: body.userId ?? null,
  };
  const created = await delegate.create({ data: createData });
  return {
    status: true,
    statusCode: 201,
    data: created,
    msg: "Motivation created successfully",
  };
};

export const deleteMotivation = async (id: number) => {
  const delegate = motivationDelegate();
  const existing = await delegate.findUnique({ where: { id } });
  if (!existing) {
    return {
      status: false,
      statusCode: 404,
      data: null,
      msg: "Motivation not found",
    };
  }

  await delegate.delete({ where: { id } });
  return {
    status: true,
    statusCode: 200,
    data: null,
    msg: "Motivation deleted successfully",
  };
};
