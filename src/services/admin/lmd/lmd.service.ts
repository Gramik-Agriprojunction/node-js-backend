import { Prisma } from "@prisma/client";
import { orderPaymentStatusLabelUpper } from "../../../config/helper";
import { prisma } from "../../../prisma";

const startOfDay = (d: Date) => {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
};

const endOfDay = (d: Date) => {
  const x = new Date(d);
  x.setHours(23, 59, 59, 999);
  return x;
};

/** Shared with aggregate + list: Carbon today / or explicit range. */
const getDeliveryBoySettlementDateRange = (query: {
  startDate?: string;
  endDate?: string;
  start_date?: string;
  end_date?: string;
}):
  | { ok: true; rangeStart: Date; rangeEnd: Date }
  | { ok: false; msg: string } => {
  const startRaw = query.startDate ?? query.start_date;
  const endRaw = query.endDate ?? query.end_date;
  const today = new Date();
  if (startRaw && endRaw) {
    const s = new Date(String(startRaw));
    const e = new Date(String(endRaw));
    if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) {
      return { ok: false, msg: "Invalid startDate or endDate" };
    }
    return { ok: true, rangeStart: startOfDay(s), rangeEnd: endOfDay(e) };
  }
  return { ok: true, rangeStart: startOfDay(today), rangeEnd: endOfDay(today) };
};

/** S3 key or relative path → public URL (`AWS_URL` + key). Already-absolute URLs unchanged. */
const settlementRecieptPublicUrl = (
  reciept: string | null | undefined,
): string | null => {
  if (reciept == null || !String(reciept).trim()) return null;
  const p = String(reciept).trim();
  if (/^https?:\/\//i.test(p)) return p;
  const base = (process.env.AWS_URL ?? "").replace(/\/$/, "");
  if (!base) return p;
  return `${base}/${p.replace(/^\//, "")}`;
};

/** Laravel `DeliveryPartnerController::deliveryLedgerSettlement` — aggregates over settlements + ledger pivot. */
export const deliveryLedgerSettlementService = async (query: {
  startDate?: string;
  endDate?: string;
  start_date?: string;
  end_date?: string;
  delivery_boy_id?: string | number;
  deliveryBoyId?: string | number;
}) => {
  try {
    const range = getDeliveryBoySettlementDateRange(query);
    if (!range.ok) {
      return {
        status: false as const,
        statusCode: 422,
        msg: range.msg,
        data: null,
      };
    }
    const { rangeStart, rangeEnd } = range;

    const dboyRaw = query.delivery_boy_id ?? query.deliveryBoyId;
    const hasDboy =
      dboyRaw !== undefined &&
      dboyRaw !== null &&
      String(dboyRaw).trim() !== "";
    const deliveryBoyId = hasDboy ? Number(dboyRaw) : null;
    if (hasDboy && (!Number.isFinite(deliveryBoyId) || (deliveryBoyId ?? 0) <= 0)) {
      return {
        status: false as const,
        statusCode: 422,
        msg: "Invalid delivery_boy_id",
        data: null,
      };
    }

    type TotalsRow = {
      total_orders: bigint | number | null;
      pending_orders: bigint | number | null;
      disputed_orders: bigint | number | null;
      settled_orders: bigint | number | null;
      total_pending_deposit_cash: number | string | null;
      total_settled_deposit: number | string | null;
      total_disputed_deposit: number | string | null;
    };

    const dboyClause =
      deliveryBoyId !== null && Number.isFinite(deliveryBoyId)
        ? Prisma.sql`AND s."delivery_boy_id" = ${deliveryBoyId}`
        : Prisma.empty;

    /**
     * Amount sums must NOT join `delivery_boy_ledger_settlements`: one settlement row is duplicated
     * per pivot line, so SUM(s.amount) was inflated (e.g. 2× for 2 orders). Counts stay join-based (distinct order_id).
     */
    const rows = await prisma.$queryRaw<TotalsRow[]>(Prisma.sql`
      WITH s_filtered AS (
        SELECT *
        FROM "delivery_boy_settlements" s
        WHERE s."created_at" >= ${rangeStart} AND s."created_at" <= ${rangeEnd}
        ${dboyClause}
      )
      SELECT
        (SELECT COUNT(DISTINCT l."order_id")
         FROM s_filtered sf
         LEFT JOIN "delivery_boy_ledger_settlements" l ON l."settlement_id" = sf."id"
        ) AS total_orders,
        (SELECT COUNT(DISTINCT CASE WHEN sf."status" = 'pending' THEN l."order_id" END)
         FROM s_filtered sf
         LEFT JOIN "delivery_boy_ledger_settlements" l ON l."settlement_id" = sf."id"
        ) AS pending_orders,
        (SELECT COUNT(DISTINCT CASE WHEN sf."status" = 'disputed' THEN l."order_id" END)
         FROM s_filtered sf
         LEFT JOIN "delivery_boy_ledger_settlements" l ON l."settlement_id" = sf."id"
        ) AS disputed_orders,
        (SELECT COUNT(DISTINCT CASE
           WHEN sf."status" IN ('success', 'settled')
           THEN l."order_id"
         END)
         FROM s_filtered sf
         LEFT JOIN "delivery_boy_ledger_settlements" l ON l."settlement_id" = sf."id"
        ) AS settled_orders,
        (SELECT COALESCE(SUM(sf."amount"), 0)
         FROM s_filtered sf
         WHERE sf."status" = 'pending' AND sf."type" IN ('bank', 'upi')
        ) AS total_pending_deposit_cash,
        (SELECT COALESCE(SUM(sf."amount"), 0)
         FROM s_filtered sf
         WHERE sf."status" IN ('success', 'settled')
        ) AS total_settled_deposit,
        (SELECT COALESCE(SUM(sf."amount"), 0)
         FROM s_filtered sf
         WHERE sf."status" = 'disputed'
        ) AS total_disputed_deposit
    `);

    const row = rows[0];
    const num = (v: unknown) => {
      if (v === null || v === undefined) return 0;
      const n = Number(v);
      return Number.isFinite(n) ? n : 0;
    };

    const data = {
      total_orders: num(row?.total_orders),
      pending_orders: num(row?.pending_orders),
      disputed_orders: num(row?.disputed_orders),
      settled_orders: num(row?.settled_orders),
      total_pending_deposit_cash: num(row?.total_pending_deposit_cash),
      total_settled_deposit: num(row?.total_settled_deposit),
      total_disputed_deposit: num(row?.total_disputed_deposit),
    };

    return {
      status: true as const,
      statusCode: 200,
      msg: "",
      data,
    };
  } catch (error: any) {
    return {
      status: false as const,
      statusCode: 500,
      msg: error?.message || "Failed to load settlement aggregates",
      data: null,
    };
  }
};

/** Laravel `DeliveryPartnerController::deliveryLedgerSettlementData` — paginated rows (join users + count ledger lines). */
export const deliveryLedgerSettlementListService = async (query: {
  startDate?: string;
  endDate?: string;
  start_date?: string;
  end_date?: string;
  delivery_boy_id?: string | number;
  deliveryBoyId?: string | number;
  status?: string;
  page?: string | number;
}) => {
  try {
    const range = getDeliveryBoySettlementDateRange(query);
    if (!range.ok) {
      return {
        status: false as const,
        statusCode: 422,
        msg: range.msg,
        data: null,
      };
    }
    const { rangeStart, rangeEnd } = range;

    const page = Math.max(1, Number(query.page) || 1);
    const perPage = 10;

    const dboyRaw = query.delivery_boy_id ?? query.deliveryBoyId;
    const hasDboy =
      dboyRaw !== undefined &&
      dboyRaw !== null &&
      String(dboyRaw).trim() !== "";
    const deliveryBoyId = hasDboy ? Number(dboyRaw) : null;
    if (hasDboy && (!Number.isFinite(deliveryBoyId) || (deliveryBoyId ?? 0) <= 0)) {
      return {
        status: false as const,
        statusCode: 422,
        msg: "Invalid delivery_boy_id",
        data: null,
      };
    }

    const statusRaw = query.status;
    const hasStatus =
      statusRaw !== undefined &&
      statusRaw !== null &&
      String(statusRaw).trim() !== "";

    const where: Prisma.DeliveryBoySettlementWhereInput = {
      createdAt: { gte: rangeStart, lte: rangeEnd },
      ...(deliveryBoyId !== null && Number.isFinite(deliveryBoyId)
        ? { deliveryBoyId }
        : {}),
      ...(hasStatus ? { status: String(statusRaw).trim() } : {}),
    };

    const [total, rows] = await Promise.all([
      prisma.deliveryBoySettlement.count({ where }),
      prisma.deliveryBoySettlement.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * perPage,
        take: perPage,
        include: {
          deliveryBoy: { select: { name: true } },
          verifiedBy: { select: { name: true } },
        },
      }),
    ]);

    const settlementIds = rows.map((r) => r.id);
    const pivotRows =
      settlementIds.length === 0
        ? []
        : await prisma.deliveryBoyLedgerSettlement.findMany({
            where: { settlementId: { in: settlementIds } },
            include: {
              order: { select: { code: true } },
              ledger: { select: { collectedAmount: true } },
            },
          });

    const linksBySettlementId = new Map<
      number,
      typeof pivotRows
    >();
    for (const link of pivotRows) {
      const sid = link.settlementId;
      const list = linksBySettlementId.get(sid) ?? [];
      list.push(link);
      linksBySettlementId.set(sid, list);
    }

    const lastPage = Math.max(1, Math.ceil(total / perPage));

    const dataRows = rows.map((s) => {
      const linkRows = linksBySettlementId.get(s.id) ?? [];
      const orders = linkRows.map((link) => ({
        order_id: link.orderId,
        order_code: link.order?.code ?? null,
        amount: Number(link.ledger?.collectedAmount ?? 0),
      }));
      return {
        id: s.id,
        settlement_id: s.settlementId,
        delivery_partner: s.deliveryBoy?.name ?? null,
        delivery_boy_id: s.deliveryBoyId,
        date: s.createdAt,
        total_deposit_amount: s.amount,
        reciept: settlementRecieptPublicUrl(s.reciept),
        verify_date: s.verifyDate,
        verified_by: s.verifiedBy?.name ?? null,
        status: s.status,
        type: s.type,
        comment: s.comment,
        total_orders: orders.length,
        orders,
      };
    });

    const from = total === 0 ? null : (page - 1) * perPage + 1;
    const to = total === 0 ? null : Math.min(page * perPage, total);

    const paginated = {
      current_page: page,
      data: dataRows,
      first_page_url: null as string | null,
      from,
      last_page: lastPage,
      last_page_url: null as string | null,
      links: [] as unknown[],
      next_page_url: page < lastPage ? `page=${page + 1}` : null,
      path: "",
      per_page: perPage,
      prev_page_url: page > 1 ? `page=${page - 1}` : null,
      to,
      total,
    };

    return {
      status: true as const,
      statusCode: 200,
      msg: "",
      data: paginated,
    };
  } catch (error: any) {
    return {
      status: false as const,
      statusCode: 500,
      msg: error?.message || "Failed to load settlement list",
      data: null,
    };
  }
};

/**
 * Laravel `verifyDeliveryPaymentSettlementData` — `ledger_id` is the settlement row id (`delivery_boy_settlements.id`).
 * Updates linked `delivery_boy_ledger` rows then the settlement (verify_by = admin user).
 */
export const updateSettlementStatusService = async (
  body: {
    ledger_id?: number | string;
    status?: string;
    comment?: string | null;
  },
  verifyByUserId: number,
) => {
  try {
    const settlementId = Number(body.ledger_id);
    if (!Number.isFinite(settlementId) || settlementId <= 0) {
      return {
        status: false as const,
        statusCode: 422,
        msg: "ledger_id is required",
        data: null,
      };
    }

    const status = String(body.status ?? "").trim();
    if (!status) {
      return {
        status: false as const,
        statusCode: 422,
        msg: "status is required",
        data: null,
      };
    }

    if (!Number.isFinite(verifyByUserId) || verifyByUserId <= 0) {
      return {
        status: false as const,
        statusCode: 401,
        msg: "Unauthorized",
        data: null,
      };
    }

    const comment =
      body.comment === undefined || body.comment === null
        ? null
        : String(body.comment);

    const now = new Date();

    await prisma.$transaction(async (tx) => {
      const links = await tx.deliveryBoyLedgerSettlement.findMany({
        where: { settlementId },
        select: { ledgerId: true },
      });
      const ledgerIds = Array.from(new Set(links.map((l) => l.ledgerId)));
      if (ledgerIds.length > 0) {
        await tx.deliveryBoyLedger.updateMany({
          where: { id: { in: ledgerIds } },
          data: { status, updatedAt: now },
        });
      }

      await tx.deliveryBoySettlement.updateMany({
        where: { id: settlementId },
        data: {
          status,
          comment,
          verifyDate: now,
          verifyBy: verifyByUserId,
          updatedAt: now,
        },
      });
    });

    return {
      status: true as const,
      statusCode: 200,
      msg: "successfully status updated",
      data: null,
    };
  } catch (error: any) {
    return {
      status: false as const,
      statusCode: 500,
      msg: error?.message || "Failed to update settlement status",
      data: null,
    };
  }
};

/** `?status=` → Prisma `Order.status` (no `order_details` / shipment IDs in this schema). */
function buildAdminDeliveryOrderStatusWhere(
  raw?: string,
): Prisma.OrderWhereInput | undefined {
  const s = String(raw ?? "").trim().toLowerCase();
  if (!s) return undefined;

  if (s === "delivered") return { status: "DELIVERED" };
  if (s === "pending") return { status: { in: ["PENDING", "CONFIRMED"] } };
  if (s === "reschedule") return { status: "RESCHEDULE" };
  if (s === "pickup") {
    return {
      status: { in: ["OUT_FOR_DELIVERY", "PICKED_UP", "MANIFESTED"] },
    };
  }
  if (s === "cancelled" || s === "canceled") return { status: "CANCELLED" };
  if (s === "pickup_cancelled") return { status: "PICKUP_CANCELLED" };
  if (s === "rejected") return { status: "REJECTED" };
  if (s === "in-transit" || s === "in_transit") return { status: "IN_TRANSIT" };
  if (s === "dispatched") return { status: "MANIFESTED" };
  if (s === "returned" || s === "rto") return { status: "RTO" };

  return undefined;
}

/** API `order_status` string — aligned with Laravel CASE labels using `Order.status`. */
function mapOrderStatusToAdminDeliveryLabel(status: string): string {
  const u = String(status ?? "")
    .trim()
    .toUpperCase();
  const m: Record<string, string> = {
    PENDING: "pending",
    CONFIRMED: "pending",
    OUT_FOR_DELIVERY: "pickup",
    PICKED_UP: "pickup",
    MANIFESTED: "dispatched",
    IN_TRANSIT: "in-transit",
    DELIVERED: "delivered",
    CANCELLED: "cancelled",
    PICKUP_CANCELLED: "pickup_cancelled",
    REJECTED: "rejected",
    RESCHEDULE: "reschedule",
    RTO: "returned",
  };
  return m[u] ?? "unknown";
}

/** Base filter for admin delivery analytics — `Order.updatedAt` + assigned LMD. */
function buildAdminDeliveryBaseWhere(
  rangeStart: Date,
  rangeEnd: Date,
  deliveryBoyId: number | null,
): Prisma.OrderWhereInput {
  return {
    deliveryPartnerId:
      deliveryBoyId !== null && Number.isFinite(deliveryBoyId)
        ? deliveryBoyId
        : { not: null },
    updatedAt: { gte: rangeStart, lte: rangeEnd },
  };
}

/** Same status-buckets as `GET .../deliveries` (overview). Ignores list `?status=` filter. */
async function fetchAdminDeliveryOverviewCounts(base: Prisma.OrderWhereInput) {
  const [
    total_orders,
    total_orders_delivered,
    total_orders_pending,
    total_orders_cancelled,
    total_orders_rescheduled,
    total_orders_pickup,
    total_orders_pickup_cancelled,
    total_orders_rejected,
    total_orders_intransit,
    total_orders_returned,
    total_orders_dispatched,
  ] = await Promise.all([
    prisma.order.count({ where: base }),
    prisma.order.count({ where: { ...base, status: "DELIVERED" } }),
    prisma.order.count({
      where: { ...base, status: { in: ["PENDING", "CONFIRMED"] } },
    }),
    prisma.order.count({ where: { ...base, status: "CANCELLED" } }),
    prisma.order.count({ where: { ...base, status: "RESCHEDULE" } }),
    prisma.order.count({
      where: {
        ...base,
        status: { in: ["OUT_FOR_DELIVERY", "PICKED_UP"] },
      },
    }),
    prisma.order.count({
      where: { ...base, status: "PICKUP_CANCELLED" },
    }),
    prisma.order.count({ where: { ...base, status: "REJECTED" } }),
    prisma.order.count({ where: { ...base, status: "IN_TRANSIT" } }),
    prisma.order.count({ where: { ...base, status: "RTO" } }),
    prisma.order.count({ where: { ...base, status: "MANIFESTED" } }),
  ]);

  return {
    total_orders,
    total_orders_delivered,
    total_orders_pending,
    total_orders_cancelled,
    total_orders_rescheduled,
    total_orders_pickup,
    total_orders_pickup_cancelled,
    total_orders_rejected,
    total_orders_intransit,
    total_orders_returned,
    total_orders_dispatched,
  };
}

/**
 * Laravel `deliveryOrdersList` — filters by `Order.updatedAt` in range (schema has no `order_details.confirm_at_od`).
 * `Order.status` drives `?status=` and `order_status` in each row.
 * Includes overview counts (same as `GET .../deliveries`) for the same date range + `delivery_boy_id` (ignores list `status` filter).
 */
export const deliveryOrdersListService = async (query: {
  startDate?: string;
  endDate?: string;
  start_date?: string;
  end_date?: string;
  delivery_boy_id?: string | number;
  deliveryBoyId?: string | number;
  status?: string;
  page?: string | number;
}) => {
  try {
    const range = getDeliveryBoySettlementDateRange(query);
    if (!range.ok) {
      return {
        status: false as const,
        statusCode: 422,
        msg: range.msg,
        data: null,
      };
    }
    const { rangeStart, rangeEnd } = range;

    const page = Math.max(1, Number(query.page) || 1);
    const perPage = 10;

    const dboyRaw = query.delivery_boy_id ?? query.deliveryBoyId;
    const hasDboy =
      dboyRaw !== undefined &&
      dboyRaw !== null &&
      String(dboyRaw).trim() !== "";
    const deliveryBoyId = hasDboy ? Number(dboyRaw) : null;
    if (hasDboy && (!Number.isFinite(deliveryBoyId) || (deliveryBoyId ?? 0) <= 0)) {
      return {
        status: false as const,
        statusCode: 422,
        msg: "Invalid delivery_boy_id",
        data: null,
      };
    }

    const statusWhere = buildAdminDeliveryOrderStatusWhere(query.status);

    const base = buildAdminDeliveryBaseWhere(
      rangeStart,
      rangeEnd,
      hasDboy && Number.isFinite(deliveryBoyId) ? deliveryBoyId : null,
    );

    const where: Prisma.OrderWhereInput = {
      ...base,
      ...(statusWhere ?? {}),
    };

    const [total, orders, overviewCounts] = await Promise.all([
      prisma.order.count({ where }),
      prisma.order.findMany({
        where,
        select: {
          id: true,
          code: true,
          status: true,
          updatedAt: true,
          deliveryPartnerId: true,
        },
        orderBy: [{ deliveryPartnerId: "asc" }, { id: "asc" }],
        skip: (page - 1) * perPage,
        take: perPage,
      }),
      fetchAdminDeliveryOverviewCounts(base),
    ]);

    const partnerIds = Array.from(
      new Set(
        orders
          .map((o) => o.deliveryPartnerId)
          .filter((id): id is number => id != null && Number.isFinite(id)),
      ),
    );

    const partners =
      partnerIds.length > 0
        ? await prisma.user.findMany({
            where: { id: { in: partnerIds } },
            select: {
              id: true,
              name: true,
              mobile: true,
              location: { select: { district: true } },
            },
          })
        : [];

    const pmap = new Map(partners.map((p) => [p.id, p]));

    const dataRows = orders.map((o) => {
      const pid = o.deliveryPartnerId;
      const partner = pid != null ? pmap.get(pid) : undefined;
      return {
        name: partner?.name ?? null,
        phone: partner?.mobile ?? null,
        delivery_partner_id: o.deliveryPartnerId,
        date: o.updatedAt,
        total_orders: o.code ?? null,
        district: partner?.location?.district ?? null,
        order_status: mapOrderStatusToAdminDeliveryLabel(o.status),
      };
    });

    const lastPage = Math.max(1, Math.ceil(total / perPage));
    const from = total === 0 ? null : (page - 1) * perPage + 1;
    const to = total === 0 ? null : Math.min(page * perPage, total);

    const paginated = {
      current_page: page,
      data: dataRows,
      first_page_url: null as string | null,
      from,
      last_page: lastPage,
      last_page_url: null as string | null,
      links: [] as unknown[],
      next_page_url: page < lastPage ? `page=${page + 1}` : null,
      path: "",
      per_page: perPage,
      prev_page_url: page > 1 ? `page=${page - 1}` : null,
      to,
      total,
    };

    return {
      status: true as const,
      statusCode: 200,
      msg: "",
      data: {
        ...paginated,
        ...overviewCounts,
      },
    };
  } catch (error: any) {
    return {
      status: false as const,
      statusCode: 500,
      msg: error?.message || "Failed to load deliveries list",
      data: null,
    };
  }
};

/**
 * Laravel `deliveryOverview` — counts only (same buckets as embedded in `deliveries-list`).
 * Pickup = OUT/PICKED only; dispatched = MANIFESTED (mutually exclusive, avoids double count).
 */
export const deliveryOverviewService = async (query: {
  startDate?: string;
  endDate?: string;
  start_date?: string;
  end_date?: string;
  delivery_boy_id?: string | number;
  deliveryBoyId?: string | number;
}) => {
  try {
    const range = getDeliveryBoySettlementDateRange(query);
    if (!range.ok) {
      return {
        status: false as const,
        statusCode: 422,
        msg: range.msg,
        data: null,
      };
    }
    const { rangeStart, rangeEnd } = range;

    const dboyRaw = query.delivery_boy_id ?? query.deliveryBoyId;
    const hasDboy =
      dboyRaw !== undefined &&
      dboyRaw !== null &&
      String(dboyRaw).trim() !== "";
    const deliveryBoyId = hasDboy ? Number(dboyRaw) : null;
    if (hasDboy && (!Number.isFinite(deliveryBoyId) || (deliveryBoyId ?? 0) <= 0)) {
      return {
        status: false as const,
        statusCode: 422,
        msg: "Invalid delivery_boy_id",
        data: null,
      };
    }

    const base = buildAdminDeliveryBaseWhere(
      rangeStart,
      rangeEnd,
      hasDboy && Number.isFinite(deliveryBoyId) ? deliveryBoyId : null,
    );

    const data = await fetchAdminDeliveryOverviewCounts(base);

    return {
      status: true as const,
      statusCode: 200,
      msg: "",
      data,
    };
  } catch (error: any) {
    return {
      status: false as const,
      statusCode: 500,
      msg: error?.message || "Failed to load delivery overview",
      data: null,
    };
  }
};

type DashboardQuery = {
  page?: number | string;
  limit?: number | string;
  status?: string;
  lmdId?: number | string;
  search?: string;
};

const normalizeStatus = (status?: string) =>
  String(status ?? "")
    .trim()
    .toUpperCase();

const statusOr = (values: string[]) => ({
  OR: values.map((v) => ({ status: v })),
});

export const getLmdDashboardService = async (query: DashboardQuery) => {
  try {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 10));
    const skip = (page - 1) * limit;
    const status = normalizeStatus(query.status);
    const search = String(query.search ?? "").trim();
    const lmdId = query.lmdId ? Number(query.lmdId) : null;

    const baseWhere: any = {
      deliveryPartnerId: { not: null },
    };

    if (lmdId && Number.isFinite(lmdId)) {
      baseWhere.deliveryPartnerId = lmdId;
    }

    const roleLmd = await prisma.role.findFirst({
      where: { name: "LMD" },
      select: { id: true },
    });

    let searchFarmerIds: number[] = [];
    let searchLmdIds: number[] = [];
    if (search) {
      const users = await prisma.user.findMany({
        where: {
          name: { contains: search, mode: "insensitive" },
          deletedAt: null,
        },
        select: { id: true, roleId: true },
      });

      searchFarmerIds = users
        .filter((u) => u.roleId !== roleLmd?.id)
        .map((u) => u.id);
      searchLmdIds = users
        .filter((u) => u.roleId === roleLmd?.id)
        .map((u) => u.id);
    }

    const listWhere: any = { ...baseWhere };
    if (status && status !== "ALL") {
      listWhere.status = status;
    }
    if (search) {
      listWhere.OR = [
        { code: { contains: search, mode: "insensitive" } },
        ...(searchFarmerIds.length ? [{ userId: { in: searchFarmerIds } }] : []),
        ...(searchLmdIds.length
          ? [{ deliveryPartnerId: { in: searchLmdIds } }]
          : []),
      ];
    }

    const total = await prisma.order.count({ where: listWhere });

    const [orders, totalOrders, delivered, pending, pickup, rescheduled, pickupCancelled, cancelled, returned, rejected] =
      await Promise.all([
        prisma.order.findMany({
          where: listWhere,
          orderBy: { createdAt: "desc" },
          skip,
          take: limit,
          select: {
            id: true,
            code: true,
            userId: true,
            deliveryPartnerId: true,
            shippingAddress: true,
            status: true,
            createdAt: true,
          },
        }),
        prisma.order.count({ where: baseWhere }),
        prisma.order.count({ where: { ...baseWhere, ...statusOr(["DELIVERED", "Delivered"]) } }),
        prisma.order.count({ where: { ...baseWhere, ...statusOr(["PENDING", "Pending"]) } }),
        prisma.order.count({ where: { ...baseWhere, ...statusOr(["PICKUP", "PICKED", "Order Picked"]) } }),
        prisma.order.count({ where: { ...baseWhere, ...statusOr(["RESCHEDULE", "RESCHEDULED"]) } }),
        prisma.order.count({ where: { ...baseWhere, ...statusOr(["PICKUP_CANCELLED", "PICKUP_CANCELED"]) } }),
        prisma.order.count({ where: { ...baseWhere, ...statusOr(["CANCELLED", "Canceled", "Cancelled"]) } }),
        prisma.order.count({ where: { ...baseWhere, ...statusOr(["RETURNED", "RTO"]) } }),
        prisma.order.count({ where: { ...baseWhere, ...statusOr(["REJECTED"]) } }),
      ]);

    const farmerIds = Array.from(new Set(orders.map((o) => o.userId).filter(Boolean))) as number[];
    const lmdIds = Array.from(
      new Set(orders.map((o) => o.deliveryPartnerId).filter(Boolean)),
    ) as number[];

    const [farmers, lmdUsersWithOrders] = await Promise.all([
      farmerIds.length
        ? prisma.user.findMany({
            where: { id: { in: farmerIds } },
            select: { id: true, name: true, mobile: true },
          })
        : [],
      prisma.user.findMany({
        where: {
          id: { in: lmdIds.length ? lmdIds : [0] },
          deletedAt: null,
          ...(roleLmd?.id ? { roleId: roleLmd.id } : {}),
        },
        select: { id: true, name: true, mobile: true },
      }),
    ]);

    const farmerMap = new Map(farmers.map((u) => [u.id, u]));
    const lmdMap = new Map(lmdUsersWithOrders.map((u) => [u.id, u]));

    const orderList = orders.map((o) => {
      const address = (o.shippingAddress ?? {}) as any;
      const area =
        address?.city ??
        address?.district ??
        address?.stateName ??
        address?.state ??
        null;
      const lmd = o.deliveryPartnerId ? lmdMap.get(o.deliveryPartnerId) : null;
      const farmer = o.userId ? farmerMap.get(o.userId) : null;

      return {
        id: o.id,
        orderId: o.code ?? String(o.id),
        status: o.status,
        deliveryDate: o.createdAt,
        area,
        lmd: lmd
          ? { id: lmd.id, name: lmd.name ?? null, mobile: lmd.mobile ?? null }
          : null,
        farmer: farmer
          ? {
              id: farmer.id,
              name: farmer.name ?? null,
              mobile: farmer.mobile ?? null,
            }
          : null,
      };
    });

    const allLmdList = lmdUsersWithOrders.map((u) => ({
      id: u.id,
      name: u.name ?? null,
      mobile: u.mobile ?? null,
    }));

    return {
      status: true,
      statusCode: 200,
      msg: "LMD dashboard fetched successfully",
      data: {
        counts: {
          totalOrders,
          delivered,
          pending,
          pickup,
          rescheduled,
          pickupCancelled,
          cancelled,
          returned,
          rejected,
        },
        allLmdList,
        orders: orderList,
        meta: {
          total,
          page,
          limit,
          totalPages: Math.ceil(total / limit),
        },
      },
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      msg: error?.message || "Failed to fetch LMD dashboard",
      data: null,
    };
  }
};

export const getLmdOrderDetailService = async (
  orderId: number,
  lmdId?: number | null,
) => {
  try {
    if (!Number.isFinite(orderId) || orderId <= 0) {
      return {
        status: false,
        statusCode: 400,
        msg: "Valid order id is required",
        data: null,
      };
    }

    const where: any = {
      id: Number(orderId),
      deliveryPartnerId: { not: null },
    };
    if (lmdId && Number.isFinite(lmdId)) {
      where.deliveryPartnerId = Number(lmdId);
    }

    const order = await prisma.order.findFirst({
      where,
      select: {
        id: true,
        code: true,
        status: true,
        createdAt: true,
        updatedAt: true,
        totalAmount: true,
        subtotal: true,
        discount: true,
        couponCode: true,
        couponDiscount: true,
        deliveryFee: true,
        paymentMode: true,
        paymentStatus: true,
        userId: true,
        deliveryPartnerId: true,
        shippingAddress: true,
        billingAddress: true,
        items: {
          select: {
            id: true,
            productId: true,
            variantId: true,
            quantity: true,
            price: true,
            total: true,
          },
        },
      },
    });

    if (!order) {
      return {
        status: false,
        statusCode: 404,
        msg: "Order not found",
        data: null,
      };
    }

    const [farmer, lmdUser, products, variants] = await Promise.all([
      order.userId
        ? prisma.user.findUnique({
            where: { id: order.userId },
            select: { id: true, name: true, mobile: true, email: true },
          })
        : null,
      order.deliveryPartnerId
        ? prisma.user.findUnique({
            where: { id: order.deliveryPartnerId },
            select: { id: true, name: true, mobile: true, email: true },
          })
        : null,
      order.items.length
        ? prisma.product.findMany({
            where: {
              id: { in: Array.from(new Set(order.items.map((i) => i.productId))) },
            },
            select: {
              id: true,
              name: true,
              thumbnail: { select: { file: true } },
            },
          })
        : [],
      order.items.length
        ? prisma.productVariant.findMany({
            where: {
              id: { in: Array.from(new Set(order.items.map((i) => i.variantId))) },
            },
            include: { variantValues: { include: { attributeValue: true } } },
          })
        : [],
    ]);

    const productMap = new Map(products.map((p) => [p.id, p]));
    const variantMap = new Map(
      variants.map((v: any) => {
        const variantName =
          v.variantValues
            ?.map((vv: any) => vv.attributeValue?.name)
            .filter(Boolean)
            .join(" ") || v.sku || "";
        return [v.id, { sku: v.sku, variantName }];
      }),
    );

    const items = order.items.map((item: any) => {
      const p = productMap.get(item.productId);
      const v = variantMap.get(item.variantId);
      return {
        id: item.id,
        productId: item.productId,
        variantId: item.variantId,
        productName: p?.name ?? null,
        variant: v?.variantName ?? v?.sku ?? null,
        image: p?.thumbnail?.file ?? null,
        quantity: item.quantity,
        price: item.price,
        total: item.total,
      };
    });

    return {
      status: true,
      statusCode: 200,
      msg: "LMD order detail fetched successfully",
      data: {
        id: order.id,
        orderId: order.code ?? String(order.id),
        status: order.status,
        createdAt: order.createdAt,
        updatedAt: order.updatedAt,
        paymentMode: order.paymentMode,
        paymentStatus: orderPaymentStatusLabelUpper(order.paymentStatus),
        amounts: {
          subtotal: Number(order.subtotal ?? 0),
          discount: Number(order.discount ?? 0),
          couponCode: order.couponCode ?? null,
          couponDiscount: Number(order.couponDiscount ?? 0),
          deliveryFee: Number(order.deliveryFee ?? 0),
          totalAmount: Number(order.totalAmount ?? 0),
        },
        farmer: farmer
          ? {
              id: farmer.id,
              name: farmer.name ?? null,
              mobile: farmer.mobile ?? null,
              email: farmer.email ?? null,
            }
          : null,
        lmd: lmdUser
          ? {
              id: lmdUser.id,
              name: lmdUser.name ?? null,
              mobile: lmdUser.mobile ?? null,
              email: lmdUser.email ?? null,
            }
          : null,
        shippingAddress: (order.shippingAddress ?? null) as any,
        billingAddress: (order.billingAddress ?? null) as any,
        items,
      },
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      msg: error?.message || "Failed to fetch LMD order detail",
      data: null,
    };
  }
};

