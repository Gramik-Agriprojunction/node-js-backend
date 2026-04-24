import { prisma } from "../prisma";

const getPagination = (query: any) => {
  const page = Math.max(1, parseInt(String(query?.page ?? "1"), 10) || 1);
  const limit = Math.min(
    100,
    Math.max(1, parseInt(String(query?.limit ?? "10"), 10) || 10),
  );
  const offset = (page - 1) * limit;

  return { page, limit, offset };
};

const normalizePhoneCandidates = (mobile: string | null | undefined) => {
  const raw = String(mobile ?? "").trim();
  const digits = raw.replace(/\D/g, "");
  const local10 = digits.length > 10 ? digits.slice(-10) : digits;

  return [...new Set([raw, digits, local10, local10 ? `+91${local10}` : ""])].filter(
    Boolean,
  );
};

const tableExists = async (tableName: string) => {
  const result = await prisma.$queryRaw<Array<{ exists: boolean }>>`
    SELECT EXISTS (
      SELECT 1
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name = ${tableName}
    ) AS "exists"
  `;

  return result[0]?.exists === true;
};

export const getAdminRecentCallLogsService = async (
  userId: number,
  query: any,
) => {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, mobile: true },
  });

  if (!user) {
    return {
      status: false,
      statusCode: 404,
      data: null,
      msg: "User not found",
    };
  }

  const candidateTable = (await tableExists("call_histories"))
    ? "call_histories"
    : (await tableExists("call_history"))
      ? "call_history"
      : null;

  if (!candidateTable) {
    return {
      status: false,
      statusCode: 404,
      data: null,
      msg: "Call history table not found",
    };
  }

  const { page, limit, offset } = getPagination(query);
  const phoneCandidates = normalizePhoneCandidates(user.mobile);

  if (!phoneCandidates.length) {
    return {
      status: true,
      statusCode: 200,
      data: {
        data: [],
        meta: { total: 0, page, limit, totalPages: 0 },
      },
      msg: "Data retrieved successfully.",
    };
  }

  const placeholders = phoneCandidates.map(() => "?").join(", ");
  const listSql = `
    SELECT *
    FROM "${candidateTable}"
    WHERE "customer_number" IN (${placeholders})
    ORDER BY "id" DESC
    LIMIT ? OFFSET ?
  `;
  const countSql = `
    SELECT COUNT(*)::int AS total
    FROM "${candidateTable}"
    WHERE "customer_number" IN (${placeholders})
  `;

  const [rows, countRows] = await Promise.all([
    prisma.$queryRawUnsafe<any[]>(listSql, ...phoneCandidates, limit, offset),
    prisma.$queryRawUnsafe<Array<{ total: number }>>(countSql, ...phoneCandidates),
  ]);

  const total = Number(countRows[0]?.total ?? 0);

  return {
    status: true,
    statusCode: 200,
    data: {
      data: rows,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    },
    msg: "Data retrieved successfully.",
  };
};

export const getAdminRecentExotelCallLogsService = async (
  userId: number,
  query: any,
) => {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, mobile: true },
  });

  if (!user) {
    return {
      status: false,
      statusCode: 404,
      data: null,
      msg: "User not found",
    };
  }

  const exotelExists = await tableExists("exotel_call_history");
  const campaignsExist = await tableExists("campaigns");

  if (!exotelExists || !campaignsExist) {
    return {
      status: false,
      statusCode: 404,
      data: null,
      msg: "Exotel call history tables not found",
    };
  }

  const { page, limit, offset } = getPagination(query);
  const phoneCandidates = normalizePhoneCandidates(user.mobile);
  const cleaned = phoneCandidates.find((value) => /^\d{10}$/.test(value)) ?? "";

  if (!cleaned) {
    return {
      status: true,
      statusCode: 200,
      data: {
        data: [],
        meta: { total: 0, page, limit, totalPages: 0 },
      },
      msg: "Data retrieved successfully.",
    };
  }

  const listSql = `
    SELECT
      ech.id,
      agent.id AS "agentId",
      agent.name AS "agentName",
      customer.id AS "customer_id",
      ech.phone,
      COALESCE(customer.name, 'Farmer Not Onboarded') AS "customer_name",
      campaigns.name AS "campaign_name",
      ech."dialedTime",
      ech."recordingFileUrl",
      ech."callType",
      ech."systemDisposition",
      ROUND(COALESCE(ech."talkTime", 0)::numeric / 60000, 2) AS "talk_time_minutes"
    FROM exotel_call_history ech
    JOIN campaigns
      ON campaigns."campaignId" = ech."campaignID"
    JOIN users agent
      ON agent.email = ech."agentId"
    LEFT JOIN users customer
      ON REPLACE(COALESCE(customer.mobile, ''), '+91', '') = REPLACE(COALESCE(ech.phone, ''), '+91', '')
    WHERE ech.phone LIKE ?
    ORDER BY ech."dialedTime" DESC
    LIMIT ? OFFSET ?
  `;

  const countSql = `
    SELECT COUNT(*)::int AS total
    FROM exotel_call_history ech
    JOIN campaigns
      ON campaigns."campaignId" = ech."campaignID"
    JOIN users agent
      ON agent.email = ech."agentId"
    LEFT JOIN users customer
      ON REPLACE(COALESCE(customer.mobile, ''), '+91', '') = REPLACE(COALESCE(ech.phone, ''), '+91', '')
    WHERE ech.phone LIKE ?
  `;

  const likeValue = `%${cleaned}%`;
  const [rows, countRows] = await Promise.all([
    prisma.$queryRawUnsafe<any[]>(listSql, likeValue, limit, offset),
    prisma.$queryRawUnsafe<Array<{ total: number }>>(countSql, likeValue),
  ]);

  const total = Number(countRows[0]?.total ?? 0);

  return {
    status: true,
    statusCode: 200,
    data: {
      data: rows,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    },
    msg: "Data retrieved successfully.",
  };
};
