import { Prisma } from "@prisma/client";
import { prisma } from "../prisma";
import { orderPaymentStatusLabelUpper } from "../config/helper";
import fs from "fs";
import readline from "readline";
import { Readable } from "stream";
import {
  createEkartPackage,
  cancelEkartPackage,
  downloadEkartLabel,
  loginEkart,
  trackEkartPackage,
  uploadEkartLabelToS3,
  resolveEkartTrackNode,
} from "./ekart.service";
import { logger } from "../utils/logger";
import {
  cancelSalesOrderInOdoo,
  confirmSalesOrderInOdoo,
  syncAddressToOdooChildContact,
  syncFarmerToOdooCrm,
  syncSalesOrderToOdoo,
  syncTransitDetailsToAPI,
  resolveAndPersistOdooDeliveryPickingIdForOrder,
} from "./odooCrm.service";
import { resolveBusinessLocationId } from "./order.service";
import { syncQrPaidStatusForOrderListRows } from "./payment/razorpayQR.service";
import { buildUserRoleAccess, getUserMenuRoles } from "../utils/userRoleAccess";

import ExcelJS from "exceljs";

const couponSafeSelect = {
  id: true,
  code: true,
  value: true,
  minAmount: true,
  maxDiscount: true,
  expiryDate: true,
  status: true,
  usageLimit: true,
  usedCount: true,
  type: true,
} as const;

type AdminDirectOrderPayload = {
  tempOrderId?: number | null;
  userId: number;
  addressId: number;
  items: {
    productId: number;
    variantId: number;
    quantity: number;
    crmProductVariantId?: string | null;
    price?: number | null;
    total?: number | null;
  }[];
  paymentMode: string;
  paymentStatus: string;
  isShippingApplicable?: number;
  walletDeduction?: number;
  couponCode?: string | null;
  source?: string | null;
  createdBy?: number | null;
  status?: string;
  createdAt?: Date | string | null;
  confirmedAt?: Date | string | null;
  transactions?: {
    transactionId?: string;
    gateway?: string;
    method?: string;
    status?: string;
    paidAmount?: number;
    paymentDate?: string;
    paymentTime?: string;
  } | null;
};

type CalculateOrderPayload = {
  userId: number;
  shippingAddressId: number;
  items: {
    productId: number;
    variantId: number;
    quantity: number;
  }[];
  paymentMode: string;
  isShippingApplicable?: number;
  walletDeduction?: number;
  couponCode?: string | null;
};

type EkartLocationInput = {
  name: string;
  phone: string;
  address: string;
  city: string;
  state: string;
  pin: string | number;
  country?: string;
};

const generateOrderCode = async (tx: any) => {
  const lastOrder = await tx.order.findFirst({
    orderBy: { id: "desc" },
    select: { id: true },
  });
  const orderId = lastOrder ? lastOrder.id : 1;
  const random = Math.floor(10000000 + Math.random() * 90000000);
  return `AGRI${random}${orderId}`;
};

const generateOrderOtp = (): string =>
  Math.floor(10000 + Math.random() * 90000).toString();

const normalizeOrderSource = (value: unknown) => {
  const normalized = String(value ?? "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "_");

  if (
    [
      "APP",
      "PP",
      "TELECALLER",
      "AGRONOMIST",
      "LEADS",
      "FACEBOOK",
      "MARKETING",
    ].includes(normalized)
  ) {
    return normalized;
  }

  return "AGRONOMIST";
};

type AdminOrderOdooUser = {
  id: number;
  name?: string | null;
  mobile?: string | null;
  odooId?: string | null;
};

type AdminOrderOdooAddress = {
  id: number;
  fullName: string;
  mobile: string;
  address: string;
  city: string;
  stateName: string;
  district?: string | null;
  block?: string | null;
  village?: string | null;
  pinCode: string;
  lat?: number | null;
  long?: number | null;
  odooId?: string | null;
};

const normalizePaymentModeForOdoo = (value: unknown) => {
  const normalized = String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, "_");

  if (
    normalized === "cash_on_delivery" ||
    normalized === "cod" ||
    normalized === "cash"
  ) {
    return "cash_on_delivery";
  }

  if (
    normalized === "upi" ||
    normalized === "online" ||
    normalized === "prepaid" ||
    normalized === "razorpay"
  ) {
    return "upi";
  }

  return normalized || "upi";
};

const buildOdooConfirmPayloadForOrder = (input: {
  orderId: number;
  odooOrderId?: number | null;
  totalAmount: number;
  paymentMode?: string | null;
  paymentStatus?: string | null;
  warehouseId?: number | null;
  trackingNo?: string | null;
  deliveryFee?: number | null;
  shippingProvider?: "EKART" | "DARK_STORE" | null;
}) => {
  const totalAmount = Number(input.totalAmount ?? 0);
  const paymentMode = normalizePaymentModeForOdoo(input.paymentMode);
  const isCod = paymentMode === "cash_on_delivery";
  const crmShippingId = input.shippingProvider === "DARK_STORE" ? 5 : 3;
  const isPaid =
    !isCod &&
    ["PAID", "SUCCESS", "CAPTURED"].includes(
      String(input.paymentStatus ?? "")
        .trim()
        .toUpperCase(),
    );
  /** Binary online payment: fully paid or unpaid (no partial instalments). */
  const paidAmount = isCod ? 0 : isPaid ? totalAmount : 0;
  const remainingAmount = Math.max(0, totalAmount - paidAmount);

  return {
    orders: [
      {
        order_id: input.odooOrderId ?? input.orderId,
        order_status: "confirmed",
        ...(input.warehouseId ? { warehouse_id: input.warehouseId } : {}),
        ...(input.trackingNo ? { tracking_no: input.trackingNo } : {}),
        shipping: {
          crm_shipping_id: crmShippingId,
          shipping_amount: String(Number(input.deliveryFee ?? 0)),
          expected_shipping_cost: String(Number(input.deliveryFee ?? 0)),
          weight: "",
        },
        ...(!isCod
          ? {
              payment: {
                amounts: {
                  order_amount: totalAmount.toFixed(2),
                  paid_amount: paidAmount.toFixed(2),
                  remaining_amount: remainingAmount.toFixed(2),
                },
              },
            }
          : {}),
        ...(isCod
          ? {}
          : {
              transactions:
                paidAmount > 0
                  ? [
                      {
                        transaction_id: "",
                        gateway: "UPI",
                        method: paymentMode,
                        status: isPaid ? "success" : "pending",
                        paid_amount: paidAmount.toFixed(2),
                        payment_date: new Date().toISOString().slice(0, 10),
                        payment_time: new Date().toTimeString().slice(0, 5),
                      },
                    ]
                  : [],
            }),
      },
    ],
  };
};

const ensureAdminOrderOdooContactSync = async (input: {
  user: AdminOrderOdooUser;
  address: AdminOrderOdooAddress;
  createdBy?: number | null;
}) => {
  const isIgnorableAddressSyncError = (message: string): boolean => {
    const normalizedMessage = String(message ?? "")
      .trim()
      .toLowerCase();

    return (
      normalizedMessage.includes("processed 1 child contacts") &&
      normalizedMessage.includes("0 successful") &&
      normalizedMessage.includes("1 failed")
    );
  };

  let resolvedUserOdooId = input.user.odooId?.trim() || null;
  let resolvedAddressOdooId = input.address.odooId?.trim() || null;

  if (!resolvedUserOdooId) {
    const farmerSyncResult = await syncFarmerToOdooCrm({
      name: String(
        input.user.name?.trim() || input.address.fullName?.trim() || "Customer",
      ),
      mobile: String(
        input.user.mobile?.trim() || input.address.mobile?.trim() || "",
      ),
      source: "AGRONOMIST",
      userId: input.user.id,
      createdBy: input.createdBy ?? undefined,
      location: {
        fullAddress: input.address.address,
        state: input.address.stateName,
        district: input.address.district ?? input.address.city ?? "",
        block: input.address.block ?? undefined,
        village: input.address.village ?? undefined,
        pin: input.address.pinCode,
        lat: input.address.lat ?? undefined,
        long: input.address.long ?? undefined,
      },
      crops: [],
    });

    if (!farmerSyncResult.success) {
      throw new Error(`Customer Odoo sync failed: ${farmerSyncResult.message}`);
    }

    resolvedUserOdooId = farmerSyncResult.odooId?.trim() || null;
    if (resolvedUserOdooId) {
      const existingOdooOwner = await prisma.user.findFirst({
        where: {
          odooId: resolvedUserOdooId,
          id: { not: input.user.id },
        },
        select: {
          id: true,
          name: true,
          mobile: true,
          odooId: true,
        },
      });

      await prisma.user.update({
        where: { id: input.user.id },
        data: { odooId: resolvedUserOdooId },
      });
    }
  }

  if (!resolvedUserOdooId) {
    throw new Error("Customer Odoo ID could not be resolved");
  }

  if (!resolvedAddressOdooId) {
    const addressSyncResult = await syncAddressToOdooChildContact({
      crm_id: String(input.address.id),
      parentOdooId: resolvedUserOdooId,
      type: "shipping_address",
      fullName: input.address.fullName,
      mobile: input.address.mobile,
      pinCode: input.address.pinCode,
      address: input.address.address,
      district: input.address.district ?? input.address.city ?? "",
      state: input.address.stateName,
      stateName: input.address.stateName,
    });
  }

  return {
    userOdooId: resolvedUserOdooId,
    addressOdooId: resolvedAddressOdooId,
  };
};

const buildAdminDirectOrderOdooPayload = (input: {
  orderCode: string;
  companyId: number;
  employeeId?: number | null;
  user: { id: number; odooId?: string | null };
  address: { id: number; odooId?: string | null };
  createdBy?: number | null;
  orderItemsData: Array<{
    variantId: number;
    quantity: number;
    crmProductVariantId?: string | null;
    price: number;
    total: number;
  }>;
  deliveryFee: number;
  subtotal: number;
  discount?: number;
  couponCode?: string | null;
  couponDiscount?: number;
  totalAmount: number;
  paymentMode?: string | null;
  paymentStatus?: string | null;
  shippingProvider?: "EKART" | "DARK_STORE" | null;
  transactions?: {
    transactionId?: string;
    gateway?: string;
    method?: string;
    status?: string;
    paidAmount?: number;
    paymentDate?: string;
    paymentTime?: string;
  } | null;
}) => {
  const paymentMode = normalizePaymentModeForOdoo(input.paymentMode);

  const isCod = paymentMode === "cash_on_delivery";
  const crmShippingId = input.shippingProvider === "DARK_STORE" ? 5 : 3;
  const totalAmount = Number(input.totalAmount ?? 0);
  const paidAmount = isCod
    ? 0
    : Number(input.transactions?.paidAmount ?? totalAmount);
  const remainingAmount = Math.max(0, totalAmount - paidAmount);
  console.log(input, "?????????????????????/");
  return {
    orders: [
      {
        order_no: input.orderCode,
        crm_company_id: input.companyId,
        /** Odoo res.partner ids from contact sync where possible. */
        customer_id: input.user.odooId
          ? Number(input.user.odooId)
          : input.user.id,
        shipping_id: input.user.odooId
          ? Number(input.user.odooId)
          : input.user.id,
        ...(input.employeeId !== undefined && input.employeeId !== null
          ? { employee_id: input.employeeId }
          : {}),
        discount_amount: String(
          Number(input.discount ?? 0) + Number(input.couponDiscount ?? 0),
        ),
        ...(input.couponCode
          ? {
              coupon_code: String(input.couponCode),
              coupon_discount_amount: String(input.couponDiscount ?? 0),
            }
          : {}),
        order_items: input.orderItemsData.map((item) => ({
          crm_product_variant_id:
            item.crmProductVariantId != null
              ? String(item.crmProductVariantId)
              : String(item.variantId),
          price: Number(item.price ?? 0),
          quantity: String(item.quantity ?? 0),
          total_amount: String(item.total ?? 0),
        })),
        shipping: {
          crm_shipping_id: crmShippingId,
          shipping_amount: String(input.deliveryFee ?? 0),
          expected_shipping_cost: String(input.deliveryFee ?? 0),
          weight: "",
        },
        totals: {
          total_order_amount: String(input.subtotal ?? 0),
          grand_total: String(input.totalAmount ?? 0),
          discount_amount: String(
            Number(input.discount ?? 0) + Number(input.couponDiscount ?? 0),
          ),
          coupon_discount_amount: String(input.couponDiscount ?? 0),
          net_order_amount: String(input.totalAmount ?? 0),
        },

        ...(!isCod && input.transactions
          ? {
              transactions: {
                transaction_id: input.transactions.transactionId ?? "",
                gateway: input.transactions.gateway ?? "razorpay",
                method: input.transactions.method ?? paymentMode,
                status: input.transactions.status ?? "success",
                paid_amount: String(
                  input.transactions.paidAmount ?? totalAmount,
                ),
                payment_date: input.transactions.paymentDate ?? "",
                payment_time: input.transactions.paymentTime ?? "",
              },
            }
          : {}),
      },
    ],
  };
};

const startOfMonthUtc = (d: Date) =>
  new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1, 0, 0, 0, 0));

const endOfMonthUtc = (d: Date) =>
  new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0, 23, 59, 59, 999),
  );

const setOrderOdooSyncFieldsCompat = async (
  tx: any,
  orderId: number,
  payload: {
    odooOrderId?: number | null;
    invoiceDownloadUrl?: string | null;
  },
) => {
  await tx.$executeRawUnsafe(
    `UPDATE "Order"
     SET "odoo_order_id" = $1,
         "invoice_download_url" = $2
     WHERE "id" = $3`,
    payload.odooOrderId ?? null,
    payload.invoiceDownloadUrl ?? null,
    orderId,
  );
};

export const distributeCommissionOnOrderDelivered = async (
  tx: any,
  order: {
    id: number;
    userId?: number | null;
    createdBy?: number | null;
    totalAmount: number;
    deliveredAt?: Date | null;
  },
) => {
  const beneficiaryUserId = Number(order.createdBy ?? 0);

  if (!beneficiaryUserId) return;

  const effectiveDate = order.deliveredAt ?? new Date();
  const monthStart = startOfMonthUtc(effectiveDate);
  const monthEnd = endOfMonthUtc(effectiveDate);
  const allowedCommissionRoles = new Set(["BSO", "DSO", "PP", "AGRONOMIST"]);

  const beneficiaryUser = await tx.user.findUnique({
    where: { id: beneficiaryUserId },
    select: {
      id: true,
      role: {
        select: { name: true },
      },
    },
  });

  const beneficiaryRoleName = String(
    beneficiaryUser?.role?.name ?? "",
  ).toUpperCase();
  if (!allowedCommissionRoles.has(beneficiaryRoleName)) {
    return;
  }

  const deliveredOrdersWhere = {
    createdBy: beneficiaryUserId,
    status: "DELIVERED",
    orderStatuses: {
      some: {
        status: "delivered",
        date: { gte: monthStart, lte: monthEnd },
      },
    },
  };

  const [targets, deliveredOrders] = await Promise.all([
    tx.target.findMany({
      where: {
        userId: beneficiaryUserId,
        month: {
          gte: monthStart,
          lt: new Date(
            Date.UTC(
              monthStart.getUTCFullYear(),
              monthStart.getUTCMonth() + 1,
              1,
            ),
          ),
        },
      },
      select: {
        id: true,
        roleId: true,
        metricType: true,
        orderTarget: true,
        target: true,
        achievedTarget: true,
        incentiveEarned: true,
        commission: true,
        commissionType: true,
        targetType: true,
        fixedReward: true,
        role: { select: { name: true } },
      },
      orderBy: { id: "asc" },
    }),
    tx.order.findMany({
      where: deliveredOrdersWhere,
      select: { id: true, totalAmount: true },
    }),
  ]);

  const existingCommissionLogs = (await tx.$queryRaw`
    SELECT "target_id" as "targetId"
    FROM "order_commission_logs"
    WHERE "order_id" = ${order.id}
  `) as Array<{ targetId: number }>;
  const alreadyProcessedTargetIds = new Set(
    existingCommissionLogs.map((row) => Number(row.targetId)).filter(Boolean),
  );

  const orderTargets = (targets ?? []).filter((target: any) => {
    const metricType = String(target?.metricType ?? "")
      .trim()
      .toLowerCase();
    return metricType === "order" || metricType === "orders";
  });

  if (!orderTargets.length) return;

  const isCurrentOrderAlreadyIncluded = (deliveredOrders ?? []).some(
    (row: any) => Number(row?.id) === order.id,
  );
  const currentAchievedSales =
    (deliveredOrders ?? []).reduce(
      (sum: number, row: any) => sum + Number(row?.totalAmount ?? 0),
      0,
    ) + (isCurrentOrderAlreadyIncluded ? 0 : Number(order.totalAmount ?? 0));
  const currentAchievedOrders =
    Number(deliveredOrders?.length ?? 0) +
    (isCurrentOrderAlreadyIncluded ? 0 : 1);
  const currentOrderAmount = Number(order.totalAmount ?? 0);

  let totalRewardToAdd = 0;
  const rewardBreakdown: Array<Record<string, unknown>> = [];

  for (const target of orderTargets) {
    if (alreadyProcessedTargetIds.has(Number(target.id))) {
      rewardBreakdown.push({
        targetId: target.id,
        roleId: target.roleId,
        roleName: target.role?.name ?? null,
        skipped: true,
        skipReason: "Commission already processed for this order and target",
      });
      continue;
    }

    const previousAchieved = Number(target.achievedTarget ?? 0);
    const previousIncentiveEarned = Number(
      (target as any).incentiveEarned ?? 0,
    );
    const targetValue = Number(target.target ?? 0);
    const orderCountTarget = Number(target.orderTarget ?? target.target ?? 0);
    const commissionValue = Number(target.commission ?? 0);
    const fixedRewardValue = Number(
      target.fixedReward ?? target.commission ?? 0,
    );
    const effectiveTargetType = target.targetType ?? target.commissionType;

    let rewardDelta = 0;
    let eligibleOrderAmount = 0;
    let nextAchievedTargetValue = previousAchieved;
    let targetReached = false;

    if (effectiveTargetType === "PERCENTAGE") {
      const remainingTargetAmount = Math.max(0, targetValue - previousAchieved);
      eligibleOrderAmount = Math.max(
        0,
        currentOrderAmount - remainingTargetAmount,
      );

      if (eligibleOrderAmount > 0 && commissionValue > 0) {
        rewardDelta += (eligibleOrderAmount * commissionValue) / 100;
      }

      nextAchievedTargetValue = currentAchievedSales;
      targetReached = currentAchievedSales >= targetValue;
    } else if (
      effectiveTargetType === "FLAT" &&
      previousAchieved < orderCountTarget &&
      currentAchievedOrders >= orderCountTarget
    ) {
      rewardDelta += fixedRewardValue;
      nextAchievedTargetValue = currentAchievedOrders;
      targetReached = currentAchievedOrders >= orderCountTarget;
    } else if (effectiveTargetType === "FLAT") {
      nextAchievedTargetValue = currentAchievedOrders;
      targetReached = currentAchievedOrders >= orderCountTarget;
    }

    const normalizedRewardDelta = Math.round(rewardDelta * 100) / 100;
    await tx.target.update({
      where: { id: target.id },
      data: {
        achievedTarget: nextAchievedTargetValue,
        incentiveEarned: previousIncentiveEarned + normalizedRewardDelta,
      } as any,
    });

    if (normalizedRewardDelta > 0) {
      await tx.$executeRaw`
        INSERT INTO "order_commission_logs"
          ("order_id", "target_id", "role_id", "achieved_before", "achieved_after", "order_count", "order_amount", "earned_amount")
        VALUES
          (${order.id}, ${target.id}, ${target.roleId}, ${previousAchieved}, ${nextAchievedTargetValue}, ${currentAchievedOrders}, ${currentOrderAmount}, ${normalizedRewardDelta})
      `;
    }

    totalRewardToAdd += normalizedRewardDelta;
    rewardBreakdown.push({
      targetId: target.id,
      roleId: target.roleId,
      roleName: target.role?.name ?? null,
      targetType: effectiveTargetType ?? null,
      targetAmount: targetValue,
      orderCountTarget,
      previousAchievedAmount: previousAchieved,
      currentAchievedAmount:
        effectiveTargetType === "FLAT"
          ? currentAchievedOrders
          : currentAchievedSales,
      achievedOrderCount: currentAchievedOrders,
      currentOrderAmount,
      eligibleOrderAmount,
      achievedSalesAmount: currentAchievedSales,
      baseCommissionValue: commissionValue,
      fixedRewardValue,
      previousIncentiveEarned,
      currentIncentiveEarned: previousIncentiveEarned + normalizedRewardDelta,
      incentive: normalizedRewardDelta,
      earnedAmount: normalizedRewardDelta,
      rewardEarned: normalizedRewardDelta,
      logCreated: normalizedRewardDelta > 0,
      targetReached,
    });
  }

  const roundedReward = Math.round(totalRewardToAdd);
  if (roundedReward > 0) {
    await tx.user.update({
      where: { id: beneficiaryUserId },
      data: { coin: { increment: roundedReward } },
    });
  }

  logger.info(
    {
      event: "order_confirm_commission_distribution",
      orderId: order.id,
      orderAmount: Number(order.totalAmount ?? 0),
      beneficiaryUserId,
      deliveredAt: effectiveDate,
      monthStart,
      monthEnd,
      achievedSalesAfterDelivery: currentAchievedSales,
      achievedOrdersAfterDelivery: currentAchievedOrders,
      totalCommissionEarned: Math.round(totalRewardToAdd * 100) / 100,
      totalCoinCredited: roundedReward,
      targetCount: orderTargets.length,
      breakdown: rewardBreakdown,
    },
    "Order delivered commission distributed",
  );
};

let orderOtpColumnAvailableCache: boolean | null = null;
const hasOrderOtpColumn = async (): Promise<boolean> => {
  if (orderOtpColumnAvailableCache != null) return orderOtpColumnAvailableCache;
  try {
    const rows = (await prisma.$queryRawUnsafe(`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'Order'
        AND column_name = 'otp'
      LIMIT 1
    `)) as { column_name: string }[];
    orderOtpColumnAvailableCache = rows.length > 0;
    return orderOtpColumnAvailableCache;
  } catch {
    orderOtpColumnAvailableCache = false;
    return false;
  }
};

let orderTempIdColumnAvailableCache: boolean | null = null;
const hasOrderTempIdColumn = async (): Promise<boolean> => {
  if (orderTempIdColumnAvailableCache != null)
    return orderTempIdColumnAvailableCache;
  try {
    const rows = (await prisma.$queryRawUnsafe(`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'Order'
        AND column_name = 'temp_order_id'
      LIMIT 1
    `)) as { column_name: string }[];
    orderTempIdColumnAvailableCache = rows.length > 0;
    return orderTempIdColumnAvailableCache;
  } catch {
    orderTempIdColumnAvailableCache = false;
    return false;
  }
};

const getOrderAdminColumnAvailability = async () => {
  try {
    const rows = (await prisma.$queryRawUnsafe(`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'Order'
        AND column_name IN ('created_by', 'confirmed_by', 'source')
    `)) as { column_name: string }[];

    const columnNames = new Set(rows.map((row) => row.column_name));
    return {
      hasCreatedBy: columnNames.has("created_by"),
      hasConfirmedBy: columnNames.has("confirmed_by"),
      hasSource: columnNames.has("source"),
    };
  } catch {
    return {
      hasCreatedBy: false,
      hasConfirmedBy: false,
      hasSource: false,
    };
  }
};

const calculateDistance = (
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number => {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
};

const geocodeAddressOSM = async (address: {
  fullName?: string;
  address?: string;
  city?: string;
  district?: string;
  stateName?: string;
  pinCode?: string;
  village?: string;
  block?: string;
}): Promise<{ lat: number | null; long: number | null }> => {
  try {
    const addressParts = [
      address.village,
      address.block,
      address.district,
      address.city,
      address.stateName,
      address.pinCode,
      address.address,
    ].filter((part) => part && part.trim());

    const addressString = addressParts.join(", ");

    if (!addressString) {
      return { lat: null, long: null };
    }

    const encodedAddress = encodeURIComponent(addressString);
    const response = await fetch(
      `https://nominatim.openstreetmap.org/search?q=${encodedAddress}&format=json&limit=1`,
      {
        headers: {
          "User-Agent": "Gramik-App/1.0",
        },
      },
    );

    const data: any = await response.json();

    if (data && Array.isArray(data) && data.length > 0) {
      return {
        lat: parseFloat(data[0].lat),
        long: parseFloat(data[0].lon),
      };
    }

    return { lat: null, long: null };
  } catch (error) {
    console.error("Geocoding error:", error);
    return { lat: null, long: null };
  }
};

const getUserAndValidate = async (addressId: number, userId: number) => {
  const address = await prisma.address.findFirst({
    where: { id: addressId, userId: userId },
    include: {
      user: {
        select: {
          id: true,
          name: true,
          mobile: true,
          coin: true,
          odooId: true,
          role: {
            select: { name: true },
          },
        },
      },
    },
  });

  if (!address) {
    return {
      error: {
        status: false,
        statusCode: 404,
        msg: "Address not found for selected user",
        data: null,
      },
    };
  }

  if (!address.user) {
    return {
      error: {
        status: false,
        statusCode: 404,
        msg: "User not found for this address",
        data: null,
      },
    };
  }

  return {
    user: address.user,
    address: {
      id: address.id,
      fullName: address.fullName,
      mobile: address.mobile,
      address: address.address,
      city: address.city,
      stateName: address.stateName,
      district: address.district,
      block: address.block,
      village: address.village,
      pinCode: address.pinCode,
      lat: address.lat,
      long: address.long,
      isDefault: address.isDefault,
      odooId: address.odooId,
      userId: address.userId,
    },
  };
};

const getAddressWithGeocodingFromAddress = async (address: any) => {
  let updatedAddress = { ...address };

  if (
    !address.lat ||
    !address.long ||
    address.lat === 0 ||
    address.long === 0
  ) {
    const geocoded = await geocodeAddressOSM(address);

    if (geocoded.lat && geocoded.long) {
      await prisma.address.update({
        where: { id: address.id },
        data: {
          lat: geocoded.lat,
          long: geocoded.long,
        },
      });

      updatedAddress = {
        ...address,
        lat: geocoded.lat,
        long: geocoded.long,
      };
    }
  }

  return updatedAddress;
};

const validateOrderItems = (items: any[]) => {
  if (!items || items.length === 0) {
    return { valid: false, msg: "At least one order item is required" };
  }

  for (const item of items) {
    if (!item.quantity || item.quantity <= 0) {
      return { valid: false, msg: "Quantity must be greater than 0" };
    }
  }

  return { valid: true };
};

const getProductsAndVariants = async (
  productIds: number[],
  variantIds: number[],
) => {
  const [products, variants] = await Promise.all([
    prisma.product.findMany({
      where: { id: { in: productIds } },
      select: { id: true, name: true, odooProductId: true, odooSku: true },
    }),
    prisma.productVariant.findMany({
      where: { id: { in: variantIds } },
      select: {
        id: true,
        sku: true,
        status: true,
        productId: true,
        variantValues: {
          select: { attributeValue: true },
        },
      },
    }),
  ]);

  return { products, variants };
};

const getLocationPricesForVariants = async (variantIds: number[]) => {
  const locationPrices = await prisma.productVariantLocationPrice.findMany({
    where: {
      variantId: { in: variantIds },
    },
    select: {
      id: true,
      variantId: true,
      stateId: true,
      sellerPrice: true,
      farmerPrice: true,
      stock: true,
      isAvailable: true,
      status: true,
    },
  });

  return locationPrices;
};

const validateProductsAndVariants = (
  items: any[],
  productMap: Map<any, any>,
  variantMap: Map<any, any>,
) => {
  for (const item of items) {
    const product = productMap.get(item.productId);
    if (!product) {
      return {
        valid: false,
        msg: `Product not found for productId ${item.productId}`,
      };
    }
    const variant = variantMap.get(item.variantId);
    if (!variant || variant.productId !== item.productId) {
      return {
        valid: false,
        msg: `Variant not found for productId ${item.productId} and variantId ${item.variantId}`,
      };
    }
  }
  return { valid: true };
};

const findNearestBusinessLocationWithAllVariants = async (
  stateName: string,
  lat: number | null,
  long: number | null,
  variantIds: number[],
  requiredQtyByVariant: Map<number, number>,
) => {
  const businessLocations = await prisma.businessLocation.findMany({
    where: {
      state: stateName,
      status: "ACTIVE",
    },
    select: {
      id: true,
      name: true,
      lat: true,
      long: true,
      companyId: true,
    },
  });

  if (businessLocations.length === 0) {
    return {
      success: false,
      msg: "No business locations found in this state",
      businessLocationId: null,
      unavailableVariants: variantIds,
    };
  }

  const locationAvailability = await Promise.all(
    businessLocations.map(async (location) => {
      const variantInventories = await prisma.variantInventory.findMany({
        where: {
          variantId: { in: variantIds },
          businessLocationId: location.id,
        },
        select: {
          variantId: true,
          quantity: true,
        },
      });

      const inventoryMap = new Map<number, number>();
      for (const inv of variantInventories) {
        const currentQty = inventoryMap.get(inv.variantId) || 0;
        inventoryMap.set(inv.variantId, currentQty + inv.quantity);
      }

      const missingVariants: number[] = [];
      const insufficientStockVariants: number[] = [];
      let allAvailable = true;

      for (const variantId of variantIds) {
        const availableQty = inventoryMap.get(variantId) || 0;
        const requiredQty = requiredQtyByVariant.get(variantId) || 0;

        if (availableQty === 0) {
          allAvailable = false;
          missingVariants.push(variantId);
        } else if (availableQty < requiredQty) {
          allAvailable = false;
          insufficientStockVariants.push(variantId);
        }
      }

      let distance = Infinity;
      if (lat && long && location.lat && location.long) {
        distance = calculateDistance(lat, long, location.lat, location.long);
      }

      return {
        locationId: location.id,
        location,
        allAvailable,
        missingVariants,
        insufficientStockVariants,
        distance,
        inventoryMap,
      };
    }),
  );

  const fullyAvailableLocations = locationAvailability.filter(
    (loc) => loc.allAvailable,
  );

  if (fullyAvailableLocations.length > 0) {
    fullyAvailableLocations.sort((a, b) => a.distance - b.distance);
    return {
      success: true,
      businessLocationId: fullyAvailableLocations[0].locationId,
      companyId: fullyAvailableLocations[0].location.companyId,
      msg: "All variants available at nearest location",
      unavailableVariants: [],
      inventoryMap: fullyAvailableLocations[0].inventoryMap,
    };
  }

  const allMissingVariants = new Set<number>();
  for (const loc of locationAvailability) {
    loc.missingVariants.forEach((v) => allMissingVariants.add(v));
    loc.insufficientStockVariants.forEach((v) => allMissingVariants.add(v));
  }

  const unavailableVariants = Array.from(allMissingVariants);

  return {
    success: false,
    businessLocationId: null,
    companyId: null,
    msg: "All variants not available in any single business location",
    unavailableVariants,
  };
};

const checkVariantsAvailability = async (
  variantIds: number[],
  requiredQtyByVariant: Map<number, number>,
  locationPriceMap: Map<number, any>,
) => {
  const unavailableVariants: number[] = [];
  const insufficientStockVariants: number[] = [];
  const fallbackCandidates: Array<{ variantId: number; requiredQty: number }> =
    [];

  for (const [variantId, requiredQty] of requiredQtyByVariant.entries()) {
    const locationPrice = locationPriceMap.get(variantId);
    if (!locationPrice) {
      unavailableVariants.push(variantId);
      continue;
    }

    const stockAtLocation = Number(locationPrice.stock ?? 0);
    if (!locationPrice.isAvailable) {
      unavailableVariants.push(variantId);
      fallbackCandidates.push({ variantId, requiredQty });
    } else if (stockAtLocation < requiredQty) {
      insufficientStockVariants.push(variantId);
      fallbackCandidates.push({ variantId, requiredQty });
    }
  }

  if (
    unavailableVariants.length === 0 &&
    insufficientStockVariants.length === 0
  ) {
    return {
      allAvailable: true,
      unavailableVariants,
      insufficientStockVariants,
      fallbackBusinessLocation: null,
      fallbackResolvedVariants: [] as number[],
    };
  }

  // Fallback: when stock is not available at current pricing source, try Lucknow - Hub inventory.
  if (fallbackCandidates.length > 0) {
    const hub =
      (await prisma.businessLocation.findFirst({
        where: {
          status: "ACTIVE",
          name: { equals: "Lucknow - Hub", mode: "insensitive" },
        },
        select: { id: true, name: true, city: true, state: true },
      })) ||
      (await prisma.businessLocation.findFirst({
        where: {
          status: "ACTIVE",
          name: { contains: "Lucknow", mode: "insensitive" },
        },
        orderBy: { id: "asc" },
        select: { id: true, name: true, city: true, state: true },
      }));

    if (hub) {
      const requestedVariantSet = new Set(variantIds);
      const fallbackVariantIds = Array.from(
        new Set(
          fallbackCandidates
            .map((c) => c.variantId)
            .filter((variantId) => requestedVariantSet.has(variantId)),
        ),
      );
      const fallbackInventories = await prisma.variantInventory.findMany({
        where: {
          businessLocationId: hub.id,
          variantId: { in: fallbackVariantIds },
        },
        select: { variantId: true, quantity: true },
      });

      const fallbackQtyByVariant = new Map<number, number>();
      for (const row of fallbackInventories) {
        const qty = Math.max(0, Math.floor(Number(row.quantity) || 0));
        fallbackQtyByVariant.set(
          row.variantId,
          (fallbackQtyByVariant.get(row.variantId) ?? 0) + qty,
        );
      }

      const resolvedByFallback = new Set<number>();
      for (const candidate of fallbackCandidates) {
        const fallbackQty = fallbackQtyByVariant.get(candidate.variantId) ?? 0;
        if (fallbackQty >= candidate.requiredQty) {
          resolvedByFallback.add(candidate.variantId);
        }
      }

      if (resolvedByFallback.size > 0) {
        const stillUnavailable = unavailableVariants.filter(
          (v) => !resolvedByFallback.has(v),
        );
        const stillInsufficient = insufficientStockVariants.filter(
          (v) => !resolvedByFallback.has(v),
        );

        return {
          allAvailable:
            stillUnavailable.length === 0 && stillInsufficient.length === 0,
          unavailableVariants: stillUnavailable,
          insufficientStockVariants: stillInsufficient,
          fallbackBusinessLocation: hub,
          fallbackResolvedVariants: Array.from(resolvedByFallback),
        };
      }

      return {
        allAvailable:
          unavailableVariants.length === 0 &&
          insufficientStockVariants.length === 0,
        unavailableVariants,
        insufficientStockVariants,
        fallbackBusinessLocation: hub,
        fallbackResolvedVariants: [] as number[],
      };
    }
  }

  return {
    allAvailable:
      unavailableVariants.length === 0 &&
      insufficientStockVariants.length === 0,
    unavailableVariants,
    insufficientStockVariants,
    fallbackBusinessLocation: null,
    fallbackResolvedVariants: [] as number[],
  };
};

const calculateOrderAmounts = async (
  items: any[],
  locationPriceMap: Map<number, any>,
  shouldUseFarmerPrice: boolean,
  couponCode: string | null,
  subtotal: number,
  paymentMode: string,
  isShippingApplicable: number,
  walletDeduction: number,
  walletBalance: number,
) => {
  let couponDiscount = 0;
  if (couponCode) {
    const coupon = await prisma.coupon.findFirst({
      where: { code: couponCode.toUpperCase().trim(), status: "ACTIVE" },
      select: {
        id: true,
        code: true,
        type: true,
        value: true,
        minAmount: true,
        maxDiscount: true,
        expiryDate: true,
        usageLimit: true,
        usedCount: true,
      },
    });

    if (!coupon) {
      return {
        error: {
          status: false,
          statusCode: 400,
          msg: "Invalid or inactive coupon code",
          data: null,
        },
      };
    }

    if (coupon.expiryDate && new Date() > coupon.expiryDate) {
      return {
        error: {
          status: false,
          statusCode: 400,
          msg: "Coupon has expired",
          data: null,
        },
      };
    }

    if (subtotal < coupon.minAmount) {
      return {
        error: {
          status: false,
          statusCode: 400,
          msg: `Minimum order amount of ${coupon.minAmount} required for this coupon`,
          data: null,
        },
      };
    }

    if (coupon.usageLimit !== null && coupon.usedCount >= coupon.usageLimit) {
      return {
        error: {
          status: false,
          statusCode: 400,
          msg: "Coupon usage limit reached",
          data: null,
        },
      };
    }

    couponDiscount =
      coupon.type === "PERCENTAGE"
        ? Math.min(
            (subtotal * coupon.value) / 100,
            coupon.maxDiscount ?? Infinity,
          )
        : coupon.value;

    couponDiscount = Math.min(couponDiscount, subtotal);
  }

  let deliveryFee = 0;
  if (isShippingApplicable === 1) {
    const shippingCharge = await prisma.shippingCharge.findFirst({
      where: {
        ...(paymentMode === "COD" && { cashOnDelivery: true }),
        ...(paymentMode === "PREPAID" && { prepaid: true }),
        OR: [{ minOrderPrice: null }, { minOrderPrice: { lte: subtotal } }],
        AND: [
          {
            OR: [{ maxOrderPrice: null }, { maxOrderPrice: { gte: subtotal } }],
          },
        ],
      },
      orderBy: { price: "asc" },
    });
    deliveryFee = shippingCharge ? Number(shippingCharge.price) : 0;
  }

  const orderBeforeWallet = subtotal - couponDiscount + deliveryFee;
  const clampedWalletDeduction = Math.min(
    walletDeduction,
    walletBalance,
    orderBeforeWallet,
  );
  const totalAmount = orderBeforeWallet - clampedWalletDeduction;

  return {
    couponDiscount,
    deliveryFee,
    clampedWalletDeduction,
    totalAmount,
    orderBeforeWallet,
  };
};

const prepareOrderItemsData = (
  items: any[],
  locationPriceMap: Map<number, any>,
  shouldUseFarmerPrice: boolean,
) => {
  let subtotal = 0;
  const orderItemsData = items.map((item) => {
    const locationPrice = locationPriceMap.get(item.variantId)!;
    const fallbackPrice = Number(
      shouldUseFarmerPrice
        ? (locationPrice.farmerPrice ?? locationPrice.sellerPrice ?? 0)
        : (locationPrice.sellerPrice ?? locationPrice.farmerPrice ?? 0),
    );
    const hasExplicitTotal =
      item.total != null && Number.isFinite(Number(item.total));
    const hasExplicitPrice =
      item.price != null && Number.isFinite(Number(item.price));

    const total = hasExplicitTotal
      ? Number(item.total)
      : Number(
          (hasExplicitPrice ? Number(item.price) : fallbackPrice) *
            item.quantity,
        );
    const price =
      item.quantity > 0
        ? Number(
            hasExplicitPrice
              ? Number(item.price)
              : total / Number(item.quantity),
          )
        : 0;
    subtotal += total;

    return {
      productId: item.productId,
      variantId: item.variantId,
      quantity: item.quantity,
      crmProductVariantId:
        item.crmProductVariantId != null
          ? String(item.crmProductVariantId)
          : null,
      price,
      total,
    };
  });

  return { orderItemsData, subtotal };
};

export const createAdminDirectOrder = async (
  payload: AdminDirectOrderPayload,
) => {
  try {
    const {
      tempOrderId = null,
      userId,
      addressId,
      items,
      paymentMode,
      paymentStatus,
      isShippingApplicable = 1,
      walletDeduction = 0,
      couponCode = null,
      source = null,
      createdBy = null,
      status = "PENDING",
      createdAt = null,
      confirmedAt = null,
      transactions = null,
    } = payload;

    const itemsValidation = validateOrderItems(items);
    if (!itemsValidation.valid) {
      return {
        status: false,
        statusCode: 400,
        msg: itemsValidation.msg,
        data: null,
      };
    }

    const userAddressResult = await getUserAndValidate(
      Number(addressId),
      Number(userId),
    );
    if (userAddressResult.error) return userAddressResult.error;
    let { user, address } = userAddressResult;

    address = await getAddressWithGeocodingFromAddress(address);

    const odooContactSync = await ensureAdminOrderOdooContactSync({
      user,
      address,
      createdBy,
    });
    const syncedUser = {
      ...user,
      odooId: odooContactSync.userOdooId,
    };
    const syncedAddress = {
      ...address,
      odooId: odooContactSync.addressOdooId,
    };

    const productIds = Array.from(
      new Set(items.map((item) => Number(item.productId))),
    );
    const variantIds = Array.from(
      new Set(items.map((item) => Number(item.variantId))),
    );

    const { products, variants } = await getProductsAndVariants(
      productIds,
      variantIds,
    );
    const locationPrices = await getLocationPricesForVariants(variantIds);

    const productMap = new Map(products.map((p) => [p.id, p]));
    const variantMap = new Map(variants.map((v) => [v.id, v]));
    const locationPriceMap = new Map<number, any>();
    for (const locationPrice of locationPrices) {
      if (!locationPriceMap.has(locationPrice.variantId)) {
        locationPriceMap.set(locationPrice.variantId, locationPrice);
      }
    }

    const productsVariantsValidation = validateProductsAndVariants(
      items,
      productMap,
      variantMap,
    );
    if (!productsVariantsValidation.valid) {
      return {
        status: false,
        statusCode: 404,
        msg: productsVariantsValidation.msg,
        data: null,
      };
    }

    const requiredQtyByVariant = new Map<number, number>();
    for (const item of items) {
      requiredQtyByVariant.set(
        Number(item.variantId),
        (requiredQtyByVariant.get(Number(item.variantId)) ?? 0) +
          Number(item.quantity),
      );
    }

    const availabilityCheck = await checkVariantsAvailability(
      variantIds,
      requiredQtyByVariant,
      locationPriceMap,
    );

    if (!availabilityCheck.allAvailable) {
      const businessLocationResult =
        await findNearestBusinessLocationWithAllVariants(
          syncedAddress.stateName,
          syncedAddress.lat,
          syncedAddress.long,
          variantIds,
          requiredQtyByVariant,
        );

      if (!businessLocationResult.success) {
        return {
          status: false,
          statusCode: 400,
          msg: `Following products are not available: Variants ${businessLocationResult.unavailableVariants.join(", ")}. Please remove these items from your order.`,
          data: {
            unavailableVariants: businessLocationResult.unavailableVariants,
            message: "400 return karo this product not available",
          },
        };
      }

      const specificLocationPrices =
        await prisma.productVariantLocationPrice.findMany({
          where: {
            variantId: { in: variantIds },
          },
          select: {
            id: true,
            variantId: true,
            stateId: true,
            sellerPrice: true,
            farmerPrice: true,
            stock: true,
            isAvailable: true,
            status: true,
          },
        });

      locationPriceMap.clear();
      for (const locationPrice of specificLocationPrices) {
        locationPriceMap.set(locationPrice.variantId, locationPrice);
      }

      const specificAvailabilityCheck = await checkVariantsAvailability(
        variantIds,
        requiredQtyByVariant,
        locationPriceMap,
      );

      if (!specificAvailabilityCheck.allAvailable) {
        return {
          status: false,
          statusCode: 400,
          msg: `Insufficient stock or unavailable variants at nearest location`,
          data: {
            unavailableVariants: specificAvailabilityCheck.unavailableVariants,
            insufficientStockVariants:
              specificAvailabilityCheck.insufficientStockVariants,
            fallbackBusinessLocation:
              specificAvailabilityCheck.fallbackBusinessLocation,
            fallbackResolvedVariants:
              specificAvailabilityCheck.fallbackResolvedVariants,
          },
        };
      }
    }

    if (!availabilityCheck.allAvailable && locationPriceMap.size > 0) {
      const finalCheck = await checkVariantsAvailability(
        variantIds,
        requiredQtyByVariant,
        locationPriceMap,
      );
      if (!finalCheck.allAvailable) {
        return {
          status: false,
          statusCode: 400,
          msg: `Products not available: Variants ${[...finalCheck.unavailableVariants, ...finalCheck.insufficientStockVariants].join(", ")}`,
          data: {
            fallbackBusinessLocation: finalCheck.fallbackBusinessLocation,
            fallbackResolvedVariants: finalCheck.fallbackResolvedVariants,
          },
        };
      }
    }

    const shouldUseFarmerPrice = true;
    const { orderItemsData, subtotal } = prepareOrderItemsData(
      items,
      locationPriceMap,
      shouldUseFarmerPrice,
    );

    const walletBalance = Number(user.coin ?? 0);
    const amountsResult = await calculateOrderAmounts(
      items,
      locationPriceMap,
      shouldUseFarmerPrice,
      couponCode,
      subtotal,
      paymentMode,
      isShippingApplicable,
      walletDeduction,
      walletBalance,
    );

    if (amountsResult.error) return amountsResult.error;

    const { couponDiscount, deliveryFee, clampedWalletDeduction, totalAmount } =
      amountsResult;

    const orderItemsCreateData = orderItemsData.map(
      ({ crmProductVariantId, ...item }) => item,
    );

    const hasOtpColumn = await hasOrderOtpColumn();
    const hasTempOrderIdColumn = await hasOrderTempIdColumn();
    const resolvedCreatedAt = createdAt != null ? new Date(createdAt) : null;
    const resolvedConfirmedAt =
      confirmedAt != null ? new Date(confirmedAt) : null;
    const normalizedSource = normalizeOrderSource(source);

    const order: any = await prisma.$transaction(async (tx) => {
      const orderCode = await generateOrderCode(tx);
      const otp = generateOrderOtp();
      const createdOrder = await tx.order.create({
        data: {
          code: orderCode,
          ...(hasOtpColumn ? { otp } : {}),
          userId: Number(userId),
          addressId: Number(addressId),
          shippingAddress: syncedAddress as any,
          billingAddress: syncedAddress as any,
          subtotal,
          discount: 0,
          couponCode,
          couponDiscount,
          deliveryFee,
          walletDeduction: clampedWalletDeduction,
          totalAmount,
          status,
          paymentMode,
          paymentStatus,
          source: normalizedSource as any,
          createdBy: createdBy ? Number(createdBy) : null,
          ...(resolvedCreatedAt && !Number.isNaN(resolvedCreatedAt.getTime())
            ? { createdAt: resolvedCreatedAt }
            : {}),
          ...(resolvedConfirmedAt &&
          !Number.isNaN(resolvedConfirmedAt.getTime())
            ? { confirmedAt: resolvedConfirmedAt }
            : {}),
          items: { create: orderItemsCreateData },
        } as any,
        include: { items: true },
      });

      if (
        hasTempOrderIdColumn &&
        tempOrderId != null &&
        Number.isInteger(tempOrderId) &&
        tempOrderId > 0
      ) {
        await tx.$executeRawUnsafe(
          `UPDATE "Order" SET "temp_order_id" = $1 WHERE "id" = $2`,
          tempOrderId,
          createdOrder.id,
        );
      }

      for (const [variantId, requiredQty] of requiredQtyByVariant.entries()) {
        const locationPrice = locationPriceMap.get(variantId);
        if (!locationPrice?.id) continue;

        await tx.productVariantLocationPrice.update({
          where: { id: locationPrice.id },
          data: { stock: { decrement: requiredQty } },
        });
      }

      if (couponCode) {
        await tx.coupon.updateMany({
          where: { code: couponCode.toUpperCase().trim() },
          data: { usedCount: { increment: 1 } },
        });
      }

      if (clampedWalletDeduction > 0) {
        await tx.user.update({
          where: { id: Number(userId) },
          data: { coin: { decrement: clampedWalletDeduction } },
        });
      }

      return createdOrder;
    });

    const enrichedOrder = {
      ...order,
    };

    return {
      status: true,
      statusCode: 201,
      msg: "Order created successfully",
      data: enrichedOrder,
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 502,
      msg: error?.message || "Order creation failed",
      data: null,
    };
  }
};

// export const createAdminDirectOrder = async (
//   payload: AdminDirectOrderPayload,
// ) => {
//   try {
//     const {
//       tempOrderId = null,
//       userId,
//       addressId,
//       items,
//       paymentMode,
//       paymentStatus,
//       isShippingApplicable = 1,
//       walletDeduction = 0,
//       couponCode = null,
//       source = null,
//       createdBy = null,
//       status = "PENDING",
//       createdAt = null,
//       confirmedAt = null,
//       transactions = null,
//     } = payload;

//     if (!items || items.length === 0) {
//       return {
//         status: false,
//         statusCode: 400,
//         msg: "At least one order item is required",
//         data: null,
//       };
//     }

//     for (const item of items) {
//       if (!item.quantity || item.quantity <= 0) {
//         return {
//           status: false,
//           statusCode: 400,
//           msg: "Quantity must be greater than 0",
//           data: null,
//         };
//       }
//     }

//     const user = await prisma.user.findUnique({
//       where: { id: userId },
//       select: {
//         id: true,
//         name: true,
//         mobile: true,
//         coin: true,
//         odooId: true,
//         role: {
//           select: {
//             name: true,
//           },
//         },
//       },
//     });
//     if (!user) {
//       return {
//         status: false,
//         statusCode: 404,
//         msg: "User not found",
//         data: null,
//       };
//     }

//     const address = await prisma.address.findFirst({
//       where: { id: addressId, userId },
//       select: {
//         id: true,
//         fullName: true,
//         mobile: true,
//         address: true,
//         city: true,
//         stateName: true,
//         district: true,
//         block: true,
//         village: true,
//         pinCode: true,
//         lat: true,
//         long: true,
//         isDefault: true,
//         odooId: true,
//       },
//     });
//     if (!address) {
//       return {
//         status: false,
//         statusCode: 404,
//         msg: "Address not found for selected user",
//         data: null,
//       };
//     }

//     const odooContactSync = await ensureAdminOrderOdooContactSync({
//       user,
//       address,
//       createdBy,
//     });
//     const syncedUser = {
//       ...user,
//       odooId: odooContactSync.userOdooId,
//     };
//     const syncedAddress = {
//       ...address,
//       odooId: odooContactSync.addressOdooId,
//     };

//     const state = await prisma.state.findUnique({
//       where: { name: syncedAddress.stateName },
//     });

//     const productIds = Array.from(new Set(items.map((item) => item.productId)));
//     const variantIds = Array.from(new Set(items.map((item) => item.variantId)));

//     const [products, variants, locationPrices] = await Promise.all([
//       prisma.product.findMany({
//         where: { id: { in: productIds } },
//         select: { id: true, name: true, odooProductId: true, odooSku: true },
//       }),
//       prisma.productVariant.findMany({
//         where: { id: { in: variantIds } },
//         select: {
//           id: true,
//           sku: true,
//           status: true,
//           productId: true,
//           variantValues: {
//             select: { attributeValue: true },
//           },
//         },
//       }),
//       prisma.productVariantLocationPrice.findMany({
//         where: {
//           variantId: { in: variantIds },
//         },
//         select: {
//           id: true,
//           variantId: true,
//           stateId: true,
//           sellerPrice: true,
//           farmerPrice: true,
//           stock: true,
//           isAvailable: true,
//           status: true,
//         },
//       }),
//     ]);

//     const productMap = new Map(products.map((p) => [p.id, p]));
//     const variantMap = new Map(variants.map((v) => [v.id, v]));
//     const locationPriceMap = new Map<number, (typeof locationPrices)[number]>();
//     for (const locationPrice of locationPrices) {
//       if (!locationPriceMap.has(locationPrice.variantId)) {
//         locationPriceMap.set(locationPrice.variantId, locationPrice);
//       }
//     }

//     for (const item of items) {
//       const product = productMap.get(item.productId);
//       if (!product) {
//         return {
//           status: false,
//           statusCode: 404,
//           msg: `Product not found for productId ${item.productId}`,
//           data: null,
//         };
//       }
//       const variant = variantMap.get(item.variantId);
//       if (!variant || variant.productId !== item.productId) {
//         return {
//           status: false,
//           statusCode: 404,
//           msg: `Variant not found for productId ${item.productId} and variantId ${item.variantId}`,
//           data: null,
//         };
//       }
//     }

//     const requiredQtyByVariant = new Map<number, number>();
//     for (const item of items) {
//       requiredQtyByVariant.set(
//         item.variantId,
//         (requiredQtyByVariant.get(item.variantId) ?? 0) + item.quantity,
//       );
//     }

//     for (const [variantId, requiredQty] of requiredQtyByVariant.entries()) {
//       const locationPrice = locationPriceMap.get(variantId);
//       if (!locationPrice || !locationPrice.isAvailable) {
//         return {
//           status: false,
//           statusCode: 400,
//           msg: `Variant ${variantId} is not available`,
//           data: null,
//         };
//       }
//       if (locationPrice.stock < requiredQty) {
//         return {
//           status: false,
//           statusCode: 400,
//           msg: `Insufficient stock for variant ${variantId}`,
//           data: null,
//         };
//       }
//     }

//     const normalizedRoleName = String(user.role?.name ?? "").toUpperCase();
//     const shouldUseFarmerPrice = true;

//     let subtotal = 0;
//     const orderItemsData = items.map((item) => {
//       const locationPrice = locationPriceMap.get(item.variantId)!;
//       const fallbackPrice = Number(
//         shouldUseFarmerPrice
//           ? (locationPrice.farmerPrice ?? locationPrice.sellerPrice ?? 0)
//           : (locationPrice.sellerPrice ?? locationPrice.farmerPrice ?? 0),
//       );
//       const hasExplicitTotal =
//         item.total != null && Number.isFinite(Number(item.total));
//       const hasExplicitPrice =
//         item.price != null && Number.isFinite(Number(item.price));

//       const total = hasExplicitTotal
//         ? Number(item.total)
//         : Number(
//             (hasExplicitPrice ? Number(item.price) : fallbackPrice) *
//               item.quantity,
//           );
//       const price =
//         item.quantity > 0
//           ? Number(
//               hasExplicitPrice
//                 ? Number(item.price)
//                 : total / Number(item.quantity),
//             )
//           : 0;
//       subtotal += total;
//       return {
//         productId: item.productId,
//         variantId: item.variantId,
//         quantity: item.quantity,
//         crmProductVariantId:
//           item.crmProductVariantId != null
//             ? String(item.crmProductVariantId)
//             : null,
//         price,
//         total,
//       };
//     });

//     const orderItemsCreateData = orderItemsData.map(
//       ({ crmProductVariantId, ...item }) => item,
//     );

//     let couponDiscount = 0;
//     if (couponCode) {
//       const coupon = await prisma.coupon.findFirst({
//         where: { code: couponCode.toUpperCase().trim(), status: "ACTIVE" },
//         select: couponSafeSelect,
//       });
//       if (!coupon) {
//         return {
//           status: false,
//           statusCode: 400,
//           msg: "Invalid or inactive coupon code",
//           data: null,
//         };
//       }
//       if (coupon.expiryDate && new Date() > coupon.expiryDate) {
//         return {
//           status: false,
//           statusCode: 400,
//           msg: "Coupon has expired",
//           data: null,
//         };
//       }
//       if (subtotal < coupon.minAmount) {
//         return {
//           status: false,
//           statusCode: 400,
//           msg: `Minimum order amount of ${coupon.minAmount} required for this coupon`,
//           data: null,
//         };
//       }
//       if (coupon.usageLimit !== null && coupon.usedCount >= coupon.usageLimit) {
//         return {
//           status: false,
//           statusCode: 400,
//           msg: "Coupon usage limit reached",
//           data: null,
//         };
//       }

//       couponDiscount =
//         coupon.type === "PERCENTAGE"
//           ? Math.min(
//               (subtotal * coupon.value) / 100,
//               coupon.maxDiscount ?? Infinity,
//             )
//           : coupon.value;

//       couponDiscount = Math.min(couponDiscount, subtotal);
//     }
//     let deliveryFee = 0;
//     if (isShippingApplicable === 1) {
//       const shippingCharge = await prisma.shippingCharge.findFirst({
//         where: {
//           ...(paymentMode === "COD" && { cashOnDelivery: true }),
//           ...(paymentMode === "PREPAID" && { prepaid: true }),
//           OR: [{ minOrderPrice: null }, { minOrderPrice: { lte: subtotal } }],
//           AND: [
//             {
//               OR: [
//                 { maxOrderPrice: null },
//                 { maxOrderPrice: { gte: subtotal } },
//               ],
//             },
//           ],
//         },
//         orderBy: { price: "asc" },
//       });
//       deliveryFee = shippingCharge ? Number(shippingCharge.price) : 0;
//     }

//     const walletBalance = Number(user.coin ?? 0);
//     const orderBeforeWallet = subtotal - couponDiscount + deliveryFee;
//     const clampedWalletDeduction = Math.min(
//       walletDeduction,
//       walletBalance,
//       orderBeforeWallet,
//     );
//     const totalAmount = orderBeforeWallet - clampedWalletDeduction;
//     // const businessLocationId = await resolveBusinessLocationId({
//     //   stateName: syncedAddress.stateName,
//     //   lat: syncedAddress.lat,
//     //   long: syncedAddress.long,
//     // });

//     // if (businessLocationId == null) {
//     //   return {
//     //     status: false,
//     //     statusCode: 400,
//     //     msg: "Business location not found for this address",
//     //     data: null,
//     //   };
//     // }

//     // const businessLocation = await prisma.businessLocation.findUnique({
//     //   where: { id: businessLocationId },
//     //   select: {
//     //     id: true,
//     //     companyId: true,
//     //   },
//     // });

//     // if (!businessLocation?.companyId) {
//     //   return {
//     //     status: false,
//     //     statusCode: 400,
//     //     msg: "Please add companyId in business location before creating admin order",
//     //     data: null,
//     //   };
//     // }
//     // const resolvedCompanyId = Number(businessLocation.companyId);

//     const hasOtpColumn = await hasOrderOtpColumn();
//     const hasTempOrderIdColumn = await hasOrderTempIdColumn();
//     const resolvedCreatedAt = createdAt != null ? new Date(createdAt) : null;
//     const resolvedConfirmedAt =
//       confirmedAt != null ? new Date(confirmedAt) : null;
//     const normalizedSource = normalizeOrderSource(source);
//     const order: any = await prisma.$transaction(async (tx) => {
//       const orderCode = await generateOrderCode(tx);
//       const otp = generateOrderOtp();
//       const createdOrder = await tx.order.create({
//         data: {
//           code: orderCode,
//           ...(hasOtpColumn ? { otp } : {}),
//           userId,
//           // ...(businessLocationId != null ? { businessLocationId } : {}),
//           addressId,
//           shippingAddress: syncedAddress as any,
//           billingAddress: syncedAddress as any,
//           subtotal,
//           discount: 0,
//           couponCode,
//           couponDiscount,
//           deliveryFee,
//           walletDeduction: clampedWalletDeduction,
//           totalAmount,
//           status,
//           paymentMode,
//           paymentStatus,
//           source: normalizedSource as any,
//           createdBy,
//           ...(resolvedCreatedAt && !Number.isNaN(resolvedCreatedAt.getTime())
//             ? { createdAt: resolvedCreatedAt }
//             : {}),
//           ...(resolvedConfirmedAt &&
//           !Number.isNaN(resolvedConfirmedAt.getTime())
//             ? { confirmedAt: resolvedConfirmedAt }
//             : {}),
//           items: { create: orderItemsCreateData },
//         } as any,
//         include: { items: true },
//       });

//       if (
//         hasTempOrderIdColumn &&
//         tempOrderId != null &&
//         Number.isInteger(tempOrderId) &&
//         tempOrderId > 0
//       ) {
//         await tx.$executeRawUnsafe(
//           `UPDATE "Order" SET "temp_order_id" = $1 WHERE "id" = $2`,
//           tempOrderId,
//           createdOrder.id,
//         );
//       }

//       for (const [variantId, requiredQty] of requiredQtyByVariant.entries()) {
//         const locationPrice = locationPriceMap.get(variantId);
//         if (!locationPrice?.id) continue;

//         await tx.productVariantLocationPrice.update({
//           where: { id: locationPrice.id },
//           data: { stock: { decrement: requiredQty } },
//         });
//       }

//       // Increment coupon usedCount
//       if (couponCode) {
//         await tx.coupon.updateMany({
//           where: { code: couponCode.toUpperCase().trim() },
//           data: { usedCount: { increment: 1 } },
//         });
//       }

//       // Deduct wallet balance
//       if (clampedWalletDeduction > 0) {
//         await tx.user.update({
//           where: { id: userId },
//           data: { coin: { decrement: clampedWalletDeduction } },
//         });
//       }

//       // const odooSyncResult = await syncSalesOrderToOdoo(
//       //   buildAdminDirectOrderOdooPayload({
//       //     orderCode,
//       //     companyId: resolvedCompanyId,
//       //     user: syncedUser,
//       //     address: syncedAddress,
//       //     createdBy,
//       //     orderItemsData,
//       //     deliveryFee,
//       //     subtotal,
//       //     totalAmount,
//       //     transactions,
//       //   }),
//       // );

//       // if (!odooSyncResult.success) {
//       //   throw new Error(odooSyncResult.message);
//       // }

//       // const createdOdooOrder = Array.isArray(
//       //   odooSyncResult.data?.result?.created_orders,
//       // )
//       //   ? odooSyncResult.data.result.created_orders[0]
//       //   : null;

//       // const resolvedOdooOrderId =
//       //   odooSyncResult.odooOrderId ??
//       //   (Number(
//       //     createdOdooOrder?.odoo_order_id ?? createdOdooOrder?.order_id ?? 0,
//       //   ) ||
//       //     null);
//       // const resolvedInvoiceDownloadUrl =
//       //   odooSyncResult.invoice_download_url ??
//       //   odooSyncResult.invoiceDownloadUrl ??
//       //   (createdOdooOrder?.invoice_download_url != null
//       //     ? String(createdOdooOrder.invoice_download_url)
//       //     : null);

//       //
//       // if (resolvedOdooOrderId != null || resolvedInvoiceDownloadUrl != null) {
//       //   await setOrderOdooSyncFieldsCompat(tx, createdOrder.id, {
//       //     odooOrderId: resolvedOdooOrderId,
//       //     invoiceDownloadUrl: resolvedInvoiceDownloadUrl,
//       //   });
//       // }

//       // return {
//       //   ...createdOrder,
//       //   businessLocationId,
//       //   odooOrderId: resolvedOdooOrderId,
//       //   invoiceDownloadUrl: resolvedInvoiceDownloadUrl,
//       // };
//     });

//     const enrichedOrder = {
//       ...order,
//       // items: order.items.map((item: any) => ({
//       //   ...item,
//       //   productName: productMap.get(item.productId)?.name ?? null,
//       //   variantSku: variantMap.get(item.variantId)?.sku ?? null,
//       //   variantName:
//       //     variantMap
//       //       .get(item.variantId)
//       //       ?.variantValues.map((vv) => vv.attributeValue?.name)
//       //       .filter(Boolean)
//       //       .join(", ") || null,
//       // })),
//     };

//     return {
//       status: true,
//       statusCode: 201,
//       msg: "Order created successfully",
//       data: enrichedOrder,
//     };
//   } catch (error: any) {
//     return {
//       status: false,
//       statusCode: 502,
//       msg: error?.message || "Odoo sales order sync failed",
//       data: null,
//     };
//   }
// };

export const syncAdminOrderToOdoo = async (
  payload: {
    orderId?: number | string | null;
    businessLocationId?: number | string | null;
    companyId?: number | string | null;
    odooLocationId?: number | string | null;
  } = {},
) => {
  try {
    const syncStartedAt = Date.now();
    console.log("[syncAdminOrderToOdoo] start", {
      payload,
      startedAt: new Date(syncStartedAt).toISOString(),
    });

    const orderId = Number(payload.orderId ?? 0);
    if (!Number.isInteger(orderId) || orderId <= 0) {
      console.log("[syncAdminOrderToOdoo] invalid order id", {
        rawOrderId: payload.orderId ?? null,
      });
      return {
        status: false,
        statusCode: 400,
        msg: "orderId is required",
        data: null,
      };
    }

    console.log("[syncAdminOrderToOdoo] fetching order", { orderId });
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        code: true,
        userId: true,
        addressId: true,
        createdBy: true,
        deliveryFee: true,
        subtotal: true,
        discount: true,
        couponCode: true,
        couponDiscount: true,
        totalAmount: true,
        paymentMode: true,
        paymentStatus: true,
        shippingAddress: true,
        businessLocationId: true,
        items: {
          select: {
            variantId: true,
            quantity: true,
            price: true,
            total: true,
          },
        },
        businessLocation: {
          select: {
            id: true,
            companyId: true,
            odooLocationId: true,
          },
        },
        ekartShipments: {
          orderBy: { id: "desc" },
          take: 1,
          select: {
            trackingId: true,
          },
        },
      },
    });

    if (!order) {
      console.log("[syncAdminOrderToOdoo] order not found", { orderId });
      return {
        status: false,
        statusCode: 404,
        msg: "Order not found",
        data: null,
      };
    }

    console.log("[syncAdminOrderToOdoo] order fetched", {
      orderId: order.id,
      code: order.code ?? null,
      businessLocationId: order.businessLocationId ?? null,
      createdBy: order.createdBy ?? null,
      itemCount: Array.isArray(order.items) ? order.items.length : 0,
    });

    const payloadBusinessLocationId = Number(payload.businessLocationId ?? 0);
    const orderBusinessLocationIdNum = Number(order.businessLocationId ?? 0);
    const resolvedBusinessLocationId =
      payloadBusinessLocationId > 0
        ? payloadBusinessLocationId
        : orderBusinessLocationIdNum > 0
          ? orderBusinessLocationIdNum
          : 0;
    const payloadOdooLocationId = Number(payload.odooLocationId ?? 0);
    let resolvedOdooLocationId = payloadOdooLocationId;

    const payloadCompanyId = Number(payload.companyId ?? 0);
    let resolvedCompanyId = payloadCompanyId;
    console.log("[syncAdminOrderToOdoo] resolving company and odoo location", {
      orderId: order.id,
      payloadBusinessLocationId: resolvedBusinessLocationId || null,
      payloadCompanyId: resolvedCompanyId || null,
      payloadOdooLocationId: resolvedOdooLocationId || null,
      orderBusinessLocationCompanyId: order.businessLocation?.companyId ?? null,
      orderBusinessOdooLocationId:
        order.businessLocation?.odooLocationId ?? null,
    });
    if (
      (!resolvedCompanyId || resolvedCompanyId <= 0) &&
      resolvedBusinessLocationId > 0
    ) {
      const overrideBusinessLocation = await prisma.businessLocation.findUnique(
        {
          where: { id: resolvedBusinessLocationId },
          select: {
            id: true,
            companyId: true,
            odooLocationId: true,
          },
        },
      );

      if (overrideBusinessLocation?.companyId) {
        resolvedCompanyId = Number(overrideBusinessLocation.companyId);
      }
      if (
        (!resolvedOdooLocationId || resolvedOdooLocationId <= 0) &&
        overrideBusinessLocation?.odooLocationId
      ) {
        resolvedOdooLocationId = Number(
          overrideBusinessLocation.odooLocationId,
        );
      }
    }

    if (
      (!resolvedOdooLocationId || resolvedOdooLocationId <= 0) &&
      order.businessLocation?.odooLocationId
    ) {
      resolvedOdooLocationId = Number(order.businessLocation.odooLocationId);
    }
    if (
      (!resolvedOdooLocationId || resolvedOdooLocationId <= 0) &&
      (order as any)?.odooLocationId
    ) {
      resolvedOdooLocationId = Number((order as any).odooLocationId);
    }

    console.log("[syncAdminOrderToOdoo] resolved company and odoo location", {
      orderId: order.id,
      resolvedCompanyId: resolvedCompanyId || null,
      resolvedOdooLocationId: resolvedOdooLocationId || null,
    });

    if (resolvedBusinessLocationId > 0) {
      const darkStoreCheck = await assertBusinessLocationHasDarkStoreUser(
        resolvedBusinessLocationId,
      );
      if (!darkStoreCheck.ok) {
        return {
          status: false,
          statusCode: 400,
          msg: darkStoreCheck.msg,
          data: null,
        };
      }

      const stockCheck = await assertOrderItemsStockAtBusinessLocation(
        orderId,
        resolvedBusinessLocationId,
      );
      if (!stockCheck.ok) {
        return {
          status: false,
          statusCode: 400,
          msg: stockCheck.msg,
          data: stockCheck.data,
        };
      }
    }

    if (!resolvedCompanyId) {
      console.log("[syncAdminOrderToOdoo] missing company id", {
        orderId: order.id,
        businessLocationId:
          resolvedBusinessLocationId || order.businessLocationId || null,
      });
      return {
        status: false,
        statusCode: 400,
        msg: "Please add companyId in business location before syncing order",
        data: null,
      };
    }

    console.log(
      "[syncAdminOrderToOdoo] fetching user, address and createdBy employee",
      {
        orderId: order.id,
        userId: order.userId ?? null,
        addressId: order.addressId ?? null,
        createdBy: order.createdBy ?? null,
      },
    );
    const [user, address, createdByEmployeeRows] = await Promise.all([
      order.userId
        ? prisma.user.findUnique({
            where: { id: order.userId },
            select: { id: true, name: true, mobile: true, odooId: true },
          })
        : Promise.resolve(null),
      prisma.address.findUnique({
        where: { id: order.addressId },
        select: {
          id: true,
          fullName: true,
          mobile: true,
          address: true,
          city: true,
          stateName: true,
          district: true,
          block: true,
          village: true,
          pinCode: true,
          lat: true,
          long: true,
          odooId: true,
        },
      }),
      order.createdBy
        ? prisma.$queryRaw<Array<{ id: number; employeeId: string | null }>>`
            SELECT "id", "employee_id" AS "employeeId"
            FROM "users"
            WHERE "id" = ${order.createdBy}
            LIMIT 1
          `
        : Promise.resolve([]),
    ]);

    if (!user) {
      console.log("[syncAdminOrderToOdoo] order user not found", {
        orderId: order.id,
        userId: order.userId ?? null,
      });
      return {
        status: false,
        statusCode: 404,
        msg: "Order user not found",
        data: null,
      };
    }

    if (!address) {
      console.log("[syncAdminOrderToOdoo] order address not found", {
        orderId: order.id,
        addressId: order.addressId ?? null,
      });
      return {
        status: false,
        statusCode: 404,
        msg: "Order address not found",
        data: null,
      };
    }

    const resolvedEmployeeCompanyId = Number(
      createdByEmployeeRows[0]?.employeeId ?? 149,
    );

    console.log("[syncAdminOrderToOdoo] employee company mapping", {
      orderId: order.id,
      createdBy: order.createdBy ?? null,
      employeeId: createdByEmployeeRows ?? null,
      crmCompanyId: resolvedEmployeeCompanyId || null,
    });

    if (!resolvedEmployeeCompanyId || resolvedEmployeeCompanyId <= 0) {
      console.log("[syncAdminOrderToOdoo] invalid employee company id", {
        orderId: order.id,
        createdBy: order.createdBy ?? null,
        createdByEmployeeRows,
      });
      return {
        status: false,
        statusCode: 400,
        msg: "createdBy user employee_id not found",
        data: null,
      };
    }

    const shippingAddress =
      order.shippingAddress && typeof order.shippingAddress === "object"
        ? (order.shippingAddress as Record<string, any>)
        : null;

    const resolvedAddress: AdminOrderOdooAddress = {
      id: address.id,
      fullName:
        String(
          address.fullName ||
            shippingAddress?.fullName ||
            shippingAddress?.name ||
            user.name ||
            "",
        ).trim() || "Customer",
      mobile:
        String(
          address.mobile ||
            shippingAddress?.mobile ||
            shippingAddress?.phone ||
            user.mobile ||
            "",
        ).trim() || "",
      address:
        String(
          address.address ||
            shippingAddress?.address ||
            shippingAddress?.fullAddress ||
            "",
        ).trim() || "NA",
      city:
        String(
          address.city || shippingAddress?.city || address.district || "",
        ).trim() || "NA",
      stateName:
        String(
          address.stateName ||
            shippingAddress?.stateName ||
            shippingAddress?.state ||
            "",
        ).trim() || "NA",
      district:
        String(address.district || shippingAddress?.district || "").trim() ||
        null,
      block:
        String(address.block || shippingAddress?.block || "").trim() || null,
      village:
        String(address.village || shippingAddress?.village || "").trim() ||
        null,
      pinCode:
        String(
          address.pinCode ||
            shippingAddress?.pinCode ||
            shippingAddress?.pin ||
            "",
        ).trim() || "000000",
      lat:
        address.lat != null
          ? Number(address.lat)
          : shippingAddress?.lat != null
            ? Number(shippingAddress.lat)
            : null,
      long:
        address.long != null
          ? Number(address.long)
          : shippingAddress?.long != null
            ? Number(shippingAddress.long)
            : null,
      odooId: address.odooId,
    };

    console.log("[syncAdminOrderToOdoo] resolved address", {
      orderId: order.id,
      resolvedAddress,
    });

    console.log("[syncAdminOrderToOdoo] contact sync start", {
      orderId: order.id,
      userId: user.id,
      addressId: resolvedAddress.id,
    });
    const odooContactSync = await ensureAdminOrderOdooContactSync({
      user,
      address: resolvedAddress,
      createdBy: order.createdBy ?? null,
    });
    console.log("[syncAdminOrderToOdoo] contact sync end", {
      orderId: order.id,
      userOdooId: odooContactSync.userOdooId ?? null,
      addressOdooId: odooContactSync.addressOdooId ?? null,
    });

    const odooSalesPayload = buildAdminDirectOrderOdooPayload({
      orderCode: order.code ?? `AGRI${order.id}`,
      companyId: resolvedCompanyId,
      employeeId: resolvedEmployeeCompanyId,
      user: {
        ...user,
        odooId: odooContactSync.userOdooId,
      },
      address: {
        ...resolvedAddress,
        odooId: odooContactSync.addressOdooId,
      },
      createdBy: order.createdBy ?? null,
      orderItemsData: order.items.map(
        (item: {
          variantId: number;
          quantity: number;
          price: number;
          total: number;
        }) => ({
          variantId: item.variantId,
          quantity: item.quantity,
          price: Number(item.price ?? 0),
          total: Number(item.total ?? 0),
        }),
      ),
      deliveryFee: Number(order.deliveryFee ?? 0),
      subtotal: Number(order.subtotal ?? 0),
      discount: Number((order as any).discount ?? 0),
      couponCode: (order as any).couponCode ?? null,
      couponDiscount: Number((order as any).couponDiscount ?? 0),
      totalAmount: Number(order.totalAmount ?? 0),
      paymentMode: order.paymentMode ?? null,
      paymentStatus: order.paymentStatus ?? null,
      shippingProvider: order.ekartShipments?.[0]?.trackingId
        ? "EKART"
        : "DARK_STORE",
    });

    console.log("[syncAdminOrderToOdoo] sales payload built", {
      orderId: order.id,
      payload: odooSalesPayload?.orders,
    });

    console.log("[syncAdminOrderToOdoo] sales sync start", {
      orderId: order.id,
    });
    const odooSyncResult = await syncSalesOrderToOdoo(odooSalesPayload, {
      orderId: order.id,
    });
    console.log("[syncAdminOrderToOdoo] sales sync end", {
      orderId: order.id,
      success: odooSyncResult.success,
      message: odooSyncResult.message,
      response: odooSyncResult.data ?? null,
      odooOrderId: odooSyncResult.odooOrderId ?? null,
      invoiceDownloadUrl:
        odooSyncResult.invoice_download_url ??
        odooSyncResult.invoiceDownloadUrl ??
        null,
    });

    if (!odooSyncResult.success) {
      console.log("[syncAdminOrderToOdoo] sales sync failed", {
        orderId: order.id,
        message: odooSyncResult.message,
      });
      return {
        status: false,
        statusCode: 502,
        msg: odooSyncResult.message || "Odoo sales order sync failed",
        data: odooSyncResult.data ?? null,
      };
    }

    const orderUpdateAfterSync: {
      odooLocationId?: number;
      businessLocationId?: number;
    } = {};
    if (resolvedOdooLocationId && resolvedOdooLocationId > 0) {
      orderUpdateAfterSync.odooLocationId = resolvedOdooLocationId;
    }
    if (resolvedBusinessLocationId > 0) {
      orderUpdateAfterSync.businessLocationId = resolvedBusinessLocationId;
    }
    if (Object.keys(orderUpdateAfterSync).length > 0) {
      console.log("[syncAdminOrderToOdoo] updating order after Odoo sync", {
        orderId: order.id,
        ...orderUpdateAfterSync,
      });
      await prisma.order.update({
        where: { id: order.id },
        data: orderUpdateAfterSync,
      });
    }

    console.log("[syncAdminOrderToOdoo] fetching updated order", {
      orderId: order.id,
    });
    const updatedOrder = await prisma.order.findUnique({
      where: { id: order.id },
      select: {
        id: true,
        code: true,
        odooOrderId: true,
        odooLocationId: true,
        businessLocationId: true,
        invoiceDownloadUrl: true,
      },
    });

    console.log("[syncAdminOrderToOdoo] completed", {
      orderId: order.id,
      updatedOrder,
      durationMs: Date.now() - syncStartedAt,
    });

    return {
      status: true,
      statusCode: 200,
      msg: "Order synced to Odoo successfully",
      data: updatedOrder,
    };
  } catch (error: any) {
    console.log("[syncAdminOrderToOdoo] failed", {
      message: error?.message ?? "Unknown error",
      stack: error?.stack ?? null,
      error,
    });
    return {
      status: false,
      statusCode: 500,
      msg: error?.message || "Failed to sync order to Odoo",
      data: null,
    };
  }
};

const getCellString = (row: any, index: number): string => {
  const value = row.getCell(index).value;

  if (value == null) return "";
  if (typeof value === "object") {
    if ("text" in value && typeof value.text === "string") return value.text;
    if ("result" in value && value.result != null) return String(value.result);
    return "";
  }

  return String(value).trim();
};

const getWorksheetRowValues = (row: any, totalColumns: number): string[] => {
  const values: string[] = [];
  for (let index = 1; index <= totalColumns; index += 1) {
    values.push(getCellString(row, index));
  }
  return values;
};

const splitCsvLine = (line: string): string[] => {
  const values: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    const nextChar = line[i + 1];

    if (char === '"') {
      if (inQuotes && nextChar === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }

    if (char === "," && !inQuotes) {
      values.push(current.trim());
      current = "";
      continue;
    }

    current += char;
  }

  values.push(current.trim());
  return values;
};

const normalizeImportedValue = (value: string): string | null => {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) return null;
  if (trimmed.toUpperCase() === "NULL") return null;
  return trimmed;
};

const getFirstMatchingValue = (
  row: Record<string, string | null>,
  keys: string[],
): string | null => {
  for (const key of keys) {
    const value = row[key];
    if (value != null && String(value).trim() !== "") return value;
  }
  return null;
};

const parsePositiveInt = (value: string | null): number | null => {
  if (!value) return null;
  const parsed = Number(String(value).trim());
  if (!Number.isInteger(parsed) || parsed <= 0) return null;
  return parsed;
};

const parseNonNegativeNumber = (value: string | null): number | null => {
  if (!value) return null;
  const parsed = Number(String(value).trim());
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return parsed;
};

const parseOptionalDate = (value: string | null): Date | null => {
  if (!value) return null;
  const parsed = new Date(String(value));
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed;
};

const formatOrderAddressSection = (rawAddress: any) => {
  const address =
    rawAddress && typeof rawAddress === "object" ? rawAddress : {};
  const fullAddressParts = [
    address.address,
    address.village,
    address.block,
    address.city,
    address.district,
    address.stateName ?? address.state,
    address.pinCode ?? address.pin,
  ]
    .map((value) => String(value ?? "").trim())
    .filter(Boolean);

  return {
    fullName: address.fullName ?? address.name ?? null,
    mobile: address.mobile ?? address.phone ?? null,
    addressLine: address.address ?? null,
    village: address.village ?? null,
    block: address.block ?? null,
    city: address.city ?? null,
    district: address.district ?? null,
    state: address.stateName ?? address.state ?? null,
    pinCode: address.pinCode ?? address.pin ?? null,
    lat: address.lat ?? null,
    long: address.long ?? null,
    fullAddress: fullAddressParts.join(", ") || null,
  };
};

const parseJsonObject = (value: string | null): Record<string, any> | null => {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, any>;
    }
    return null;
  } catch {
    return null;
  }
};

const parseOptionalBooleanFlag = (value: string | null): number | null => {
  if (!value) return null;
  const normalized = value.trim().toLowerCase();
  if (["1", "true", "yes", "y"].includes(normalized)) return 1;
  if (["0", "false", "no", "n"].includes(normalized)) return 0;
  return null;
};

const sanitizeMobile = (value: string | null): string | null => {
  if (!value) return null;
  const digitsOnly = String(value).replace(/\D/g, "");
  if (!digitsOnly) return null;
  if (digitsOnly.length === 12 && digitsOnly.startsWith("91")) {
    return digitsOnly.slice(2);
  }
  return digitsOnly;
};

type ParsedBulkOrderItem = {
  productId: number;
  variantId: number;
  quantity: number;
  crmProductVariantId?: string | null;
};

type ParsedBulkOrderRow = {
  tempOrderId: number | null;
  orderCode: string | null;
  userId: number | null;
  addressId: number | null;
  shippingAddress: Record<string, any> | null;
  billingAddress: Record<string, any> | null;
  subtotal: number | null;
  totalAmount: number | null;
  couponDiscount: number | null;
  paymentMode: string | null;
  paymentStatus: string | null;
  source: string | null;
  createdAt: Date | null;
};

type ParsedBulkOrderDetailRow = {
  orderTempId: number | null;
  orderCode: string | null;
  productId: number | null;
  variantId: number | null;
  quantity: number;
  price: number;
  total: number;
  farmerTempUserId: string | null;
};

const parsePositiveNumber = (value: string | null): number | null => {
  if (!value) return null;
  const parsed = Number(String(value).trim());
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return parsed;
};

const buildBulkOrderDetailRowFromHeaders = (
  headers: string[],
  values: string[],
): ParsedBulkOrderDetailRow | null => {
  const rawRow: Record<string, string | null> = {};
  let hasAnyValue = false;

  for (let index = 0; index < headers.length; index += 1) {
    const header = String(headers[index] ?? "").trim();
    if (!header) continue;
    const value = normalizeImportedValue(values[index] ?? "");
    if (value !== null) hasAnyValue = true;
    rawRow[header] = value;
  }

  if (!hasAnyValue) return null;

  const orderTempId = parsePositiveInt(
    getFirstMatchingValue(rawRow, ["order_id", "orderId", "id"]),
  );
  const orderCode = getFirstMatchingValue(rawRow, ["order_code", "code"]);
  const productId = parsePositiveInt(
    getFirstMatchingValue(rawRow, ["product_id", "productId"]),
  );
  const variantId = parsePositiveInt(
    getFirstMatchingValue(rawRow, ["variant_id", "variantId"]),
  );
  const quantity =
    parsePositiveInt(getFirstMatchingValue(rawRow, ["quantity", "qty"])) ?? 1;
  const price =
    parsePositiveNumber(
      getFirstMatchingValue(rawRow, ["price", "unit_price"]),
    ) ?? 0;
  const total =
    parsePositiveNumber(
      getFirstMatchingValue(rawRow, ["total", "line_total"]),
    ) ?? price * quantity;
  const farmerTempUserId = getFirstMatchingValue(rawRow, [
    "farmer_id",
    "farmerId",
    "user_id",
    "userId",
  ]);

  if ((!orderTempId && !orderCode) || !productId || !variantId) return null;

  return {
    orderTempId,
    orderCode,
    productId,
    variantId,
    quantity,
    price,
    total,
    farmerTempUserId,
  };
};

const normalizeBulkOrderItems = (rawItems: any[]): ParsedBulkOrderItem[] => {
  return rawItems
    .map((item) => ({
      productId: Number(item?.productId ?? item?.product_id),
      variantId: Number(item?.variantId ?? item?.variant_id),
      quantity: Number(item?.quantity),
      crmProductVariantId:
        item?.crmProductVariantId != null
          ? String(item.crmProductVariantId)
          : item?.crm_product_variant_id != null
            ? String(item.crm_product_variant_id)
            : null,
    }))
    .filter(
      (item) =>
        Number.isInteger(item.productId) &&
        item.productId > 0 &&
        Number.isInteger(item.variantId) &&
        item.variantId > 0 &&
        Number.isFinite(item.quantity) &&
        item.quantity > 0,
    );
};

const parseItemsFromRow = (
  row: Record<string, string | null>,
): ParsedBulkOrderItem[] => {
  const itemsRaw = getFirstMatchingValue(row, [
    "items",
    "orderItems",
    "order_items",
    "products",
  ]);

  if (itemsRaw) {
    try {
      const parsed = JSON.parse(itemsRaw);
      if (Array.isArray(parsed)) {
        return normalizeBulkOrderItems(parsed);
      }
    } catch {
      return [];
    }
  }

  const productId = parsePositiveInt(
    getFirstMatchingValue(row, ["productId", "product_id"]),
  );
  const variantId = parsePositiveInt(
    getFirstMatchingValue(row, ["variantId", "variant_id"]),
  );
  const quantity = parsePositiveInt(getFirstMatchingValue(row, ["quantity"]));
  const crmProductVariantId = getFirstMatchingValue(row, [
    "crmProductVariantId",
    "crm_product_variant_id",
  ]);

  if (!productId || !variantId || !quantity) {
    return [];
  }

  return [
    {
      productId,
      variantId,
      quantity,
      crmProductVariantId,
    },
  ];
};

const parseTransactionsFromRow = (
  row: Record<string, string | null>,
): AdminDirectOrderPayload["transactions"] => {
  const transactionId = getFirstMatchingValue(row, [
    "transactionId",
    "transaction_id",
  ]);
  const gateway = getFirstMatchingValue(row, ["gateway"]);
  const method = getFirstMatchingValue(row, ["method"]);
  const status = getFirstMatchingValue(row, [
    "transactionStatus",
    "txn_status",
  ]);
  const paidAmount = parseNonNegativeNumber(
    getFirstMatchingValue(row, ["paidAmount", "paid_amount"]),
  );
  const paymentDate = getFirstMatchingValue(row, [
    "paymentDate",
    "payment_date",
  ]);
  const paymentTime = getFirstMatchingValue(row, [
    "paymentTime",
    "payment_time",
  ]);

  if (
    !transactionId &&
    !gateway &&
    !method &&
    !status &&
    paidAmount == null &&
    !paymentDate &&
    !paymentTime
  ) {
    return null;
  }

  return {
    transactionId: transactionId ?? undefined,
    gateway: gateway ?? undefined,
    method: method ?? undefined,
    status: status ?? undefined,
    paidAmount: paidAmount ?? undefined,
    paymentDate: paymentDate ?? undefined,
    paymentTime: paymentTime ?? undefined,
  };
};

const buildBulkOrderRowFromHeaders = (
  headers: string[],
  values: string[],
): ParsedBulkOrderRow | null => {
  const rawRow: Record<string, string | null> = {};
  let hasAnyValue = false;

  for (let index = 0; index < headers.length; index += 1) {
    const header = String(headers[index] ?? "").trim();
    if (!header) continue;
    const value = normalizeImportedValue(values[index] ?? "");
    if (value !== null) hasAnyValue = true;
    rawRow[header] = value;
  }

  if (!hasAnyValue) return null;

  const userId = parsePositiveInt(
    getFirstMatchingValue(rawRow, [
      "userId",
      "user_id",
      "farmerId",
      "farmer_id",
    ]),
  );
  const row: ParsedBulkOrderRow = {
    tempOrderId: parsePositiveInt(
      getFirstMatchingValue(rawRow, ["id", "orderId", "order_id"]),
    ),
    orderCode: getFirstMatchingValue(rawRow, ["code", "order_code"]),
    userId,
    addressId: parsePositiveInt(
      getFirstMatchingValue(rawRow, ["addressId", "address_id"]),
    ),
    shippingAddress: parseJsonObject(
      getFirstMatchingValue(rawRow, ["shipping_address", "shippingAddress"]),
    ),
    billingAddress: parseJsonObject(
      getFirstMatchingValue(rawRow, ["billing_address", "billingAddress"]),
    ),
    subtotal: parseNonNegativeNumber(
      getFirstMatchingValue(rawRow, ["subtotal", "gross_sale"]),
    ),
    totalAmount: parseNonNegativeNumber(
      getFirstMatchingValue(rawRow, [
        "grand_total",
        "total_amount",
        "totalAmount",
      ]),
    ),
    couponDiscount: parseNonNegativeNumber(
      getFirstMatchingValue(rawRow, ["coupon_discount", "couponDiscount"]),
    ),
    paymentMode: getFirstMatchingValue(rawRow, [
      "payment_mode",
      "paymentMode",
      "payment_type",
      "paymentType",
    ]),
    paymentStatus: getFirstMatchingValue(rawRow, [
      "payment_status",
      "paymentStatus",
    ]),
    source: getFirstMatchingValue(rawRow, ["source"]),
    createdAt: parseOptionalDate(
      getFirstMatchingValue(rawRow, [
        "created_at",
        "order_create",
        "createdAt",
      ]),
    ),
  };

  if (!row.userId) return null;

  return row;
};

const pushBulkOrderImportResult = (
  summary: {
    omittedResults: number;
    results: Array<{
      index: number;
      userId: number | null;
      success: boolean;
      message: string;
      orderId?: number;
      orderCode?: string;
    }>;
  },
  result: {
    index: number;
    userId: number | null;
    success: boolean;
    message: string;
    orderId?: number;
    orderCode?: string;
  },
) => {
  if (summary.results.length < 200) {
    summary.results.push(result);
    return;
  }
  summary.omittedResults += 1;
};

export const bulkCreateOrdersFromFile = async (params: {
  file: Express.Multer.File;
  orderDetailsFile?: Express.Multer.File | null;
  createdBy?: number;
}) => {
  const { file, orderDetailsFile, createdBy } = params;
  const effectiveRowLimit = Math.max(
    1,
    Number(process.env.BULK_ORDER_IMPORT_ROW_LIMIT) || 500000,
  );

  if (!file?.path && !file?.buffer) {
    return {
      status: false,
      statusCode: 400,
      data: null,
      msg: "Orders CSV/XLSX file is required",
    };
  }

  if (!orderDetailsFile?.path && !orderDetailsFile?.buffer) {
    return {
      status: false,
      statusCode: 400,
      data: null,
      msg: "Order details CSV/XLSX file is required",
    };
  }

  const fileName = String(file.originalname ?? "").toLowerCase();
  const mimeType = String(file.mimetype ?? "").toLowerCase();
  const filePath = file.path;
  const orderDetailsFileName = String(
    orderDetailsFile?.originalname ?? "",
  ).toLowerCase();
  const orderDetailsMimeType = String(
    orderDetailsFile?.mimetype ?? "",
  ).toLowerCase();
  const orderDetailsFilePath = orderDetailsFile?.path;
  const logEveryNRows = Math.max(
    1,
    Number(process.env.BULK_ORDER_IMPORT_LOG_EVERY) || 100,
  );
  const parsedRows: ParsedBulkOrderRow[] = [];
  const parsedOrderDetailRows: ParsedBulkOrderDetailRow[] = [];
  const summary = {
    total: 0,
    rowLimit: effectiveRowLimit,
    created: 0,
    failed: 0,
    skipped: 0,
    omittedResults: 0,
    results: [] as Array<{
      index: number;
      userId: number | null;
      success: boolean;
      message: string;
      orderId?: number;
      orderCode?: string;
    }>,
  };
  let precheckUniqueCsvUserIds: string[] = [];
  let precheckUnmatchedCsvUserIds: string[] = [];
  let precheckMatchedTempUserIdCount = 0;
  let allOrderUserIdMappings: Array<{
    index: number;
    orderId: number | null;
    orderCode: string | null;
    csvUserId: number | null;
    matchedPrimaryUserId: number | null;
    status: "matched" | "unmatched";
  }> = [];

  const appendParsedRow = async (
    rowData: ParsedBulkOrderRow | null,
    rowIndex: number,
  ) => {
    if (!rowData) {
      if (rowIndex <= 20 || rowIndex % logEveryNRows === 0) {
      }
      summary.skipped += 1;
      pushBulkOrderImportResult(summary, {
        index: rowIndex,
        userId: null,
        success: false,
        message: "Skipped empty/invalid row",
      });
      return;
    }

    if (parsedRows.length >= effectiveRowLimit) return;
    parsedRows.push(rowData);
    summary.total += 1;
    if (summary.total <= 20 || summary.total % logEveryNRows === 0) {
    }
  };

  const appendParsedOrderDetailRow = async (
    rowData: ParsedBulkOrderDetailRow | null,
    rowIndex: number,
  ) => {
    if (!rowData) return;
    if (parsedOrderDetailRows.length >= effectiveRowLimit) return;
    parsedOrderDetailRows.push(rowData);
    if (
      parsedOrderDetailRows.length <= 20 ||
      parsedOrderDetailRows.length % logEveryNRows === 0
    ) {
    }
  };

  try {
    if (fileName.endsWith(".csv") || mimeType.includes("csv")) {
      const stream = filePath
        ? fs.createReadStream(filePath)
        : Readable.from(file.buffer.toString("utf8"));
      const rl = readline.createInterface({
        input: stream,
        crlfDelay: Infinity,
      });

      let headers: string[] | null = null;
      let rowNumber = 0;
      for await (const line of rl) {
        rowNumber += 1;
        if (!String(line).trim()) continue;

        if (rowNumber === 1) {
          headers = splitCsvLine(String(line)).map((header) =>
            String(header ?? "").trim(),
          );
          continue;
        }

        if (!headers || headers.length === 0) continue;
        if (parsedRows.length >= effectiveRowLimit) break;

        await appendParsedRow(
          buildBulkOrderRowFromHeaders(headers, splitCsvLine(String(line))),
          rowNumber - 1,
        );
      }
    } else if (
      fileName.endsWith(".xlsx") ||
      mimeType.includes(
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      )
    ) {
      const workbook = new ExcelJS.Workbook();
      if (filePath) {
        await workbook.xlsx.readFile(filePath);
      } else {
        await workbook.xlsx.load(Buffer.from(file.buffer) as any);
      }

      const worksheet = workbook.worksheets[0];
      if (!worksheet) {
        return {
          status: false,
          statusCode: 400,
          data: null,
          msg: "Workbook does not contain any worksheet",
        };
      }

      const headerRow = worksheet.getRow(1);
      const totalColumns = Math.max(
        worksheet.columnCount || 0,
        headerRow.cellCount || 0,
      );
      const headers = getWorksheetRowValues(headerRow, totalColumns).map(
        (header) => String(header ?? "").trim(),
      );

      for (let rowIndex = 2; rowIndex <= worksheet.rowCount; rowIndex += 1) {
        if (parsedRows.length >= effectiveRowLimit) break;
        const row = worksheet.getRow(rowIndex);
        const rowValues = getWorksheetRowValues(row, totalColumns);
        await appendParsedRow(
          buildBulkOrderRowFromHeaders(headers, rowValues),
          rowIndex - 1,
        );
      }
    } else {
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: "Unsupported file format. Use CSV or XLSX.",
      };
    }

    if (
      orderDetailsFileName.endsWith(".csv") ||
      orderDetailsMimeType.includes("csv")
    ) {
      const stream = orderDetailsFilePath
        ? fs.createReadStream(orderDetailsFilePath)
        : Readable.from(orderDetailsFile.buffer.toString("utf8"));
      const rl = readline.createInterface({
        input: stream,
        crlfDelay: Infinity,
      });

      let headers: string[] | null = null;
      let rowNumber = 0;
      for await (const line of rl) {
        rowNumber += 1;
        if (!String(line).trim()) continue;

        if (rowNumber === 1) {
          headers = splitCsvLine(String(line)).map((header) =>
            String(header ?? "").trim(),
          );
          continue;
        }

        if (!headers || headers.length === 0) continue;
        if (parsedOrderDetailRows.length >= effectiveRowLimit) break;

        await appendParsedOrderDetailRow(
          buildBulkOrderDetailRowFromHeaders(
            headers,
            splitCsvLine(String(line)),
          ),
          rowNumber - 1,
        );
      }
    } else if (
      orderDetailsFileName.endsWith(".xlsx") ||
      orderDetailsMimeType.includes(
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      )
    ) {
      const workbook = new ExcelJS.Workbook();
      if (orderDetailsFilePath) {
        await workbook.xlsx.readFile(orderDetailsFilePath);
      } else {
        await workbook.xlsx.load(Buffer.from(orderDetailsFile.buffer) as any);
      }

      const worksheet = workbook.worksheets[0];
      if (!worksheet) {
        return {
          status: false,
          statusCode: 400,
          data: null,
          msg: "Order details workbook does not contain any worksheet",
        };
      }

      const headerRow = worksheet.getRow(1);
      const totalColumns = Math.max(
        worksheet.columnCount || 0,
        headerRow.cellCount || 0,
      );
      const headers = getWorksheetRowValues(headerRow, totalColumns).map(
        (header) => String(header ?? "").trim(),
      );

      for (let rowIndex = 2; rowIndex <= worksheet.rowCount; rowIndex += 1) {
        if (parsedOrderDetailRows.length >= effectiveRowLimit) break;
        const row = worksheet.getRow(rowIndex);
        const rowValues = getWorksheetRowValues(row, totalColumns);
        await appendParsedOrderDetailRow(
          buildBulkOrderDetailRowFromHeaders(headers, rowValues),
          rowIndex - 1,
        );
      }
    } else {
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: "Unsupported order details file format. Use CSV or XLSX.",
      };
    }

    const uniqueCsvUserIds = Array.from(
      new Set(
        parsedRows
          .map((row) => (row.userId != null ? String(row.userId) : null))
          .filter((value): value is string => Boolean(value)),
      ),
    );

    const matchedUsersByTempUserId =
      uniqueCsvUserIds.length > 0
        ? await prisma.user.findMany({
            where: {
              tempUserId: { in: uniqueCsvUserIds },
              deletedAt: null,
            },
            select: { id: true, tempUserId: true },
          })
        : [];

    const matchedTempUserIdSet = new Set(
      matchedUsersByTempUserId
        .map((user) => user.tempUserId)
        .filter((value): value is string => Boolean(value)),
    );
    const matchedUserMap = new Map<string, number>();
    matchedUsersByTempUserId.forEach((user) => {
      if (user.tempUserId) matchedUserMap.set(user.tempUserId, user.id);
    });

    const unmatchedCsvUserIds = uniqueCsvUserIds.filter(
      (csvUserId) => !matchedTempUserIdSet.has(csvUserId),
    );

    precheckUniqueCsvUserIds = uniqueCsvUserIds;
    precheckUnmatchedCsvUserIds = unmatchedCsvUserIds;
    precheckMatchedTempUserIdCount = matchedTempUserIdSet.size;
    allOrderUserIdMappings = parsedRows.map((row, index) => {
      const csvUserId = row.userId != null ? String(row.userId) : null;
      const mapped = csvUserId ? (matchedUserMap.get(csvUserId) ?? null) : null;
      return {
        index: index + 1,
        orderId: row.tempOrderId ?? null,
        orderCode: row.orderCode ?? null,
        csvUserId: row.userId ?? null,
        matchedPrimaryUserId: mapped,
        status: mapped ? "matched" : "unmatched",
      };
    });

    const resolvedOrderIdByTempId = new Map<number, number>();
    const resolvedOrderIdByCode = new Map<string, number>();

    for (let rowIndex = 0; rowIndex < parsedRows.length; rowIndex += 1) {
      const row = parsedRows[rowIndex];
      const resultIndex = rowIndex + 1;
      if (resultIndex <= 20 || resultIndex % logEveryNRows === 0) {
      }

      try {
        const csvUserId = String(row.userId);
        const mappedByTempUserId = await prisma.user.findFirst({
          where: {
            tempUserId: csvUserId,
            deletedAt: null,
          },
          select: { id: true, tempUserId: true },
        });

        let selectedUserId = mappedByTempUserId?.id ?? null;

        if (!selectedUserId) {
          const userByPrimaryId = await prisma.user.findFirst({
            where: {
              id: Number(row.userId),
              deletedAt: null,
            },
            select: { id: true, tempUserId: true },
          });

          if (userByPrimaryId?.id) {
            selectedUserId = userByPrimaryId.id;

            if (!userByPrimaryId.tempUserId) {
              await prisma.user.update({
                where: { id: userByPrimaryId.id },
                data: { tempUserId: csvUserId },
              });
            }
          }
        }

        if (!selectedUserId) {
          const shippingMobile = sanitizeMobile(
            String(
              row.shippingAddress?.phone ??
                row.shippingAddress?.mobile ??
                row.shippingAddress?.alternate_phone ??
                "",
            ),
          );
          if (shippingMobile) {
            const userByMobile = await prisma.user.findFirst({
              where: {
                OR: [
                  { mobile: shippingMobile },
                  { mobile: `91${shippingMobile}` },
                  { mobile: `+91${shippingMobile}` },
                ],
                deletedAt: null,
              },
              select: { id: true },
            });
            selectedUserId = userByMobile?.id ?? null;
          }
        }

        if (!selectedUserId) {
          summary.failed += 1;
          pushBulkOrderImportResult(summary, {
            index: resultIndex,
            userId: row.userId,
            success: false,
            message: "User not found for tempUserId mapping",
          });
          continue;
        }

        let updatedCount = 0;
        const hasTempOrderIdColumn = await hasOrderTempIdColumn();

        if (row.tempOrderId && hasTempOrderIdColumn) {
          const updatedByTempOrderId = (await prisma.$executeRawUnsafe(
            `UPDATE "Order"
             SET "user_id" = $1, "updated_by" = $2, "status" = 'DELIVERED'
             WHERE "temp_order_id" = $3`,
            selectedUserId,
            createdBy ?? null,
            row.tempOrderId,
          )) as number;
          updatedCount += Number(updatedByTempOrderId ?? 0);
          if (Number(updatedByTempOrderId ?? 0) > 0) {
            const matched = await prisma.$queryRawUnsafe<{ id: number }[]>(
              `SELECT "id" FROM "Order" WHERE "temp_order_id" = $1 LIMIT 1`,
              row.tempOrderId,
            );
            if (matched?.[0]?.id)
              resolvedOrderIdByTempId.set(row.tempOrderId, matched[0].id);
          }
        }

        if (updatedCount === 0 && row.tempOrderId) {
          const updatedById = await prisma.order.updateMany({
            where: { id: row.tempOrderId },
            data: {
              userId: selectedUserId,
              updatedBy: createdBy ?? null,
              status: "DELIVERED",
            },
          });
          updatedCount += Number(updatedById.count ?? 0);
          if (Number(updatedById.count ?? 0) > 0) {
            resolvedOrderIdByTempId.set(row.tempOrderId, row.tempOrderId);
          }
        }

        if (updatedCount === 0 && row.orderCode) {
          const updatedByCode = await prisma.order.updateMany({
            where: { code: row.orderCode },
            data: {
              userId: selectedUserId,
              updatedBy: createdBy ?? null,
              status: "DELIVERED",
            },
          });
          updatedCount += Number(updatedByCode.count ?? 0);
          if (Number(updatedByCode.count ?? 0) > 0) {
            const orderByCode = await prisma.order.findFirst({
              where: { code: row.orderCode },
              select: { id: true },
            });
            if (orderByCode?.id) {
              resolvedOrderIdByCode.set(row.orderCode, orderByCode.id);
              if (row.tempOrderId)
                resolvedOrderIdByTempId.set(row.tempOrderId, orderByCode.id);
            }
          }
        }

        if (updatedCount === 0) {
          let selectedAddressId = row.addressId;
          if (!selectedAddressId) {
            const existingAddress =
              (await prisma.address.findFirst({
                where: { userId: selectedUserId, isDefault: true },
                select: { id: true },
              })) ??
              (await prisma.address.findFirst({
                where: { userId: selectedUserId },
                orderBy: { id: "asc" },
                select: { id: true },
              }));
            selectedAddressId = existingAddress?.id ?? null;
          }

          if (!selectedAddressId) {
            const shipping = row.shippingAddress ?? {};
            const newAddress = await prisma.address.create({
              data: {
                userId: selectedUserId,
                fullName: String(
                  shipping?.name ??
                    shipping?.full_name ??
                    shipping?.fullName ??
                    "Customer",
                ),
                mobile: String(
                  shipping?.phone ??
                    shipping?.mobile ??
                    shipping?.alternate_phone ??
                    "",
                ),
                address: String(shipping?.address ?? "NA"),
                city: String(shipping?.city ?? shipping?.district ?? "NA"),
                stateName: String(shipping?.state ?? "NA"),
                district:
                  shipping?.district != null ? String(shipping.district) : null,
                village:
                  shipping?.village != null ? String(shipping.village) : null,
                pinCode: String(
                  shipping?.postal_code ?? shipping?.pin_code ?? "000000",
                ),
                createdBy: Number(createdBy ?? selectedUserId),
                isDefault: false,
              },
              select: { id: true },
            });
            selectedAddressId = newAddress.id;
          }

          const resolvedTotal = Number(row.totalAmount ?? row.subtotal ?? 0);
          const resolvedSubtotal = Number(
            row.subtotal ?? row.totalAmount ?? resolvedTotal,
          );
          const allowedSources = new Set(["APP", "PP", "AGRONOMIST", "LEADS"]);
          const normalizedSource = String(row.source ?? "")
            .trim()
            .toUpperCase();

          const createdOrder = await prisma.order.create({
            data: {
              code:
                row.orderCode ??
                `MIG-${row.tempOrderId ?? Date.now()}-${selectedUserId}`,
              userId: selectedUserId,
              addressId: selectedAddressId,
              shippingAddress: row.shippingAddress ?? undefined,
              billingAddress:
                row.billingAddress ?? row.shippingAddress ?? undefined,
              subtotal: resolvedSubtotal,
              discount: 0,
              couponDiscount: Number(row.couponDiscount ?? 0),
              deliveryFee: 0,
              totalAmount: resolvedTotal,
              status: "DELIVERED",
              paymentMode: String(row.paymentMode ?? "COD"),
              paymentStatus: String(row.paymentStatus ?? "PENDING"),
              createdBy: createdBy ?? null,
              updatedBy: createdBy ?? null,
              ...(allowedSources.has(normalizedSource)
                ? { source: normalizedSource as any }
                : {}),
              ...(row.createdAt ? { createdAt: row.createdAt } : {}),
            },
            select: { id: true, code: true },
          });

          if (row.tempOrderId && hasTempOrderIdColumn) {
            await prisma.$executeRawUnsafe(
              `UPDATE "Order" SET "temp_order_id" = $1 WHERE "id" = $2`,
              row.tempOrderId,
              createdOrder.id,
            );
            resolvedOrderIdByTempId.set(row.tempOrderId, createdOrder.id);
          }
          if (createdOrder.code)
            resolvedOrderIdByCode.set(createdOrder.code, createdOrder.id);

          summary.created += 1;
          pushBulkOrderImportResult(summary, {
            index: resultIndex,
            userId: selectedUserId,
            success: true,
            message: "Order created with mapped primary user id",
            orderId: createdOrder.id,
            orderCode: createdOrder.code ?? undefined,
          });
          continue;
        }

        summary.created += 1;
        if (row.tempOrderId)
          resolvedOrderIdByTempId.set(row.tempOrderId, row.tempOrderId);
        if (row.orderCode) {
          const orderByCode = await prisma.order.findFirst({
            where: { code: row.orderCode },
            select: { id: true },
          });
          if (orderByCode?.id) {
            resolvedOrderIdByCode.set(row.orderCode, orderByCode.id);
            if (row.tempOrderId)
              resolvedOrderIdByTempId.set(row.tempOrderId, orderByCode.id);
          }
        }
        pushBulkOrderImportResult(summary, {
          index: resultIndex,
          userId: selectedUserId,
          success: true,
          message: "Order user_id updated successfully",
          orderId: row.tempOrderId ?? undefined,
          orderCode: row.orderCode ?? undefined,
        });
      } catch (error: any) {
        summary.failed += 1;
        pushBulkOrderImportResult(summary, {
          index: resultIndex,
          userId: row.userId,
          success: false,
          message: error?.message || "Failed to process row",
        });
      }
    }

    let orderItemsCreated = 0;
    let orderItemsFailed = 0;

    const detailFarmerTempIds = Array.from(
      new Set(
        parsedOrderDetailRows
          .map((row) => row.farmerTempUserId)
          .filter((value): value is string => Boolean(value)),
      ),
    );
    const detailFarmers =
      detailFarmerTempIds.length > 0
        ? await prisma.user.findMany({
            where: {
              tempUserId: { in: detailFarmerTempIds },
              deletedAt: null,
            },
            select: { id: true, tempUserId: true },
          })
        : [];
    const detailFarmerMap = new Map<string, number>();
    detailFarmers.forEach((farmer) => {
      if (farmer.tempUserId) detailFarmerMap.set(farmer.tempUserId, farmer.id);
    });

    const allResolvedOrderIds = Array.from(
      new Set([
        ...Array.from(resolvedOrderIdByTempId.values()),
        ...Array.from(resolvedOrderIdByCode.values()),
      ]),
    );
    if (allResolvedOrderIds.length > 0) {
      await prisma.orderItem.deleteMany({
        where: { orderId: { in: allResolvedOrderIds } },
      });
    }

    for (let index = 0; index < parsedOrderDetailRows.length; index += 1) {
      const detailRow = parsedOrderDetailRows[index];

      let resolvedOrderId =
        (detailRow.orderTempId
          ? resolvedOrderIdByTempId.get(detailRow.orderTempId)
          : undefined) ??
        (detailRow.orderCode
          ? resolvedOrderIdByCode.get(detailRow.orderCode)
          : undefined);

      if (!resolvedOrderId && detailRow.orderTempId) {
        const hasTempOrderIdColumn = await hasOrderTempIdColumn();
        if (hasTempOrderIdColumn) {
          const byTempOrderId = await prisma.$queryRawUnsafe<{ id: number }[]>(
            `SELECT "id" FROM "Order" WHERE "temp_order_id" = $1 LIMIT 1`,
            detailRow.orderTempId,
          );
          if (byTempOrderId?.[0]?.id) {
            resolvedOrderId = byTempOrderId[0].id;
            resolvedOrderIdByTempId.set(detailRow.orderTempId, resolvedOrderId);
          }
        }
      }

      if (!resolvedOrderId && detailRow.orderTempId) {
        const byId = await prisma.order.findFirst({
          where: { id: detailRow.orderTempId },
          select: { id: true, code: true },
        });
        if (byId?.id) {
          resolvedOrderId = byId.id;
          resolvedOrderIdByTempId.set(detailRow.orderTempId, byId.id);
          if (byId.code) resolvedOrderIdByCode.set(byId.code, byId.id);
        }
      }

      if (!resolvedOrderId && detailRow.orderCode) {
        const byCode = await prisma.order.findFirst({
          where: { code: detailRow.orderCode },
          select: { id: true },
        });
        if (byCode?.id) {
          resolvedOrderId = byCode.id;
          resolvedOrderIdByCode.set(detailRow.orderCode, byCode.id);
          if (detailRow.orderTempId) {
            resolvedOrderIdByTempId.set(detailRow.orderTempId, byCode.id);
          }
        }
      }

      if (!resolvedOrderId) {
        orderItemsFailed += 1;
        continue;
      }

      if (
        !detailRow.productId ||
        !detailRow.variantId ||
        detailRow.quantity <= 0
      ) {
        orderItemsFailed += 1;
        continue;
      }

      try {
        await prisma.orderItem.create({
          data: {
            orderId: resolvedOrderId,
            productId: detailRow.productId,
            variantId: detailRow.variantId,
            quantity: detailRow.quantity,
            price: detailRow.price,
            total: detailRow.total,
            farmerId: detailRow.farmerTempUserId
              ? (detailFarmerMap.get(detailRow.farmerTempUserId) ?? null)
              : null,
          },
        });
        orderItemsCreated += 1;
      } catch {
        orderItemsFailed += 1;
      }
    }

    return {
      status: true,
      statusCode: 200,
      data: {
        ...summary,
        uniqueCsvUserIdCount: precheckUniqueCsvUserIds.length,
        matchedTempUserIdCount: precheckMatchedTempUserIdCount,
        unmatchedTempUserIdCount: precheckUnmatchedCsvUserIds.length,
        unmatchedTempUserIdList: precheckUnmatchedCsvUserIds,
        allOrderUserIdMappings,
        parsedOrderDetailsCount: parsedOrderDetailRows.length,
        orderItemsCreated,
        orderItemsFailed,
      },
      msg: "Bulk order user mapping processed",
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      data: null,
      msg: error?.message || "Failed to process bulk order file",
    };
  } finally {
    if (filePath) {
      fs.promises.unlink(filePath).catch(() => undefined);
    }
    if (orderDetailsFilePath) {
      fs.promises.unlink(orderDetailsFilePath).catch(() => undefined);
    }
  }
};

const parseOrderListDateBounds = (query: {
  start_date?: string;
  end_date?: string;
}): { start: Date | null; end: Date | null } => {
  const startRaw = String(query.start_date ?? "").trim();
  const endRaw = String(query.end_date ?? "").trim();

  const start = startRaw ? new Date(`${startRaw}T00:00:00+05:30`) : null;
  const end = endRaw ? new Date(`${endRaw}T00:00:00+05:30`) : null;

  if (end && !Number.isNaN(end.getTime())) {
    end.setDate(end.getDate() + 1);
  }

  const resolved = {
    start: start && !Number.isNaN(start.getTime()) ? start : null,
    end: end && !Number.isNaN(end.getTime()) ? end : null,
  };

  console.log("[admin/order/list] resolved date bounds", {
    rawStartDate: startRaw || null,
    rawEndDate: endRaw || null,
    start: resolved.start?.toISOString() ?? null,
    endExclusive: resolved.end?.toISOString() ?? null,
  });

  return resolved;
};
export const getAdminOrders = async (query: {
  page?: string | number;
  limit?: string | number;
  search?: string;
  userId?: string | number;
  roleId?: string | number;
  status?: string;
  start_date?: string;
  end_date?: string;
  viewerUserId?: string | number | null;
  viewerRoleName?: string | null;
  viewerPermissions?: string[];
  /** When true (server-side export only), allow up to 100k rows in one page. */
  forExport?: boolean;
}) => {
  try {
    const page = Math.max(1, Number(query.page) || 1);
    const forExport = Boolean(query.forExport);
    const limit = forExport
      ? Math.min(100_000, Math.max(1, Number(query.limit) || 100_000))
      : Math.min(100, Math.max(1, Number(query.limit) || 10));
    const skip = forExport ? 0 : (page - 1) * limit;

    const where: any = {};
    /** List filters (date, status, search) must NOT affect dashboard tiles; only this scope. */
    const countWhere: any = {};
    const { hasCreatedBy, hasConfirmedBy, hasSource } =
      await getOrderAdminColumnAvailability();

    const { start: rangeStart, end: rangeEnd } =
      parseOrderListDateBounds(query);
    if (rangeStart || rangeEnd) {
      where.createdAt = {};
      if (rangeStart) where.createdAt.gte = rangeStart;
      if (rangeEnd) where.createdAt.lte = rangeEnd;
    }

    if (query.userId) where.userId = Number(query.userId);
    if (query.status) where.status = String(query.status);
    if (query.search) {
      const searchText = String(query.search).trim();
      const usersBySearch = await prisma.user.findMany({
        where: {
          OR: [
            { name: { contains: searchText, mode: "insensitive" } },
            { mobile: { contains: searchText, mode: "insensitive" } },
          ],
        },
        select: { id: true },
      });
      const userIdsBySearch = usersBySearch.map((u) => u.id);

      where.OR = [
        { code: { contains: searchText, mode: "insensitive" } },
        { paymentMode: { contains: searchText, mode: "insensitive" } },
        ...(userIdsBySearch.length
          ? [{ userId: { in: userIdsBySearch } }]
          : []),
      ];
    }

    const viewerRoleAccess = await buildUserRoleAccess({
      roleName: query.viewerRoleName ?? null,
      permissions: Array.isArray(query.viewerPermissions)
        ? query.viewerPermissions
        : [],
    });
    const allowedRoleFilters = getUserMenuRoles(viewerRoleAccess)
      .filter((access) => access.view)
      .map((access) => ({
        roleId: access.roleId,
        roleName: access.roleName,
      }));

    if (query.roleId && Number.isFinite(Number(query.roleId))) {
      const selectedRoleId = Number(query.roleId);
      const usersByRole = await prisma.user.findMany({
        where: { roleId: selectedRoleId, deletedAt: null },
        select: { id: true },
      });
      const roleScopedUserIds = usersByRole.map((user) => user.id);

      if (roleScopedUserIds.length === 0) {
        const emptyCounts = await getOrderStatusCounts(
          undefined,
          undefined,
          undefined,
          { userId: -1 },
        );
        return {
          status: true,
          statusCode: 200,
          msg: "Orders fetched successfully",
          data: {
            data: [],
            meta: {
              total: 0,
              page,
              limit,
              totalPages: 0,
              allOrderCount: emptyCounts,
              roleFilters: allowedRoleFilters,
            },
          },
        };
      }

      const roleFilterOr = [
        { userId: { in: roleScopedUserIds } },
        ...(hasCreatedBy ? [{ createdBy: { in: roleScopedUserIds } }] : []),
      ];

      countWhere.OR = roleFilterOr;

      if (where.AND && Array.isArray(where.AND)) {
        where.AND.push({ OR: roleFilterOr });
      } else if (where.OR) {
        where.AND = [{ OR: where.OR }, { OR: roleFilterOr }];
        delete where.OR;
      } else {
        where.OR = roleFilterOr;
      }
    }

    const normalizedViewerPermissions = new Set(
      (Array.isArray(query.viewerPermissions)
        ? query.viewerPermissions
        : []
      ).map((entry) =>
        String(entry ?? "")
          .trim()
          .toUpperCase(),
      ),
    );
    const canViewAllOrders =
      normalizedViewerPermissions.has("VIEW ALL ORDERS") ||
      normalizedViewerPermissions.has("ORDER:VIEW:ALL_ORDERS");
    const canViewOwnCreatedOrders =
      normalizedViewerPermissions.has("VIEW OWN CREATED ORDERS") ||
      normalizedViewerPermissions.has("ORDER:VIEW:OWN_CREATED_ORDERS");
    const viewerUserId = Number(query.viewerUserId ?? 0);

    // Scope list to creator when user lacks VIEW ALL ORDERS but has VIEW OWN
    // CREATED ORDERS. Do not skip this when VIEW FARMER ORDER DETAILS is also
    // present — that permission is for detail views, not for bypassing list scope.
    if (
      !canViewAllOrders &&
      canViewOwnCreatedOrders &&
      Number.isInteger(viewerUserId) &&
      viewerUserId > 0 &&
      hasCreatedBy
    ) {
      where.createdBy = viewerUserId;
      countWhere.createdBy = viewerUserId;
    }

    const orderListSelect: any = {
      odooLocationId: true,
      id: true,
      code: true,
      userId: true,
      addressId: true,
      shippingAddress: true,
      billingAddress: true,
      status: true,
      subtotal: true,
      discount: true,
      couponCode: true,
      couponDiscount: true,
      deliveryFee: true,
      totalAmount: true,
      paymentMode: true,
      paymentStatus: true,
      paymentQrId: true,
      paymentQrImage: true,
      paymentQrStatus: true,
      paymentQrExpiresAt: true,
      manualPaymentTxnId: true,
      manualPaymentScreenshotUrl: true,
      odooOrderId: true,
      invoiceDownloadUrl: true,
      createdAt: true,
      updatedAt: true,
      confirmedAt: true,
      cancelledAt: true,
      ekartShipments: {
        orderBy: { createdAt: "desc" },
        take: 1,
        select: {
          id: true,
          trackingId: true,
          status: true,
          partner: true,
          labelUrl: true,
          createdAt: true,
          updatedAt: true,
        },
      },
      items: {
        select: {
          id: true,
          orderId: true,
          productId: true,
          variantId: true,
          quantity: true,
          price: true,
          total: true,
        },
      },
    };

    const total = await prisma.order.count({ where });
    if (hasCreatedBy) orderListSelect.createdBy = true;
    if (hasConfirmedBy) orderListSelect.confirmedBy = true;
    if (hasSource) orderListSelect.source = true;

    const orders = await (prisma as any).order.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip,
      take: limit,
      select: orderListSelect,
    });

    const ordersSynced = forExport
      ? (orders as any[])
      : await syncQrPaidStatusForOrderListRows(orders as any[]);

    const allItems = (ordersSynced as any[]).flatMap(
      (order: any) => order.items || [],
    );
    const productIds = Array.from(
      new Set(allItems.map((item) => item.productId)),
    );
    const variantIds = Array.from(
      new Set(allItems.map((item) => item.variantId)),
    );

    const adminIds = Array.from(
      new Set(
        (ordersSynced as any[])
          .flatMap((order: any) => [order.createdBy, order.confirmedBy])
          .filter(Boolean),
      ),
    ) as number[];

    const productListSelect = forExport
      ? {
          id: true,
          name: true,
          hsnCode: true,
          brand: { select: { name: true } },
          category: { select: { name: true } },
        }
      : { id: true, name: true };

    const [products, variants, users, admins] = await Promise.all([
      productIds.length
        ? prisma.product.findMany({
            where: { id: { in: productIds } },
            select: productListSelect as any,
          })
        : Promise.resolve([]),
      variantIds.length
        ? prisma.productVariant.findMany({
            where: { id: { in: variantIds } },
            select: {
              id: true,
              sku: true,
              status: true,
              variantValues: { select: { attributeValue: true } },
            },
          })
        : Promise.resolve([]),
      prisma.user.findMany({
        where: {
          id: {
            in: Array.from(
              new Set(
                (ordersSynced as any[])
                  .map((order: any) => order.userId)
                  .filter(Boolean),
              ),
            ) as number[],
          },
        },
        select: { id: true, name: true, mobile: true, email: true },
      }),
      adminIds.length
        ? prisma.user.findMany({
            where: { id: { in: adminIds } },
            select: {
              id: true,
              name: true,
              roleId: true,
              role: {
                select: {
                  name: true,
                },
              },
            },
          })
        : Promise.resolve([]),
    ]);

    const productMap = new Map(products.map((p) => [p.id, p]));
    const variantMap = new Map(variants.map((v) => [v.id, v]));
    const userMap = new Map(users.map((u) => [u.id, u]));
    const adminMap = new Map(admins.map((admin) => [admin.id, admin]));
    const data = (ordersSynced as any[]).map((order: any) => ({
      ...order,
      paymentStatus: orderPaymentStatusLabelUpper(order.paymentStatus),
      source: order.source ?? null,
      user: order.userId ? (userMap.get(order.userId) ?? null) : null,
      createdByAdmin: order.createdBy
        ? (() => {
            const admin = adminMap.get(order.createdBy);
            return admin
              ? {
                  id: admin.id,
                  name: admin.name,
                  roleId: admin.roleId ?? null,
                  roleName: admin.role?.name ?? null,
                }
              : null;
          })()
        : null,
      confirmedByAdmin: order.confirmedBy
        ? (() => {
            const admin = adminMap.get(order.confirmedBy);
            return admin
              ? {
                  id: admin.id,
                  name: admin.name,
                  roleId: admin.roleId ?? null,
                  roleName: admin.role?.name ?? null,
                }
              : null;
          })()
        : null,
      ekartDetails: order.ekartShipments?.[0] ?? null,
      items: (order.items || []).map((item: any) => {
        const p = productMap.get(item.productId) as any;
        return {
          ...item,
          productName: p?.name ?? null,
          productBrand: p?.brand?.name ?? null,
          productCategory: p?.category?.name ?? null,
          hsnCode: p?.hsnCode ?? null,
          variantSku: variantMap.get(item.variantId)?.sku ?? null,
          variantName:
            variantMap
              .get(item.variantId)
              ?.variantValues.map((vv) => vv.attributeValue?.name)
              .filter(Boolean)
              .join(", ") || null,
        };
      }),
    }));

    return {
      status: true,
      statusCode: 200,
      msg: "Orders fetched successfully",
      data: {
        data,
        meta: {
          total,
          page,
          limit,
          totalPages: Math.ceil(total / limit),
          allOrderCount: forExport
            ? ({} as any)
            : await getOrderStatusCounts(
                undefined,
                undefined,
                undefined,
                countWhere,
              ),
          roleFilters: allowedRoleFilters,
        },
      },
    };
  } catch (error: any) {
    if (String(error?.message ?? "").startsWith("ODOO_CONFIRM_FAILED:")) {
      return {
        status: false,
        statusCode: 400,
        msg:
          String(error.message).replace("ODOO_CONFIRM_FAILED:", "") ||
          "Odoo sales order confirm failed",
        data: null,
      };
    }

    return {
      status: false,
      statusCode: 500,
      msg: "Internal server error",
      data: null,
    };
  }
};

/**
 * Resolve one order by numeric id or exact order code (case-insensitive).
 * Response shape matches a single row from GET /admin/order/list.
 */
export const lookupOrderForAdmin = async (rawQuery: string) => {
  try {
    const q = String(rawQuery ?? "").trim();
    if (!q) {
      return {
        status: false,
        statusCode: 400,
        msg: "Query parameter q is required",
        data: null,
      };
    }

    const { hasCreatedBy, hasConfirmedBy, hasSource } =
      await getOrderAdminColumnAvailability();

    const orderListSelect: any = {
      id: true,
      code: true,
      userId: true,
      addressId: true,
      shippingAddress: true,
      billingAddress: true,
      status: true,
      subtotal: true,
      discount: true,
      couponCode: true,
      couponDiscount: true,
      deliveryFee: true,
      totalAmount: true,
      paymentMode: true,
      paymentStatus: true,
      paymentQrId: true,
      paymentQrImage: true,
      paymentQrStatus: true,
      paymentQrExpiresAt: true,
      manualPaymentTxnId: true,
      manualPaymentScreenshotUrl: true,
      odooOrderId: true,
      invoiceDownloadUrl: true,
      createdAt: true,
      updatedAt: true,
      ekartShipments: {
        orderBy: { createdAt: "desc" },
        take: 1,
        select: {
          id: true,
          trackingId: true,
          status: true,
          partner: true,
          labelUrl: true,
          createdAt: true,
          updatedAt: true,
        },
      },
      items: {
        select: {
          id: true,
          orderId: true,
          productId: true,
          variantId: true,
          quantity: true,
          price: true,
          total: true,
        },
      },
    };
    if (hasCreatedBy) orderListSelect.createdBy = true;
    if (hasConfirmedBy) orderListSelect.confirmedBy = true;
    if (hasSource) orderListSelect.source = true;

    const isDigitsOnly = /^\d+$/.test(q);
    const where = isDigitsOnly
      ? { id: Number(q) }
      : { code: { equals: q, mode: "insensitive" as const } };

    const order: any = await (prisma as any).order.findFirst({
      where,
      select: orderListSelect,
    });

    if (!order) {
      return {
        status: false,
        statusCode: 404,
        msg: "Order not found",
        data: null,
      };
    }

    const allItems = (order.items || []) as any[];
    const productIds = Array.from(
      new Set(allItems.map((item) => item.productId)),
    );
    const variantIds = Array.from(
      new Set(allItems.map((item) => item.variantId)),
    );
    const adminIds = [order.createdBy, order.confirmedBy].filter(
      Boolean,
    ) as number[];

    const [products, variants, users, admins] = await Promise.all([
      productIds.length
        ? prisma.product.findMany({
            where: { id: { in: productIds } },
            select: { id: true, name: true },
          })
        : Promise.resolve([]),
      variantIds.length
        ? prisma.productVariant.findMany({
            where: { id: { in: variantIds } },
            select: {
              id: true,
              sku: true,
              status: true,
              variantValues: { select: { attributeValue: true } },
            },
          })
        : Promise.resolve([]),
      order.userId
        ? prisma.user.findMany({
            where: { id: order.userId },
            select: { id: true, name: true, mobile: true, email: true },
          })
        : Promise.resolve([]),
      adminIds.length
        ? prisma.user.findMany({
            where: { id: { in: adminIds } },
            select: {
              id: true,
              name: true,
              roleId: true,
              role: { select: { name: true } },
            },
          })
        : Promise.resolve([]),
    ]);

    const productMap = new Map(products.map((p) => [p.id, p]));
    const variantMap = new Map(variants.map((v) => [v.id, v]));
    const userRow = users[0] ?? null;
    const adminMap = new Map(admins.map((admin) => [admin.id, admin]));

    const enriched = {
      ...order,
      source: order.source ?? null,
      user: userRow,
      createdByAdmin: order.createdBy
        ? (() => {
            const admin = adminMap.get(order.createdBy);
            return admin
              ? {
                  id: admin.id,
                  name: admin.name,
                  roleId: admin.roleId ?? null,
                  roleName: admin.role?.name ?? null,
                }
              : null;
          })()
        : null,
      confirmedByAdmin: order.confirmedBy
        ? (() => {
            const admin = adminMap.get(order.confirmedBy);
            return admin
              ? {
                  id: admin.id,
                  name: admin.name,
                  roleId: admin.roleId ?? null,
                  roleName: admin.role?.name ?? null,
                }
              : null;
          })()
        : null,
      ekartDetails: order.ekartShipments?.[0] ?? null,
      items: allItems.map((item: any) => ({
        ...item,
        productName: productMap.get(item.productId)?.name ?? null,
        variantSku: variantMap.get(item.variantId)?.sku ?? null,
        variantName:
          variantMap
            .get(item.variantId)
            ?.variantValues.map((vv: any) => vv.attributeValue?.name)
            .filter(Boolean)
            .join(", ") || null,
      })),
    };

    return {
      status: true,
      statusCode: 200,
      msg: "Order resolved successfully",
      data: { order: enriched },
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

export const getFarmerOrderDetails = async (
  farmerId: number,
  query: {
    page?: number | string;
    limit?: number | string;
  } = {},
) => {
  try {
    if (!farmerId || !Number.isFinite(farmerId)) {
      return {
        status: false,
        statusCode: 400,
        msg: "Valid farmer id is required",
        data: null,
      };
    }

    const page = Number(query.page) || 1;
    const limit = Number(query.limit) || 10;
    const skip = (page - 1) * limit;

    const farmer = await prisma.user.findUnique({
      where: { id: farmerId },
      select: {
        id: true,
        name: true,
        mobile: true,
        email: true,
      },
    });

    if (!farmer) {
      return {
        status: false,
        statusCode: 404,
        msg: "Farmer not found",
        data: null,
      };
    }

    const orderWhere = { userId: farmerId };

    const [totalOrders, totalLifetimePurchaseAgg, orders] = await Promise.all([
      prisma.order.count({ where: orderWhere }),
      prisma.order.aggregate({
        where: {
          ...orderWhere,
          status: { not: "CANCELLED" },
        },
        _sum: { totalAmount: true },
      }),
      prisma.order.findMany({
        where: orderWhere,
        skip,
        take: limit,
        orderBy: { createdAt: "desc" },
        include: {
          items: true,
        },
      }),
    ]);

    const data = orders.map((order) => ({
      id: order.id,
      code: order.code,
      status: order.status,
      subtotal: Number(order.subtotal ?? 0),
      couponCode: order.couponCode ?? null,
      couponDiscount: Number(order.couponDiscount ?? 0),
      deliveryFee: Number(order.deliveryFee ?? 0),
      walletDeduction: Number(order.walletDeduction ?? 0),
      totalAmount: Number(order.totalAmount ?? 0),
      paymentMode: order.paymentMode,
      paymentStatus: order.paymentStatus,
      createdAt: order.createdAt,
      itemCount: order.items.length,
      items: order.items.map((item) => ({
        id: item.id,
        productId: item.productId,
        variantId: item.variantId,
        quantity: item.quantity,
        price: Number(item.price ?? 0),
        total: Number(item.total ?? 0),
      })),
    }));

    return {
      status: true,
      statusCode: 200,
      msg: "Farmer order details fetched successfully",
      data: {
        farmer,
        summary: {
          totalOrders,
          totalLifetimePurchase: Number(
            totalLifetimePurchaseAgg._sum.totalAmount ?? 0,
          ),
        },
        orders: data,
        meta: {
          total: totalOrders,
          page,
          limit,
          totalPages: Math.ceil(totalOrders / limit),
        },
      },
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      msg: "Internal server error",
      data: null,
    };
  }
};

export const getOrderStatusCounts = async (
  userId?: number,
  roleId?: number,
  roleName?: string,
  scopedWhere?: Record<string, any>,
) => {
  try {
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);

    const todayEnd = new Date();
    todayEnd.setHours(23, 59, 59, 999);

    let resolvedRoleName = roleName?.toUpperCase();

    if (!resolvedRoleName && roleId) {
      const role = await prisma.role.findFirst({
        where: { id: roleId },
        select: { name: true },
      });
      resolvedRoleName = role?.name?.toUpperCase();
    }

    let baseWhere: any = {};

    if (
      resolvedRoleName === "ADMIN" ||
      resolvedRoleName === "SUPERADMIN" ||
      !userId
    ) {
      baseWhere = {};
    } else if (resolvedRoleName === "FARMER") {
      baseWhere = {
        items: {
          some: { farmerId: userId },
        },
      };
    } else {
      const farmerRole = await prisma.role.findFirst({
        where: { name: "FARMER" },
        select: { id: true },
      });

      const farmerIds = farmerRole
        ? (
            await prisma.user.findMany({
              where: {
                createdBy: userId,
                deletedAt: null,
                roleId: farmerRole.id,
              },
              select: { id: true },
            })
          ).map((u) => u.id)
        : [];

      if (farmerIds.length > 0) {
        baseWhere = {
          OR: [
            { userId },
            {
              items: {
                some: { farmerId: { in: farmerIds } },
              },
            },
          ],
        };
      } else {
        baseWhere = { userId };
      }
    }

    const mergedBaseWhere =
      scopedWhere && Object.keys(scopedWhere).length > 0
        ? { ...baseWhere, ...scopedWhere }
        : baseWhere;

    const countOrders = (extraWhere: any) =>
      prisma.order.count({
        where: { ...mergedBaseWhere, ...extraWhere },
      });

    const countTodayOrders = (extraWhere: any) =>
      prisma.order.count({
        where: {
          ...mergedBaseWhere,
          ...extraWhere,
          createdAt: { gte: todayStart, lte: todayEnd },
        },
      });

    const revenueAgg = await prisma.order.aggregate({
      where: {
        ...mergedBaseWhere,
        status: { not: "CANCELLED" },
      },
      _sum: { totalAmount: true },
    });

    const [
      totalAll,
      todayAll,
      totalConfirmed,
      todayConfirmed,
      totalPending,
      todayPending,
      totalManifested,
      todayManifested,
      totalHold,
      todayHold,
      totalCancelled,
      todayCancelled,
      totalDelivered,
      todayDelivered,
      totalInTransit,
      todayInTransit,
      totalOutForDelivery,
      todayOutForDelivery,
      totalRto,
      todayRto,
    ] = await Promise.all([
      countOrders({}),
      countTodayOrders({}),

      countOrders({ status: "CONFIRMED" }),
      countTodayOrders({ status: "CONFIRMED" }),
      countOrders({ status: "PENDING" }),
      countTodayOrders({ status: "PENDING" }),

      countOrders({ status: "MANIFESTED" }),
      countTodayOrders({ status: "MANIFESTED" }),

      countOrders({ status: "HOLD" }),
      countTodayOrders({ status: "HOLD" }),

      countOrders({ status: "CANCELLED" }),
      countTodayOrders({ status: "CANCELLED" }),

      countOrders({ status: "DELIVERED" }),
      countTodayOrders({ status: "DELIVERED" }),

      countOrders({ status: "IN_TRANSIT" }),
      countTodayOrders({ status: "IN_TRANSIT" }),

      countOrders({ status: "OUT_FOR_DELIVERY" }),
      countTodayOrders({ status: "OUT_FOR_DELIVERY" }),

      countOrders({ status: "RTO" }),
      countTodayOrders({ status: "RTO" }),
    ]);
    const counts = {
      all: { total: totalAll, today: todayAll },
      confirmed: { total: totalConfirmed, today: todayConfirmed },
      manifested: { total: totalManifested, today: todayManifested },
      hold: { total: totalHold, today: todayHold },
      cancelled: { total: totalCancelled, today: todayCancelled },
      delivered: { total: totalDelivered, today: todayDelivered },
      pending: { total: totalPending, today: totalPending },
      inTransit: { total: totalInTransit, today: todayInTransit },
      outForDelivery: {
        total: totalOutForDelivery,
        today: todayOutForDelivery,
      },
      rto: { total: totalRto, today: todayRto },
    };

    return {
      status: true,
      statusCode: 200,
      msg: "Order counts fetched successfully",
      data: {
        userId: userId ?? null,
        role: resolvedRoleName ?? null,
        counts,
        revenue: Number(revenueAgg._sum.totalAmount ?? 0),
      },
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      msg: "Internal server error",
      data: null,
    };
  }
};

export const calculateOrder = async (payload: CalculateOrderPayload) => {
  try {
    const {
      userId,
      shippingAddressId,
      items,
      paymentMode,
      isShippingApplicable = 1,
      walletDeduction = 0,
      couponCode = null,
    } = payload;

    if (!items || items.length === 0) {
      return {
        status: false,
        statusCode: 400,
        msg: "At least one item is required",
        data: null,
      };
    }
    for (const item of items) {
      if (!item.quantity || item.quantity <= 0) {
        return {
          status: false,
          statusCode: 400,
          msg: "Quantity must be greater than 0",
          data: null,
        };
      }
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, coin: true },
    });
    if (!user) {
      return {
        status: false,
        statusCode: 404,
        msg: "User not found",
        data: null,
      };
    }

    const shippingAddress = await prisma.address.findFirst({
      where: { id: shippingAddressId, userId },
    });
    if (!shippingAddress) {
      return {
        status: false,
        statusCode: 404,
        msg: "Shipping address not found",
        data: null,
      };
    }

    const state = await prisma.state.findUnique({
      where: { name: shippingAddress.stateName },
    });
    if (!state) {
      return {
        status: false,
        statusCode: 404,
        msg: `State "${shippingAddress.stateName}" not found`,
        data: null,
      };
    }

    const productIds = [...new Set(items.map((i) => i.productId))];
    const variantIds = [...new Set(items.map((i) => i.variantId))];

    const [products, variants, locationPrices] = await Promise.all([
      prisma.product.findMany({
        where: { id: { in: productIds } },
        select: { id: true, name: true },
      }),
      prisma.productVariant.findMany({
        where: { id: { in: variantIds } },
        select: {
          id: true,
          sku: true,
          productId: true,
          variantValues: {
            select: { attributeValue: { select: { name: true } } },
          },
        },
      }),
      prisma.productVariantLocationPrice.findMany({
        where: { variantId: { in: variantIds }, stateId: state.id },
        select: {
          variantId: true,
          sellerPrice: true,
          farmerPrice: true,
          stock: true,
          isAvailable: true,
        },
      }),
    ]);

    const productMap = new Map(products.map((p) => [p.id, p]));
    const variantMap = new Map(variants.map((v) => [v.id, v]));
    const locationPriceMap = new Map(
      locationPrices.map((lp) => [lp.variantId, lp]),
    );

    const lineItems: {
      productId: number;
      productName: string;
      variantId: number;
      variantSku: string;
      variantName: string;
      quantity: number;
      unitPrice: number;
      total: number;
      availableStock: number;
      isAvailable: boolean;
      stockWarning: string | null;
    }[] = [];

    const warnings: string[] = [];

    for (const item of items) {
      const product = productMap.get(item.productId);
      if (!product) {
        return {
          status: false,
          statusCode: 404,
          msg: `Product not found: ${item.productId}`,
          data: null,
        };
      }
      const variant = variantMap.get(item.variantId);
      if (!variant || variant.productId !== item.productId) {
        return {
          status: false,
          statusCode: 404,
          msg: `Variant ${item.variantId} does not belong to product ${item.productId}`,
          data: null,
        };
      }

      const lp = locationPriceMap.get(item.variantId);
      const unitPrice = Number(lp?.sellerPrice ?? lp?.farmerPrice ?? 0);
      const total = unitPrice * item.quantity;
      const stockWarning =
        !lp || !lp.isAvailable
          ? "Not available in your state"
          : lp.stock < item.quantity
            ? `Only ${lp.stock} units available`
            : null;

      if (stockWarning) warnings.push(`${product.name}: ${stockWarning}`);

      lineItems.push({
        productId: item.productId,
        productName: product.name,
        variantId: item.variantId,
        variantSku: variant.sku,
        variantName:
          variant.variantValues
            .map((vv) => vv.attributeValue?.name)
            .filter(Boolean)
            .join(", ") || variant.sku,
        quantity: item.quantity,
        unitPrice,
        total,
        availableStock: lp?.stock ?? 0,
        isAvailable: lp?.isAvailable ?? false,
        stockWarning,
      });
    }

    const subtotal = lineItems.reduce((sum, item) => sum + item.total, 0);

    let couponDiscount = 0;
    let couponInfo: any = null;
    let couponError: string | null = null;

    if (couponCode) {
      const coupon = await prisma.coupon.findFirst({
        where: { code: couponCode.toUpperCase().trim() },
        select: couponSafeSelect,
      });

      if (!coupon) {
        couponError = "Invalid coupon code";
      } else if (coupon.status === "INACTIVE") {
        couponError = "Coupon is inactive";
      } else if (coupon.expiryDate && new Date() > coupon.expiryDate) {
        couponError = "Coupon has expired";
      } else if (subtotal < coupon.minAmount) {
        couponError = `Minimum order amount of ₹${coupon.minAmount} required`;
      } else if (
        coupon.usageLimit !== null &&
        coupon.usedCount >= coupon.usageLimit
      ) {
        couponError = "Coupon usage limit reached";
      } else {
        couponDiscount =
          coupon.type === "PERCENTAGE"
            ? Math.min(
                (subtotal * coupon.value) / 100,
                coupon.maxDiscount ?? Infinity,
              )
            : coupon.value;

        couponDiscount = Math.min(couponDiscount, subtotal);

        couponInfo = {
          code: coupon.code,
          type: coupon.type,
          value: coupon.value,
          maxDiscount: coupon.maxDiscount,
          discountApplied: couponDiscount,
        };
      }
    }

    let deliveryFee = 0;
    let shippingChargeInfo: any = null;

    if (isShippingApplicable === 1) {
      const shippingCharge = await prisma.shippingCharge.findFirst({
        where: {
          ...(paymentMode === "COD" && { cashOnDelivery: true }),
          ...(paymentMode === "PREPAID" && { prepaid: true }),
          OR: [{ minOrderPrice: null }, { minOrderPrice: { lte: subtotal } }],
          AND: [
            {
              OR: [
                { maxOrderPrice: null },
                { maxOrderPrice: { gte: subtotal } },
              ],
            },
          ],
        },
        orderBy: { price: "asc" },
      });

      deliveryFee = shippingCharge ? Number(shippingCharge.price) : 0;
      shippingChargeInfo = shippingCharge
        ? {
            id: shippingCharge.id,
            chargeName: shippingCharge.chargeName,
            description: shippingCharge.deliveryDescription,
            price: deliveryFee,
          }
        : { chargeName: "Free Shipping", price: 0 };
    }

    const walletBalance = Number(user.coin ?? 0);
    const orderBeforeWallet = subtotal - couponDiscount + deliveryFee;
    const clampedWalletDeduction = Math.min(
      walletDeduction,
      walletBalance,
      orderBeforeWallet,
    );
    const totalAmount = orderBeforeWallet - clampedWalletDeduction;
    const totalSavings = couponDiscount + clampedWalletDeduction;

    return {
      status: true,
      statusCode: 200,
      msg: "Order calculated successfully",
      data: {
        items: lineItems,
        breakdown: {
          subtotal,
          couponDiscount,
          deliveryFee,
          walletDeduction: clampedWalletDeduction,
          totalAmount,
          totalSavings,
        },
        coupon: {
          applied: couponInfo !== null,
          info: couponInfo,
          error: couponError,
        },
        shipping: {
          applicable: isShippingApplicable === 1,
          ...shippingChargeInfo,
        },
        wallet: {
          availableBalance: walletBalance,
          deducting: clampedWalletDeduction,
          remainingBalance: walletBalance - clampedWalletDeduction,
        },
        warnings,
        canPlaceOrder: warnings.length === 0 && couponError === null,
      },
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      msg: "Internal server error",
      data: null,
    };
  }
};

export const confirmOrder = async (orderId: number, adminId: number) => {
  const confirmed = await prisma
    .$transaction(async (tx) => {
      const order = await tx.order.findUnique({
        where: { id: orderId },
        include: { items: true },
      });

      if (!order) {
        throw new Error("ORDER_NOT_FOUND");
      }

      if (order.status === "CONFIRMED") {
        throw new Error("ORDER_ALREADY_CONFIRMED");
      }

      if (order.status !== "PENDING") {
        throw new Error(`ORDER_INVALID_STATUS:${order.status}`);
      }

      const confirmedAt = new Date();
      const updatedOrder = await tx.order.update({
        where: { id: orderId },
        data: {
          updatedAt: new Date(),
          status: "CONFIRMED",
          confirmedAt,
          confirmedBy: adminId,
          updatedBy: adminId,
        },
        include: {
          items: true,
        },
      });

      // await distributeCommissionOnOrderDelivered(tx, {
      //   id: orderId,
      //   userId: order.userId,
      //   createdBy: 3,
      //   totalAmount: 300,
      //   confirmedAt: new Date("2026-03-31T10:20:24"),
      // });

      return updatedOrder;
    })
    .catch((error: any) => {
      if (error?.message === "ORDER_NOT_FOUND") return null;
      if (error?.message === "ORDER_ALREADY_CONFIRMED") {
        return {
          __error: {
            status: false,
            statusCode: 400,
            msg: "Order is already confirmed",
            data: null,
          },
        };
      }
      if (String(error?.message ?? "").startsWith("ORDER_INVALID_STATUS:")) {
        const status = String(error.message).split(":")[1] ?? "UNKNOWN";
        return {
          __error: {
            status: false,
            statusCode: 400,
            msg: `Order cannot be confirmed. Current status: ${status}`,
            data: null,
          },
        };
      }
      if (String(error?.message ?? "").startsWith("ODOO_CONFIRM_FAILED:")) {
        const message =
          String(error.message).replace("ODOO_CONFIRM_FAILED:", "") ||
          "Odoo order confirm failed";
        return {
          __error: {
            status: false,
            statusCode: 502,
            msg: message,
            data: null,
          },
        };
      }
      throw error;
    });

  if (confirmed === null) {
    return {
      status: false,
      statusCode: 404,
      msg: "Order not found",
      data: null,
    };
  }

  if ((confirmed as any)?.__error) {
    return (confirmed as any).__error;
  }

  return {
    status: true,
    statusCode: 200,
    msg: "Order confirmed successfully",
    data: confirmed,
  };
};

export const cancelOrder = async (
  orderId: number,
  adminId: number,
  reason?: number,
) => {
  try {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: { items: true },
    });

    if (!order) {
      return {
        status: false,
        statusCode: 404,
        msg: "Order not found",
        data: null,
      };
    }

    if (order.status === "CANCELLED") {
      return {
        status: false,
        statusCode: 400,
        msg: "Order is already cancelled",
        data: null,
      };
    }

    const cancellableStatuses = ["PENDING", "CONFIRMED", "MANIFESTED"];
    if (!cancellableStatuses.includes(order.status)) {
      return {
        status: false,
        statusCode: 400,
        msg: `Order cannot be cancelled. Current status: ${order.status}`,
        data: null,
      };
    }

    const reasonMap: Record<number, string> = {
      1: "Customer cancelled",
      2: "Out of stock",
      3: "Payment issue",
      4: "Admin cancelled",
    };
    const cancelReason = reason ? (reasonMap[reason] ?? String(reason)) : null;
    const odooOrderId = Number((order as any).odooOrderId ?? 0);

    if (Number.isInteger(odooOrderId) && odooOrderId > 0) {
      const odooCancelResult = await cancelSalesOrderInOdoo({
        orders: [
          {
            order_id: odooOrderId,
            cancellation_reason: cancelReason ?? undefined,
            order_status: "cancelled",
          },
        ],
      });

      if (!odooCancelResult.success) {
        return {
          status: false,
          statusCode: 502,
          msg: odooCancelResult.message || "Odoo order cancel failed",
          data: odooCancelResult.data ?? null,
        };
      }
    }

    const cancelled = await prisma.$transaction(async (tx) => {
      if (Number(order.walletDeduction) > 0) {
        await tx.user.update({
          where: { id: Number(order.userId) },
          data: {
            coin: { increment: Number(order.walletDeduction) },
          },
        });
      }

      return tx.order.update({
        where: { id: orderId },
        data: {
          status: "CANCELLED",
          cancelledAt: new Date(),
          cancelReason,

          updatedBy: adminId,
          updatedAt: new Date(),
        },
        include: { items: true },
      });
    });

    return {
      status: true,
      statusCode: 200,
      msg: "Order cancelled successfully",
      data: cancelled,
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      msg: "Internal server error",
      data: null,
    };
  }
};

export const testDistributeCommissionOnOrderConfirm = async (payload: {
  orderId?: number;
  userId?: number | null;
  createdBy?: number | null;
  totalAmount: number;
  confirmedAt?: string | Date | null;
}) => {
  try {
    const orderId = Number(payload.orderId ?? Date.now());
    const userId = payload.userId != null ? Number(payload.userId) : null;
    const createdBy =
      payload.createdBy != null ? Number(payload.createdBy) : null;
    const totalAmount = Number(payload.totalAmount ?? 0);
    const confirmedAt = payload.confirmedAt
      ? new Date(payload.confirmedAt)
      : new Date();

    if (!orderId || !Number.isFinite(orderId)) {
      return {
        status: false,
        statusCode: 400,
        msg: "orderId is required",
        data: null,
      };
    }

    if (!userId && !createdBy) {
      return {
        status: false,
        statusCode: 400,
        msg: "userId or createdBy is required",
        data: null,
      };
    }

    if (!Number.isFinite(totalAmount) || totalAmount <= 0) {
      return {
        status: false,
        statusCode: 400,
        msg: "totalAmount must be greater than 0",
        data: null,
      };
    }

    if (Number.isNaN(confirmedAt.getTime())) {
      return {
        status: false,
        statusCode: 400,
        msg: "confirmedAt is invalid",
        data: null,
      };
    }

    const beneficiaryUserId = Number(createdBy ?? userId ?? 0);

    const beforeUser = await prisma.user.findUnique({
      where: { id: beneficiaryUserId },
      select: { id: true, coin: true, name: true },
    });

    if (!beforeUser) {
      return {
        status: false,
        statusCode: 404,
        msg: "Beneficiary user not found",
        data: null,
      };
    }

    const beforeLogs = await prisma.$queryRaw<
      Array<{
        id: number;
        order_id: number;
        target_id: number;
        role_id: number;
        achieved_before: number;
        achieved_after: number;
        order_count: number | null;
        order_amount: number | null;
        earned_amount: number | null;
        created_at: Date;
      }>
    >`
      SELECT id, order_id, target_id, role_id, achieved_before, achieved_after, order_count, order_amount, earned_amount, created_at
      FROM "order_commission_logs"
      WHERE order_id = ${orderId}
      ORDER BY id ASC
    `;

    await prisma.$transaction(async (tx) => {
      await distributeCommissionOnOrderDelivered(tx, {
        id: orderId,
        userId,
        createdBy,
        totalAmount,
        deliveredAt: confirmedAt,
      });
    });

    const afterUser = await prisma.user.findUnique({
      where: { id: beneficiaryUserId },
      select: { id: true, coin: true, name: true },
    });

    const afterLogs = await prisma.$queryRaw<
      Array<{
        id: number;
        order_id: number;
        target_id: number;
        role_id: number;
        achieved_before: number;
        achieved_after: number;
        order_count: number | null;
        order_amount: number | null;
        earned_amount: number | null;
        created_at: Date;
      }>
    >`
      SELECT id, order_id, target_id, role_id, achieved_before, achieved_after, order_count, order_amount, earned_amount, created_at
      FROM "order_commission_logs"
      WHERE order_id = ${orderId}
      ORDER BY id ASC
    `;

    const beforeLogIds = new Set(beforeLogs.map((log) => Number(log.id)));
    const newLogsPerTarget = afterLogs.filter(
      (log) => !beforeLogIds.has(Number(log.id)),
    );

    return {
      status: true,
      statusCode: 200,
      msg: "Commission test executed successfully",
      data: {
        input: {
          orderId,
          userId,
          createdBy,
          totalAmount,
          confirmedAt,
        },
        beneficiaryUser: {
          id: afterUser?.id ?? beforeUser.id,
          name: afterUser?.name ?? beforeUser.name,
          coinBefore: Number(beforeUser.coin ?? 0),
          coinAfter: Number(afterUser?.coin ?? beforeUser.coin ?? 0),
          coinAdded:
            Number(afterUser?.coin ?? beforeUser.coin ?? 0) -
            Number(beforeUser.coin ?? 0),
        },
        logsCreated: newLogsPerTarget,
        logsCreatedPerTarget: newLogsPerTarget,
        totalLogsForOrder: afterLogs.length,
      },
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

export const getOrderDetails = async (orderId: string | number) => {
  try {
    const id = Number(orderId);
    if (!id) {
      return {
        status: false,
        statusCode: 400,
        msg: "Invalid order ID",
        data: null,
      };
    }

    const { hasCreatedBy, hasConfirmedBy, hasSource } =
      await getOrderAdminColumnAvailability();

    const orderSelect: any = {
      id: true,
      code: true,
      userId: true,
      businessLocationId: true,
      addressId: true,
      shippingAddress: true,
      billingAddress: true,
      status: true,
      subtotal: true,
      discount: true,
      couponCode: true,
      couponDiscount: true,
      deliveryFee: true,
      totalAmount: true,
      paymentMode: true,
      paymentStatus: true,
      paymentQrId: true,
      paymentQrImage: true,
      paymentQrStatus: true,
      paymentQrExpiresAt: true,
      manualPaymentTxnId: true,
      manualPaymentScreenshotUrl: true,
      odooOrderId: true,
      invoiceDownloadUrl: true,
      walletDeduction: true,
      cancelReason: true,
      createdAt: true,
      updatedAt: true,
      items: true,
      // Expose latest payment QR info saved on order table
      // so admin can render it without joining qr history.
      qrCodes: {
        orderBy: { createdAt: "desc" },
        take: 1,
        select: {
          id: true,
          qrId: true,
          imageUrl: true,
          amount: true,
          status: true,
          expiresAt: true,
          createdAt: true,
        },
      },
      ekartShipments: {
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          trackingId: true,
          status: true,
          partner: true,
          labelUrl: true,
          shipmentRequest: true,
          shipmentResponse: true,
          cancelResponse: true,
          createdAt: true,
          updatedAt: true,
        },
      },
      businessLocation: {
        select: {
          id: true,
          name: true,
          address: true,
          city: true,
          state: true,
          pincode: true,
          lat: true,
          long: true,
          contactPersonName: true,
          contactPersonMobile: true,
          contactPersonNumber: true,
        },
      },
    };

    if (hasCreatedBy) orderSelect.createdBy = true;
    if (hasConfirmedBy) orderSelect.confirmedBy = true;
    if (hasSource) orderSelect.source = true;

    const order: any = await (prisma as any).order.findUnique({
      where: { id },
      select: orderSelect,
    });

    if (!order) {
      return {
        status: false,
        statusCode: 404,
        msg: "Order not found",
        data: null,
      };
    }

    const productIds = [
      ...new Set(
        (order.items as any[]).map((item: any) => Number(item.productId)),
      ),
    ];

    const variantIds = [
      ...new Set(
        (order.items as any[]).map((item: any) => Number(item.variantId)),
      ),
    ];

    const adminIds = [order.createdBy, order.confirmedBy].filter(
      Boolean,
    ) as number[];

    const [products, variants, user, admins] = (await Promise.all([
      productIds.length
        ? prisma.product.findMany({
            where: { id: { in: productIds } },
            select: { id: true, name: true },
          })
        : Promise.resolve([] as any[]),

      variantIds.length
        ? prisma.productVariant.findMany({
            where: { id: { in: variantIds } },
            select: {
              id: true,
              sku: true,
              status: true,
              variantValues: {
                select: {
                  attributeValue: {
                    select: { name: true },
                  },
                },
              },
            },
          })
        : Promise.resolve([] as any[]),

      order.userId
        ? prisma.user.findUnique({
            where: { id: order.userId },
            select: { id: true, name: true, email: true, mobile: true },
          })
        : Promise.resolve(null),
      adminIds.length
        ? prisma.user.findMany({
            where: { id: { in: adminIds } },
            select: {
              id: true,
              name: true,
              roleId: true,
              role: {
                select: {
                  name: true,
                },
              },
            },
          })
        : Promise.resolve([] as any[]),
    ])) as [any[], any[], any, any[]];

    const productMap = new Map(products.map((p) => [p.id, p]));
    const variantMap = new Map(variants.map((v) => [v.id, v]));
    const adminMap = new Map(admins.map((admin) => [admin.id, admin]));

    const formattedOrder = {
      ...order,
      source: order.source ?? null,
      user,
      shippingAddressSection: formatOrderAddressSection(order.shippingAddress),
      billingAddressSection: formatOrderAddressSection(order.billingAddress),
      createdByAdmin: order.createdBy
        ? (() => {
            const admin = adminMap.get(order.createdBy);
            return admin
              ? {
                  id: admin.id,
                  name: admin.name,
                  roleId: admin.roleId ?? null,
                  roleName: admin.role?.name ?? null,
                }
              : null;
          })()
        : null,
      confirmedByAdmin: order.confirmedBy
        ? (() => {
            const admin = adminMap.get(order.confirmedBy);
            return admin
              ? {
                  id: admin.id,
                  name: admin.name,
                  roleId: admin.roleId ?? null,
                  roleName: admin.role?.name ?? null,
                }
              : null;
          })()
        : null,
      businessLocationId: order.businessLocationId ?? null,
      businessLocation: order.businessLocation
        ? {
            id: order.businessLocation.id,
            name: order.businessLocation.name ?? null,
            address: order.businessLocation.address ?? null,
            city: order.businessLocation.city ?? null,
            state: order.businessLocation.state ?? null,
            pincode: order.businessLocation.pincode ?? null,
            lat: order.businessLocation.lat ?? null,
            long: order.businessLocation.long ?? null,
            contactPersonName: order.businessLocation.contactPersonName ?? null,
            contactPersonMobile:
              order.businessLocation.contactPersonMobile ??
              order.businessLocation.contactPersonNumber ??
              null,
          }
        : null,
      ekartDetails: order.ekartShipments?.[0] ?? null,
      items: (order.items as any[]).map((item: any) => ({
        ...item,
        productName: productMap.get(item.productId)?.name ?? null,
        variantSku: variantMap.get(item.variantId)?.sku ?? null,
        variantName:
          variantMap
            .get(item.variantId)
            ?.variantValues.map((v: any) => v.attributeValue?.name)
            .filter(Boolean)
            .join(", ") || null,
      })),
    };

    return {
      status: true,
      statusCode: 200,
      msg: "Order details fetched successfully",
      data: formattedOrder,
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      msg: "Internal server error",
      data: null,
    };
  }
};

// export const updateAdminOrderStatusService = async (
//   orderId: number,
//   status: string,
// ) => {
//   try {
//     const flowStartedAt = Date.now();
//     const normalizedOrderId = Number(orderId);
//     const normalizedStatus = String(status ?? "")
//       .trim()
//       .toUpperCase();

//     if (!normalizedOrderId || !Number.isFinite(normalizedOrderId)) {
//       return {
//         status: false,
//         statusCode: 400,
//         msg: "Invalid order ID",
//         data: null,
//       };
//     }

//     if (!normalizedStatus) {
//       return {
//         status: false,
//         statusCode: 400,
//         msg: "status is required",
//         data: null,
//       };
//     }

//     const existingOrder = await prisma.order.findUnique({
//       where: { id: normalizedOrderId },
//       select: {
//         id: true,
//         userId: true,
//         createdBy: true,
//         totalAmount: true,
//         deliveryFee: true,
//         status: true,
//         odooOrderId: true,
//         odooLocationId: true,
//         paymentMode: true,
//         paymentStatus: true,
//         businessLocation: {
//           select: {
//             id: true,
//             odooLocationId: true,
//           },
//         },
//         ekartShipments: {
//           orderBy: { id: "desc" },
//           take: 1,
//           select: {
//             trackingId: true,
//           },
//         },
//       },
//     });

//     if (!existingOrder) {
//       return {
//         status: false,
//         statusCode: 404,
//         msg: "Order not found",
//         data: null,
//       };
//     }

//     const isOdooAlreadyConfirmedError = (message: string): boolean => {
//       const normalizedMessage = String(message ?? "")
//         .trim()
//         .toLowerCase();

//       return (
//         normalizedMessage.includes("already confirmed") ||
//         normalizedMessage.includes("state: sale")
//       );
//     };

//     let odooConfirmFields: {
//       odooOrderId?: number | null;
//       invoiceDownloadUrl?: string | null;
//     } | null = null;

//     if (
//       normalizedStatus === "MANIFESTED" &&
//       String(existingOrder.status ?? "").toUpperCase() !== "MANIFESTED"
//     ) {
//       console.log("[updateAdminOrderStatusService] Odoo confirm start", {
//         orderId: normalizedOrderId,
//         status: normalizedStatus,
//         existingOrder,
//         elapsedMs: Date.now() - flowStartedAt,
//       });

//       const odooConfirmStartedAt = Date.now();
//       const odooConfirmPayload = buildOdooConfirmPayloadForOrder({
//         orderId: existingOrder.id,
//         odooOrderId: (existingOrder as any).odooOrderId ?? null,
//         totalAmount: Number(existingOrder.totalAmount ?? 0),
//         paymentMode: existingOrder.paymentMode ?? null,
//         paymentStatus: existingOrder.paymentStatus ?? null,
//         warehouseId:
//           Number(
//             existingOrder.odooLocationId ??
//               existingOrder.businessLocation?.odooLocationId ??
//               0,
//           ) || null,
//         trackingNo:
//           String(existingOrder.ekartShipments?.[0]?.trackingId ?? "").trim() ||
//           null,
//         deliveryFee: Number(existingOrder.deliveryFee ?? 0),
//         shippingProvider: existingOrder.ekartShipments?.[0]?.trackingId
//           ? "EKART"
//           : "DARK_STORE",
//       });
//       const odooConfirmResult =
//         await confirmSalesOrderInOdoo(odooConfirmPayload);

//       console.log("[updateAdminOrderStatusService] Odoo confirm end", {
//         orderId: normalizedOrderId,
//         success: odooConfirmResult.success,
//         message: odooConfirmResult.message,
//         durationMs: Date.now() - odooConfirmStartedAt,
//         elapsedMs: Date.now() - flowStartedAt,
//         odooConfirmPayload: odooConfirmPayload?.orders,
//       });

//       if (
//         !odooConfirmResult.success &&
//         !isOdooAlreadyConfirmedError(odooConfirmResult.message)
//       ) {
//         throw new Error(
//           `ODOO_CONFIRM_FAILED:${odooConfirmResult.message || "Unknown error"}`,
//         );
//       }

//       if (
//         odooConfirmResult.odooOrderId != null ||
//         odooConfirmResult.invoice_download_url != null ||
//         odooConfirmResult.invoiceDownloadUrl != null
//       ) {
//         odooConfirmFields = {
//           odooOrderId: odooConfirmResult.odooOrderId ?? null,
//           invoiceDownloadUrl:
//             odooConfirmResult.invoice_download_url ??
//             odooConfirmResult.invoiceDownloadUrl ??
//             null,
//         };
//       }
//     }

//     console.log("[updateAdminOrderStatusService] Transaction start", {
//       orderId: normalizedOrderId,
//       status: normalizedStatus,
//       elapsedMs: Date.now() - flowStartedAt,
//     });

//     const updatedOrder = await prisma.$transaction(async (tx) => {
//       const now = new Date();
//       const transactionStartedAt = Date.now();

//       if (odooConfirmFields) {
//         console.log(
//           "[updateAdminOrderStatusService] Set Odoo sync fields start",
//           {
//             orderId: normalizedOrderId,
//             elapsedMs: Date.now() - flowStartedAt,
//           },
//         );
//         await setOrderOdooSyncFieldsCompat(tx, normalizedOrderId, {
//           odooOrderId: odooConfirmFields.odooOrderId ?? null,
//           invoiceDownloadUrl: odooConfirmFields.invoiceDownloadUrl ?? null,
//         });
//         console.log(
//           "[updateAdminOrderStatusService] Set Odoo sync fields end",
//           {
//             orderId: normalizedOrderId,
//             durationMs: Date.now() - transactionStartedAt,
//             elapsedMs: Date.now() - flowStartedAt,
//           },
//         );
//       }

//       console.log("[updateAdminOrderStatusService] Order update start", {
//         orderId: normalizedOrderId,
//         elapsedMs: Date.now() - flowStartedAt,
//       });
//       const order = await tx.order.update({
//         where: { id: normalizedOrderId },
//         data: {
//           status: normalizedStatus,
//           ...(normalizedStatus === "DELIVERED" ? { confirmedAt: now } : {}),
//         },
//       });
//       console.log("[updateAdminOrderStatusService] Order update end", {
//         orderId: normalizedOrderId,
//         durationMs: Date.now() - transactionStartedAt,
//         elapsedMs: Date.now() - flowStartedAt,
//       });

//       if (
//         normalizedStatus === "DELIVERED" &&
//         String(existingOrder.status ?? "").toUpperCase() !== "DELIVERED"
//       ) {
//         console.log(
//           "[updateAdminOrderStatusService] Delivered side-effects start",
//           {
//             orderId: normalizedOrderId,
//             elapsedMs: Date.now() - flowStartedAt,
//           },
//         );
//         await tx.orderStatus.create({
//           data: {
//             orderId: normalizedOrderId,
//             status: "delivered",
//             date: now,
//             reason: null,
//             slot: null,
//           },
//         });

//         await distributeCommissionOnOrderDelivered(tx, {
//           id: normalizedOrderId,
//           userId: existingOrder.userId ?? null,
//           createdBy: existingOrder.createdBy ?? null,
//           totalAmount: Number(existingOrder.totalAmount ?? 0),
//           deliveredAt: now,
//         });
//         console.log(
//           "[updateAdminOrderStatusService] Delivered side-effects end",
//           {
//             orderId: normalizedOrderId,
//             durationMs: Date.now() - transactionStartedAt,
//             elapsedMs: Date.now() - flowStartedAt,
//           },
//         );
//       }

//       return order;
//     });

//     console.log("[updateAdminOrderStatusService] Transaction end", {
//       orderId: normalizedOrderId,
//       status: normalizedStatus,
//       totalDurationMs: Date.now() - flowStartedAt,
//     });

//     return {
//       status: true,
//       statusCode: 200,
//       msg: "Order status updated successfully",
//       data: updatedOrder,
//     };
//   } catch (error: any) {
//     if (String(error?.message ?? "").startsWith("ODOO_CONFIRM_FAILED:")) {
//       return {
//         status: false,
//         statusCode: 502,
//         msg:
//           String(error.message).replace("ODOO_CONFIRM_FAILED:", "") ||
//           "Odoo order confirm failed",
//         data: null,
//       };
//     }

//     return {
//       status: false,
//       statusCode: 500,
//       msg: "Internal server error",
//       data: null,
//     };
//   }
// };

const isDarkStoreRoleName = (name: string | null | undefined): boolean => {
  const c = String(name ?? "")
    .trim()
    .toUpperCase()
    .replace(/[\s_-]+/g, "");
  return c === "DARKSTORE";
};

const isLmdRoleName = (name: string | null | undefined): boolean => {
  const c = String(name ?? "")
    .trim()
    .toUpperCase()
    .replace(/[\s_-]+/g, "");
  return c === "LMD";
};

/** Dark Store / DSO / BSO users tied to a warehouse via `user_details.warehouse_id`. */
const isDarkStoreWarehouseRoleName = (
  name: string | null | undefined,
): boolean => {
  const c = String(name ?? "")
    .trim()
    .toUpperCase()
    .replace(/[\s_-]+/g, "");
  return c === "DARKSTORE" || c === "DSO" || c === "BSO";
};

const isDarkStoreBusinessLocationType = (
  locationType: string | null | undefined,
): boolean => {
  const c = String(locationType ?? "")
    .trim()
    .toUpperCase()
    .replace(/_/g, "");
  return c === "DARKSTORE";
};

/** Lucknow – Hub is exempt from “dark store must be linked to this warehouse” for Odoo sync. */
function isLucknowHubBusinessLocationRow(bl: {
  name?: string | null;
  code?: string | null;
}): boolean {
  const n = String(bl.name ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\s+/g, " ");
  if (n === "lucknow - hub") return true;
  const code = String(bl.code ?? "")
    .trim()
    .toLowerCase()
    .replace(/_/g, "-");
  return code === "lucknow-hub" || code === "lucknow - hub";
}

/**
 * For Odoo sync: non–Lucknow locations need at least one `user_details` row with
 * `warehouse_id` = this business location id.
 */
async function assertDarkStoreUserAssignedToBusinessLocationForOdooSync(
  businessLocationId: number,
): Promise<{ ok: true } | { ok: false; msg: string }> {
  const bl = await prisma.businessLocation.findUnique({
    where: { id: businessLocationId },
    select: { id: true, name: true, code: true },
  });
  if (!bl) {
    return { ok: false, msg: "Business location not found" };
  }
  if (isLucknowHubBusinessLocationRow(bl)) {
    return { ok: true };
  }

  const linkedCount = await prisma.userDetails.count({
    where: {
      warehouseId: businessLocationId,
      deletedAt: null,
      user: { deletedAt: null },
    },
  });

  if (linkedCount === 0) {
    return {
      ok: false,
      msg: "No user has this business location in user_details.warehouse_id. Set warehouse on a user profile, or select Lucknow - Hub.",
    };
  }

  return { ok: true };
}

async function resolveDarkStorePartnerBusinessLocation(
  partnerUserId: number,
): Promise<
  | {
      ok: true;
      extras: {
        deliveryPartnerId: number;
        businessLocationId: number;
      };
    }
  | { ok: false; statusCode: number; msg: string }
> {
  const uid = Number(partnerUserId);
  if (!Number.isFinite(uid) || uid <= 0) {
    return {
      ok: false,
      statusCode: 422,
      msg: "Invalid dark store user",
    };
  }

  const user = await prisma.user.findFirst({
    where: { id: uid, deletedAt: null },
    select: {
      id: true,
      role: { select: { name: true } },
      userDetails: { select: { warehouseId: true } },
    },
  });

  if (!user) {
    return {
      ok: false,
      statusCode: 404,
      msg: "Dark store user not found",
    };
  }

  if (!isDarkStoreRoleName(user.role?.name)) {
    return {
      ok: false,
      statusCode: 400,
      msg: "Dark Store manifest requires a user with the Dark Store role",
    };
  }

  const warehouseRaw = user.userDetails?.warehouseId;
  const blId =
    warehouseRaw != null &&
    Number.isFinite(Number(warehouseRaw)) &&
    Number(warehouseRaw) > 0
      ? Number(warehouseRaw)
      : null;

  if (blId == null) {
    return {
      ok: false,
      statusCode: 400,
      msg: "Assign a business location to this dark store user first",
    };
  }

  const location = await prisma.businessLocation.findFirst({
    where: { id: blId, status: "ACTIVE" },
    select: { id: true, locationType: true },
  });

  if (!location) {
    return {
      ok: false,
      statusCode: 400,
      msg: "Linked business location not found or inactive",
    };
  }

  // if (!isDarkStoreBusinessLocationType(location.locationType)) {
  //   return {
  //     ok: false,
  //     statusCode: 400,
  //     msg: "Linked profile location must be a Dark Store business location",
  //   };
  // }

  return {
    ok: true,
    extras: {
      deliveryPartnerId: uid,
      businessLocationId: location.id,
    },
  };
}

/** MANIFESTED + DARK_STORE: LMD (delivery partner) or Dark Store user — BL from order when LMD. */
async function resolveDarkStoreManifestPartner(
  partnerUserId: number,
  orderId: number,
): Promise<
  | {
      ok: true;
      extras: {
        deliveryPartnerId: number;
        businessLocationId?: number;
      };
    }
  | { ok: false; statusCode: number; msg: string }
> {
  const uid = Number(partnerUserId);
  if (!Number.isFinite(uid) || uid <= 0) {
    return {
      ok: false,
      statusCode: 422,
      msg: "Invalid delivery partner",
    };
  }

  const user = await prisma.user.findFirst({
    where: { id: uid, deletedAt: null },
    select: {
      id: true,
      role: { select: { name: true } },
    },
  });

  if (!user) {
    return {
      ok: false,
      statusCode: 404,
      msg: "User not found",
    };
  }

  if (isLmdRoleName(user.role?.name)) {
    let businessLocationId: number | undefined;
    if (orderId > 0) {
      const ord = await prisma.order.findUnique({
        where: { id: orderId },
        select: { businessLocationId: true },
      });
      const bl =
        ord?.businessLocationId != null ? Number(ord.businessLocationId) : null;
      if (bl != null && bl > 0) {
        businessLocationId = bl;
      }
    }
    return {
      ok: true,
      extras: {
        deliveryPartnerId: uid,
        ...(businessLocationId != null ? { businessLocationId } : {}),
      },
    };
  }

  if (isDarkStoreRoleName(user.role?.name)) {
    return resolveDarkStorePartnerBusinessLocation(uid);
  }

  return {
    ok: false,
    statusCode: 400,
    msg: "Select an LMD or Dark Store user for Dark Store manifest",
  };
}

/** Resolves deliveryPartnerId + businessLocationId for MANIFESTED + DARK_STORE from request body. */
export const resolveManifestExtrasForUpdateOrderStatus = async (
  body: Record<string, unknown>,
): Promise<
  | {
      ok: true;
      extras:
        | { deliveryPartnerId?: number; businessLocationId?: number }
        | undefined;
    }
  | { ok: false; statusCode: number; msg: string }
> => {
  const deliveryPartnerRaw =
    body?.delivery_partner_id ??
    body?.deliveryPartnerId ??
    body?.lmd_user_id ??
    body?.lmdUserId ??
    body?.dark_store_user_id ??
    body?.darkStoreUserId;
  const deliveryPartnerNum = Number(deliveryPartnerRaw);

  const shippingNorm = String(
    body?.shipping_service ?? body?.shippingService ?? "",
  )
    .trim()
    .toUpperCase()
    .replace(/-/g, "_");

  const hasPartner =
    Number.isFinite(deliveryPartnerNum) && deliveryPartnerNum > 0;

  if (shippingNorm === "DARK_STORE") {
    if (!hasPartner) {
      return {
        ok: false,
        statusCode: 422,
        msg: "Select an LMD or Dark Store user for Dark Store manifest",
      };
    }
    const manifestOrderId = Number(body?.order_id ?? body?.orderId ?? 0);
    return resolveDarkStoreManifestPartner(
      deliveryPartnerNum,
      Number.isFinite(manifestOrderId) ? manifestOrderId : 0,
    );
  }

  if (hasPartner) {
    return {
      ok: true,
      extras: { deliveryPartnerId: deliveryPartnerNum },
    };
  }

  return { ok: true, extras: undefined };
};

export const updateAdminOrderStatusService = async (
  orderId: number,
  status: string,
  extras?: {
    deliveryPartnerId?: number | null;
    businessLocationId?: number | null;
    paymentStatus?: string | null;
    manualPaymentTxnId?: string | null;
    manualPaymentScreenshotUrl?: string | null;
  },
) => {
  try {
    const flowStartedAt = Date.now();
    const normalizedOrderId = Number(orderId);
    const normalizedStatus = String(status ?? "")
      .trim()
      .toUpperCase();

    const resolvedDeliveryPartnerId = (() => {
      const raw = extras?.deliveryPartnerId;
      if (raw === null || raw === undefined) return null;
      const n = Number(raw);
      return Number.isFinite(n) && n > 0 ? n : null;
    })();

    const resolvedBusinessLocationId = (() => {
      const raw = extras?.businessLocationId;
      if (raw === null || raw === undefined) return null;
      const n = Number(raw);
      return Number.isFinite(n) && n > 0 ? n : null;
    })();

    const resolvedPaymentStatus = (() => {
      const raw = extras?.paymentStatus;
      if (raw === null || raw === undefined) return null;
      const normalized = String(raw).trim().toUpperCase();
      if (!normalized) return null;
      const allowed = new Set(["PAID", "PENDING", "UNPAID", "FAILED", "SUCCESS"]);
      return allowed.has(normalized) ? normalized : null;
    })();

    const resolvedManualPaymentTxnId = (() => {
      const raw = extras?.manualPaymentTxnId;
      if (raw === null || raw === undefined) return null;
      const s = String(raw).trim();
      return s ? s.slice(0, 512) : null;
    })();

    const resolvedManualPaymentScreenshotUrl = (() => {
      const raw = extras?.manualPaymentScreenshotUrl;
      if (raw === null || raw === undefined) return null;
      const s = String(raw).trim();
      return s ? s.slice(0, 4096) : null;
    })();

    if (!normalizedOrderId || !Number.isFinite(normalizedOrderId)) {
      return {
        status: false,
        statusCode: 400,
        msg: "Invalid order ID",
        data: null,
      };
    }

    if (!normalizedStatus) {
      return {
        status: false,
        statusCode: 400,
        msg: "status is required",
        data: null,
      };
    }

    const existingOrder = await prisma.order.findUnique({
      where: { id: normalizedOrderId },
      select: {
        id: true,
        code: true,
        userId: true,
        createdBy: true,
        totalAmount: true,
        deliveryFee: true,
        status: true,
        odooOrderId: true,
        odooDeliveryPickingId: true,
        odooLocationId: true,
        paymentMode: true,
        paymentStatus: true,
        businessLocationId: true,
        businessLocation: {
          select: {
            id: true,
            name: true,
            odooLocationId: true,
          },
        },
        items: {
          select: {
            id: true,
            productId: true,
            variantId: true,
            quantity: true,
          },
        },
        ekartShipments: {
          orderBy: { id: "desc" },
          take: 1,
          select: {
            trackingId: true,
          },
        },
      },
    });

    if (!existingOrder) {
      return {
        status: false,
        statusCode: 404,
        msg: "Order not found",
        data: null,
      };
    }

    const existingPaymentUpper = String(
      existingOrder.paymentStatus ?? "",
    )
      .trim()
      .toUpperCase();
    const isAlreadySuccessfulPayment =
      existingPaymentUpper === "PAID" || existingPaymentUpper === "SUCCESS";

    if (
      resolvedPaymentStatus === "PAID" &&
      normalizedStatus === "DELIVERED" &&
      !isAlreadySuccessfulPayment
    ) {
      if (!resolvedManualPaymentTxnId || !resolvedManualPaymentScreenshotUrl) {
        return {
          status: false,
          statusCode: 422,
          msg: "Transaction id and payment screenshot are required to mark this order as paid",
          data: null,
        };
      }
    }

    const isOdooAlreadyConfirmedError = (message: string): boolean => {
      const normalizedMessage = String(message ?? "")
        .trim()
        .toLowerCase();

      return (
        normalizedMessage.includes("already confirmed") ||
        normalizedMessage.includes("state: sale")
      );
    };

    let odooConfirmFields: {
      odooOrderId?: number | null;
      invoiceDownloadUrl?: string | null;
    } | null = null;

    if (
      normalizedStatus === "MANIFESTED" &&
      String(existingOrder.status ?? "").toUpperCase() !== "MANIFESTED"
    ) {
      const warehouseOdooId =
        Number(
          existingOrder.odooLocationId ??
            existingOrder.businessLocation?.odooLocationId ??
            0,
        ) || null;

      console.log(
        "[update-status → Odoo confirm] CRM order lines (what is stored in DB before confirm). Odoo validates stock for lines already on the Odoo sale order — if UI shows another product, check order was saved + Odoo sync.",
        JSON.stringify(
          {
            crmOrderId: existingOrder.id,
            orderCode: existingOrder.code,
            odooOrderId: existingOrder.odooOrderId,
            businessLocationId: existingOrder.businessLocationId,
            businessLocationName: existingOrder.businessLocation?.name ?? null,
            warehouseOdooIdUsedInConfirm: warehouseOdooId,
            crmLineItems: (existingOrder.items ?? []).map((row) => ({
              lineId: row.id,
              productId: row.productId,
              variantId: row.variantId,
              quantity: row.quantity,
            })),
          },
          null,
          2,
        ),
      );

      console.log("[updateAdminOrderStatusService] Odoo confirm start", {
        orderId: normalizedOrderId,
        status: normalizedStatus,
        existingOrder: {
          ...existingOrder,
          items: existingOrder.items,
        },
        elapsedMs: Date.now() - flowStartedAt,
      });

      const odooConfirmStartedAt = Date.now();
      const odooConfirmPayload = buildOdooConfirmPayloadForOrder({
        orderId: existingOrder.id,
        odooOrderId: (existingOrder as any).odooOrderId ?? null,
        totalAmount: Number(existingOrder.totalAmount ?? 0),
        paymentMode: existingOrder.paymentMode ?? null,
        paymentStatus: existingOrder.paymentStatus ?? null,
        warehouseId: warehouseOdooId,
        trackingNo:
          String(existingOrder.ekartShipments?.[0]?.trackingId ?? "").trim() ||
          null,
        deliveryFee: Number(existingOrder.deliveryFee ?? 0),
        shippingProvider: existingOrder.ekartShipments?.[0]?.trackingId
          ? "EKART"
          : "DARK_STORE",
      });

      const odooConfirmResult =
        await confirmSalesOrderInOdoo(odooConfirmPayload);

      console.log("[updateAdminOrderStatusService] Odoo confirm end", {
        orderId: normalizedOrderId,
        odooConfirmPayload: odooConfirmPayload,
        success: odooConfirmResult.success,
        message: odooConfirmResult.message,
        durationMs: Date.now() - odooConfirmStartedAt,
        elapsedMs: Date.now() - flowStartedAt,
        // odooConfirmPayload: odooConfirmPayload?.orders,
      });

      if (
        !odooConfirmResult.success &&
        !isOdooAlreadyConfirmedError(odooConfirmResult.message)
      ) {
        throw new Error(
          `ODOO_CONFIRM_FAILED:${odooConfirmResult.message || "Unknown error"}`,
        );
      }

      if (
        odooConfirmResult.odooOrderId != null ||
        odooConfirmResult.invoice_download_url != null ||
        odooConfirmResult.invoiceDownloadUrl != null
      ) {
        odooConfirmFields = {
          odooOrderId: odooConfirmResult.odooOrderId ?? null,
          invoiceDownloadUrl:
            odooConfirmResult.invoice_download_url ??
            odooConfirmResult.invoiceDownloadUrl ??
            null,
        };
      }
    }

    console.log("[updateAdminOrderStatusService] Transaction start", {
      orderId: normalizedOrderId,
      status: normalizedStatus,
      elapsedMs: Date.now() - flowStartedAt,
    });

    const flowTransitionToTransit =
      (normalizedStatus === "DELIVERED" || normalizedStatus === "IN_TRANSIT") &&
      String(existingOrder.status ?? "").toUpperCase() !== normalizedStatus;

    let transitSyncAt: Date | null = null;

    if (flowTransitionToTransit) {
      const pickingResolve =
        await resolveAndPersistOdooDeliveryPickingIdForOrder({
          id: existingOrder.id,
          odooOrderId: existingOrder.odooOrderId ?? null,
          odooDeliveryPickingId: existingOrder.odooDeliveryPickingId ?? null,
        });
      if (!pickingResolve.ok) {
        return {
          status: false,
          statusCode: 422,
          msg: pickingResolve.message,
          data: (pickingResolve as any).data ?? null,
        };
      }

      const odooDeliveryOrderId = pickingResolve.pickingId;

      transitSyncAt = new Date();
      let formattedStatusForAPI = "";
      if (normalizedStatus === "DELIVERED") {
        formattedStatusForAPI = "delivered";
      } else if (normalizedStatus === "IN_TRANSIT") {
        formattedStatusForAPI = "in_transit";
      }

      const transitResult = await syncTransitDetailsToAPI({
        delivery_order_id: odooDeliveryOrderId,
        transit_details: [
          {
            datetime: transitSyncAt.toISOString().split("T")[0],
            location: "India",
            note: `Order status updated to ${normalizedStatus}`,
            status: formattedStatusForAPI,
          },
        ],
      });

      if (!transitResult.success) {
        return {
          status: false,
          statusCode: 502,
          msg:
            transitResult.message ||
            "Failed to sync transit details to external API",
          data: null,
        };
      }
    }

    const updatedOrder = await prisma.$transaction(async (tx) => {
      const now = transitSyncAt ?? new Date();
      const transactionStartedAt = Date.now();

      if (odooConfirmFields) {
        console.log(
          "[updateAdminOrderStatusService] Set Odoo sync fields start",
          {
            orderId: normalizedOrderId,
            elapsedMs: Date.now() - flowStartedAt,
          },
        );
        await setOrderOdooSyncFieldsCompat(tx, normalizedOrderId, {
          odooOrderId: odooConfirmFields.odooOrderId ?? null,
          invoiceDownloadUrl: odooConfirmFields.invoiceDownloadUrl ?? null,
        });
        console.log(
          "[updateAdminOrderStatusService] Set Odoo sync fields end",
          {
            orderId: normalizedOrderId,
            durationMs: Date.now() - transactionStartedAt,
            elapsedMs: Date.now() - flowStartedAt,
          },
        );
      }

      console.log("[updateAdminOrderStatusService] Order update start", {
        orderId: normalizedOrderId,
        elapsedMs: Date.now() - flowStartedAt,
      });

      const existingBusinessLocationIdNum = Number(
        existingOrder.businessLocationId ?? 0,
      );
      const hasExistingBusinessLocation =
        Number.isFinite(existingBusinessLocationIdNum) &&
        existingBusinessLocationIdNum > 0;

      const order = await tx.order.update({
        where: { id: normalizedOrderId },
        data: {
          status: normalizedStatus,
          ...(resolvedPaymentStatus ? { paymentStatus: resolvedPaymentStatus } : {}),
          ...(resolvedPaymentStatus === "PAID" &&
          (resolvedManualPaymentTxnId != null ||
            resolvedManualPaymentScreenshotUrl != null)
            ? {
                ...(resolvedManualPaymentTxnId != null
                  ? { manualPaymentTxnId: resolvedManualPaymentTxnId }
                  : {}),
                ...(resolvedManualPaymentScreenshotUrl != null
                  ? {
                      manualPaymentScreenshotUrl:
                        resolvedManualPaymentScreenshotUrl,
                    }
                  : {}),
              }
            : {}),
          ...(normalizedStatus === "DELIVERED" ? { confirmedAt: now } : {}),
          ...(normalizedStatus === "MANIFESTED" &&
          resolvedDeliveryPartnerId != null
            ? { deliveryPartnerId: resolvedDeliveryPartnerId }
            : {}),
          ...(normalizedStatus === "MANIFESTED" &&
          resolvedBusinessLocationId != null &&
          !hasExistingBusinessLocation
            ? { businessLocationId: resolvedBusinessLocationId }
            : {}),
        },
      });

      console.log("[updateAdminOrderStatusService] Order update end", {
        orderId: normalizedOrderId,
        durationMs: Date.now() - transactionStartedAt,
        elapsedMs: Date.now() - flowStartedAt,
      });

      if (flowTransitionToTransit) {
        console.log(
          `[updateAdminOrderStatusService] ${normalizedStatus} side-effects start`,
          {
            orderId: normalizedOrderId,
            elapsedMs: Date.now() - flowStartedAt,
          },
        );

        if (normalizedStatus === "DELIVERED") {
          await tx.orderStatus.create({
            data: {
              orderId: normalizedOrderId,
              status: "delivered",
              date: now,
              reason: null,
              slot: null,
            },
          });

          await distributeCommissionOnOrderDelivered(tx, {
            id: normalizedOrderId,
            userId: existingOrder.userId ?? null,
            createdBy: existingOrder.createdBy ?? null,
            totalAmount: Number(existingOrder.totalAmount ?? 0),
            deliveredAt: now,
          });
        }

        console.log(
          `[updateAdminOrderStatusService] ${normalizedStatus} side-effects end`,
          {
            orderId: normalizedOrderId,
            durationMs: Date.now() - transactionStartedAt,
            elapsedMs: Date.now() - flowStartedAt,
          },
        );
      }

      return order;
    });

    console.log("[updateAdminOrderStatusService] Transaction end", {
      orderId: normalizedOrderId,
      status: normalizedStatus,
      totalDurationMs: Date.now() - flowStartedAt,
    });

    return {
      status: true,
      statusCode: 200,
      msg: "Order status updated successfully",
      data: updatedOrder,
    };
  } catch (error: any) {
    if (String(error?.message ?? "").startsWith("ODOO_CONFIRM_FAILED:")) {
      return {
        status: false,
        statusCode: 502,
        msg:
          String(error.message).replace("ODOO_CONFIRM_FAILED:", "") ||
          "Odoo order confirm failed",
        data: null,
      };
    }

    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === "P2022") {
        console.error(
          "[updateAdminOrderStatusService] DB schema mismatch (missing column?)",
          { code: error.code, meta: error.meta, message: error.message },
        );
        return {
          status: false,
          statusCode: 500,
          msg:
            "Database schema is out of date: apply latest migrations on the server (Order.manual_payment_txn_id / manual_payment_screenshot_url), then restart the API.",
          data: null,
        };
      }
    }

    const errText = String(error?.message ?? error ?? "");
    if (
      errText.includes("manual_payment_txn_id") ||
      errText.includes("manual_payment_screenshot_url")
    ) {
      console.error("[updateAdminOrderStatusService] Order manual payment columns", {
        message: errText,
      });
      return {
        status: false,
        statusCode: 500,
        msg:
          "Database is missing manual payment proof columns. Run the latest Prisma migration on this environment, then try again.",
        data: null,
      };
    }

    console.error("[updateAdminOrderStatusService] Unhandled error", error);

    return {
      status: false,
      statusCode: 500,
      msg: "Internal server error",
      data: null,
    };
  }
};

/**
 * At least one active user must have Dark Store / DSO / BSO role and
 * `user_details.warehouse_id` equal to this business location (warehouse).
 */
async function assertBusinessLocationHasDarkStoreUser(
  businessLocationId: number,
): Promise<{ ok: true } | { ok: false; msg: string }> {
  const usersAtWarehouse = await prisma.user.findMany({
    where: {
      deletedAt: null,
      userDetails: {
        warehouseId: businessLocationId,
        deletedAt: null,
      },
    },
    select: {
      id: true,
      role: { select: { name: true } },
    },
  });

  const hasDarkStore = usersAtWarehouse.some((u) =>
    isDarkStoreWarehouseRoleName(u.role?.name),
  );

  if (!hasDarkStore) {
    return {
      ok: false,
      msg: "This business location has no Dark Store (or DSO/BSO) user linked: set user_details.warehouse_id to this location for that user.",
    };
  }

  return { ok: true };
}

/** Sum `VariantInventory.quantity` per variant at this warehouse; require ≥ order line qty. */
async function assertOrderItemsStockAtBusinessLocation(
  orderId: number,
  businessLocationId: number,
): Promise<
  | { ok: true }
  | {
      ok: false;
      msg: string;
      data: {
        variantId: number;
        requiredQty: number;
        availableQty: number;
        businessLocationId: number;
      };
    }
> {
  const orderWithItems = await prisma.order.findUnique({
    where: { id: orderId },
    select: {
      items: { select: { variantId: true, quantity: true } },
    },
  });

  const requiredQtyByVariant = new Map<number, number>();
  for (const line of orderWithItems?.items ?? []) {
    const vid = Number(line.variantId);
    if (!Number.isFinite(vid) || vid <= 0) continue;
    const q = Math.max(0, Math.floor(Number(line.quantity) || 0));
    requiredQtyByVariant.set(vid, (requiredQtyByVariant.get(vid) ?? 0) + q);
  }

  const variantIdsForStock = Array.from(requiredQtyByVariant.keys());
  if (variantIdsForStock.length === 0) {
    return { ok: true };
  }

  const variantInventories = await prisma.variantInventory.findMany({
    where: {
      variantId: { in: variantIdsForStock },
      businessLocationId,
    },
    select: { variantId: true, quantity: true },
  });

  console.log(
    variantIdsForStock,
    variantInventories,
    businessLocationId,
    "variantIdsForStockvariantIdsForStockvariantIdsForStockvariantIdsForStock",
  );

  const availableQtyByVariant = new Map<number, number>();
  for (const inv of variantInventories) {
    const vid = inv.variantId;
    const q = Math.max(0, Math.floor(Number(inv.quantity) || 0));
    availableQtyByVariant.set(vid, (availableQtyByVariant.get(vid) ?? 0) + q);
  }

  console.log(
    availableQtyByVariant,
    variantInventories,
    ">>>>>>>>>>>>>>>>>>>>>>>>New ",
  );

  for (const [variantId, required] of requiredQtyByVariant) {
    const available = availableQtyByVariant.get(variantId) ?? 0;
    console.log(
      available,
      available,
      required,
      variantId,
      ">>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>Old",
    );
    if (available < required) {
      return {
        ok: false,
        msg: "Insufficient stock for the selected business location",
        data: {
          variantId,
          requiredQty: required,
          availableQty: available,
          businessLocationId,
        },
      };
    }
  }

  return { ok: true };
}

export const updateOrderBusinessLocationService = async (
  orderId: number,
  businessLocationId: number,
) => {
  try {
    const normalizedOrderId = Number(orderId);
    const normalizedBusinessLocationId = Number(businessLocationId);

    if (!normalizedOrderId || !Number.isFinite(normalizedOrderId)) {
      return {
        status: false,
        statusCode: 400,
        msg: "Invalid order ID",
        data: null,
      };
    }

    if (
      !normalizedBusinessLocationId ||
      !Number.isFinite(normalizedBusinessLocationId)
    ) {
      return {
        status: false,
        statusCode: 400,
        msg: "Invalid business location ID",
        data: null,
      };
    }

    const [existingOrder, existingBusinessLocation] = await Promise.all([
      prisma.order.findUnique({
        where: { id: normalizedOrderId },
        select: { id: true },
      }),
      prisma.businessLocation.findUnique({
        where: { id: normalizedBusinessLocationId },
        select: { id: true, name: true, state: true },
      }),
    ]);

    if (!existingOrder) {
      return {
        status: false,
        statusCode: 404,
        msg: "Order not found",
        data: null,
      };
    }

    if (!existingBusinessLocation) {
      return {
        status: false,
        statusCode: 404,
        msg: "Business location not found",
        data: null,
      };
    }

    const darkStoreCheck = await assertBusinessLocationHasDarkStoreUser(
      normalizedBusinessLocationId,
    );
    if (!darkStoreCheck.ok) {
      return {
        status: false,
        statusCode: 400,
        msg: darkStoreCheck.msg,
        data: null,
      };
    }

    const stockCheck = await assertOrderItemsStockAtBusinessLocation(
      normalizedOrderId,
      normalizedBusinessLocationId,
    );
    if (!stockCheck.ok) {
      return {
        status: false,
        statusCode: 400,
        msg: stockCheck.msg,
        data: stockCheck.data,
      };
    }

    const updatedOrder = await prisma.order.update({
      where: { id: normalizedOrderId },
      data: { businessLocationId: normalizedBusinessLocationId },
      select: {
        id: true,
        code: true,
        businessLocationId: true,
      },
    });

    return {
      status: true,
      statusCode: 200,
      msg: "Order business location updated successfully",
      data: {
        ...updatedOrder,
        businessLocation: existingBusinessLocation,
      },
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

const normalizePhone = (value: string | number | null | undefined) => {
  const digits = String(value ?? "").replace(/\D/g, "");
  return digits.length > 10 ? digits.slice(-10) : digits;
};

const toDropLocation = (shippingAddress: any): EkartLocationInput | null => {
  let addr = shippingAddress;
  if (typeof addr === "string") {
    try {
      addr = JSON.parse(addr);
    } catch {
      return null;
    }
  }
  if (!addr || typeof addr !== "object") return null;

  const name = String(addr.fullName ?? addr.full_name ?? "").trim();
  const phone = normalizePhone(addr.mobile ?? "9956879656");
  const address = String(addr.address ?? "").trim();
  const city = String(addr.city ?? "").trim();
  const state = String(addr.stateName ?? addr.state_name ?? "").trim();
  const pinRaw = addr.pinCode ?? addr.pin_code ?? "";
  const pin = String(pinRaw ?? "").trim();

  if (!name || !phone || !address || !city || !state || !pin) return null;

  return {
    name,
    phone,
    address,
    city,
    state,
    pin,
    country: "India",
  };
};

const getPickupReturnLocation = (shippingService?: string | null) => {
  const shippingNorm = String(shippingService ?? "EKART")
    .trim()
    .toUpperCase()
    .replace(/-/g, "_");

  if (shippingNorm === "PUNE_EKART") {
    return {
      location_type: "Office",
      address:
        "Gramik krushi seva kendra Wagholi-Rahu, Astapur Phata, At. Pimpari Sandas",
      city: "Pune",
      state: "Maharashtra",
      country: "India",
      name: "Pune WH",
      phone: 9226067594,
      pin: 412207,
    };
  }

  return {
    location_type: "Office",
    address: "E-111 Phase-1 Transport Nagar",
    city: "Lucknow",
    state: "Uttar Pradesh",
    country: "India",
    name: "Agriprojunction Ventures Pvt Ltd (Lucknow)",
    phone: 9807219957,
    pin: 226012,
  };
};

// Use it like this:
const mapLocationForEkart = (
  location: EkartLocationInput,
  shippingService?: string | null,
) => {
  // If you always want to return hardcoded pickup/return location
  return getPickupReturnLocation(shippingService);
};
const mapBusinessLocationForEkart = (location: {
  name: string;
  code: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
  contactPersonName: string | null;
  contactPersonNumber: string | null;
  contactPersonMobile: string | null;
}): EkartLocationInput => ({
  name:
    String(location.code || location.name || "Business Location").trim() ||
    "Business Location",
  phone:
    String(
      location.contactPersonMobile ||
        location.contactPersonNumber ||
        "9999999999",
    ).trim() || "9999999999",
  address: String(location.address || "NA").trim() || "NA",
  city: String(location.city || "NA").trim() || "NA",
  state: String(location.state || "NA").trim() || "NA",
  pin: String(location.pincode || "000000").trim() || "000000",
  country: "India",
});

export const adminEkartLoginService = async () => {
  const result = await loginEkart();
  if (!result.success || !result.token) {
    return {
      status: false,
      statusCode: 400,
      msg: result.message || "Ekart login failed",
      data: null,
    };
  }
  return {
    status: true,
    statusCode: 200,
    msg: "Ekart login successful",
    data: { token: result.token },
  };
};

export const adminCreateEkartShipmentService = async ({
  orderId,
  pickupLocation,
  returnLocation,
  packageInfo,
  shippingService,
  deliveryPartnerId,
}: {
  orderId: number;
  pickupLocation?: EkartLocationInput;
  returnLocation?: EkartLocationInput;
  packageInfo?: {
    weight?: number;
    length?: number;
    width?: number;
    height?: number;
  };
  shippingService?: string | null;
  /** Selected LMD user id — stored on Order.delivery_partner */
  deliveryPartnerId?: number | null;
}) => {
  const manifestExtras =
    deliveryPartnerId != null &&
    Number.isFinite(Number(deliveryPartnerId)) &&
    Number(deliveryPartnerId) > 0
      ? { deliveryPartnerId: Number(deliveryPartnerId) }
      : undefined;
  try {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        code: true,
        odooOrderId: true,
        addressId: true,
        businessLocationId: true,
        shippingAddress: true,
        paymentMode: true,
        totalAmount: true,
        items: {
          select: {
            productId: true,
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

    const existingShipment = await (prisma as any).ekartShipment.findFirst({
      where: { orderId: order.id },
      select: {
        id: true,
        trackingId: true,
        status: true,
        shipmentResponse: true,
      },
      orderBy: { id: "desc" },
    });

    if (existingShipment) {
      const manifestResult = await updateAdminOrderStatusService(
        order.id,
        "MANIFESTED",
        manifestExtras,
      );

      if (!manifestResult.status) {
        return {
          status: false,
          statusCode: manifestResult.statusCode,
          msg: manifestResult.msg,
          data: manifestResult.data ?? null,
        };
      }

      return {
        status: true,
        statusCode: 200,
        msg: "Shipment already exists, skipped Ekart API call",
        data: {
          order_id: order.id,
          tracking_id: existingShipment.trackingId ?? null,
          response: existingShipment.shipmentResponse ?? null,
        },
      };
    }

    const dropLocation = toDropLocation(order.shippingAddress as any);
    console.log(
      ".............................",
      order,
      ">>>>>>>>>>>>>>>>>>>>>>>>>>",
    );
    if (!dropLocation) {
      return {
        status: false,
        statusCode: 400,
        msg: "Order shipping address is incomplete",
        data: null,
      };
    }

    const shippingAddressRow = await prisma.address.findUnique({
      where: { id: order.addressId },
      select: { fullName: true },
    });
    const consigneeName = String(
      shippingAddressRow?.fullName ?? dropLocation.name ?? "",
    ).trim();

    const productIds = [
      ...new Set(order.items.map((item) => item.productId).filter(Boolean)),
    ] as number[];
    const products = productIds.length
      ? await prisma.product.findMany({
          where: { id: { in: productIds } },
          select: { id: true, name: true, gstTax: true },
        })
      : [];
    const productMap = new Map(products.map((p) => [p.id, p]));

    const qty = order.items.reduce(
      (sum, item) => sum + Number(item.quantity || 0),
      0,
    );
    const productDesc = order.items
      .map(
        (item) =>
          `${productMap.get(item.productId)?.name || "Product"} (Qty-${item.quantity})`,
      )
      .join(", ");
    const paymentModeNorm = String(order.paymentMode || "").toLowerCase();
    const isCod =
      paymentModeNorm === "cash_on_delivery" || paymentModeNorm === "cod";
    const totalAmount = Number(order.totalAmount ?? 0);
    const totalTaxableAmount = Number(
      order.items
        .reduce((sum, item) => {
          const lineAmount = Number(
            item.total ?? Number(item.price ?? 0) * Number(item.quantity ?? 0),
          );
          const gstTax = Number(productMap.get(item.productId)?.gstTax ?? 0);
          if (!Number.isFinite(lineAmount) || lineAmount <= 0) return sum;
          if (!Number.isFinite(gstTax) || gstTax <= 0) return sum + lineAmount;
          return sum + (lineAmount / (gstTax + 100)) * 100;
        }, 0)
        .toFixed(2),
    );
    const taxValue = Number(
      Math.max(0, totalAmount - totalTaxableAmount).toFixed(2),
    );

    let resolvedPickupLocation = pickupLocation;
    let resolvedReturnLocation = returnLocation;

    if (order.businessLocationId) {
      const businessLocation = await prisma.businessLocation.findUnique({
        where: { id: order.businessLocationId },
        select: {
          id: true,
          name: true,
          code: true,
          address: true,
          city: true,
          state: true,
          pincode: true,
          contactPersonName: true,
          contactPersonNumber: true,
          contactPersonMobile: true,
        },
      });

      if (businessLocation) {
        const businessEkartLocation =
          mapBusinessLocationForEkart(businessLocation);
        resolvedPickupLocation = businessEkartLocation;
        resolvedReturnLocation = businessEkartLocation;
      }
    }

    const finalPickupLocation: EkartLocationInput = resolvedPickupLocation ?? {
      name: dropLocation.name,
      phone: String(dropLocation.phone),
      address: dropLocation.address,
      city: dropLocation.city,
      state: dropLocation.state,
      pin: dropLocation.pin,
      country: dropLocation.country ?? "India",
    };
    const finalReturnLocation: EkartLocationInput =
      resolvedReturnLocation || finalPickupLocation;
    console.log(
      dropLocation,
      "????????????????????????????????////////////////////////////",
    );
    const payload = {
      // === SELLER INFO (MISSING - ADDED) ===
      seller_name: "Agriprojunction Ventures Pvt Ltd (Lucknow)",
      seller_address:
        "E-111 Phase-1 Transport Nagar, Lucknow, Uttar Pradesh, India - 226012",
      seller_gst_amount: 0,
      integrated_gst_amount: 0,

      // === ORDER & INVOICE ===
      order_number: order.code || `ORD-${order.id}`,
      invoice_number: order.code || `INV-${order.id}`,
      invoice_date: new Date().toISOString().slice(0, 10),

      // === DOCUMENT INFO (MISSING - ADDED) ===
      document_number: order.code || `DOC-${order.id}`,
      document_date: new Date().toISOString().slice(0, 10),

      // === CONSIGNEE & PRODUCT ===
      consignee_name: consigneeName || dropLocation.name,
      consignee_gst_amount: 0,
      products_desc: productDesc,

      // === PAYMENT & CATEGORY ===
      payment_mode: isCod ? "COD" : "Prepaid",
      category_of_goods: "Others",

      // === AMOUNTS ===
      total_amount: totalAmount,
      tax_value: taxValue,
      taxable_amount: totalTaxableAmount,
      commodity_value: totalTaxableAmount.toFixed(2),
      cod_amount: isCod ? totalAmount : 0,

      // === DIMENSIONS & QUANTITY ===
      quantity: qty || 1,
      weight: Number(packageInfo?.weight ?? 0.5),
      length: Number(packageInfo?.length ?? 10),
      width: Number(packageInfo?.width ?? 10),
      height: Number(packageInfo?.height ?? 10),

      // === DISPATCH & SHIPMENT FLAGS (MISSING - ADDED) ===
      preferred_dispatch_date: new Date(Date.now() + 86400000)
        .toISOString()
        .slice(0, 10), // Tomorrow
      delayed_dispatch: false,
      obd_shipment: false,
      mps: false,

      // === LOCATIONS ===
      drop_location: {
        location_type: "Home",
        address: dropLocation.address,
        city: dropLocation.city,
        state: dropLocation.state,
        country: dropLocation.country ?? "India",
        name: consigneeName || dropLocation.name,
        phone: Number(normalizePhone(dropLocation.phone)),
        pin: Number(String(dropLocation.pin).replace(/\D/g, "")),
      },
      pickup_location: mapLocationForEkart(
        finalPickupLocation,
        shippingService,
      ),
      return_location: mapLocationForEkart(
        finalReturnLocation,
        shippingService,
      ),

      // === QC DETAILS (MISSING - ADDED) ===
      qc_details: {
        qc_shipment: false,
        product_name: productDesc.split(" (Qty")[0], // Clean product name
        product_desc: productDesc,
        product_category: "Others",
        product_images: [],
      },

      // === ITEMS ARRAY (MISSING - ADDED) ===
      items: [
        {
          product_name: productDesc.split(" (Qty")[0],
          taxable_value: totalTaxableAmount,
          description: productDesc,
          quantity: qty || 1,
          length: Number(packageInfo?.length ?? 10),
          height: Number(packageInfo?.height ?? 10),
          breadth: Number(packageInfo?.width ?? 10),
          weight: Number(packageInfo?.weight ?? 0.5),
          cgst_tax_value: 0,
          sgst_tax_value: 0,
          igst_tax_value: 0,
        },
      ],
    };

    const ekartResponse = await createEkartPackage(payload as any);

    const responseObj = (ekartResponse?.data ?? {}) as any;
    const trackingId = String(
      responseObj?.tracking_id ??
        responseObj?.trackingId ??
        responseObj?.data?.tracking_id ??
        "",
    ).trim();

    if (!ekartResponse.success || !trackingId) {
      return {
        status: false,
        statusCode: 400,
        msg: ekartResponse.message || "Shipment not created",
        data: ekartResponse.data,
      };
    }

    const existing = await (prisma as any).ekartShipment.findUnique({
      where: { trackingId },
      select: { id: true },
    });

    if (existing) {
      await (prisma as any).ekartShipment.update({
        where: { id: existing.id },
        data: {
          orderId: order.id,
          status: "MANIFESTED",
          shipmentRequest: payload as any,
          shipmentResponse: responseObj,
        },
      });
    } else {
      await (prisma as any).ekartShipment.create({
        data: {
          orderId: order.id,
          trackingId,
          status: "MANIFESTED",
          shipmentRequest: payload as any,
          shipmentResponse: responseObj,
        },
      });
    }
    // console.log(">>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>", packageInfo);
    // void packageInfo;
    // void resolvedPickupLocation;
    // void resolvedReturnLocation;

    // `select` avoids Prisma RETURNING all Order columns (DB may lag schema e.g. source/confirmed_by).
    // await prisma.order.update({
    //   where: { id: order.id },
    //   data: { status: "MANIFESTED" },
    //   select: { id: true },
    // });

    const manifestResult = await updateAdminOrderStatusService(
      order.id,
      "MANIFESTED",
      manifestExtras,
    );

    if (!manifestResult.status) {
      return {
        status: false,
        statusCode: manifestResult.statusCode,
        msg: manifestResult.msg,
        data: manifestResult.data ?? null,
      };
    }

    return {
      status: true,
      statusCode: 200,
      msg: "Shipment created successfully",
      data: {
        order_id: order.id,
        tracking_id: null,
        response: { ekartCreateDisabled: true },
      },
    };
  } catch (error: any) {
    console.log(error, "????????????????????????>>>>>>>>>>>>>>");
    return {
      status: false,
      statusCode: 500,
      msg: error?.message || "Internal server error",
      data: null,
    };
  }
};

export const adminCancelEkartShipmentService = async ({
  trackingId,
}: {
  trackingId: string;
}) => {
  const shipment = await (prisma as any).ekartShipment.findUnique({
    where: { trackingId },
    select: { id: true, orderId: true },
  });

  if (!shipment) {
    return {
      status: false,
      statusCode: 404,
      msg: "Shipment not found",
      data: null,
    };
  }

  const cancelResponse = await cancelEkartPackage(trackingId);
  if (!cancelResponse.success) {
    return {
      status: false,
      statusCode: 400,
      msg: cancelResponse.message || "Shipment cancel failed",
      data: cancelResponse.data,
    };
  }

  await (prisma as any).ekartShipment.update({
    where: { id: shipment.id },
    data: {
      status: "CANCELLED",
      cancelResponse: cancelResponse.data as any,
    },
  });

  return {
    status: true,
    statusCode: 200,
    msg: "Shipment cancelled successfully",
    data: {
      tracking_id: trackingId,
      response: cancelResponse.data,
    },
  };
};

export const adminDownloadEkartLabelService = async ({
  trackingId,
}: {
  trackingId: string;
}) => {
  const shipment = await (prisma as any).ekartShipment.findUnique({
    where: { trackingId },
    select: { id: true },
  });

  if (!shipment) {
    return {
      status: false,
      statusCode: 404,
      msg: "Shipment not found",
      data: null,
    };
  }

  const labelResponse = await downloadEkartLabel(trackingId);
  if (!labelResponse.success || !labelResponse.data) {
    return {
      status: false,
      statusCode: 400,
      msg: labelResponse.message || "Failed to fetch label",
      data: null,
    };
  }

  let labelUrl: string | null = null;
  try {
    labelUrl = await uploadEkartLabelToS3(labelResponse.data, trackingId);
  } catch {
    labelUrl = null;
  }

  await (prisma as any).ekartShipment.update({
    where: { id: shipment.id },
    data: { labelUrl },
  });

  return {
    status: true,
    statusCode: 200,
    msg: "Label fetched successfully",
    data: {
      tracking_id: trackingId,
      label_url: labelUrl,
      label_base64: labelUrl ? null : labelResponse.data.toString("base64"),
    },
  };
};

export const adminTrackEkartShipmentService = async ({
  trackingId,
}: {
  trackingId: string;
}) => {
  const shipment = await (prisma as any).ekartShipment.findUnique({
    where: { trackingId },
    select: {
      id: true,
      orderId: true,
      trackingId: true,
      status: true,
      shipmentResponse: true,
      labelUrl: true,
    },
  });

  if (!shipment) {
    return {
      status: false,
      statusCode: 404,
      msg: "Shipment not found",
      data: null,
    };
  }

  const trackResponse = await trackEkartPackage(trackingId);

  if (!trackResponse.success) {
    return {
      status: false,
      statusCode: 400,
      msg: trackResponse.message || "Failed to fetch tracking details",
      data: trackResponse.data,
    };
  }

  const order = await prisma.order.findUnique({
    where: { id: shipment.orderId },
    select: {
      id: true,
      code: true,
      status: true,
      odooOrderId: true,
      odooDeliveryPickingId: true,
    },
  });

  const rawTrackBody = (trackResponse as any)?.data;
  const { trackStatus: ekartTrackLevelStatus, lastDetail: lastTrackingDetail } =
    resolveEkartTrackNode(rawTrackBody);

  const normalizeEkartStatus = (s: unknown) =>
    String(s ?? "")
      .trim()
      .toUpperCase()
      .replace(/\s+/g, "_");

  const detailNorm = normalizeEkartStatus(lastTrackingDetail?.status);
  const trackNorm = normalizeEkartStatus(ekartTrackLevelStatus);

  let lastEkartStatus = detailNorm;
  if (
    trackNorm &&
    (trackNorm.includes("RTO") || trackNorm.includes("RETURN_TO_ORIGIN")) &&
    !detailNorm.includes("DELIVERED")
  ) {
    const detailGenericTransit =
      detailNorm === "IN_TRANSIT" ||
      (detailNorm.includes("IN_TRANSIT") && !detailNorm.includes("RTO"));
    if (!detailNorm || detailGenericTransit) {
      lastEkartStatus = trackNorm;
    }
  } else if (
    trackNorm &&
    (trackNorm === "IN_TRANSIT" ||
      (trackNorm.includes("IN_TRANSIT") && !trackNorm.includes("RTO")) ||
      (!trackNorm.includes("RTO") &&
        (trackNorm.includes("SHIPMENT_DELAYED") ||
          trackNorm.includes("DELIVERY_DELAYED") ||
          trackNorm.includes("ORDER_DELAYED")))) &&
    !detailNorm.includes("DELIVERED") &&
    !detailNorm.includes("OUT_FOR_DELIVERY") &&
    !detailNorm.includes("RTO") &&
    !detailNorm.includes("UNDELIVERED")
  ) {
    const detailForwardInTransit =
      detailNorm === "IN_TRANSIT" ||
      (detailNorm.includes("IN_TRANSIT") && !detailNorm.includes("RTO"));
    const detailForwardDelayed =
      detailNorm.includes("SHIPMENT_DELAYED") ||
      detailNorm.includes("DELIVERY_DELAYED") ||
      detailNorm.includes("ORDER_DELAYED");
    if (!detailNorm || (!detailForwardInTransit && !detailForwardDelayed)) {
      lastEkartStatus = trackNorm;
    }
  }

  let mappedOrderStatus:
    | "IN_TRANSIT"
    | "OUT_FOR_DELIVERY"
    | "DELIVERED"
    | "RTO"
    | null = null;
  let formattedStatusForAPI: string = "";

  /** RTO leg (incl. "RTO In Transit", "RTO Requested") must map to RTO before any `includes("IN_TRANSIT")` check — substring "IN_TRANSIT" appears inside RTO_IN_TRANSIT. */
  if (lastEkartStatus === "DELIVERED") {
    mappedOrderStatus = "DELIVERED";
    formattedStatusForAPI = "delivered";
  } else if (lastEkartStatus === "OUT_FOR_DELIVERY") {
    mappedOrderStatus = "OUT_FOR_DELIVERY";
    formattedStatusForAPI = "out_for_delivery";
  } else if (
    lastEkartStatus === "DAMAGED" ||
    lastEkartStatus.includes("DAMAGED") ||
    lastEkartStatus === "RTO" ||
    lastEkartStatus === "RETURN_TO_ORIGIN" ||
    lastEkartStatus === "RETURNED_TO_ORIGIN" ||
    lastEkartStatus.includes("RTO")
  ) {
    mappedOrderStatus = "RTO";
    formattedStatusForAPI = "rto";
  } else if (
    !lastEkartStatus.includes("RTO") &&
    (lastEkartStatus.includes("SHIPMENT_DELAYED") ||
      lastEkartStatus.includes("DELIVERY_DELAYED") ||
      lastEkartStatus.includes("ORDER_DELAYED"))
  ) {
    /** Ekart "Shipment Delayed" etc. — still forward journey, not terminal. */
    mappedOrderStatus = "IN_TRANSIT";
    formattedStatusForAPI = "in_transit";
  } else if (
    lastEkartStatus === "IN_TRANSIT" ||
    (lastEkartStatus.includes("IN_TRANSIT") && !lastEkartStatus.includes("RTO"))
  ) {
    mappedOrderStatus = "IN_TRANSIT";
    formattedStatusForAPI = "in_transit";
  }

  if (mappedOrderStatus && order) {
    await prisma.order.update({
      where: { id: shipment.orderId },
      data: { status: mappedOrderStatus },
    });

    const pickingResolve = await resolveAndPersistOdooDeliveryPickingIdForOrder(
      {
        id: order.id,
        odooOrderId: order.odooOrderId ?? null,
        odooDeliveryPickingId: order.odooDeliveryPickingId ?? null,
      },
    );

    if (pickingResolve.ok) {
      const transitResult = await syncTransitDetailsToAPI({
        delivery_order_id: pickingResolve.pickingId,
        transit_details: [
          {
            datetime: new Date().toISOString().split("T")[0],
            location: (lastTrackingDetail?.location as string) ?? "India",
            note: String(
              lastTrackingDetail?.description ??
                lastTrackingDetail?.desc ??
                "Status synced from Ekart",
            ),
            status: formattedStatusForAPI,
          },
        ],
      });

      if (!transitResult.success) {
        console.error("Transit sync failed:", transitResult.message);
      }
    } else {
      console.error("Transit sync skipped (track):", pickingResolve.message);
    }
  }

  return {
    status: true,
    statusCode: 200,
    msg: "Tracking details fetched successfully",
    data: {
      tracking_id: trackingId,
      shipment_status: shipment.status ?? null,
      order_status_updated_to: mappedOrderStatus,
      label_url: shipment.labelUrl ?? null,
      shipment_response: shipment.shipmentResponse ?? null,
      tracking_response: trackResponse.data,
    },
  };
};
