import { prisma } from "../prisma";
import { Prisma, CommissionType } from "@prisma/client";
import {
  PaginationResult,
  PaginationParams,
  CreateTargetBody,
  UpdateTargetBody,
} from "../types/targetDto";

let targetColumnsCache: Set<string> | null = null;

const getTargetColumns = async (): Promise<Set<string>> => {
  if (targetColumnsCache) return targetColumnsCache;
  const rows = await prisma.$queryRaw<Array<{ column_name: string }>>(
    Prisma.sql`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_name = 'targets'
    `,
  );
  targetColumnsCache = new Set(
    rows.map((r) => String(r.column_name ?? "").trim()).filter(Boolean),
  );
  return targetColumnsCache;
};

const hasTargetColumn = (columns: Set<string>, column: string): boolean =>
  columns.has(column);

const toOptionalNumber = (value: unknown): number | null | undefined => {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return undefined;
  return n;
};

const applyTargetBreakdownFields = (
  columns: Set<string>,
  data: Record<string, any>,
  body: any,
) => {
  const mapping: Array<{
    column: string;
    dbColumn:
      | "connection_target"
      | "my_agri_input_target"
      | "my_cattle_feed_target"
      | "agri_input_commission"
      | "cattle_feed_commission"
      | "connection_agri_input_target"
      | "connection_cattle_feed_target";
    prismaKey:
      | "connectionTarget"
      | "myAgriInputTarget"
      | "myCattleFeedTarget"
      | "agriInputCommission"
      | "cattleFeedCommission"
      | "connectionAgriInputTarget"
      | "connectionCattleFeedTarget";
  }> = [
    { column: "connectionTarget", dbColumn: "connection_target", prismaKey: "connectionTarget" },
    { column: "myAgriInputTarget", dbColumn: "my_agri_input_target", prismaKey: "myAgriInputTarget" },
    { column: "myCattleFeedTarget", dbColumn: "my_cattle_feed_target", prismaKey: "myCattleFeedTarget" },
    { column: "agriInputCommission", dbColumn: "agri_input_commission", prismaKey: "agriInputCommission" },
    { column: "cattleFeedCommission", dbColumn: "cattle_feed_commission", prismaKey: "cattleFeedCommission" },
    {
      column: "connectionAgriInputTarget",
      dbColumn: "connection_agri_input_target",
      prismaKey: "connectionAgriInputTarget",
    },
    {
      column: "connectionCattleFeedTarget",
      dbColumn: "connection_cattle_feed_target",
      prismaKey: "connectionCattleFeedTarget",
    },
  ];

  for (const { column, dbColumn, prismaKey } of mapping) {
    if (!hasTargetColumn(columns, dbColumn)) continue;
    const next = toOptionalNumber(body?.[column]);
    if (next === undefined) continue;
    data[prismaKey] = next;
  }
};

const MONTH_INDEX: Record<string, number> = {
  january: 0,
  february: 1,
  march: 2,
  april: 3,
  may: 4,
  june: 5,
  july: 6,
  august: 7,
  september: 8,
  october: 9,
  november: 10,
  december: 11,
};

const toMonthStartDate = (
  value?: string | Date,
  year?: number,
): Date | null => {
  if (!value) return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), 1));
  }
  const raw = String(value).trim();
  if (!raw) return null;

  const monthIndex = MONTH_INDEX[raw.toLowerCase()];
  if (monthIndex !== undefined) {
    const resolvedYear =
      Number.isFinite(Number(year)) && Number(year) > 0
        ? Number(year)
        : new Date().getUTCFullYear();
    return new Date(Date.UTC(resolvedYear, monthIndex, 1));
  }

  const direct = new Date(raw);
  if (!Number.isNaN(direct.getTime())) {
    return new Date(Date.UTC(direct.getUTCFullYear(), direct.getUTCMonth(), 1));
  }

  if (/^\d{4}-\d{2}$/.test(raw)) {
    const [y, m] = raw.split("-");
    return new Date(Date.UTC(Number(y), Number(m) - 1, 1));
  }

  return null;
};

const toCommissionType = (
  value?: string | CommissionType,
): CommissionType | undefined => {
  if (!value) return undefined;
  const normalized = String(value).trim().toUpperCase();
  if (normalized === "PERCENTAGE") return "PERCENTAGE";
  if (normalized === "FLAT" || normalized === "FIXED") return "FLAT";
  return undefined;
};

const getNextMonthDate = (monthStart: Date): Date =>
  new Date(
    Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() + 1, 1),
  );

const formatMetricType = (value: unknown): string | null => {
  const normalized = String(value ?? "")
    .trim()
    .replace(/[_-]+/g, " ")
    .toLowerCase();
  return normalized || null;
};

const withMissionType = <T extends Record<string, any>>(target: T): T => ({
  ...target,
  type: formatMetricType(target?.metricType),
  missionType: formatMetricType(target?.metricType),
});

const getTargetIncentiveEarnedMap = async (
  db: typeof prisma,
  targetIds: number[],
  columns: Set<string>,
) => {
  if (!hasTargetColumn(columns, "incentive_earned") || !targetIds.length) {
    return new Map<number, number | null>();
  }

  const rows = await db.$queryRaw<
    Array<{ id: number; incentiveEarned: number | null }>
  >(Prisma.sql`
    SELECT "id", "incentive_earned" AS "incentiveEarned"
    FROM "targets"
    WHERE "id" IN (${Prisma.join(targetIds)})
  `);

  return new Map(
    rows.map((row) => [Number(row.id), row.incentiveEarned ?? 0]),
  );
};

const setTargetIncentiveEarnedCompat = async (
  db: typeof prisma,
  targetId: number,
  incentiveEarned: number | null | undefined,
  columns: Set<string>,
) => {
  if (!hasTargetColumn(columns, "incentive_earned")) return;

  await db.$executeRaw(Prisma.sql`
    UPDATE "targets"
    SET "incentive_earned" = ${incentiveEarned ?? 0}
    WHERE "id" = ${targetId}
  `);
};

const monthNameToNumber: Record<string, string> = {
  january: "01",
  february: "02",
  march: "03",
  april: "04",
  may: "05",
  june: "06",
  july: "07",
  august: "08",
  september: "09",
  october: "10",
  november: "11",
  december: "12",
};

export const findAll = async (
  params: PaginationParams = {},
): Promise<PaginationResult<any>> => {
  const {
    page = "1",
    limit = "10",
    search,
    month,
    year,
    roleId,
    userId,
  } = params;

  const pageNum = Math.max(1, parseInt(page as string) || 1);
  const limitNum = Math.min(100, Math.max(1, parseInt(limit as string) || 10));
  const skip = (pageNum - 1) * limitNum;

  const columns = await getTargetColumns();
  const where: Prisma.TargetWhereInput = {};
  
  if (month) {
    const normalizedMonth =
      monthNameToNumber[month.toString().toLowerCase()] ?? month;
    const targetYear = year ? Number(year) : new Date().getFullYear();
    const monthNum = parseInt(normalizedMonth) - 1;

    const monthStart = new Date(targetYear, monthNum, 1);
    const monthEnd = new Date(targetYear, monthNum + 1, 1);

    where.month = {
      gte: monthStart,
      lt: monthEnd,
    };
  }

  if (
    year &&
    Number.isFinite(Number(year)) &&
    hasTargetColumn(columns, "year")
  ) {
    where.year = Number(year);
  }

  if (roleId) where.roleId = parseInt(roleId as string);
  if (userId) where.userId = parseInt(userId as string);

  if (search) {
    where.OR = [{ user: { name: { contains: search, mode: "insensitive" } } }];
  }

  const select: any = {
    id: true,
    userId: true,
    roleId: true,
    month: true,
    target: true,
    achievedTarget: true,
    commission: true,
    commissionType: true,
    createdAt: true,
    createdBy: true,
    updatedAt: true,
    user: { select: { id: true, name: true, email: true } },
    role: { select: { id: true, name: true } },
  };
  if (hasTargetColumn(columns, "year")) select.year = true;
  if (hasTargetColumn(columns, "metric_type")) select.metricType = true;
  if (hasTargetColumn(columns, "target_type")) select.targetType = true;
  if (hasTargetColumn(columns, "order_target")) select.orderTarget = true;
  if (hasTargetColumn(columns, "connection_target")) select.connectionTarget = true;
  if (hasTargetColumn(columns, "my_agri_input_target")) select.myAgriInputTarget = true;
  if (hasTargetColumn(columns, "my_cattle_feed_target")) select.myCattleFeedTarget = true;
  if (hasTargetColumn(columns, "agri_input_commission")) select.agriInputCommission = true;
  if (hasTargetColumn(columns, "cattle_feed_commission")) select.cattleFeedCommission = true;
  if (hasTargetColumn(columns, "connection_agri_input_target"))
    select.connectionAgriInputTarget = true;
  if (hasTargetColumn(columns, "connection_cattle_feed_target"))
    select.connectionCattleFeedTarget = true;
  if (hasTargetColumn(columns, "extra_percentage"))
    select.extraPercentage = true;
  if (hasTargetColumn(columns, "fixed_reward")) select.fixedReward = true;

  const [data, total] = await Promise.all([
    prisma.target.findMany({
      where,
      skip,
      take: limitNum,
      orderBy: { id: "desc" },
      select,
    }),
    prisma.target.count({ where }),
  ]);

  const incentiveEarnedMap = await getTargetIncentiveEarnedMap(
    prisma,
    Array.isArray(data) ? data.map((item) => Number(item.id)) : [],
    columns,
  );

  return {
    data: Array.isArray(data)
      ? data.map((item) =>
          withMissionType({
            ...(item as any),
            incentiveEarned: incentiveEarnedMap.get(Number(item.id)) ?? 0,
          }),
        )
      : data,
    meta: {
      total,
      page: pageNum,
      limit: limitNum,
      totalPages: Math.ceil(total / limitNum),
    },
  };
};

export const findOne = async (id: number) => {
  const columns = await getTargetColumns();
  const select: any = {
    id: true,
    userId: true,
    roleId: true,
    month: true,
    target: true,
    achievedTarget: true,
    commission: true,
    commissionType: true,
    createdAt: true,
    createdBy: true,
    updatedAt: true,
  };
  if (hasTargetColumn(columns, "year")) select.year = true;
  if (hasTargetColumn(columns, "metric_type")) select.metricType = true;
  if (hasTargetColumn(columns, "target_type")) select.targetType = true;
  if (hasTargetColumn(columns, "order_target")) select.orderTarget = true;
  if (hasTargetColumn(columns, "connection_target")) select.connectionTarget = true;
  if (hasTargetColumn(columns, "my_agri_input_target")) select.myAgriInputTarget = true;
  if (hasTargetColumn(columns, "my_cattle_feed_target")) select.myCattleFeedTarget = true;
  if (hasTargetColumn(columns, "agri_input_commission")) select.agriInputCommission = true;
  if (hasTargetColumn(columns, "cattle_feed_commission")) select.cattleFeedCommission = true;
  if (hasTargetColumn(columns, "connection_agri_input_target"))
    select.connectionAgriInputTarget = true;
  if (hasTargetColumn(columns, "connection_cattle_feed_target"))
    select.connectionCattleFeedTarget = true;
  if (hasTargetColumn(columns, "extra_percentage"))
    select.extraPercentage = true;
  if (hasTargetColumn(columns, "fixed_reward")) select.fixedReward = true;

  const target = await prisma.target.findUnique({
    where: { id },
    select,
  });

  if (!target) {
    return {
      status: false,
      statusCode: 404,
      data: null,
      msg: "Target not found",
    };
  }

  const incentiveEarnedMap = await getTargetIncentiveEarnedMap(
    prisma,
    [id],
    columns,
  );

  return {
    status: true,
    statusCode: 200,
    data: withMissionType({
      ...(target as any),
      incentiveEarned: incentiveEarnedMap.get(id) ?? 0,
    }),
    msg: "Target fetched",
  };
};

export const create = async (body: CreateTargetBody) => {
  try {
    const columns = await getTargetColumns();
    const normalizedTargetType =
      toCommissionType(body.targetType) ??
      toCommissionType(body.commissionType) ??
      "PERCENTAGE";

    const resolvedTarget =
      body.target !== undefined
        ? Number(body.target)
        : Number(body.orderTarget);
    const resolvedCommission =
      body.commission !== undefined
        ? Number(body.commission)
        : Number(body.fixedReward ?? 0);

    if (!Number.isFinite(resolvedTarget) || resolvedTarget <= 0) {
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: "target/orderTarget must be greater than 0",
      };
    }

    if (!Number.isFinite(resolvedCommission) || resolvedCommission < 0) {
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: "commission must be 0 or greater",
      };
    }

    const monthStart = toMonthStartDate(body.month, body.year);
    if (!monthStart) {
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: "Invalid month format",
      };
    }

    const resolvedMetricType = hasTargetColumn(columns, "metric_type")
      ? String(body.metricType ?? "orders")
      : undefined;

    const existingWhere: any = {
      userId: body.userId,
      month: {
        gte: monthStart,
        lt: getNextMonthDate(monthStart),
      },
      ...(hasTargetColumn(columns, "target_type")
        ? { targetType: normalizedTargetType }
        : { commissionType: normalizedTargetType }),
      ...(hasTargetColumn(columns, "metric_type")
        ? { metricType: resolvedMetricType }
        : {}),
    };

    const existing = await prisma.target.findFirst({
      where: existingWhere,
      select: { id: true },
    });

    if (existing) {
      return {
        status: false,
        statusCode: 409,
        data: null,
        msg: `Target already exists for this user, month, metric (${resolvedMetricType ?? "default"}) and commission type (${normalizedTargetType})`,
      };
    }

    const createData: any = {
      userId: body.userId,
      roleId: body.roleId,
      month: monthStart,
      target: resolvedTarget,
      achievedTarget: body.achievedTarget ?? null,
      commission: resolvedCommission,
      commissionType: normalizedTargetType,
      createdBy: Number(body.addedId),
    };
    if (hasTargetColumn(columns, "year"))
      createData.year = body.year ?? monthStart.getUTCFullYear();
    if (hasTargetColumn(columns, "metric_type"))
      createData.metricType = resolvedMetricType ?? "orders";
    if (hasTargetColumn(columns, "target_type"))
      createData.targetType = normalizedTargetType;
    if (hasTargetColumn(columns, "order_target")) {
      createData.orderTarget =
        body.orderTarget !== undefined
          ? Number(body.orderTarget)
          : resolvedTarget;
    }
    if (hasTargetColumn(columns, "extra_percentage")) {
      createData.extraPercentage =
        body.extraPercentage !== undefined && body.extraPercentage !== null
          ? Number(body.extraPercentage)
          : null;
    }
    if (hasTargetColumn(columns, "fixed_reward")) {
      createData.fixedReward =
        body.fixedReward !== undefined ? Number(body.fixedReward) : null;
    }

    applyTargetBreakdownFields(columns, createData, body as any);

    const target = await prisma.target.create({
      data: createData,
    });
    if (body.incentiveEarned !== undefined) {
      await setTargetIncentiveEarnedCompat(
        prisma,
        target.id,
        Number(body.incentiveEarned ?? 0),
        columns,
      );
    }
    const savedTarget = await prisma.target.findUnique({
      where: { id: target.id },
    });
    const incentiveEarnedMap = await getTargetIncentiveEarnedMap(
      prisma,
      [target.id],
      columns,
    );

    return {
      status: true,
      statusCode: 201,
      data: {
        ...withMissionType((savedTarget ?? target) as any),
        incentiveEarned: incentiveEarnedMap.get(target.id) ?? 0,
        isSaved: true,
      },
      msg: "Target created successfully",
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

export const update = async (id: number, body: UpdateTargetBody) => {
  try {
    const columns = await getTargetColumns();
    const targetExists = await prisma.target.findUnique({
      where: { id },
      select: {
        id: true,
        userId: true,
        roleId: true,
        month: true,
        commissionType: true,
        ...(hasTargetColumn(columns, "year") ? { year: true } : {}),
        ...(hasTargetColumn(columns, "metric_type")
          ? { metricType: true }
          : {}),
        ...(hasTargetColumn(columns, "target_type")
          ? { targetType: true }
          : {}),
      } as any,
    });

    if (!targetExists) {
      return {
        status: false,
        statusCode: 404,
        data: null,
        msg: "Target not found",
      };
    }
    const existingTarget: any = targetExists;

    const nextUserId = body.userId ?? existingTarget.userId;
    const nextYear =
      body.year ??
      (hasTargetColumn(columns, "year")
        ? (existingTarget.year ?? undefined)
        : undefined);
    const nextMonthStart =
      body.month !== undefined
        ? toMonthStartDate(body.month, nextYear)
        : new Date(
            Date.UTC(
              existingTarget.month.getUTCFullYear(),
              existingTarget.month.getUTCMonth(),
              1,
            ),
          );

    if (body.month !== undefined && !nextMonthStart) {
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: "Invalid month format",
      };
    }

    const normalizedTargetType =
      toCommissionType(body.targetType) ??
      toCommissionType(body.commissionType) ??
      (existingTarget.targetType as CommissionType | undefined) ??
      existingTarget.commissionType;
    const nextMetricType = hasTargetColumn(columns, "metric_type")
      ? String(body.metricType ?? existingTarget.metricType ?? "orders")
      : undefined;

    if (nextMonthStart) {
      const duplicateWhere: any = {
        userId: nextUserId,
        month: {
          gte: nextMonthStart,
          lt: getNextMonthDate(nextMonthStart),
        },
        NOT: { id },
        ...(hasTargetColumn(columns, "target_type")
          ? { targetType: normalizedTargetType }
          : { commissionType: normalizedTargetType }),
        ...(hasTargetColumn(columns, "metric_type")
          ? { metricType: nextMetricType }
          : {}),
      };

      const duplicate = await prisma.target.findFirst({
        where: duplicateWhere,
        select: { id: true },
      });

      if (duplicate) {
        return {
          status: false,
          statusCode: 409,
          data: null,
          msg: `Target already exists for this user, month, metric (${nextMetricType ?? "default"}) and commission type (${normalizedTargetType})`,
        };
      }
    }

    const updateData: any = {
      ...(body.userId !== undefined && {
        user: { connect: { id: Number(body.userId) } },
      }),
      ...(body.roleId !== undefined && {
        role: { connect: { id: Number(body.roleId) } },
      }),
      ...(nextMonthStart && { month: nextMonthStart }),
      ...(body.target !== undefined && { target: body.target }),
      ...(body.commission !== undefined &&
        body.commission !== null && { commission: body.commission }),
      ...(body.commissionType !== undefined &&
        toCommissionType(body.commissionType) !== undefined && {
          commissionType: toCommissionType(
            body.commissionType,
          ) as CommissionType,
        }),
      achievedTarget:
        body.achievedTarget !== undefined ? body.achievedTarget : undefined,
    };

    if (hasTargetColumn(columns, "year") && body.year !== undefined) {
      updateData.year = Number(body.year);
    }
    if (
      hasTargetColumn(columns, "metric_type") &&
      body.metricType !== undefined
    ) {
      updateData.metricType = body.metricType;
    }
    if (
      hasTargetColumn(columns, "target_type") &&
      normalizedTargetType !== undefined
    ) {
      updateData.targetType = normalizedTargetType;
      updateData.commissionType = normalizedTargetType;
    }
    if (
      hasTargetColumn(columns, "order_target") &&
      body.orderTarget !== undefined
    ) {
      updateData.orderTarget = Number(body.orderTarget);
    }
    if (
      hasTargetColumn(columns, "extra_percentage") &&
      body.extraPercentage !== undefined
    ) {
      updateData.extraPercentage =
        body.extraPercentage === null ? null : Number(body.extraPercentage);
    }
    if (
      hasTargetColumn(columns, "fixed_reward") &&
      body.fixedReward !== undefined
    ) {
      updateData.fixedReward = body.fixedReward;
    }

    applyTargetBreakdownFields(columns, updateData, body as any);

    const target = await prisma.target.update({
      where: { id },
      data: updateData,
    });
    if (body.incentiveEarned !== undefined) {
      await setTargetIncentiveEarnedCompat(
        prisma,
        target.id,
        Number(body.incentiveEarned ?? 0),
        columns,
      );
    }
    const savedTarget = await prisma.target.findUnique({
      where: { id: target.id },
    });
    const incentiveEarnedMap = await getTargetIncentiveEarnedMap(
      prisma,
      [target.id],
      columns,
    );

    return {
      status: true,
      statusCode: 200,
      data: {
        ...withMissionType((savedTarget ?? target) as any),
        incentiveEarned: incentiveEarnedMap.get(target.id) ?? 0,
        isSaved: true,
      },
      msg: "Target updated successfully",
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

export const remove = async (id: number) => {
  try {
    const existing = await prisma.target.findUnique({ where: { id } });

    if (!existing) {
      return {
        status: false,
        statusCode: 404,
        data: null,
        msg: "Target not found",
      };
    }

    await prisma.target.delete({ where: { id } });

    return {
      status: true,
      statusCode: 200,
      data: null,
      msg: "Target deleted successfully",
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
