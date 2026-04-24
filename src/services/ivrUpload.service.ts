import { Prisma } from "@prisma/client";
import { prisma } from "../prisma";
import { parseDateRange } from "./ivr.service";
import {
  buildMsisdnList,
  pushPhonesToAmeyoInBatches,
  pushPhonesToExotelInBatches,
} from "./ivrExotel.service";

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

const columnExists = async (tableName: string, columnName: string) => {
  const result = await prisma.$queryRaw<Array<{ exists: boolean }>>`
    SELECT EXISTS (
      SELECT 1
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = ${tableName}
        AND column_name = ${columnName}
    ) AS "exists"
  `;
  return result[0]?.exists === true;
};

function asNonEmptyString(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const s = v.trim();
  return s.length ? s : undefined;
}

function asStringArray(v: unknown): string[] | undefined {
  if (v == null) return undefined;
  if (Array.isArray(v)) {
    const a = v.map((x) => String(x).trim()).filter(Boolean);
    return a.length ? a : undefined;
  }
  if (typeof v === "string" && v.trim()) return [v.trim()];
  return undefined;
}

function parseNotBoardedRange(body: Record<string, unknown>): { start: Date; end: Date } {
  const dateStr = asNonEmptyString(body.date);
  if (dateStr) {
    const parts = dateStr.split(/\s*[-–—]\s*/).map((p) => p.trim());
    if (parts.length >= 2) {
      const a = new Date(`${parts[0]}T00:00:00.000Z`);
      const b = new Date(`${parts[1]}T23:59:59.999Z`);
      if (!Number.isNaN(a.getTime()) && !Number.isNaN(b.getTime())) {
        return { start: a, end: b };
      }
    }
  }
  return parseDateRange(body);
}

function truthyFlag(v: unknown): boolean {
  if (v === true || v === 1) return true;
  if (typeof v === "string") {
    const s = v.trim().toLowerCase();
    return s === "1" || s === "true" || s === "yes";
  }
  if (typeof v === "number" && v > 0) return true;
  return false;
}

export async function uploadStaticIvrFromUsers(body: Record<string, unknown>) {
  const campaignName = asNonEmptyString(body.campaign_name);
  const audioFile = asNonEmptyString(
    body.audio_file ?? body.campaign_audio_file,
  );
  if (!campaignName) throw new Error("campaign_name is required");
  if (!audioFile) throw new Error("audio_file is required");

  const dryRun = truthyFlag(body.dry_run);
  /** Laravel: `@$request->has_orders && $request->has_orders > 0` (numeric / truthy > 0). */
  const hasOrdersRaw = body.has_orders;
  const hasOrders =
    hasOrdersRaw != null &&
    String(hasOrdersRaw).trim() !== "" &&
    Number(hasOrdersRaw) > 0;
  const search = asNonEmptyString(body.search);
  const state = asNonEmptyString(body.state);
  const districts = asStringArray(body.district);

  /** Laravel farmer/customer IVR list — Gramik uses role `FARMER` only (no CUSTOMER role). */
  const where: Prisma.UserWhereInput = {
    deletedAt: null,
    mobile: { not: null },
    NOT: [{ mobile: "" }],
    role: {
      name: { equals: "FARMER", mode: "insensitive" },
    },
  };

  if (search) {
    where.AND = [
      ...(Array.isArray(where.AND) ? where.AND : []),
      {
        OR: [
          { name: { contains: search, mode: "insensitive" } },
          { mobile: { contains: search, mode: "insensitive" } },
        ],
      },
    ];
  }
  /** Laravel filters `users.state` / `users.district`; Gramik stores these on `Location`. */
  if (state && districts?.length) {
    where.location = {
      is: {
        AND: [
          { state: { contains: state, mode: "insensitive" } },
          { district: { in: districts, mode: "insensitive" } },
        ],
      },
    };
  } else if (state) {
    where.location = {
      is: { state: { contains: state, mode: "insensitive" } },
    };
  } else if (districts?.length) {
    where.location = {
      is: { district: { in: districts, mode: "insensitive" } },
    };
  }
  if (hasOrders) {
    const orderUsers = await prisma.order.findMany({
      where: { userId: { not: null } },
      distinct: ["userId"],
      select: { userId: true },
    });
    const ids = orderUsers.map((o) => o.userId).filter((x): x is number => x != null);
    where.id = { in: ids };
  }

  const users = await prisma.user.findMany({
    where,
    select: { mobile: true },
  });
  const phones = [
    ...new Set(users.map((u) => u.mobile).filter((m): m is string => !!m && m.trim() !== "")),
  ];

  if (dryRun) {
    return {
      message: "Dry run — numbers counted only (no Exotel push)",
      number: phones.length,
    };
  }

  if (phones.length === 0) {
    return { message: "No numbers matched filters", number: 0 };
  }

  const stateForDb = asNonEmptyString(body.state) ?? null;
  const exotelResult = await pushPhonesToExotelInBatches(phones, {
    campaignName,
    audioFile,
    stateForDb,
  });
  return {
    message: "Successfully uploaded Static IVR Campaign.",
    number: phones.length,
    exotel: exotelResult,
  };
}

export async function uploadFacebookIvr(body: Record<string, unknown>) {
  const campaignName = asNonEmptyString(body.campaign_name);
  const audioFile = asNonEmptyString(body.audio_file);
  if (!campaignName) throw new Error("campaign_name is required");
  if (!audioFile) throw new Error("audio_file is required");

  const { start, end } = parseDateRange(body);
  const campaign = asNonEmptyString(body.campaign);
  const phoneFilter = asNonEmptyString(body.phone);
  const assignStatus = asNonEmptyString(body.assign_status);
  const leadStatus = body.leadStatus;
  const useFacebookCreatedTime = truthyFlag(body.facebook_actual_date);

  const fbWhere: Prisma.FacebookAdsLeadWhereInput = {};

  if (useFacebookCreatedTime) {
    fbWhere.createdTime = { gte: start, lte: end };
  } else {
    fbWhere.createdAt = { gte: start, lte: end };
  }
  if (campaign) {
    fbWhere.campaignId = { contains: campaign, mode: "insensitive" };
  }
  if (assignStatus === "assigned") {
    fbWhere.agentId = { not: null };
  } else if (assignStatus === "unassigned") {
    fbWhere.agentId = null;
  }
  if (phoneFilter) {
    fbWhere.phoneNumber = { contains: phoneFilter, mode: "insensitive" };
  }
  if (leadStatus === 1 || leadStatus === "1") {
    fbWhere.isLeadClosed = true;
  } else if (leadStatus != null && leadStatus !== "") {
    fbWhere.isLeadClosed = false;
  }

  const rows = await prisma.facebookAdsLead.findMany({
    where: {
      AND: [
        fbWhere,
        { phoneNumber: { not: null } },
        { NOT: { phoneNumber: "" } },
      ],
    },
    select: { phoneNumber: true },
  });

  const phones = [
    ...new Set(
      rows
        .map((r) => r.phoneNumber)
        .filter((m): m is string => typeof m === "string" && m.trim() !== ""),
    ),
  ];

  if (phones.length === 0) {
    return { message: "No Facebook numbers in range", number: 0 };
  }

  await pushPhonesToExotelInBatches(phones, {
    campaignName,
    audioFile,
    stateForDb: campaignName,
  });
  return { message: "Successfully uploaded Static IVR Campaign.", number: phones.length };
}

export async function uploadAppFarmersIvr(body: Record<string, unknown>) {
  const campaignName = asNonEmptyString(body.campaign_name);
  const audioFile = asNonEmptyString(body.audio_file);
  if (!campaignName) throw new Error("campaign_name is required");
  if (!audioFile) throw new Error("audio_file is required");

  const { start, end } = parseDateRange(body);
  const search = asNonEmptyString(body.search);
  const state = asNonEmptyString(body.state);
  const district = asNonEmptyString(body.district);

  const appAnd: Prisma.UserWhereInput[] = [
    { NOT: { pnsToken: "" } },
    { NOT: { mobile: "" } },
  ];
  if (search) {
    appAnd.push({
      OR: [
        { name: { contains: search, mode: "insensitive" } },
        { mobile: { contains: search, mode: "insensitive" } },
      ],
    });
  }

  const where: Prisma.UserWhereInput = {
    deletedAt: null,
    pnsToken: { not: null },
    createdAt: { gte: start, lte: end },
    mobile: { not: null },
    AND: appAnd,
  };

  if (state && district) {
    where.location = {
      is: {
        AND: [
          { state: { contains: state, mode: "insensitive" } },
          { district: { contains: district, mode: "insensitive" } },
        ],
      },
    };
  } else if (state) {
    where.location = {
      is: { state: { contains: state, mode: "insensitive" } },
    };
  } else if (district) {
    where.location = {
      is: { district: { contains: district, mode: "insensitive" } },
    };
  }

  const users = await prisma.user.findMany({
    where,
    select: { mobile: true },
  });
  const phones = [
    ...new Set(users.map((u) => u.mobile).filter((m): m is string => !!m && m.trim() !== "")),
  ];

  if (phones.length === 0) {
    return { message: "No app farmer numbers in range", number: 0 };
  }

  const stateForDb = asNonEmptyString(body.state) ?? null;
  await pushPhonesToExotelInBatches(phones, {
    campaignName,
    audioFile,
    stateForDb,
  });
  return { message: "Successfully uploaded Static IVR Campaign.", number: phones.length };
}

async function collectNotBoardedPhones(body: Record<string, unknown>): Promise<string[]> {
  const { start, end } = parseNotBoardedRange(body);
  const agentId = body.agentId != null ? Number(body.agentId) : undefined;
  const search = asNonEmptyString(body.search);
  const callType = asNonEmptyString(body.callType) as "outbound" | "inbound" | undefined;

  const exotelOk = await tableExists("exotel_call_history");
  const campOk = await tableExists("campaigns");
  if (!exotelOk || !campOk) {
    throw new Error("exotel_call_history and campaigns tables are required for not-boarded upload");
  }

  const conditions: string[] = [
    `customer.id IS NULL`,
    `ech.created_at >= $1`,
    `ech.created_at <= $2`,
  ];
  const params: unknown[] = [start, end];
  let idx = 3;

  if (agentId != null && Number.isFinite(agentId)) {
    conditions.push(`agent.id = $${idx}`);
    params.push(agentId);
    idx += 1;
  }
  if (search) {
    conditions.push(`(ech.phone ILIKE $${idx} OR ech."callId" ILIKE $${idx})`);
    params.push(`%${search}%`);
    idx += 1;
  }
  if (callType === "outbound") {
    conditions.push(`ech."callType" IN ('outbound.manual.dial', 'outbound.auto.dial')`);
  } else if (callType === "inbound") {
    conditions.push(`ech."callType" IN ('inbound.call.dial')`);
  }

  const sql = `
    SELECT DISTINCT ech.phone AS phone
    FROM exotel_call_history ech
    JOIN campaigns ON campaigns."campaignId" = ech."campaignID"
    JOIN users agent ON agent.email = ech."agentId"
    LEFT JOIN users customer
      ON REPLACE(COALESCE(customer.mobile, ''), '+91', '') =
         REPLACE(COALESCE(ech.phone, ''), '+91', '')
    WHERE ${conditions.join(" AND ")}
  `;

  type Row = { phone: string | null };
  const rows = await prisma.$queryRawUnsafe<Row[]>(sql, ...params);
  return rows.map((r) => r.phone).filter((p): p is string => !!p && p.trim() !== "");
}

export async function uploadNotBoardedFarmersIvr(body: Record<string, unknown>) {
  const campaignName = asNonEmptyString(body.campaign_name);
  const audioFile = asNonEmptyString(body.audio_file);
  if (!campaignName) throw new Error("campaign_name is required");
  if (!audioFile) throw new Error("audio_file is required");

  const phones = await collectNotBoardedPhones(body);
  if (phones.length === 0) {
    return { message: "No not-boarded numbers in range", number: 0 };
  }

  const stateForDb = asNonEmptyString(body.state) ?? campaignName;
  await pushPhonesToExotelInBatches(phones, {
    campaignName,
    audioFile,
    stateForDb,
  });
  return { message: "Successfully uploaded Static IVR Campaign.", number: phones.length };
}

export async function uploadTopFarmersIvr(body: Record<string, unknown>) {
  const campaignName = asNonEmptyString(body.campaign_name);
  if (!campaignName) throw new Error("campaign_name is required");

  const audioFile = asNonEmptyString(body.audio_file);
  const orderGroup = asNonEmptyString(body.order_group);
  const state = asNonEmptyString(body.state);
  const districts = asStringArray(body.district);

  const ogFilter =
    orderGroup && ["Above 10", "Above 5", "Above 1", "1 and below"].includes(orderGroup)
      ? orderGroup
      : undefined;

  const baseCte = `
    WITH agg AS (
      SELECT o.user_id AS uid,
             COUNT(DISTINCT o.id) AS cnt
      FROM orders o
      WHERE o.user_id IS NOT NULL
      GROUP BY o.user_id
    ),
    labeled AS (
      SELECT uid,
             cnt,
             CASE
               WHEN cnt >= 10 THEN 'Above 10'
               WHEN cnt >= 2 THEN 'Above 5'
               WHEN cnt = 1 THEN 'Above 1'
               ELSE '1 and below'
             END AS order_group
      FROM agg
    ),
    user_state AS (
      SELECT DISTINCT ON (o.user_id)
        o.user_id AS uid,
        o.shipping_address->>'state' AS st,
        o.shipping_address->>'district' AS dist
      FROM orders o
      WHERE o.user_id IS NOT NULL
      ORDER BY o.user_id, o.id DESC
    )
    SELECT u.mobile AS mobile
    FROM labeled l
    JOIN users u ON u.id = l.uid
    LEFT JOIN user_state us ON us.uid = u.id
    WHERE u.deleted_at IS NULL
      AND u.mobile IS NOT NULL
      AND TRIM(u.mobile) <> ''
      AND u.mobile NOT ILIKE '%7897924343%'`;

  const clauses: string[] = [];
  const params: unknown[] = [];
  let pi = 1;
  if (ogFilter) {
    clauses.push(` AND l.order_group = $${pi}`);
    params.push(ogFilter);
    pi += 1;
  }
  if (state) {
    clauses.push(` AND us.st = $${pi}`);
    params.push(state);
    pi += 1;
  }
  if (districts?.length) {
    clauses.push(` AND us.dist = ANY($${pi}::text[])`);
    params.push(districts);
    pi += 1;
  }

  const sql = `${baseCte}${clauses.join("")}`;
  const rows = await prisma.$queryRawUnsafe<Array<{ mobile: string | null }>>(sql, ...params);

  const phones = [
    ...new Set(
      rows.map((r) => r.mobile).filter((m): m is string => !!m && m.trim() !== ""),
    ),
  ];

  if (audioFile) {
    if (phones.length === 0) {
      return { message: "No top-farmer numbers matched filters", number: 0 };
    }
    const stateForDb = asNonEmptyString(body.state) ?? null;
    await pushPhonesToExotelInBatches(phones, {
      campaignName,
      audioFile,
      stateForDb,
    });
    return { message: "Successfully uploaded Static IVR Campaign.", number: phones.length };
  }

  const campaignId = asNonEmptyString(body.campaign_id);
  const leadId = asNonEmptyString(body.lead_id);
  if (!campaignId || !leadId) {
    throw new Error("audio_file or both campaign_id and lead_id are required (Ameyo path)");
  }
  if (phones.length === 0) {
    return { message: "No top-farmer numbers matched filters", number: 0 };
  }
  await pushPhonesToAmeyoInBatches(phones, { campaignId, leadId });
  return {
    message: `Total ${phones.length} Numbers uploaded successfully`,
    number: phones.length,
  };
}

export async function uploadDppOnBoardIvr(body: Record<string, unknown>) {
  const campaignName = asNonEmptyString(body.campaign_name);
  const audioFile = asNonEmptyString(body.audio_file);
  if (!campaignName) throw new Error("campaign_name is required");
  if (!audioFile) throw new Error("audio_file is required");

  const ok = await columnExists("users", "farmer_dpp_id");
  if (!ok) {
    throw new Error(
      "DPP static IVR requires DB column users.farmer_dpp_id (legacy Gramik schema).",
    );
  }

  const { start, end } = parseNotBoardedRange(body);

  type Row = { mobile: string | null };
  const rows = await prisma.$queryRawUnsafe<Row[]>(
    `
    SELECT dpp.mobile AS mobile
    FROM users dpp
    INNER JOIN users farmers ON farmers.farmer_dpp_id = dpp.id
      AND farmers.created_at >= $1
      AND farmers.created_at <= $2
    WHERE COALESCE(dpp.is_dpp::text, '') IN ('1', 'true', 'approved')
      AND (farmers.is_dpp IS NULL OR farmers.is_dpp::text NOT IN ('1', 'true', 'approved'))
    GROUP BY dpp.id, dpp.mobile
    HAVING COUNT(farmers.id) >= 1
    `,
    start,
    end,
  );

  const phones = [
    ...new Set(
      rows.map((r) => r.mobile).filter((m): m is string => !!m && m.trim() !== ""),
    ),
  ];

  if (phones.length === 0) {
    return { message: "No DPP numbers matched filters", number: 0 };
  }

  await pushPhonesToExotelInBatches(phones, {
    campaignName,
    audioFile,
    stateForDb: null,
  });
  return { message: "Successfully uploaded Static IVR Campaign.", number: phones.length };
}

/** Build msisdn payload preview without calling Exotel (sanity check). */
export function previewMsisdnFromPhones(
  phones: string[],
  audioFile: string,
  campaignName: string,
  limit = 20,
) {
  const full = buildMsisdnList(phones, audioFile, campaignName);
  return { total: full.length, sample: full.slice(0, limit) };
}
