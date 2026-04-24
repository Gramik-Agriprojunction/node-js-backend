import { Request, Response } from "express";
import { Prisma } from "@prisma/client";
import axios from "axios";
import ExcelJS from "exceljs";
import { apiResponse } from "../../config/helper";
import { prisma } from "../../prisma";
import { logger } from "../../utils/logger";
import {
  adminCancelEkartShipmentService,
  adminCreateEkartShipmentService,
  adminDownloadEkartLabelService,
  adminEkartLoginService,
  adminTrackEkartShipmentService,
  bulkCreateOrdersFromFile,
  createAdminDirectOrder,
  getAdminOrders,
  getFarmerOrderDetails,
  calculateOrder,
  getOrderDetails,
  lookupOrderForAdmin,
  syncAdminOrderToOdoo,
  updateAdminOrderStatusService,
  resolveManifestExtrasForUpdateOrderStatus,
  updateOrderBusinessLocationService,
  confirmOrder,
  cancelOrder,
  testDistributeCommissionOnOrderConfirm,
} from "../../services/adminOrder.service";
import { hasPermission } from "../../middleware/auth.middleware";
import { createQRCode } from "../../services/payment/razorpayQR.service";
import { forwardGeocode } from "../../services/userProfile.service";

type ParseResult = {
  data: Record<string, unknown>[];
  meta: {
    totalRows: number;
    columns: string[];
    parsedAt: string;
  };
};

type GroupedOrderCsvRow = {
  date: string | null;
  dso: string | null;
  dsoContactNo: string | null;
  district: string | null;
  farmerName: string | null;
  shopName: string | null;
  contactNo: string | null;
  orderId: string | null;
  amount: number | null;
  deliveryAddress: string | null;
  items: Array<{
    productName: string;
    rawProductName: string;
    variantName: string | null;
    quantity: number | null;
  }>;
};

type PpOrderCsvRow = {
  date: string | null;
  dso: string | null;
  ppName: string | null;
  ppContactNo: string | null;
  ppAddress: string | null;
  district: string | null;
  farmerName: string | null;
  farmerContactNo: string | null;
  amount: number | null;
  deliveryAddress: string | null;
  items: Array<{
    productName: string;
    rawProductName: string;
    variantName: string | null;
    quantity: number | null;
  }>;
};

type FarmerOrderCsvRow = {
  date: string | null;
  dso: string | null;
  dsoContactNo: string | null;
  district: string | null;
  state: string | null;
  village: string | null;
  post: string | null;
  pinCode: string | null;
  farmerName: string | null;
  farmerContactNo: string | null;
  orderId: string | null;
  orderValue: number | null;
  amount: number | null;
  deliveryAddress: string | null;
  paymentMode: string | null;
  items: Array<{
    productName: string;
    rawProductName: string;
    variantName: string | null;
    quantity: number | null;
  }>;
};

type B2cOrderCsvRow = {
  orderDate: string | null;
  salesAgentName: string | null;
  salesAgentMobileNo: string | null;
  vendor: string | null;
  consignee: string | null;
  orderId: string | null;
  orderValue: number | null;
  paymentMode: string | null;
  customerMobileNo: string | null;
  address: string | null;
  items: Array<{
    productName: string;
    rawProductName: string;
    variantName: string | null;
    quantity: number | null;
  }>;
};

type ProductCatalogItem = {
  id: number;
  name: string;
  variants: Array<{
    id: number;
    sku: string | null;
    variantValues: Array<{
      attributeValue: {
        name: string;
      } | null;
    }>;
  }>;
};

const normalizeImportedValue = (value: unknown): string | null => {
  if (value === undefined || value === null) return null;
  const normalized = String(value).trim();
  return normalized ? normalized : null;
};

const getFirstMatchingValue = (
  row: Record<string, unknown>,
  keys: string[],
): string | null => {
  for (const key of keys) {
    const direct = normalizeImportedValue(row[key]);
    if (direct) return direct;

    const normalizedKey = key.toLowerCase().replace(/[\s_-]+/g, "");
    const matchedEntry = Object.entries(row).find(
      ([entryKey]) =>
        entryKey.toLowerCase().replace(/[\s_-]+/g, "") === normalizedKey,
    );
    if (matchedEntry) {
      const matchedValue = normalizeImportedValue(matchedEntry[1]);
      if (matchedValue) return matchedValue;
    }
  }
  return null;
};

const sanitizeMobile = (value: string | null): string | null => {
  if (!value) return null;
  const digits = value.replace(/\D/g, "");
  if (!digits) return null;
  return digits.length > 10 ? digits.slice(-10) : digits;
};

const normalizePersonName = (value: string | null): string | null => {
  const normalized = normalizeImportedValue(value);
  if (!normalized) return null;

  return normalized
    .replace(/\(.*?\)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
};

const normalizeCatalogText = (value: string | null): string =>
  String(value ?? "")
    .toLowerCase()
    .replace(/[-_]+/g, " ")
    .replace(/([a-z])(\d)/gi, "$1 $2")
    .replace(/(\d)([a-z])/gi, "$1 $2")
    .replace(/[^a-z0-9:.+\-/% ]+/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

const IMPORT_DELIVERED_BEFORE_DATE = new Date(
  Date.UTC(2026, 2, 31, 0, 0, 0, 0),
);

const parseImportedOrderDate = (value: string | null): Date | null => {
  const normalized = normalizeImportedValue(value);
  if (!normalized) return null;

  const cleaned = normalized.replace(/\//g, "-").replace(/\s+/g, "");
  const dayFirstMatch = cleaned.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);
  if (dayFirstMatch) {
    const day = Number(dayFirstMatch[1]);
    const month = Number(dayFirstMatch[2]);
    const year = Number(dayFirstMatch[3]);
    const parsed = new Date(Date.UTC(year, month - 1, day, 12, 0, 0, 0));
    if (
      parsed.getUTCFullYear() === year &&
      parsed.getUTCMonth() === month - 1 &&
      parsed.getUTCDate() === day
    ) {
      return parsed;
    }
  }

  const isoMatch = cleaned.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    const parsed = new Date(Date.UTC(year, month - 1, day, 12, 0, 0, 0));
    if (
      parsed.getUTCFullYear() === year &&
      parsed.getUTCMonth() === month - 1 &&
      parsed.getUTCDate() === day
    ) {
      return parsed;
    }
  }

  const fallback = new Date(normalized);
  return Number.isNaN(fallback.getTime()) ? null : fallback;
};

const shouldMarkImportedOrderDelivered = (orderDate: Date | null): boolean =>
  orderDate != null &&
  orderDate.getTime() < IMPORT_DELIVERED_BEFORE_DATE.getTime();

const isLocationIdUniqueConstraintError = (error: unknown): boolean => {
  const prismaError = error as
    | Prisma.PrismaClientKnownRequestError
    | { code?: string; message?: string; meta?: { target?: unknown } };

  if (prismaError?.code !== "P2002") return false;

  const target = prismaError?.meta?.target;
  if (Array.isArray(target) && target.includes("id")) return true;

  return String(prismaError?.message ?? "").includes("fields: (`id`)");
};

const syncLocationIdSequence = async () => {
  await prisma.$executeRawUnsafe(`
    SELECT setval(
      pg_get_serial_sequence('"Location"', 'id'),
      COALESCE((SELECT MAX("id") FROM "Location"), 0) + 1,
      false
    )
  `);
};

const runTransactionWithLocationSequenceRecovery = async <T>(
  operation: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> => {
  try {
    return await prisma.$transaction(async (tx) => operation(tx));
  } catch (error) {
    if (!isLocationIdUniqueConstraintError(error)) throw error;

    await syncLocationIdSequence();
    return prisma.$transaction(async (tx) => operation(tx));
  }
};

const getVariantDisplayName = (
  variant: ProductCatalogItem["variants"][number],
): string =>
  variant.variantValues
    .map((value) => value.attributeValue?.name)
    .filter(Boolean)
    .join(" ")
    .trim();

const resolveCatalogOrderItem = (
  catalog: ProductCatalogItem[],
  item: {
    productName: string;
    variantName: string | null;
    quantity: number | null;
  },
) => {
  const normalizedProductName = normalizeCatalogText(item.productName);
  const normalizedVariantName = normalizeCatalogText(item.variantName);

  const exactProducts = catalog.filter(
    (product) => normalizeCatalogText(product.name) === normalizedProductName,
  );
  const fuzzyProducts =
    exactProducts.length > 0
      ? exactProducts
      : catalog.filter((product) => {
          const normalizedCatalogName = normalizeCatalogText(product.name);
          return (
            normalizedCatalogName.includes(normalizedProductName) ||
            normalizedProductName.includes(normalizedCatalogName)
          );
        });

  const matchedProduct = fuzzyProducts[0] ?? null;
  if (!matchedProduct) {
    return {
      success: false as const,
      message: `Product not found: ${item.productName}`,
    };
  }

  const variants = matchedProduct.variants.map((variant) => ({
    id: variant.id,
    sku: variant.sku,
    label: getVariantDisplayName(variant),
  }));

  let matchedVariant: { id: number; label: string; sku: string | null } | null =
    variants[0] ?? null;

  if (normalizedVariantName) {
    const exactVariant =
      variants.find(
        (variant) =>
          normalizeCatalogText(variant.label) === normalizedVariantName ||
          normalizeCatalogText(variant.sku) === normalizedVariantName,
      ) ??
      variants.find(
        (variant) =>
          normalizeCatalogText(variant.label).includes(normalizedVariantName) ||
          normalizeCatalogText(variant.sku).includes(normalizedVariantName),
      );

    matchedVariant = exactVariant ?? null;
  }

  if (!matchedVariant) {
    return {
      success: false as const,
      message: `Variant not found for ${item.productName}${item.variantName ? ` (${item.variantName})` : ""}`,
    };
  }

  return {
    success: true as const,
    data: {
      productId: matchedProduct.id,
      variantId: matchedVariant.id,
      quantity: Number(item.quantity ?? 0),
      matchedProductName: matchedProduct.name,
      matchedVariantName: matchedVariant.label || matchedVariant.sku || null,
    },
  };
};

const findCreatorFromDsoRow = async (params: {
  dsoName?: string | null;
  dsoContactNo: string | null;
}) => {
  const sanitizedDsoMobile = sanitizeMobile(params.dsoContactNo);
  const normalizedDsoName = normalizePersonName(params.dsoName ?? null);

  if (sanitizedDsoMobile) {
    const userByMobile = await prisma.user.findFirst({
      where: {
        deletedAt: null,
        OR: [
          { mobile: sanitizedDsoMobile },
          { mobile: `91${sanitizedDsoMobile}` },
          { mobile: `+91${sanitizedDsoMobile}` },
        ],
      },
      select: {
        id: true,
        name: true,
        mobile: true,
        role: { select: { name: true } },
      },
    });

    if (userByMobile) return userByMobile;
  }

  if (!normalizedDsoName) return null;

  return prisma.user.findFirst({
    where: {
      deletedAt: null,
      name: { contains: normalizedDsoName, mode: "insensitive" },
    },
    select: {
      id: true,
      name: true,
      mobile: true,
      role: { select: { name: true } },
    },
  });
};

const parseBooleanLike = (value: string | null): boolean | null => {
  if (!value) return null;
  const normalized = value.trim().toLowerCase();
  if (["true", "1", "yes", "y"].includes(normalized)) return true;
  if (["false", "0", "no", "n"].includes(normalized)) return false;
  return null;
};

const logDbPayloadBeforeSave = (label: string, payload: unknown) => {
  try {
    console.log(
      `[db-save-payload] ${label}: ${JSON.stringify(payload, null, 2)}`,
    );
  } catch {
    console.log(`[db-save-payload] ${label}:`, payload);
  }
};

const applyOrderValueToMatchedItems = <
  T extends {
    data: {
      productId: number;
      variantId: number;
      quantity: number;
      price?: number | null;
      total?: number | null;
      matchedProductName?: string;
      matchedVariantName?: string | null;
    };
  },
>(
  matchedItems: T[],
  orderValue: number | null,
) => {
  const normalizedOrderValue = Number(orderValue ?? 0);
  if (
    !Number.isFinite(normalizedOrderValue) ||
    normalizedOrderValue <= 0 ||
    matchedItems.length === 0
  ) {
    return matchedItems.map((item) => item.data);
  }

  const totalQuantity = matchedItems.reduce(
    (sum, item) => sum + Math.max(1, Number(item.data.quantity ?? 0)),
    0,
  );

  let remainingTotal = Number(normalizedOrderValue.toFixed(2));

  return matchedItems.map((item, index) => {
    const quantity = Math.max(1, Number(item.data.quantity ?? 0));
    const rawTotal =
      index === matchedItems.length - 1
        ? remainingTotal
        : Number(
            ((normalizedOrderValue * quantity) / totalQuantity).toFixed(2),
          );
    const lineTotal = Number(rawTotal.toFixed(2));
    remainingTotal = Number((remainingTotal - lineTotal).toFixed(2));
    const linePrice = Number((lineTotal / quantity).toFixed(2));

    return {
      ...item.data,
      price: linePrice,
      total: lineTotal,
    };
  });
};

const buildOrderItemSignature = (
  items: Array<{ variantId: number; quantity: number }>,
) =>
  items
    .map((item) => ({
      variantId: Number(item.variantId),
      quantity: Number(item.quantity),
    }))
    .sort((a, b) =>
      a.variantId === b.variantId
        ? a.quantity - b.quantity
        : a.variantId - b.variantId,
    )
    .map((item) => `${item.variantId}:${item.quantity}`)
    .join("|");

const buildAddressImportPayload = (row: Record<string, unknown>) => {
  const address =
    getFirstMatchingValue(row, ["address", "full_address", "fullAddress"]) ??
    [
      getFirstMatchingValue(row, ["village"]),
      getFirstMatchingValue(row, ["block"]),
      getFirstMatchingValue(row, ["district"]),
      getFirstMatchingValue(row, ["state", "state_name", "stateName"]),
      getFirstMatchingValue(row, ["pin_code", "pinCode", "pincode"]),
    ]
      .filter(Boolean)
      .join(", ");

  return {
    csvUserId: getFirstMatchingValue(row, [
      "tempUserId",
      "temp_user_id",
      "user_id",
      "userId",
      "id",
    ]),
    fullName:
      getFirstMatchingValue(row, ["full_name", "fullName", "name"]) ??
      "Customer",
    mobile: sanitizeMobile(
      getFirstMatchingValue(row, ["mobile", "phone", "alternate_phone"]),
    ),
    address: address || "NA",
    landMark: getFirstMatchingValue(row, ["land_mark", "landMark", "landmark"]),
    city:
      getFirstMatchingValue(row, ["city"]) ??
      getFirstMatchingValue(row, ["district"]) ??
      getFirstMatchingValue(row, ["village"]) ??
      "NA",
    stateName:
      getFirstMatchingValue(row, ["state", "state_name", "stateName"]) ?? "NA",
    district: getFirstMatchingValue(row, ["district"]),
    block: getFirstMatchingValue(row, ["block"]),
    village: getFirstMatchingValue(row, ["village"]),
    pinCode:
      getFirstMatchingValue(row, ["pin_code", "pinCode", "pincode"]) ??
      "000000",
    isDefault: parseBooleanLike(
      getFirstMatchingValue(row, ["is_default", "isDefault"]),
    ),
  };
};

export const createDirectOrder = async (req: any, res: Response) => {
  try {
    const {
      userId,
      addressId,
      productId,
      variantId,
      quantity,
      items,
      paymentMode,
      paymentStatus,
      isShippingApplicable,
      walletDeduction,
      couponCode,
      source,
      transactions,
    } = req.body ?? {};

    const selectedUserId = Number(userId);
    const selectedAddressId = Number(addressId);
    const selectedPaymentMode = String(paymentMode ?? "COD");

    const selectedItems: {
      productId: number;
      variantId: number;
      quantity: number;
    }[] = Array.isArray(items)
      ? items
          .map((item: any) => ({
            productId: Number(item?.product_id ?? item?.productId),
            variantId: Number(item?.variant_id ?? item?.variantId),
            quantity: Number(item?.quantity),
            crmProductVariantId:
              item?.crm_product_variant_id ?? item?.crmProductVariantId ?? null,
          }))
          .filter(
            (item) => item.productId && item.variantId && item.quantity > 0,
          )
      : [];

    const fallbackItem: {
      productId: number;
      variantId: number;
      quantity: number;
    }[] =
      Number(productId) && Number(variantId) && Number(quantity) > 0
        ? [
            {
              productId: Number(productId),
              variantId: Number(variantId),
              quantity: Number(quantity),
            },
          ]
        : [];

    const normalizedItems =
      selectedItems.length > 0 ? selectedItems : fallbackItem;

    if (!selectedUserId)
      return apiResponse(res, 400, null, "userId is required");
    if (!selectedAddressId)
      return apiResponse(res, 400, null, "addressId is required");
    if (normalizedItems.length === 0)
      return apiResponse(res, 400, null, "At least one valid item is required");

    const payload = {
      userId: selectedUserId,
      addressId: selectedAddressId,
      items: normalizedItems,
      paymentMode: selectedPaymentMode,
      paymentStatus: String(paymentStatus ?? "PENDING"),
      isShippingApplicable: Number(isShippingApplicable ?? 1),
      walletDeduction: parseFloat(walletDeduction || 0),
      couponCode: couponCode || null,
      source: source ?? "AGRONOMIST",
      createdBy: Number(req?.user?.userId) || null,
      transactions: transactions
        ? {
            transactionId:
              transactions?.transaction_id ?? transactions?.transactionId,
            gateway: transactions?.gateway,
            method: transactions?.method,
            status: transactions?.status,
            paidAmount:
              transactions?.paid_amount != null
                ? Number(transactions.paid_amount)
                : transactions?.paidAmount != null
                  ? Number(transactions.paidAmount)
                  : undefined,
            paymentDate:
              transactions?.payment_date ?? transactions?.paymentDate,
            paymentTime:
              transactions?.payment_time ?? transactions?.paymentTime,
          }
        : null,
    };

    const result = await createAdminDirectOrder(payload);

    if (!result.status || !result.data) {
      return apiResponse(res, result.statusCode, result.data, result.msg);
    }

    const order = result.data;
    // const user = await prisma.user.findUnique({
    //   where:  { id: selectedUserId },
    //   select: { id: true, name: true, phone: true, mobile: true },
    // });

    // const userPhone = user?.phone ?? user?.mobile ?? null;
    // const userName  = user?.name ?? "Customer";

    // if (selectedPaymentMode !== "PREPAID") {
    createQRCode({
      orderId: order.id,
      expiryMinutes: 10,
    }).catch(() => undefined);
    // }

    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};

export const syncOrderToOdooController = async (
  req: Request,
  res: Response,
) => {
  try {
    const orderId = Number(req.params.id ?? req.body?.orderId);
    const businessLocationId = Number(
      req.body?.businessLocationId ?? req.body?.business_location_id ?? 0,
    );
    const odooLocationId = Number(
      req.body?.odooLocationId ?? req.body?.odoo_location_id ?? 0,
    );
    const companyId = Number(req.body?.companyId ?? req.body?.company_id ?? 0);

    const result = await syncAdminOrderToOdoo({
      orderId,
      businessLocationId:
        Number.isFinite(businessLocationId) && businessLocationId > 0
          ? businessLocationId
          : null,
      companyId: Number.isFinite(companyId) && companyId > 0 ? companyId : null,
      odooLocationId:
        Number.isFinite(odooLocationId) && odooLocationId > 0
          ? odooLocationId
          : null,
    });
    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    return apiResponse(
      res,
      500,
      null,
      error?.message || "Internal server error",
    );
  }
};

export const bulkCreateOrderFile = async (req: any, res: Response) => {
  try {
    const uploadedFiles = (req.files ?? {}) as Record<
      string,
      Express.Multer.File[]
    >;

    const ordersFile =
      uploadedFiles?.ordersFile?.[0] ??
      uploadedFiles?.file?.[0] ??
      req.file ??
      null;
    const orderDetailsFile =
      uploadedFiles?.orderDetailsFile?.[0] ??
      uploadedFiles?.detailsFile?.[0] ??
      null;

    const result = await bulkCreateOrdersFromFile({
      file: ordersFile,
      orderDetailsFile,
      createdBy: req?.user?.userId,
    });

    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};

export const listOrders = async (req: any, res: Response) => {
  try {
    console.log("[admin/order/list] incoming query", {
      page: req?.query?.page ?? null,
      limit: req?.query?.limit ?? null,
      search: req?.query?.search ?? null,
      roleId: req?.query?.roleId ?? null,
      status: req?.query?.status ?? null,
      start_date: req?.query?.start_date ?? null,
      end_date: req?.query?.end_date ?? null,
      viewerUserId: req?.user?.userId ?? null,
      viewerRoleName: req?.user?.role?.name ?? null,
    });

    const result = await getAdminOrders({
      ...(req.query ?? {}),
      viewerUserId: req?.user?.userId ?? null,
      viewerRoleName: req?.user?.role?.name ?? null,
      viewerPermissions: Array.isArray(req?.user?.permissions)
        ? req.user.permissions
        : [],
    });
    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};

export const orderDetails = async (req: any, res: Response) => {
  try {
    const { id } = req.params;
    const result = await getOrderDetails(Number(id) ?? {});
    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};

/** GET ?q= — numeric order id or exact order code (global lookup for search / deep links). */
export const lookupOrder = async (req: any, res: Response) => {
  try {
    const q = String(req.query?.q ?? req.query?.query ?? "").trim();
    const result = await lookupOrderForAdmin(q);
    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};

/** Stream invoice PDF through CRM API (avoids browser CORS on external Odoo/S3 URLs). */
export const downloadOrderInvoice = async (req: any, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isFinite(id) || id <= 0) {
      return apiResponse(res, 422, null, "Invalid order id");
    }

    const order = await prisma.order.findUnique({
      where: { id },
      select: { id: true, code: true, invoiceDownloadUrl: true },
    });

    const url = String(order?.invoiceDownloadUrl ?? "").trim();
    if (!order || !url) {
      return apiResponse(res, 404, null, "Invoice not available for this order");
    }

    const upstream = await axios.get<ArrayBuffer>(url, {
      responseType: "arraybuffer",
      timeout: 120_000,
      validateStatus: (status) => status >= 200 && status < 400,
    });

    const rawCt = String(upstream.headers["content-type"] ?? "");
    const contentType =
      rawCt.split(";")[0]?.trim() || "application/octet-stream";
    const buffer = Buffer.from(upstream.data);

    const safeBase = String(order.code ?? `order-${order.id}`).replace(
      /[^\w.-]+/g,
      "_",
    );
    const fileName = `${safeBase}-invoice.pdf`;

    res.setHeader("Content-Type", contentType);
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${fileName.replace(/"/g, "")}"`,
    );
    res.setHeader("Content-Length", String(buffer.length));
    res.send(buffer);
  } catch (error: any) {
    console.error("[downloadOrderInvoice]", error?.message ?? error);
    return apiResponse(
      res,
      502,
      null,
      "Could not download invoice. The link may be expired or unreachable.",
    );
  }
};

export const farmerOrderDetails = async (req: any, res: Response) => {
  try {
    const farmerId = Number(req.params.userId);
    const result = await getFarmerOrderDetails(farmerId, req.query ?? {});
    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};

export const orderCalculate = async (req: any, res: Response) => {
  try {
    const {
      userId,
      addressId,
      items,
      paymentMode,
      isShippingApplicable,
      walletDeduction,
      couponCode,
    } = req.body ?? {};

    const resolvedUserId = Number(userId);

    if (!resolvedUserId) {
      return apiResponse(res, 400, null, "userId is required");
    }
    if (!addressId) {
      return apiResponse(res, 400, null, "addressId is required");
    }
    if (!Array.isArray(items) || items.length === 0) {
      return apiResponse(res, 400, null, "At least one item is required");
    }

    const payload = {
      userId: resolvedUserId,
      shippingAddressId: Number(addressId),
      items,
      paymentMode: String(paymentMode ?? "COD"),
      isShippingApplicable: Number(isShippingApplicable ?? 1),
      walletDeduction: parseFloat(walletDeduction || 0),
      couponCode: couponCode || null,
    };

    const result = await calculateOrder(payload);
    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};

export const updateOrderStatus = async (req: any, res: Response) => {
  try {
    const orderId = Number(req?.body?.order_id ?? req?.body?.orderId);
    const status = String(req?.body?.status ?? "").trim();
    const normalizedStatus = status.toUpperCase();
    const paymentStatusRaw = req?.body?.payment_status ?? req?.body?.paymentStatus;
    const paymentStatus =
      typeof paymentStatusRaw === "string" && paymentStatusRaw.trim()
        ? paymentStatusRaw.trim().toUpperCase()
        : null;

    const manualPaymentTxnIdRaw =
      req?.body?.manual_payment_txn_id ??
      req?.body?.manualPaymentTxnId ??
      req?.body?.transaction_id ??
      req?.body?.transactionId;
    const manualPaymentTxnId =
      typeof manualPaymentTxnIdRaw === "string"
        ? manualPaymentTxnIdRaw.trim()
        : "";

    const manualPaymentScreenshotUrlRaw =
      req?.body?.manual_payment_screenshot_url ??
      req?.body?.manualPaymentScreenshotUrl ??
      req?.body?.payment_screenshot_url ??
      req?.body?.paymentScreenshotUrl;
    const manualPaymentScreenshotUrl =
      typeof manualPaymentScreenshotUrlRaw === "string"
        ? manualPaymentScreenshotUrlRaw.trim()
        : "";

    console.log("[POST /admin/order/update-status]", {
      orderId,
      status: normalizedStatus,
      bodyKeys:
        req?.body && typeof req.body === "object" ? Object.keys(req.body) : [],
    });

    if (!orderId || !Number.isFinite(orderId)) {
      return apiResponse(res, 422, null, "order_id is required");
    }

    if (!status) {
      return apiResponse(res, 422, null, "status is required");
    }

    if (paymentStatus && normalizedStatus !== "DELIVERED") {
      return apiResponse(
        res,
        422,
        null,
        "paymentStatus update is allowed only with DELIVERED status",
      );
    }

    const statusPermissionChecks: Array<{
      match: string;
      permission: { description: string; resource: string; action: string };
      message: string;
    }> = [
      {
        match: "DELIVERED",
        permission: {
          description: "Mark order delivered",
          resource: "ORDER_DELIVERY",
          action: "CREATE",
        },
        message: "You do not have permission to mark order as delivered",
      },
      {
        match: "MANIFESTED",
        permission: {
          description: "Create order manifest",
          resource: "ORDER_MANIFEST",
          action: "CREATE",
        },
        message: "You do not have permission to create order manifest",
      },
      {
        match: "CANCELLED",
        permission: {
          description: "Cancel order",
          resource: "ORDER_CANCEL",
          action: "CREATE",
        },
        message: "You do not have permission to cancel order",
      },
    ];

    const matched = statusPermissionChecks.find(
      (c) => c.match === normalizedStatus,
    );
    if (matched && !hasPermission(req.user, matched.permission)) {
      return apiResponse(res, 403, null, matched.message);
    }

    let manifestExtras:
      | { deliveryPartnerId?: number; businessLocationId?: number }
      | undefined = undefined;

    if (normalizedStatus === "MANIFESTED") {
      const resolved = await resolveManifestExtrasForUpdateOrderStatus(
        req.body ?? {},
      );
      if (!resolved.ok) {
        return apiResponse(res, resolved.statusCode, null, resolved.msg);
      }
      manifestExtras = resolved.extras;
    }

    const updateExtras = {
      ...(manifestExtras ?? {}),
      ...(paymentStatus ? { paymentStatus } : {}),
      ...(manualPaymentTxnId ? { manualPaymentTxnId } : {}),
      ...(manualPaymentScreenshotUrl
        ? { manualPaymentScreenshotUrl }
        : {}),
    };

    const result = await updateAdminOrderStatusService(
      orderId,
      status,
      updateExtras,
    );
    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};

/**
 * One request: upload payment screenshot (S3 via upload middleware) + mark order paid with txn id.
 * Multipart fields: `order_id`, `transaction_id` (or manual_payment_txn_id), file field `file`.
 */
export const markOrderPaidWithProof = async (req: any, res: Response) => {
  try {
    const orderId = Number(req?.body?.order_id ?? req?.body?.orderId);
    const txnRaw =
      req?.body?.manual_payment_txn_id ??
      req?.body?.manualPaymentTxnId ??
      req?.body?.transaction_id ??
      req?.body?.transactionId;
    const manualPaymentTxnId =
      typeof txnRaw === "string"
        ? txnRaw.trim()
        : String(txnRaw ?? "").trim();

    const uploaded = req?.uploadedFiles as string[] | undefined;
    const manualPaymentScreenshotUrl =
      Array.isArray(uploaded) && uploaded[0]
        ? String(uploaded[0]).trim()
        : "";

    if (!orderId || !Number.isFinite(orderId)) {
      return apiResponse(res, 422, null, "order_id is required");
    }
    if (!manualPaymentTxnId) {
      return apiResponse(res, 422, null, "transaction_id is required");
    }
    if (!manualPaymentScreenshotUrl) {
      return apiResponse(res, 422, null, "payment screenshot file is required");
    }

    const result = await updateAdminOrderStatusService(orderId, "DELIVERED", {
      paymentStatus: "PAID",
      manualPaymentTxnId,
      manualPaymentScreenshotUrl,
    });
    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};

export const updateOrderBusinessLocation = async (req: any, res: Response) => {
  try {
    const orderId = Number(req?.body?.order_id ?? req?.body?.orderId);
    const businessLocationId = Number(
      req?.body?.business_location_id ?? req?.body?.businessLocationId,
    );

    if (!orderId || !Number.isFinite(orderId)) {
      return apiResponse(res, 422, null, "order_id is required");
    }

    if (!businessLocationId || !Number.isFinite(businessLocationId)) {
      return apiResponse(res, 422, null, "business_location_id is required");
    }

    const result = await updateOrderBusinessLocationService(
      orderId,
      businessLocationId,
    );
    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};

export const ekartLogin = async (req: any, res: Response) => {
  try {
    const result = await adminEkartLoginService();
    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    return apiResponse(res, 500, null, "Internal Server Error");
  }
};

export const ekartCreateShipment = async (req: any, res: Response) => {
  try {
    const orderId = Number(req?.body?.order_id ?? req?.body?.orderId);
    if (!orderId || !Number.isFinite(orderId)) {
      return apiResponse(res, 422, null, "order_id is required");
    }

    const pickupLocation =
      req?.body?.pickup_location ?? req?.body?.pickupLocation ?? undefined;

    const returnLocation =
      req?.body?.return_location ?? req?.body?.returnLocation ?? undefined;
    const packageInfo = req?.body?.package_info ?? req?.body?.packageInfo;
    const deliveryPartnerRaw =
      req?.body?.delivery_partner_id ??
      req?.body?.deliveryPartnerId ??
      req?.body?.lmd_user_id ??
      req?.body?.lmdUserId;
    const deliveryPartnerNum = Number(deliveryPartnerRaw);
    const shippingService = String(
      req?.body?.shipping_service ?? req?.body?.shippingService ?? "EKART",
    ).trim();

    const result = await adminCreateEkartShipmentService({
      orderId,
      pickupLocation,
      returnLocation,
      packageInfo,
      shippingService,
      deliveryPartnerId:
        Number.isFinite(deliveryPartnerNum) && deliveryPartnerNum > 0
          ? deliveryPartnerNum
          : null,
    });

    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    console.log(error, ">>>>>>>>>>>>>>>>>>>>>>>>>>>");
    return apiResponse(
      res,
      500,
      process.env.NODE_ENV !== "production"
        ? { detail: String(error?.message ?? error) }
        : null,
      "Internal Server Error",
    );
  }
};

export const ekartCancelShipment = async (req: any, res: Response) => {
  try {
    const trackingId = String(
      req?.body?.tracking_id ??
        req?.body?.trackingId ??
        req?.params?.tracking_id ??
        "",
    ).trim();
    if (!trackingId) {
      return apiResponse(res, 422, null, "tracking_id is required");
    }

    const result = await adminCancelEkartShipmentService({
      trackingId,
    });
    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    return apiResponse(res, 500, null, "Internal Server Error");
  }
};

export const ekartDownloadLabel = async (req: any, res: Response) => {
  try {
    const trackingId = String(
      req?.body?.tracking_id ??
        req?.body?.trackingId ??
        req?.params?.tracking_id ??
        "",
    ).trim();
    if (!trackingId) {
      return apiResponse(res, 422, null, "tracking_id is required");
    }

    const result = await adminDownloadEkartLabelService({
      trackingId,
    });
    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    return apiResponse(res, 500, null, "Internal Server Error");
  }
};

export const ekartTrackShipment = async (req: any, res: Response) => {
  try {
    const trackingId = String(
      req?.body?.tracking_id ??
        req?.body?.trackingId ??
        req?.params?.tracking_id ??
        req?.params?.trackingId ??
        "",
    ).trim();
    if (!trackingId) {
      return apiResponse(res, 422, null, "tracking_id is required");
    }

    const result = await adminTrackEkartShipmentService({
      trackingId,
    });
    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    return apiResponse(res, 500, null, "Internal Server Error");
  }
};

export const orderConfirm = async (req: any, res: Response) => {
  try {
    const adminId = req.user.userId;
    const orderId = Number(req.params.id);

    const result = await confirmOrder(orderId, adminId);

    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};

export const testOrderCommission = async (req: any, res: Response) => {
  try {
    const { orderId, userId, createdBy, totalAmount, confirmedAt } =
      req.body ?? {};

    const result = await testDistributeCommissionOnOrderConfirm({
      orderId: orderId != null ? Number(orderId) : undefined,
      userId: userId != null ? Number(userId) : null,
      createdBy: createdBy != null ? Number(createdBy) : null,
      totalAmount: Number(totalAmount),
      confirmedAt: confirmedAt ?? null,
    });

    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};

export const orderCancel = async (req: any, res: Response) => {
  try {
    const orderId = Number(req.params.id);
    const adminId = req.user.userId;
    const { reason } = req.body;

    const result = await cancelOrder(orderId, adminId, reason);

    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};

const ORDERS_EXPORT_VENDOR =
  process.env.ORDERS_EXPORT_VENDOR_NAME?.trim() || "Not Available";

/** Matches `Formate (1).xlsx` — one row per order line item. */
const ORDERS_EXPORT_HEADERS = [
  "Order Confirm Date",
  "order_id",
  "Invoice No",
  "Order Status",
  "Account Status",
  "Vendor",
  "Customer UUID",
  "Customer",
  "Agent",
  "source",
  "payment_type",
  "Pincode",
  "State",
  "District",
  "Product",
  "Brand",
  "Category",
  "HSN Code",
  "Variant",
  "Quantity",
  "Selling Price",
  "Taxable Value",
  "GST Tax",
  "Purchase Price",
  "Taxable Purchase Value",
  "Commission",
  "Shipping Cost",
  "Coupon Amount",
  "Gross Margin",
  "AWB No.",
  "Logistic Partner",
  "Manifest Date",
  "Shipment Date",
] as const;

function formatOrdersExportDateTime(val: unknown): string {
  if (val == null || val === "") return "";
  const d = val instanceof Date ? val : new Date(String(val));
  if (Number.isNaN(d.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(d);
  const m: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== "literal") m[p.type] = p.value;
  }
  return `${m.year}-${m.month}-${m.day} ${m.hour}:${m.minute}:${m.second}`;
}

function buildOrdersExportRow(
  o: any,
  item: any | null,
  isFirstLine: boolean,
  vendorName: string,
): (string | number)[] {
  const ship = (o.shippingAddress ?? {}) as any;
  const ek = o.ekartDetails ?? null;
  const user = o.user ?? {};
  const qty = item ? Number(item.quantity || 0) : 0;
  const sellPrice = item ? Number(item.price || 0) : 0;
  const lineTotal = item ? Number(item.total ?? sellPrice * qty) : 0;
  const purchase = 0;
  const margin = lineTotal - purchase;

  return [
    formatOrdersExportDateTime(o.confirmedAt ?? o.createdAt),
    String(o.code ?? o.id ?? ""),
    o.odooOrderId != null ? String(o.odooOrderId) : "",
    String(o.status ?? ""),
    String(o.paymentStatus ?? ""),
    vendorName,
    o.userId != null ? String(o.userId) : "",
    String(user.name ?? "").trim(),
    String(o.createdByAdmin?.name ?? "").trim(),
    String(o.source ?? ""),
    String(o.paymentMode ?? "").replace(/_/g, " "),
    String(ship.pinCode ?? ship.pincode ?? ""),
    String(ship.stateName ?? ship.state ?? ""),
    String(ship.district ?? ""),
    String(item?.productName ?? ""),
    String(item?.productBrand ?? ""),
    String(item?.productCategory ?? ""),
    String(item?.hsnCode ?? ""),
    String(item?.variantName || item?.variantSku || ""),
    qty,
    sellPrice,
    lineTotal,
    0,
    purchase,
    purchase,
    0,
    isFirstLine ? Number(o.deliveryFee ?? 0) : 0,
    isFirstLine ? Number(o.couponDiscount ?? 0) : 0,
    margin,
    ek?.trackingId ? String(ek.trackingId) : "Not Available",
    ek?.partner ? String(ek.partner) : "Not Available",
    ek ? formatOrdersExportDateTime(ek.createdAt) : "Not Manifested",
    ek ? formatOrdersExportDateTime(ek.updatedAt) : "Not Manifested",
  ];
}

export const exportOrders = async (req: any, res: Response) => {
  try {
    const statusQuery = String(req.query?.status ?? "")
      .trim()
      .toLowerCase();
    const stateQuery = String(req.query?.state ?? "")
      .trim()
      .toLowerCase();
    const startDateRaw = String(req.query?.start_date ?? "").trim();
    const endDateRaw = String(req.query?.end_date ?? "").trim();

    const startDate = startDateRaw ? new Date(startDateRaw) : null;
    const endDate = endDateRaw ? new Date(endDateRaw) : null;
    if (startDate && !Number.isNaN(startDate.getTime()))
      startDate.setHours(0, 0, 0, 0);
    if (endDate && !Number.isNaN(endDate.getTime()))
      endDate.setHours(23, 59, 59, 999);

    const exportResult = await getAdminOrders({
      ...(req.query ?? {}),
      page: 1,
      limit: 1000000000,
      forExport: true,
      viewerUserId: req?.user?.userId ?? null,
      viewerRoleName: req?.user?.role?.name ?? null,
      viewerPermissions: Array.isArray(req?.user?.permissions)
        ? req.user.permissions
        : [],
    });

    if (!exportResult.status || !exportResult?.data?.data) {
      return apiResponse(
        res,
        exportResult.statusCode,
        null,
        exportResult.msg || "Unable to export orders",
      );
    }

    const filteredOrders = (exportResult.data.data as any[]).filter(
      (o: any) => {
        const statusOk = statusQuery
          ? String(o?.status ?? "")
              .toLowerCase()
              .includes(statusQuery)
          : true;

        const shipping = (o?.shippingAddress ?? {}) as any;
        const stateName = String(
          shipping?.stateName ?? shipping?.state ?? "",
        ).toLowerCase();
        const stateOk = stateQuery ? stateName.includes(stateQuery) : true;

        const createdAt = o?.createdAt ? new Date(o.createdAt) : null;
        const dateOk =
          (!startDate || (createdAt && createdAt >= startDate)) &&
          (!endDate || (createdAt && createdAt <= endDate));

        return statusOk && stateOk && dateOk;
      },
    );

    const odooLocationIds = Array.from(
      new Set(
        filteredOrders
          .map((o: any) => Number(o?.odooLocationId ?? 0))
          .filter((id: number) => Number.isFinite(id) && id > 0),
      ),
    );

    const businessLocations =
      odooLocationIds.length > 0
        ? await prisma.businessLocation.findMany({
            where: { odooLocationId: { in: odooLocationIds } },
            select: { odooLocationId: true, name: true },
          })
        : [];
    const businessLocationNameByOdooLocationMap = new Map<number, string>(
      businessLocations
        .filter(
          (bl) =>
            bl.odooLocationId != null &&
            Number.isFinite(Number(bl.odooLocationId)) &&
            Number(bl.odooLocationId) > 0,
        )
        .map((bl) => [Number(bl.odooLocationId), String(bl.name ?? "").trim()]),
    );

    const workbook = new ExcelJS.Workbook();
    workbook.creator = "Gramik CRM";
    const sheet = workbook.addWorksheet("Sheet1", {
      views: [{ state: "frozen", ySplit: 1 }],
    });

    sheet.addRow([...ORDERS_EXPORT_HEADERS]);
    const headerRow = sheet.getRow(1);
    headerRow.font = { bold: true };
    headerRow.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FFE8F0E8" },
    };

    for (const o of filteredOrders) {
      const vendorName =
        businessLocationNameByOdooLocationMap.get(
          Number(o?.odooLocationId ?? 0),
        ) || ORDERS_EXPORT_VENDOR;
      console.log(vendorName, o.items, ">>>>>");
      const items = Array.isArray(o.items) && o.items.length > 0 ? o.items : [];
      if (items.length === 0) {
        sheet.addRow(buildOrdersExportRow(o, null, true, vendorName));
      } else {
        items.forEach((item: any, ix: number) => {
          sheet.addRow(buildOrdersExportRow(o, item, ix === 0, vendorName));
        });
      }
    }

    const rawBuf = await workbook.xlsx.writeBuffer();
    const body = Buffer.isBuffer(rawBuf)
      ? rawBuf
      : Buffer.from(rawBuf as ArrayBuffer);

    const fileName = `orders_report-${new Date().toISOString().slice(0, 10)}.xlsx`;
    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
    res.setHeader("Content-Length", String(body.length));
    return res.status(200).end(body);
  } catch (error: any) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};

const normalizeNullable = (value: any): string | null => {
  if (value === undefined || value === null) return null;

  const str = String(value).trim();

  if (!str || str.toUpperCase() === "NULL" || str.toUpperCase() === "N/A") {
    return null;
  }

  return str;
};

const normalizeRequired = (value: any): string => {
  return String(value ?? "").trim();
};

const normalizeRequiredWithFallback = (
  value: any,
  fallback: string,
): string => {
  return normalizeNullable(value) ?? fallback;
};

const getNumericId = (value: any): number | null => {
  const str = String(value ?? "").trim();
  if (!/^\d+$/.test(str)) return null;
  return Number(str);
};

const extractPinCodeFromAddress = (address: string): string | null => {
  const match = String(address ?? "").match(/\b\d{6}\b/);
  return match ? match[0] : null;
};

const extractBlockFromAddress = (address: string): string | null => {
  const match = String(address ?? "").match(/block[-:\s]+([a-zA-Z0-9\s]+)/i);
  return match ? match[1].trim() : null;
};

const extractVillageFromAddress = (address: string): string | null => {
  const match = String(address ?? "").match(/village[-:\s]+([a-zA-Z0-9\s]+)/i);
  return match ? match[1].trim() : null;
};

const extractDistrictFromAddress = (address: string): string | null => {
  const normalizedAddress = String(address ?? "").trim();
  if (!normalizedAddress) return null;

  const explicitMatch = normalizedAddress.match(
    /dist(?:rict)?[-:\s]+([a-zA-Z\s]+)/i,
  );
  if (explicitMatch?.[1]) return explicitMatch[1].trim();

  const commaParts = normalizedAddress
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  const stateIndex = commaParts.findIndex((part) =>
    /uttar pradesh/i.test(part),
  );

  if (stateIndex > 0) return commaParts[stateIndex - 1];

  return null;
};

const chunkArray = <T>(arr: T[], size: number): T[][] => {
  const result: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    result.push(arr.slice(i, i + size));
  }
  return result;
};

export const uploadCSVMemory = async (
  req: Request,
  res: Response,
): Promise<void> => {
  if (!req.file?.buffer) {
    res.status(400).json({ error: "No file uploaded. Use field name 'file'." });
    return;
  }

  try {
    const delimiter = (req.query.delimiter as string) ?? ",";
    const result = await parseCSVBuffer(req.file.buffer, delimiter);
    const createdBy = Number((req as any)?.user?.userId ?? 0) || null;

    const summary = {
      total: result.data.length,
      created: 0,
      updated: 0,
      failed: 0,
      results: [] as Array<{
        index: number;
        csvUserId: string | null;
        userId?: number;
        success: boolean;
        action?: "created" | "updated";
        message: string;
      }>,
    };

    // 1. clean rows first
    const preparedRows = result.data.map((rawRow: any, index: number) => {
      const row = buildAddressImportPayload(rawRow);
      const csvUserId = normalizeNullable(row.csvUserId);
      const numericUserId = getNumericId(csvUserId);

      const cleanAddress = normalizeRequired(row.address);
      const extractedPin = extractPinCodeFromAddress(cleanAddress);
      const city =
        normalizeNullable(row.city) ??
        normalizeNullable(row.district) ??
        normalizeNullable(row.village) ??
        "NA";
      const stateName = normalizeRequiredWithFallback(row.stateName, "NA");
      const pinCode =
        normalizeNullable(row.pinCode) && row.pinCode !== "000000"
          ? String(row.pinCode).trim()
          : (extractedPin ?? "000000");

      return {
        index: index + 1,
        csvUserId,
        numericUserId,
        fullName: normalizeRequired(row.fullName),
        mobile: normalizeNullable(row.mobile),
        address: cleanAddress,
        landMark: normalizeNullable(row.landMark),
        city,
        stateName,
        district: normalizeNullable(row.district),
        block:
          normalizeNullable(row.block) ?? extractBlockFromAddress(cleanAddress),
        village:
          normalizeNullable(row.village) ??
          extractVillageFromAddress(cleanAddress),
        pinCode,
        isDefault: row.isDefault === true,
      };
    });

    // 2. filter valid numeric ids
    const validRows = preparedRows.filter((row) => row.numericUserId !== null);
    const userIds = [...new Set(validRows.map((row) => row.numericUserId!))];

    // 3. fetch all users in one query
    const users = await prisma.user.findMany({
      where: {
        id: {
          in: userIds,
        },
        deletedAt: null,
      },
      select: {
        id: true,
      },
    });
    const userMap = new Map<number, number>();
    for (const user of users) {
      userMap.set(user.id, user.id);
    }

    // 4. find existing addresses for same users
    const existingAddresses = await prisma.address.findMany({
      where: {
        userId: {
          in: [...userMap.keys()],
        },
      },
      select: {
        id: true,
        userId: true,
        address: true,
        mobile: true,
      },
    });

    const existingAddressMap = new Map<string, number>();
    for (const addr of existingAddresses) {
      const key = `${addr.userId}__${String(addr.address).trim().toLowerCase()}__${String(addr.mobile ?? "").trim()}`;
      existingAddressMap.set(key, addr.id);
    }

    const createPayload: any[] = [];
    const updatePayload: Array<{ id: number; data: any; meta: any }> = [];

    for (const row of preparedRows) {
      if (!row.csvUserId || !row.numericUserId) {
        summary.failed += 1;
        summary.results.push({
          index: row.index,
          csvUserId: row.csvUserId,
          success: false,
          message: "Invalid csvUserId",
        });
        continue;
      }

      const selectedUserId = userMap.get(row.numericUserId);

      if (!selectedUserId) {
        summary.failed += 1;
        summary.results.push({
          index: row.index,
          csvUserId: row.csvUserId,
          success: false,
          message: "User not found",
        });
        continue;
      }

      const key = `${selectedUserId}__${row.address.trim().toLowerCase()}__${String(row.mobile ?? "").trim()}`;
      const existingAddressId = existingAddressMap.get(key);

      const addressData = {
        userId: selectedUserId,
        fullName: row.fullName || "",
        mobile: row.mobile ?? "",
        address: row.address || "",
        landMark: row.landMark,
        city: row.city,
        stateName: row.stateName,
        district: row.district,
        block: row.block,
        village: row.village,
        pinCode: row.pinCode ?? "",
        isDefault: row.isDefault,
        createdBy: createdBy ?? selectedUserId,
        lat: null,
        long: null,
      };

      if (existingAddressId) {
        updatePayload.push({
          id: existingAddressId,
          data: addressData,
          meta: row,
        });
      } else {
        createPayload.push({
          ...addressData,
          __meta: row,
        });
      }
    }

    // 5. bulk create in chunks
    const createChunks = chunkArray(createPayload, 500);
    for (const chunk of createChunks) {
      const rows = chunk.map(({ __meta, ...rest }) => rest);

      if (rows.length) {
        await prisma.address.createMany({
          data: rows,
          skipDuplicates: false,
        });

        summary.created += rows.length;

        for (const item of chunk) {
          summary.results.push({
            index: item.__meta.index,
            csvUserId: item.__meta.csvUserId,
            userId: item.userId,
            success: true,
            action: "created",
            message: "Address created successfully",
          });
        }
      }
    }

    // 6. update existing rows one by one
    // createMany supports bulk insert, but updateMany cannot update different rows with different data
    for (const item of updatePayload) {
      await prisma.address.update({
        where: { id: item.id },
        data: item.data,
      });

      summary.updated += 1;
      summary.results.push({
        index: item.meta.index,
        csvUserId: item.meta.csvUserId,
        userId: item.data.userId,
        success: true,
        action: "updated",
        message: "Address updated successfully",
      });
    }

    res.json({
      success: true,
      filename: req.file.originalname,
      meta: result.meta,
      summary,
    });
  } catch (err: any) {
    res.status(500).json({
      error: "Failed to parse/store CSV",
      detail: err?.message || String(err),
    });
  }
};

export const previewOrderCsvController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  if (!req.file?.buffer) {
    res.status(400).json({ error: "No file uploaded. Use field name 'file'." });
    return;
  }

  try {
    const delimiter = (req.query.delimiter as string) ?? ",";
    const result = await parseCSVBuffer(req.file.buffer, delimiter);
    const groupedRows = parseGroupedOrderCsvBuffer(req.file.buffer, delimiter);

    res.status(200).json({
      success: true,
      filename: req.file.originalname,
      meta: result.meta,
      data: groupedRows.length > 0 ? groupedRows : result.data,
    });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      message: err?.message || "Failed to preview CSV",
      data: null,
    });
  }
};

export const importRetailerOrderCsvController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  if (!req.file?.buffer) {
    res.status(400).json({ error: "No file uploaded. Use field name 'file'." });
    return;
  }

  try {
    const delimiter = (req.query.delimiter as string) ?? ",";
    const groupedRows = parseGroupedOrderCsvBuffer(req.file.buffer, delimiter);

    if (!groupedRows.length) {
      res.status(400).json({
        success: false,
        message: "CSV format not supported for retailer import",
        data: null,
      });
      return;
    }

    const retailerRole = await prisma.role.findFirst({
      where: { name: { equals: "RETAILER", mode: "insensitive" } },
      select: { id: true, name: true },
    });

    if (!retailerRole) {
      res.status(404).json({
        success: false,
        message: "RETAILER role not found",
        data: null,
      });
      return;
    }

    const productCatalog = await prisma.product.findMany({
      where: { status: "ACTIVE" as any },
      select: {
        id: true,
        name: true,
        variants: {
          where: { status: "ACTIVE" },
          select: {
            id: true,
            sku: true,
            variantValues: {
              select: {
                attributeValue: {
                  select: { name: true },
                },
              },
            },
          },
        },
      },
    });

    const results: Array<Record<string, unknown>> = [];

    for (const row of groupedRows) {
      const resolvedCreator = await findCreatorFromDsoRow({
        dsoContactNo: row.dsoContactNo,
      });
      const resolvedCreatorId = Number(resolvedCreator?.id ?? 0) || null;
      const retailerMobile = sanitizeMobile(row.contactNo);
      const displayName =
        normalizeImportedValue(row.farmerName) ??
        normalizeImportedValue(row.shopName) ??
        retailerMobile;

      if (!resolvedCreatorId) {
        results.push({
          dso: row.dso,
          dsoContactNo: row.dsoContactNo,
          createdBy: null,
          createdByName: null,
          farmerName: row.farmerName,
          shopName: row.shopName,
          contactNo: row.contactNo,
          deliveryAddress: row.deliveryAddress,
          status: "failed",
          message: `DSO user not found for contact ${row.dsoContactNo ?? "N/A"}`,
        });
        continue;
      }

      if (!retailerMobile || !displayName) {
        console.log("[importRetailerOrderCsv] skipped", {
          orderId: row.orderId,
          farmerName: row.farmerName,
          shopName: row.shopName,
          contactNo: row.contactNo,
          reason: "Retailer mobile or name missing",
        });
        results.push({
          dso: row.dso,
          dsoContactNo: row.dsoContactNo,
          createdBy: resolvedCreatorId,
          createdByName: resolvedCreator?.name ?? null,
          farmerName: row.farmerName,
          shopName: row.shopName,
          contactNo: row.contactNo,
          deliveryAddress: row.deliveryAddress,
          status: "skipped",
          message: "Retailer mobile or name missing",
        });
        continue;
      }

      const matchedItems = row.items
        .map((item) => resolveCatalogOrderItem(productCatalog, item))
        .filter((item) => item.success === true);
      const failedItems = row.items
        .map((item) => resolveCatalogOrderItem(productCatalog, item))
        .filter((item) => item.success === false);

      if (failedItems.length > 0 || matchedItems.length === 0) {
        console.log("[importRetailerOrderCsv] product-match-failed", {
          orderId: row.orderId,
          farmerName: row.farmerName,
          shopName: row.shopName,
          contactNo: retailerMobile,
          failedItems: failedItems.map((item) => item.message),
        });
        results.push({
          dso: row.dso,
          dsoContactNo: row.dsoContactNo,
          createdBy: resolvedCreatorId,
          createdByName: resolvedCreator?.name ?? null,
          farmerName: row.farmerName,
          shopName: row.shopName,
          contactNo: retailerMobile,
          deliveryAddress: row.deliveryAddress,
          status: "failed",
          message: failedItems.map((item) => item.message).join(", "),
          items: row.items,
        });
        continue;
      }

      const existingUser = await prisma.user.findFirst({
        where: {
          OR: [
            { mobile: retailerMobile },
            { mobile: `91${retailerMobile}` },
            { mobile: `+91${retailerMobile}` },
          ],
          deletedAt: null,
        },
        include: {
          role: { select: { id: true, name: true } },
          location: {
            select: {
              id: true,
              lat: true,
              long: true,
              fullAddress: true,
              state: true,
              district: true,
              pin: true,
            },
          },
        },
      });
      const geo = await forwardGeocode(
        row.deliveryAddress ??
          existingUser?.location?.fullAddress ??
          `${row.shopName ?? displayName}, ${row.district ?? ""}`,
      );

      const retailerContext = await runTransactionWithLocationSequenceRecovery(
        async (tx) => {
          let user = existingUser;

          if (!user) {
            const location = await tx.location.create({
              data: {
                fullAddress: geo.fullAddress ?? row.deliveryAddress ?? null,
                state: geo.state ?? row.district ?? null,
                district: geo.district ?? row.district ?? null,
                pin: geo.pin ?? null,
                lat:
                  geo.lat != null && Number.isFinite(Number(geo.lat))
                    ? Number(geo.lat)
                    : null,
                long:
                  geo.long != null && Number.isFinite(Number(geo.long))
                    ? Number(geo.long)
                    : null,
              },
            });

            user = await tx.user.create({
              data: {
                name: displayName,
                mobile: retailerMobile,
                roleId: retailerRole.id,
                createdBy: resolvedCreatorId,
                createdByUserId: resolvedCreatorId,
                status: "ACTIVE",
                source: "AGRONOMIST",
                isUserFormer: true,
                locationId: location.id,
              },
              include: {
                role: { select: { id: true, name: true } },
                location: {
                  select: {
                    id: true,
                    lat: true,
                    long: true,
                    fullAddress: true,
                    state: true,
                    district: true,
                    pin: true,
                  },
                },
              },
            });
          } else if (
            !user.location?.id &&
            (geo.fullAddress || row.deliveryAddress)
          ) {
            const location = await tx.location.create({
              data: {
                fullAddress:
                  geo.fullAddress ??
                  row.deliveryAddress ??
                  `${row.shopName ?? displayName}, ${row.district ?? ""}`,
                state: geo.state ?? row.district ?? null,
                district: geo.district ?? row.district ?? null,
                pin: geo.pin ?? null,
                lat:
                  geo.lat != null && Number.isFinite(Number(geo.lat))
                    ? Number(geo.lat)
                    : null,
                long:
                  geo.long != null && Number.isFinite(Number(geo.long))
                    ? Number(geo.long)
                    : null,
              },
            });

            user = await tx.user.update({
              where: { id: user.id },
              data: {
                locationId: location.id,
                ...(resolvedCreatorId
                  ? {
                      createdBy:
                        (user as any)?.createdBy == null
                          ? resolvedCreatorId
                          : undefined,
                      createdByUserId:
                        (user as any)?.createdByUserId == null
                          ? resolvedCreatorId
                          : undefined,
                    }
                  : {}),
              },
              include: {
                role: { select: { id: true, name: true } },
                location: {
                  select: {
                    id: true,
                    lat: true,
                    long: true,
                    fullAddress: true,
                    state: true,
                    district: true,
                    pin: true,
                  },
                },
              },
            });
          }

          let address = await tx.address.findFirst({
            where: { userId: user.id, isDefault: true },
            select: {
              id: true,
              address: true,
              stateName: true,
              district: true,
              city: true,
              pinCode: true,
              lat: true,
              long: true,
            },
          });

          if (!address) {
            address = await tx.address.create({
              data: {
                userId: user.id,
                fullName: displayName,
                mobile: retailerMobile,
                address: geo.fullAddress ?? row.deliveryAddress ?? "NA",
                landMark: row.shopName ?? null,
                city: geo.city ?? row.district ?? "NA",
                stateName: geo.state ?? "Uttar Pradesh",
                district: geo.district ?? row.district ?? null,
                village: row.shopName ?? null,
                pinCode: geo.pin ?? "000000",
                lat:
                  geo.lat != null && Number.isFinite(Number(geo.lat))
                    ? Number(geo.lat)
                    : null,
                long:
                  geo.long != null && Number.isFinite(Number(geo.long))
                    ? Number(geo.long)
                    : null,
                createdBy: Number(resolvedCreatorId ?? user.id),
                isDefault: true,
              },
              select: {
                id: true,
                address: true,
                stateName: true,
                district: true,
                city: true,
                pinCode: true,
                lat: true,
                long: true,
              },
            });
          }

          const normalizedShopName = normalizeImportedValue(row.shopName);
          if (normalizedShopName) {
            await tx.userDetails.upsert({
              where: { userId: user.id },
              update: {
                shopName: normalizedShopName,
              },
              create: {
                userId: user.id,
                shopName: normalizedShopName,
              },
            });
          }

          return { user, address };
        },
      );

      const orderResult = await createAdminDirectOrder({
        userId: retailerContext.user.id,
        addressId: retailerContext.address.id,
        items: matchedItems.map((item) => item.data),
        paymentMode: "COD",
        paymentStatus: "PENDING",
        isShippingApplicable: 1,
        walletDeduction: 0,
        createdBy: resolvedCreatorId,
      });

      let finalOrderData = orderResult.data;

      if (
        orderResult.status &&
        resolvedCreatorId &&
        Number((orderResult.data as any)?.id ?? 0) > 0
      ) {
        finalOrderData = await prisma.order.update({
          where: { id: Number((orderResult.data as any).id) },
          data: { createdBy: resolvedCreatorId },
        });
      }

      if (orderResult.status) {
        console.log("[importRetailerOrderCsv] order-created", {
          csvOrderId: row.orderId,
          retailerId: retailerContext.user.id,
          retailerName: retailerContext.user.name,
          orderId: (finalOrderData as any)?.id ?? null,
          orderCode: (finalOrderData as any)?.code ?? null,
          amount: (finalOrderData as any)?.totalAmount ?? null,
          createdBy: (finalOrderData as any)?.createdBy ?? null,
        });
      } else {
        console.log("[importRetailerOrderCsv] order-failed", {
          csvOrderId: row.orderId,
          retailerId: retailerContext.user.id,
          retailerName: retailerContext.user.name,
          message: orderResult.msg,
        });
      }

      results.push({
        dso: row.dso,
        dsoContactNo: row.dsoContactNo,
        createdBy: resolvedCreatorId,
        createdByName: resolvedCreator?.name ?? null,
        farmerName: row.farmerName,
        shopName: row.shopName,
        contactNo: retailerMobile,
        deliveryAddress:
          retailerContext.address.address ??
          row.deliveryAddress ??
          retailerContext.user.location?.fullAddress ??
          null,
        lat:
          retailerContext.address.lat ??
          retailerContext.user.location?.lat ??
          null,
        long:
          retailerContext.address.long ??
          retailerContext.user.location?.long ??
          null,
        retailerId: retailerContext.user.id,
        retailerRole: retailerContext.user.role?.name ?? retailerRole.name,
        status: orderResult.status ? "order_created" : "order_failed",
        order: finalOrderData,
        message: orderResult.msg,
        items: matchedItems.map((item) => ({
          csvProductName: item.data.matchedProductName,
          csvVariantName: item.data.matchedVariantName,
          quantity: item.data.quantity,
        })),
      });
    }

    res.status(200).json({
      success: true,
      filename: req.file.originalname,
      count: results.length,
      data: results,
    });
    return;
  } catch (err: any) {
    res.status(500).json({
      success: false,
      message: err?.message || "Failed to import retailer CSV",
      data: null,
    });
    return;
  }
};

export const importPpOrderCsvController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  if (!req.file?.buffer) {
    res.status(400).json({ error: "No file uploaded. Use field name 'file'." });
    return;
  }

  try {
    const delimiter = (req.query.delimiter as string) ?? ",";
    const groupedRows = parseGroupedPpOrderCsvBuffer(
      req.file.buffer,
      delimiter,
    );

    if (!groupedRows.length) {
      res.status(400).json({
        success: false,
        message: "CSV format not supported for PP import",
        data: null,
      });
      return;
    }

    const ppRole = await prisma.role.findFirst({
      where: { name: { equals: "PP", mode: "insensitive" } },
      select: { id: true, name: true },
    });
    const farmerRole = await prisma.role.findFirst({
      where: { name: { equals: "FARMER", mode: "insensitive" } },
      select: { id: true, name: true },
    });

    if (!ppRole || !farmerRole) {
      res.status(404).json({
        success: false,
        message: "PP or FARMER role not found",
        data: null,
      });
      return;
    }

    const productCatalog = await prisma.product.findMany({
      where: { status: "ACTIVE" as any },
      select: {
        id: true,
        name: true,
        variants: {
          where: { status: "ACTIVE" },
          select: {
            id: true,
            sku: true,
            variantValues: {
              select: {
                attributeValue: {
                  select: { name: true },
                },
              },
            },
          },
        },
      },
    });

    const results: Array<Record<string, unknown>> = [];

    for (const row of groupedRows) {
      const resolvedCreator = await findCreatorFromDsoRow({
        dsoName: row.dso,
        dsoContactNo: null,
      });
      const resolvedCreatorId = Number(resolvedCreator?.id ?? 0) || null;
      const ppMobile = sanitizeMobile(row.ppContactNo);
      const ppName = normalizeImportedValue(row.ppName) ?? ppMobile;
      const farmerMobile = sanitizeMobile(row.farmerContactNo);
      const farmerName = normalizeImportedValue(row.farmerName) ?? farmerMobile;

      if (!resolvedCreatorId) {
        results.push({
          dso: row.dso,
          dsoUserId: null,
          ppName: row.ppName,
          ppContactNo: row.ppContactNo,
          farmerName: row.farmerName,
          farmerContactNo: row.farmerContactNo,
          status: "failed",
          message: `DSO user not found for ${row.dso ?? "N/A"}`,
        });
        continue;
      }

      if (!ppMobile || !ppName) {
        results.push({
          dso: row.dso,
          dsoUserId: resolvedCreatorId,
          ppName: row.ppName,
          ppContactNo: row.ppContactNo,
          farmerName: row.farmerName,
          farmerContactNo: row.farmerContactNo,
          status: "skipped",
          message: "PP mobile or name missing",
        });
        continue;
      }

      if (!farmerMobile || !farmerName) {
        results.push({
          dso: row.dso,
          dsoUserId: resolvedCreatorId,
          ppName: row.ppName,
          ppContactNo: row.ppContactNo,
          farmerName: row.farmerName,
          farmerContactNo: row.farmerContactNo,
          status: "skipped",
          message: "Farmer mobile or name missing",
        });
        continue;
      }

      const matchedItems = row.items
        .map((item) => resolveCatalogOrderItem(productCatalog, item))
        .filter((item) => item.success === true);
      const failedItems = row.items
        .map((item) => resolveCatalogOrderItem(productCatalog, item))
        .filter((item) => item.success === false);

      if (failedItems.length > 0 || matchedItems.length === 0) {
        results.push({
          dso: row.dso,
          dsoUserId: resolvedCreatorId,
          ppName: row.ppName,
          ppContactNo: row.ppContactNo,
          farmerName: row.farmerName,
          farmerContactNo: row.farmerContactNo,
          status: "failed",
          message: failedItems.map((item) => item.message).join(", "),
          items: row.items,
        });
        continue;
      }

      const existingPpUser = await prisma.user.findFirst({
        where: {
          OR: [
            { mobile: ppMobile },
            { mobile: `91${ppMobile}` },
            { mobile: `+91${ppMobile}` },
          ],
          deletedAt: null,
        },
        include: {
          role: { select: { id: true, name: true } },
          location: {
            select: {
              id: true,
              lat: true,
              long: true,
              fullAddress: true,
              state: true,
              district: true,
              pin: true,
            },
          },
        },
      });

      if (existingPpUser && existingPpUser.role?.name?.toUpperCase() !== "PP") {
        results.push({
          dso: row.dso,
          dsoUserId: resolvedCreatorId,
          ppName: row.ppName,
          ppContactNo: row.ppContactNo,
          farmerName: row.farmerName,
          farmerContactNo: farmerMobile,
          status: "failed",
          message: `User already exists with role ${existingPpUser.role?.name ?? "UNKNOWN"}`,
        });
        continue;
      }

      const ppGeo = await forwardGeocode(
        row.ppAddress ??
          existingPpUser?.location?.fullAddress ??
          `${ppName ?? ""}, ${row.district ?? ""}`,
      );
      const existingFarmerUser = await prisma.user.findFirst({
        where: {
          OR: [
            { mobile: farmerMobile },
            { mobile: `91${farmerMobile}` },
            { mobile: `+91${farmerMobile}` },
          ],
          deletedAt: null,
        },
        include: {
          role: { select: { id: true, name: true } },
          location: {
            select: {
              id: true,
              lat: true,
              long: true,
              fullAddress: true,
              state: true,
              district: true,
              pin: true,
            },
          },
        },
      });

      if (
        existingFarmerUser &&
        !["FARMER", "PP"].includes(
          String(existingFarmerUser.role?.name ?? "").toUpperCase(),
        )
      ) {
        results.push({
          dso: row.dso,
          dsoUserId: resolvedCreatorId,
          ppName: row.ppName,
          ppContactNo: row.ppContactNo,
          farmerName: row.farmerName,
          farmerContactNo: farmerMobile,
          status: "failed",
          message: `Farmer contact already exists with role ${existingFarmerUser.role?.name ?? "UNKNOWN"}`,
        });
        continue;
      }

      const farmerGeo = await forwardGeocode(
        row.deliveryAddress ??
          existingFarmerUser?.location?.fullAddress ??
          `${farmerName ?? ""}, ${row.district ?? ""}`,
      );
      const normalizedDeliveryAddress =
        normalizeImportedValue(row.deliveryAddress) ??
        existingFarmerUser?.location?.fullAddress ??
        null;
      const extractedPinCode = normalizedDeliveryAddress
        ? extractPinCodeFromAddress(normalizedDeliveryAddress)
        : null;
      const extractedBlock = normalizedDeliveryAddress
        ? extractBlockFromAddress(normalizedDeliveryAddress)
        : null;
      const extractedVillage = normalizedDeliveryAddress
        ? extractVillageFromAddress(normalizedDeliveryAddress)
        : null;
      const resolvedDistrict =
        farmerGeo.district ?? normalizeImportedValue(row.district) ?? null;
      const resolvedState = farmerGeo.state ?? "Uttar Pradesh";
      const resolvedPinCode = farmerGeo.pin ?? extractedPinCode ?? "000000";
      const resolvedBlock = extractedBlock ?? null;
      const resolvedVillage = extractedVillage ?? null;
      const resolvedCity =
        farmerGeo.city ?? resolvedVillage ?? resolvedDistrict ?? "NA";

      const context = await runTransactionWithLocationSequenceRecovery(
        async (tx) => {
          let ppUser = existingPpUser;

          if (!ppUser) {
            const location = await tx.location.create({
              data: {
                fullAddress: ppGeo.fullAddress ?? row.ppAddress ?? null,
                state: ppGeo.state ?? row.district ?? null,
                district: ppGeo.district ?? row.district ?? null,
                pin: ppGeo.pin ?? null,
                lat:
                  ppGeo.lat != null && Number.isFinite(Number(ppGeo.lat))
                    ? Number(ppGeo.lat)
                    : null,
                long:
                  ppGeo.long != null && Number.isFinite(Number(ppGeo.long))
                    ? Number(ppGeo.long)
                    : null,
              },
            });

            ppUser = await tx.user.create({
              data: {
                name: ppName,
                mobile: ppMobile,
                roleId: ppRole.id,
                createdBy: resolvedCreatorId,
                createdByUserId: resolvedCreatorId,
                status: "ACTIVE",
                source: "PP",
                isUserFormer: true,
                locationId: location.id,
              },
              include: {
                role: { select: { id: true, name: true } },
                location: {
                  select: {
                    id: true,
                    lat: true,
                    long: true,
                    fullAddress: true,
                    state: true,
                    district: true,
                    pin: true,
                  },
                },
              },
            });
          } else if (
            !ppUser.location?.id &&
            (ppGeo.fullAddress || row.ppAddress)
          ) {
            const location = await tx.location.create({
              data: {
                fullAddress:
                  ppGeo.fullAddress ??
                  row.ppAddress ??
                  `${ppName ?? ""}, ${row.district ?? ""}`,
                state: ppGeo.state ?? row.district ?? null,
                district: ppGeo.district ?? row.district ?? null,
                pin: ppGeo.pin ?? null,
                lat:
                  ppGeo.lat != null && Number.isFinite(Number(ppGeo.lat))
                    ? Number(ppGeo.lat)
                    : null,
                long:
                  ppGeo.long != null && Number.isFinite(Number(ppGeo.long))
                    ? Number(ppGeo.long)
                    : null,
              },
            });

            ppUser = await tx.user.update({
              where: { id: ppUser.id },
              data: {
                locationId: location.id,
                createdBy:
                  (ppUser as any)?.createdBy == null
                    ? resolvedCreatorId
                    : undefined,
                createdByUserId:
                  (ppUser as any)?.createdByUserId == null
                    ? resolvedCreatorId
                    : undefined,
              },
              include: {
                role: { select: { id: true, name: true } },
                location: {
                  select: {
                    id: true,
                    lat: true,
                    long: true,
                    fullAddress: true,
                    state: true,
                    district: true,
                    pin: true,
                  },
                },
              },
            });
          }

          let ppAddress = await tx.address.findFirst({
            where: { userId: ppUser.id, isDefault: true },
            select: {
              id: true,
              address: true,
              stateName: true,
              district: true,
              city: true,
              pinCode: true,
              lat: true,
              long: true,
            },
          });

          if (!ppAddress) {
            ppAddress = await tx.address.create({
              data: {
                userId: ppUser.id,
                fullName: ppName,
                mobile: ppMobile,
                address: ppGeo.fullAddress ?? row.ppAddress ?? "NA",
                landMark: null,
                city: ppGeo.city ?? row.district ?? "NA",
                stateName: ppGeo.state ?? "Uttar Pradesh",
                district: ppGeo.district ?? row.district ?? null,
                village: null,
                pinCode: ppGeo.pin ?? "000000",
                lat:
                  ppGeo.lat != null && Number.isFinite(Number(ppGeo.lat))
                    ? Number(ppGeo.lat)
                    : null,
                long:
                  ppGeo.long != null && Number.isFinite(Number(ppGeo.long))
                    ? Number(ppGeo.long)
                    : null,
                createdBy: resolvedCreatorId,
                isDefault: true,
              },
              select: {
                id: true,
                address: true,
                stateName: true,
                district: true,
                city: true,
                pinCode: true,
                lat: true,
                long: true,
              },
            });
          }

          await tx.userDetails.upsert({
            where: { userId: ppUser.id },
            update: { shopName: ppName },
            create: { userId: ppUser.id, shopName: ppName },
          });

          let farmerUser = existingFarmerUser;

          if (!farmerUser) {
            const existingFarmerInTx = await tx.user.findFirst({
              where: {
                OR: [
                  { mobile: farmerMobile },
                  { mobile: `91${farmerMobile}` },
                  { mobile: `+91${farmerMobile}` },
                ],
              },
              include: {
                role: { select: { id: true, name: true } },
                location: {
                  select: {
                    id: true,
                    lat: true,
                    long: true,
                    fullAddress: true,
                    state: true,
                    district: true,
                    pin: true,
                  },
                },
              },
            });

            if (
              existingFarmerInTx &&
              !["FARMER", "PP"].includes(
                String(existingFarmerInTx.role?.name ?? "").toUpperCase(),
              )
            ) {
              throw new Error(
                `Farmer contact already exists with role ${existingFarmerInTx.role?.name ?? "UNKNOWN"}`,
              );
            }

            if (existingFarmerInTx) {
              farmerUser = existingFarmerInTx;
            }
          }

          if (!farmerUser) {
            const location = await tx.location.create({
              data: {
                fullAddress:
                  farmerGeo.fullAddress ?? normalizedDeliveryAddress ?? null,
                state: resolvedState,
                district: resolvedDistrict,
                block: resolvedBlock,
                village: resolvedVillage,
                pin: resolvedPinCode,
                lat:
                  farmerGeo.lat != null &&
                  Number.isFinite(Number(farmerGeo.lat))
                    ? Number(farmerGeo.lat)
                    : null,
                long:
                  farmerGeo.long != null &&
                  Number.isFinite(Number(farmerGeo.long))
                    ? Number(farmerGeo.long)
                    : null,
              },
            });

            farmerUser = await tx.user.create({
              data: {
                name: farmerName,
                mobile: farmerMobile,
                roleId: farmerRole.id,
                createdBy: ppUser.id,
                createdByUserId: ppUser.id,
                status: "ACTIVE",
                source: "PP",
                isUserFormer: true,
                locationId: location.id,
              },
              include: {
                role: { select: { id: true, name: true } },
                location: {
                  select: {
                    id: true,
                    lat: true,
                    long: true,
                    fullAddress: true,
                    state: true,
                    district: true,
                    pin: true,
                  },
                },
              },
            });
          } else if (
            !farmerUser.location?.id &&
            (farmerGeo.fullAddress || row.deliveryAddress)
          ) {
            const location = await tx.location.create({
              data: {
                fullAddress:
                  farmerGeo.fullAddress ??
                  normalizedDeliveryAddress ??
                  `${farmerName ?? ""}, ${row.district ?? ""}`,
                state: resolvedState,
                district: resolvedDistrict,
                block: resolvedBlock,
                village: resolvedVillage,
                pin: resolvedPinCode,
                lat:
                  farmerGeo.lat != null &&
                  Number.isFinite(Number(farmerGeo.lat))
                    ? Number(farmerGeo.lat)
                    : null,
                long:
                  farmerGeo.long != null &&
                  Number.isFinite(Number(farmerGeo.long))
                    ? Number(farmerGeo.long)
                    : null,
              },
            });

            farmerUser = await tx.user.update({
              where: { id: farmerUser.id },
              data: {
                locationId: location.id,
                createdBy:
                  (farmerUser as any)?.createdBy == null
                    ? ppUser.id
                    : undefined,
                createdByUserId:
                  (farmerUser as any)?.createdByUserId == null
                    ? ppUser.id
                    : undefined,
              },
              include: {
                role: { select: { id: true, name: true } },
                location: {
                  select: {
                    id: true,
                    lat: true,
                    long: true,
                    fullAddress: true,
                    state: true,
                    district: true,
                    pin: true,
                  },
                },
              },
            });
          } else if (farmerUser.location?.id) {
            await tx.location.update({
              where: { id: farmerUser.location.id },
              data: {
                fullAddress:
                  farmerGeo.fullAddress ??
                  normalizedDeliveryAddress ??
                  farmerUser.location.fullAddress,
                state: resolvedState,
                district: resolvedDistrict,
                block: resolvedBlock,
                village: resolvedVillage,
                pin: resolvedPinCode,
                lat:
                  farmerGeo.lat != null &&
                  Number.isFinite(Number(farmerGeo.lat))
                    ? Number(farmerGeo.lat)
                    : farmerUser.location.lat,
                long:
                  farmerGeo.long != null &&
                  Number.isFinite(Number(farmerGeo.long))
                    ? Number(farmerGeo.long)
                    : farmerUser.location.long,
              },
            });
          }

          let farmerAddress = await tx.address.findFirst({
            where: { userId: farmerUser.id, isDefault: true },
            select: {
              id: true,
              address: true,
              stateName: true,
              district: true,
              city: true,
              pinCode: true,
              lat: true,
              long: true,
            },
          });

          if (!farmerAddress) {
            farmerAddress = await tx.address.create({
              data: {
                userId: farmerUser.id,
                fullName: farmerName,
                mobile: farmerMobile,
                address: farmerGeo.fullAddress ?? row.deliveryAddress ?? "NA",
                landMark: null,
                city: farmerGeo.city ?? row.district ?? "NA",
                stateName: farmerGeo.state ?? "Uttar Pradesh",
                district: farmerGeo.district ?? row.district ?? null,
                village: null,
                pinCode: farmerGeo.pin ?? "000000",
                lat:
                  farmerGeo.lat != null &&
                  Number.isFinite(Number(farmerGeo.lat))
                    ? Number(farmerGeo.lat)
                    : null,
                long:
                  farmerGeo.long != null &&
                  Number.isFinite(Number(farmerGeo.long))
                    ? Number(farmerGeo.long)
                    : null,
                createdBy: ppUser.id,
                isDefault: true,
              },
              select: {
                id: true,
                address: true,
                stateName: true,
                district: true,
                city: true,
                pinCode: true,
                lat: true,
                long: true,
              },
            });
          }

          return { ppUser, ppAddress, farmerUser, farmerAddress };
        },
      );

      let orderResult = await createAdminDirectOrder({
        userId: context.farmerUser.id,
        addressId: context.farmerAddress.id,
        items: matchedItems.map((item) => item.data),
        paymentMode: "COD",
        paymentStatus: "PENDING",
        isShippingApplicable: 1,
        walletDeduction: 0,
        createdBy: context.ppUser.id,
      });

      if (
        orderResult.status &&
        Number((orderResult.data as any)?.id ?? 0) > 0
      ) {
        orderResult = {
          ...orderResult,
          data: await prisma.order.update({
            where: { id: Number((orderResult.data as any).id) },
            data: { createdBy: context.ppUser.id },
          }),
        };
      }

      results.push({
        dso: row.dso,
        dsoUserId: resolvedCreatorId,
        ppName: row.ppName,
        ppContactNo: row.ppContactNo,
        ppUserId: context.ppUser.id,
        farmerName: row.farmerName,
        farmerContactNo: farmerMobile,
        farmerUserId: context.farmerUser.id,
        status: orderResult.status ? "order_created" : "order_failed",
        order: orderResult.data,
        message: orderResult.msg,
        items: matchedItems.map((item) => ({
          csvProductName: item.data.matchedProductName,
          csvVariantName: item.data.matchedVariantName,
          quantity: item.data.quantity,
        })),
      });
    }

    res.status(200).json({
      success: true,
      filename: req.file.originalname,
      count: results.length,
      data: results,
    });
    return;
  } catch (err: any) {
    res.status(500).json({
      success: false,
      message: err?.message || "Failed to import PP orders CSV",
      data: null,
    });
    return;
  }
};

export const importFarmerOrderCsvController = async (
  req: Request,
  res: Response,
): Promise<void> => {
  if (!req.file?.buffer) {
    res.status(400).json({ error: "No file uploaded. Use field name 'file'." });
    return;
  }

  try {
    const delimiter = (req.query.delimiter as string) ?? ",";
    const groupedRows = parseGroupedFarmerOrderCsvBuffer(
      req.file.buffer,
      delimiter,
    );

    if (!groupedRows.length) {
      res.status(400).json({
        success: false,
        message: "CSV format not supported for farmer import",
        data: null,
      });
      return;
    }

    const farmerRole = await prisma.role.findFirst({
      where: { name: { equals: "FARMER", mode: "insensitive" } },
      select: { id: true, name: true },
    });
    const agronomistRole = await prisma.role.findFirst({
      where: { name: { equals: "AGRONOMIST", mode: "insensitive" } },
      select: { id: true, name: true },
    });

    if (!farmerRole || !agronomistRole) {
      res.status(404).json({
        success: false,
        message: "FARMER or AGRONOMIST role not found",
        data: null,
      });
      return;
    }

    const productCatalog = await prisma.product.findMany({
      where: { status: "ACTIVE" as any },
      select: {
        id: true,
        name: true,
        variants: {
          where: { status: "ACTIVE" },
          select: {
            id: true,
            sku: true,
            variantValues: {
              select: {
                attributeValue: {
                  select: { name: true },
                },
              },
            },
          },
        },
      },
    });

    const results: Array<Record<string, unknown>> = [];

    for (const row of groupedRows) {
      const importedOrderDate = parseImportedOrderDate(row.date);
      const shouldMarkDelivered =
        shouldMarkImportedOrderDelivered(importedOrderDate);
      const agentMobile = sanitizeMobile(row.dsoContactNo);
      const agentName = normalizeImportedValue(row.dso) ?? agentMobile;
      const farmerMobile = sanitizeMobile(row.farmerContactNo);
      const farmerName = normalizeImportedValue(row.farmerName) ?? farmerMobile;

      if (!agentMobile || !agentName) {
        results.push({
          dso: row.dso,
          dsoContactNo: row.dsoContactNo,
          farmerName: row.farmerName,
          farmerContactNo: row.farmerContactNo,
          status: "failed",
          message: "Sales agent mobile or name missing",
        });
        continue;
      }

      if (!farmerMobile || !farmerName) {
        results.push({
          dso: row.dso,
          dsoContactNo: row.dsoContactNo,
          farmerName: row.farmerName,
          farmerContactNo: row.farmerContactNo,
          status: "skipped",
          message: "Farmer mobile or name missing",
        });
        continue;
      }

      const existingAgentUser = await prisma.user.findFirst({
        where: {
          OR: [
            { mobile: agentMobile },
            { mobile: `91${agentMobile}` },
            { mobile: `+91${agentMobile}` },
          ],
          deletedAt: null,
        },
        include: {
          role: { select: { id: true, name: true } },
          location: {
            select: {
              id: true,
              lat: true,
              long: true,
              fullAddress: true,
              state: true,
              district: true,
              pin: true,
            },
          },
        },
      });

      const existingFarmerUser = await prisma.user.findFirst({
        where: {
          OR: [
            { mobile: farmerMobile },
            { mobile: `91${farmerMobile}` },
            { mobile: `+91${farmerMobile}` },
          ],
          deletedAt: null,
        },
        include: {
          role: { select: { id: true, name: true } },
          location: {
            select: {
              id: true,
              lat: true,
              long: true,
              fullAddress: true,
              state: true,
              district: true,
              pin: true,
            },
          },
        },
      });

      const farmerGeo = await forwardGeocode(
        row.deliveryAddress ??
          existingFarmerUser?.location?.fullAddress ??
          `${farmerName ?? ""}, ${row.district ?? ""}`,
      );
      const normalizedDeliveryAddress =
        normalizeImportedValue(row.deliveryAddress) ??
        existingFarmerUser?.location?.fullAddress ??
        null;
      const extractedPinCode = normalizedDeliveryAddress
        ? extractPinCodeFromAddress(normalizedDeliveryAddress)
        : null;
      const extractedBlock = normalizedDeliveryAddress
        ? extractBlockFromAddress(normalizedDeliveryAddress)
        : null;
      const extractedVillage = normalizedDeliveryAddress
        ? extractVillageFromAddress(normalizedDeliveryAddress)
        : null;
      const extractedDistrict = normalizedDeliveryAddress
        ? extractDistrictFromAddress(normalizedDeliveryAddress)
        : null;
      const resolvedDistrict =
        normalizeImportedValue(row.district) ??
        extractedDistrict ??
        farmerGeo.district ??
        null;
      const resolvedState =
        normalizeImportedValue(row.state) ?? farmerGeo.state ?? "Uttar Pradesh";
      const resolvedPinCode =
        normalizeImportedValue(row.pinCode) ??
        farmerGeo.pin ??
        extractedPinCode ??
        "000000";
      const resolvedBlock =
        normalizeImportedValue(row.post) ?? extractedBlock ?? null;
      const resolvedVillage =
        normalizeImportedValue(row.village) ?? extractedVillage ?? null;
      const resolvedCity =
        farmerGeo.city ?? resolvedVillage ?? resolvedDistrict ?? "NA";

      const context = await runTransactionWithLocationSequenceRecovery(
        async (tx) => {
          let agentUser = existingAgentUser;

          if (!agentUser) {
            agentUser = await tx.user.create({
              data: {
                name: agentName,
                mobile: agentMobile,
                roleId: agronomistRole.id,
                status: "ACTIVE",
                source: "AGRONOMIST",
                isUserFormer: true,
              },
              include: {
                role: { select: { id: true, name: true } },
                location: {
                  select: {
                    id: true,
                    lat: true,
                    long: true,
                    fullAddress: true,
                    state: true,
                    district: true,
                    pin: true,
                  },
                },
              },
            });
          } else if (
            String(agentUser.role?.name ?? "").toUpperCase() !== "AGRONOMIST"
          ) {
            agentUser = await tx.user.update({
              where: { id: agentUser.id },
              data: {
                roleId: agronomistRole.id,
                source: "AGRONOMIST",
                isUserFormer: true,
              },
              include: {
                role: { select: { id: true, name: true } },
                location: {
                  select: {
                    id: true,
                    lat: true,
                    long: true,
                    fullAddress: true,
                    state: true,
                    district: true,
                    pin: true,
                  },
                },
              },
            });
          }

          let farmerUser = existingFarmerUser;

          if (!farmerUser) {
            const existingFarmerInTx = await tx.user.findFirst({
              where: {
                OR: [
                  { mobile: farmerMobile },
                  { mobile: `91${farmerMobile}` },
                  { mobile: `+91${farmerMobile}` },
                ],
              },
              include: {
                role: { select: { id: true, name: true } },
                location: {
                  select: {
                    id: true,
                    lat: true,
                    long: true,
                    fullAddress: true,
                    state: true,
                    district: true,
                    pin: true,
                  },
                },
              },
            });

            if (
              existingFarmerInTx &&
              String(existingFarmerInTx.role?.name ?? "").toUpperCase() !==
                "FARMER"
            ) {
              farmerUser = await tx.user.update({
                where: { id: existingFarmerInTx.id },
                data: {
                  roleId: farmerRole.id,
                  createdBy:
                    (existingFarmerInTx as any)?.createdBy == null
                      ? agentUser.id
                      : undefined,
                  createdByUserId:
                    (existingFarmerInTx as any)?.createdByUserId == null
                      ? agentUser.id
                      : undefined,
                  source: "AGRONOMIST",
                  isUserFormer: true,
                },
                include: {
                  role: { select: { id: true, name: true } },
                  location: {
                    select: {
                      id: true,
                      lat: true,
                      long: true,
                      fullAddress: true,
                      state: true,
                      district: true,
                      pin: true,
                    },
                  },
                },
              });
            }

            if (existingFarmerInTx && !farmerUser) {
              farmerUser = existingFarmerInTx;
            }
          }

          if (!farmerUser) {
            const farmerLocationData = {
              fullAddress:
                farmerGeo.fullAddress ?? normalizedDeliveryAddress ?? null,
              state: resolvedState,
              district: resolvedDistrict,
              block: resolvedBlock,
              village: resolvedVillage,
              pin: resolvedPinCode,
              lat:
                farmerGeo.lat != null && Number.isFinite(Number(farmerGeo.lat))
                  ? Number(farmerGeo.lat)
                  : null,
              long:
                farmerGeo.long != null &&
                Number.isFinite(Number(farmerGeo.long))
                  ? Number(farmerGeo.long)
                  : null,
            };
            logDbPayloadBeforeSave("importFarmerOrderCsv.location.create", {
              row,
              farmerMobile,
              data: farmerLocationData,
            });
            const location = await tx.location.create({
              data: farmerLocationData,
            });

            farmerUser = await tx.user.create({
              data: {
                name: farmerName,
                mobile: farmerMobile,
                roleId: farmerRole.id,
                createdBy: agentUser.id,
                createdByUserId: agentUser.id,
                status: "ACTIVE",
                source: "AGRONOMIST",
                isUserFormer: true,
                locationId: location.id,
              },
              include: {
                role: { select: { id: true, name: true } },
                location: {
                  select: {
                    id: true,
                    lat: true,
                    long: true,
                    fullAddress: true,
                    state: true,
                    district: true,
                    pin: true,
                  },
                },
              },
            });
          } else if (
            !farmerUser.location?.id &&
            (farmerGeo.fullAddress || row.deliveryAddress)
          ) {
            const farmerLocationData = {
              fullAddress:
                farmerGeo.fullAddress ??
                normalizedDeliveryAddress ??
                `${farmerName ?? ""}, ${row.district ?? ""}`,
              state: resolvedState,
              district: resolvedDistrict,
              block: resolvedBlock,
              village: resolvedVillage,
              pin: resolvedPinCode,
              lat:
                farmerGeo.lat != null && Number.isFinite(Number(farmerGeo.lat))
                  ? Number(farmerGeo.lat)
                  : null,
              long:
                farmerGeo.long != null &&
                Number.isFinite(Number(farmerGeo.long))
                  ? Number(farmerGeo.long)
                  : null,
            };
            logDbPayloadBeforeSave(
              "importFarmerOrderCsv.location.create.for-existing-user",
              {
                row,
                farmerUserId: farmerUser.id,
                data: farmerLocationData,
              },
            );
            const location = await tx.location.create({
              data: farmerLocationData,
            });

            farmerUser = await tx.user.update({
              where: { id: farmerUser.id },
              data: {
                locationId: location.id,
                createdBy:
                  (farmerUser as any)?.createdBy == null
                    ? agentUser.id
                    : undefined,
                createdByUserId:
                  (farmerUser as any)?.createdByUserId == null
                    ? agentUser.id
                    : undefined,
                roleId: farmerRole.id,
                source: "AGRONOMIST",
                isUserFormer: true,
              },
              include: {
                role: { select: { id: true, name: true } },
                location: {
                  select: {
                    id: true,
                    lat: true,
                    long: true,
                    fullAddress: true,
                    state: true,
                    district: true,
                    pin: true,
                  },
                },
              },
            });
          } else if (farmerUser.location?.id) {
            const farmerLocationData = {
              fullAddress:
                farmerGeo.fullAddress ??
                normalizedDeliveryAddress ??
                farmerUser.location.fullAddress,
              state: resolvedState,
              district: resolvedDistrict,
              block: resolvedBlock,
              village: resolvedVillage,
              pin: resolvedPinCode,
              lat:
                farmerGeo.lat != null && Number.isFinite(Number(farmerGeo.lat))
                  ? Number(farmerGeo.lat)
                  : farmerUser.location.lat,
              long:
                farmerGeo.long != null &&
                Number.isFinite(Number(farmerGeo.long))
                  ? Number(farmerGeo.long)
                  : farmerUser.location.long,
            };
            logDbPayloadBeforeSave("importFarmerOrderCsv.location.update", {
              row,
              farmerUserId: farmerUser.id,
              locationId: farmerUser.location.id,
              data: farmerLocationData,
            });
            await tx.location.update({
              where: { id: farmerUser.location.id },
              data: farmerLocationData,
            });
          }

          let farmerAddress = await tx.address.findFirst({
            where: { userId: farmerUser.id, isDefault: true },
            select: {
              id: true,
              address: true,
              stateName: true,
              district: true,
              block: true,
              village: true,
              city: true,
              pinCode: true,
              lat: true,
              long: true,
            },
          });

          const farmerAddressData = {
            fullName: farmerName,
            mobile: farmerMobile,
            address: farmerGeo.fullAddress ?? normalizedDeliveryAddress ?? "NA",
            landMark: null,
            city: resolvedCity,
            stateName: resolvedState,
            district: resolvedDistrict,
            block: resolvedBlock,
            village: resolvedVillage,
            pinCode: resolvedPinCode,
            lat:
              farmerGeo.lat != null && Number.isFinite(Number(farmerGeo.lat))
                ? Number(farmerGeo.lat)
                : null,
            long:
              farmerGeo.long != null && Number.isFinite(Number(farmerGeo.long))
                ? Number(farmerGeo.long)
                : null,
            createdBy: agentUser.id,
          };

          if (!farmerAddress) {
            logDbPayloadBeforeSave("importFarmerOrderCsv.address.create", {
              row,
              farmerUserId: farmerUser.id,
              data: {
                userId: farmerUser.id,
                ...farmerAddressData,
                isDefault: true,
              },
            });
            farmerAddress = await tx.address.create({
              data: {
                userId: farmerUser.id,
                ...farmerAddressData,
                isDefault: true,
              },
              select: {
                id: true,
                address: true,
                stateName: true,
                district: true,
                block: true,
                village: true,
                city: true,
                pinCode: true,
                lat: true,
                long: true,
              },
            });
          } else {
            logDbPayloadBeforeSave("importFarmerOrderCsv.address.update", {
              row,
              farmerUserId: farmerUser.id,
              addressId: farmerAddress.id,
              data: farmerAddressData,
            });
            farmerAddress = await tx.address.update({
              where: { id: farmerAddress.id },
              data: farmerAddressData,
              select: {
                id: true,
                address: true,
                stateName: true,
                district: true,
                block: true,
                village: true,
                city: true,
                pinCode: true,
                lat: true,
                long: true,
              },
            });
          }

          return { agentUser, farmerUser, farmerAddress };
        },
      );

      const resolvedItems = row.items.map((item) =>
        resolveCatalogOrderItem(productCatalog, item),
      );
      const matchedItems = resolvedItems.filter(
        (item) => item.success === true,
      );
      const failedItems = resolvedItems.filter(
        (item) => item.success === false,
      );

      let orderResult:
        | {
            status: boolean;
            statusCode: number;
            msg: string;
            data: any;
          }
        | undefined;

      if (failedItems.length > 0 || matchedItems.length === 0) {
        orderResult = {
          status: false,
          statusCode: 400,
          msg:
            failedItems.map((item) => item.message).join(", ") ||
            "No valid order items found",
          data: null,
        };
      } else {
        const orderItemsWithCsvPrice = applyOrderValueToMatchedItems(
          matchedItems,
          row.orderValue,
        );
        const normalizedPaymentMode = String(
          row.paymentMode ?? "COD",
        ).toUpperCase();
        const resolvedPaymentMode =
          normalizedPaymentMode.includes("PREPAID") ||
          normalizedPaymentMode.includes("ONLINE")
            ? "PREPAID"
            : "COD";
        const existingOrderByCsvId = row.orderId
          ? await prisma.order.findFirst({
              where: {
                code: row.orderId,
              } as any,
              select: {
                id: true,
                code: true,
                addressId: true,
                userId: true,
                createdBy: true,
                source: true,
              },
            })
          : null;

        if (existingOrderByCsvId) {
          logDbPayloadBeforeSave("importFarmerOrderCsv.order.update-address", {
            row,
            orderId: existingOrderByCsvId.id,
            orderCode: existingOrderByCsvId.code,
            data: {
              userId: context.farmerUser.id,
              addressId: context.farmerAddress.id,
              shippingAddress: context.farmerAddress,
              billingAddress: context.farmerAddress,
              createdBy: context.agentUser.id,
              paymentMode: resolvedPaymentMode,
              ...(importedOrderDate ? { createdAt: importedOrderDate } : {}),
              ...(shouldMarkDelivered
                ? {
                    status: "DELIVERED",
                    confirmedAt: importedOrderDate ?? new Date(),
                  }
                : {}),
            },
          });

          const updatedOrder = await prisma.order.update({
            where: { id: existingOrderByCsvId.id },
            data: {
              userId: context.farmerUser.id,
              addressId: context.farmerAddress.id,
              shippingAddress: context.farmerAddress as any,
              billingAddress: context.farmerAddress as any,
              createdBy: context.agentUser.id,
              paymentMode: resolvedPaymentMode,
              ...(importedOrderDate ? { createdAt: importedOrderDate } : {}),
              ...(shouldMarkDelivered
                ? {
                    status: "DELIVERED",
                    confirmedAt: importedOrderDate ?? new Date(),
                  }
                : {}),
            } as any,
          });

          if (shouldMarkDelivered) {
            const existingDeliveredStatus = await prisma.orderStatus.findFirst({
              where: {
                orderId: updatedOrder.id,
                status: "delivered",
              },
              select: { id: true },
            });

            if (!existingDeliveredStatus) {
              await prisma.orderStatus.create({
                data: {
                  orderId: updatedOrder.id,
                  status: "delivered",
                  date: importedOrderDate ?? new Date(),
                },
              });
            }
          }

          orderResult = {
            status: true,
            statusCode: 200,
            msg: "Existing order address updated",
            data: updatedOrder,
          };
        } else {
          logDbPayloadBeforeSave("importFarmerOrderCsv.order.create", {
            row,
            userId: context.farmerUser.id,
            addressId: context.farmerAddress.id,
            createdBy: context.agentUser.id,
            items: orderItemsWithCsvPrice,
            paymentMode: resolvedPaymentMode,
            paymentStatus: "PENDING",
            isShippingApplicable: 1,
            walletDeduction: 0,
            ...(importedOrderDate ? { createdAt: importedOrderDate } : {}),
            ...(shouldMarkDelivered
              ? {
                  status: "DELIVERED",
                  confirmedAt: importedOrderDate ?? new Date(),
                }
              : {}),
          });
          orderResult = await createAdminDirectOrder({
            userId: context.farmerUser.id,
            addressId: context.farmerAddress.id,
            items: orderItemsWithCsvPrice,
            paymentMode: resolvedPaymentMode,
            paymentStatus: "PENDING",
            isShippingApplicable: 1,
            walletDeduction: 0,
            createdBy: context.agentUser.id,
            status: shouldMarkDelivered ? "DELIVERED" : "PENDING",
            createdAt: importedOrderDate,
            confirmedAt: shouldMarkDelivered
              ? (importedOrderDate ?? new Date())
              : null,
          });

          if (
            orderResult.status &&
            context.agentUser.id &&
            Number((orderResult.data as any)?.id ?? 0) > 0
          ) {
            orderResult = {
              ...orderResult,
              data: await prisma.order.update({
                where: { id: Number((orderResult.data as any).id) },
                data: {
                  createdBy: context.agentUser.id,
                  ...(row.orderId ? { code: row.orderId } : {}),
                  ...(importedOrderDate
                    ? { createdAt: importedOrderDate }
                    : {}),
                  ...(shouldMarkDelivered
                    ? {
                        status: "DELIVERED",
                        confirmedAt: importedOrderDate ?? new Date(),
                      }
                    : {}),
                },
              }),
            };

            if (shouldMarkDelivered) {
              await prisma.orderStatus.create({
                data: {
                  orderId: Number((orderResult.data as any).id),
                  status: "delivered",
                  date: importedOrderDate ?? new Date(),
                },
              });
            }
          }
        }
      }

      results.push({
        dso: row.dso,
        dsoContactNo: row.dsoContactNo,
        dsoUserId: context.agentUser.id,
        farmerName: row.farmerName,
        farmerContactNo: farmerMobile,
        farmerUserId: context.farmerUser.id,
        status: orderResult.status
          ? orderResult.msg === "Duplicate order skipped"
            ? "duplicate_skipped"
            : orderResult.msg === "Existing order address updated"
              ? "order_updated"
              : "order_created"
          : "order_failed",
        order: orderResult.data,
        message: orderResult.msg,
        items: matchedItems.map((item) => ({
          csvProductName: item.data.matchedProductName,
          csvVariantName: item.data.matchedVariantName,
          quantity: item.data.quantity,
        })),
      });
    }

    res.status(200).json({
      success: true,
      filename: req.file.originalname,
      count: results.length,
      data: results,
    });
    return;
  } catch (err: any) {
    res.status(500).json({
      success: false,
      message: err?.message || "Failed to import farmer orders CSV",
      data: null,
    });
    return;
  }
};

function parseGroupedOrderCsvBuffer(
  buffer: Buffer,
  delimiter = ",",
): GroupedOrderCsvRow[] {
  const parsed = parseCsvText(buffer.toString("utf-8"), delimiter);
  const normalizedColumns = parsed.meta.columns.map((column) =>
    String(column).trim().toLowerCase(),
  );

  const hasExpectedShape =
    normalizedColumns.includes("order id") &&
    normalizedColumns.includes("products") &&
    normalizedColumns.includes("qty");

  if (!hasExpectedShape) return [];

  const grouped: GroupedOrderCsvRow[] = [];
  let currentOrder: GroupedOrderCsvRow | null = null;

  const extractVariantName = (value: string | null): string | null => {
    if (!value) return null;
    const normalized = value.replace(
      /([A-Za-z])(\d+(?:\.\d+)?\s?(?:gm|g|kg|ml|l))$/i,
      "$1 $2",
    );
    const match = normalized.match(/(\d+(?:\.\d+)?\s?(?:gm|g|kg|ml|l))$/i);
    return match ? match[1].trim() : null;
  };

  for (const row of parsed.data) {
    const rawOrderId = normalizeImportedValue(
      row["ORDER ID"] ?? row["Order ID"] ?? row["order id"],
    );
    const rawProductName = normalizeImportedValue(
      row["Products"] ?? row["products"],
    );
    const explicitVariantName = normalizeImportedValue(
      row["Variant"] ?? row["variant"],
    );
    const quantityValue = normalizeImportedValue(row["Qty"] ?? row["qty"]);
    const variantName =
      explicitVariantName ?? extractVariantName(rawProductName);
    const normalizedProductName = rawProductName
      ? rawProductName.replace(
          /([A-Za-z])(\d+(?:\.\d+)?\s?(?:gm|g|kg|ml|l))$/i,
          "$1 $2",
        )
      : null;

    if (rawOrderId) {
      const amountValue = normalizeImportedValue(
        row["Amount"] ?? row["amount"],
      );
      const amountNumber =
        amountValue != null && Number.isFinite(Number(amountValue))
          ? Number(amountValue)
          : null;

      currentOrder = {
        date: normalizeImportedValue(row["Date"] ?? row["date"]),
        dso: normalizeImportedValue(row["DSO"] ?? row["dso"]),
        dsoContactNo: normalizeImportedValue(
          row["DsoContact No."] ??
            row["DsoContact No"] ??
            row["dsocontact no."] ??
            row["dsocontact no"] ??
            row["DSO Contact No."] ??
            row["DSO Contact No"],
        ),
        district: normalizeImportedValue(
          row["District "] ?? row["District"] ?? row["district"],
        ),
        farmerName: normalizeImportedValue(
          row["Farmer Name"] ?? row["farmer name"],
        ),
        shopName: normalizeImportedValue(row["Shop Name"] ?? row["shop name"]),
        contactNo: normalizeImportedValue(
          row["Contact No."] ??
            row["Contact No"] ??
            row["contact no."] ??
            row["contact no"],
        ),
        orderId: rawOrderId,
        amount: amountNumber,
        deliveryAddress: normalizeImportedValue(
          row["Delivery Address"] ?? row["delivery address"],
        ),
        items: [],
      };

      grouped.push(currentOrder);
    }

    if (!currentOrder || !normalizedProductName) continue;

    currentOrder.items.push({
      productName: normalizedProductName,
      rawProductName: rawProductName ?? normalizedProductName,
      variantName,
      quantity:
        quantityValue != null && Number.isFinite(Number(quantityValue))
          ? Number(quantityValue)
          : null,
    });
  }

  return grouped;
}

function parseGroupedPpOrderCsvBuffer(
  buffer: Buffer,
  delimiter = ",",
): PpOrderCsvRow[] {
  const parsed = parseCsvText(buffer.toString("utf-8"), delimiter);
  const normalizedColumns = parsed.meta.columns.map((column) =>
    String(column).trim().toLowerCase(),
  );

  const hasExpectedShape =
    normalizedColumns.includes("pp") &&
    normalizedColumns.includes("pp contact") &&
    normalizedColumns.includes("farmer name") &&
    normalizedColumns.includes("products") &&
    normalizedColumns.includes("qty");

  if (!hasExpectedShape) return [];
  const grouped: PpOrderCsvRow[] = [];

  for (const row of parsed.data) {
    const rawProductName = normalizeImportedValue(
      row["Products"] ?? row["products"],
    );
    const explicitVariantName = normalizeImportedValue(
      row["Variant"] ?? row["variant"],
    );
    const quantityValue = normalizeImportedValue(row["Qty"] ?? row["qty"]);

    if (!rawProductName) continue;

    const amountValue = normalizeImportedValue(row["Amount"] ?? row["amount"]);
    const amountNumber =
      amountValue != null && Number.isFinite(Number(amountValue))
        ? Number(amountValue)
        : null;

    grouped.push({
      date: normalizeImportedValue(row["Date"] ?? row["date"]),
      dso: normalizeImportedValue(row["DSO"] ?? row["dso"]),
      ppName: normalizeImportedValue(row["PP"] ?? row["pp"]),
      ppContactNo: normalizeImportedValue(
        row["PP contact"] ?? row["PP Contact"] ?? row["pp contact"],
      ),
      ppAddress: normalizeImportedValue(
        row["Address"] ??
          row["address"] ??
          row["PP Address"] ??
          row["pp address"],
      ),
      district: normalizeImportedValue(
        row["District "] ?? row["District"] ?? row["district"],
      ),
      farmerName: normalizeImportedValue(
        row["Farmer Name"] ?? row["farmer name"],
      ),
      farmerContactNo: normalizeImportedValue(
        row["Contact No."] ??
          row["Contact No"] ??
          row["contact no."] ??
          row["contact no"],
      ),
      amount: amountNumber,
      deliveryAddress: normalizeImportedValue(
        row["Delivery Address"] ?? row["delivery address"],
      ),
      items: [
        {
          productName: rawProductName,
          rawProductName,
          variantName: explicitVariantName,
          quantity:
            quantityValue != null && Number.isFinite(Number(quantityValue))
              ? Number(quantityValue)
              : null,
        },
      ],
    });
  }

  return grouped;
}

function parseGroupedFarmerOrderCsvBuffer(
  buffer: Buffer,
  delimiter = ",",
): FarmerOrderCsvRow[] {
  const parsed = parseCsvText(buffer.toString("utf-8"), delimiter);
  const normalizedColumns = parsed.meta.columns.map((column) =>
    String(column).trim().toLowerCase(),
  );

  const hasExpectedShape =
    ((normalizedColumns.includes("dso") &&
      normalizedColumns.includes("dsocontact no.")) ||
      (normalizedColumns.includes("sales agent name") &&
        normalizedColumns.includes("sales agent mobile no"))) &&
    (normalizedColumns.includes("farmer name") ||
      normalizedColumns.includes("consignee")) &&
    (normalizedColumns.includes("products") ||
      normalizedColumns.includes("product name")) &&
    (normalizedColumns.includes("qty") || normalizedColumns.includes("qty")) &&
    (normalizedColumns.includes("contact no.") ||
      normalizedColumns.includes("number"));

  if (!hasExpectedShape) return [];

  const grouped: FarmerOrderCsvRow[] = [];
  let currentOrder: FarmerOrderCsvRow | null = null;

  for (const row of parsed.data) {
    const rawProductName = normalizeImportedValue(
      row["Products"] ??
        row["products"] ??
        row["PRODUCT NAME"] ??
        row["Product Name"] ??
        row["product name"],
    );
    const explicitVariantName = normalizeImportedValue(
      row["Variant"] ?? row["variant"] ?? row["VARIENT"] ?? row["Varient"],
    );
    const quantityValue = normalizeImportedValue(
      row["Qty"] ?? row["qty"] ?? row["QTY"],
    );

    const salesAgentName = normalizeImportedValue(
      row["SALES AGENT NAME"] ??
        row["Sales Agent Name"] ??
        row["sales agent name"],
    );
    const salesAgentMobileNo = normalizeImportedValue(
      row["SALES AGENT MOBILE NO"] ??
        row["Sales Agent Mobile No"] ??
        row["sales agent mobile no"],
    );
    const rawOrderId = normalizeImportedValue(
      row["ORDER ID"] ?? row["Order ID"] ?? row["order id"] ?? row[""],
    );
    const amountValue = normalizeImportedValue(
      row["Amount"] ??
        row["amount"] ??
        row["ORDER VALUE"] ??
        row["Order Value"],
    );
    const amountNumber =
      amountValue != null && Number.isFinite(Number(amountValue))
        ? Number(amountValue)
        : null;

    if (rawOrderId || salesAgentName || salesAgentMobileNo) {
      currentOrder = {
        date: normalizeImportedValue(
          row["Date"] ?? row["date"] ?? row["ORDER DATE"] ?? row["Order Date"],
        ),
        dso: normalizeImportedValue(row["DSO"] ?? row["dso"]) ?? salesAgentName,
        dsoContactNo:
          normalizeImportedValue(
            row["DsoContact No."] ??
              row["DsoContact No"] ??
              row["dsocontact no."] ??
              row["dsocontact no"],
          ) ?? salesAgentMobileNo,
        district: normalizeImportedValue(
          row["District "] ?? row["District"] ?? row["district"],
        ),
        state: normalizeImportedValue(
          row["State"] ?? row["state"] ?? row["STATE"],
        ),
        village: normalizeImportedValue(
          row["Village"] ?? row["village"] ?? row["VILLAGE"],
        ),
        post: normalizeImportedValue(row["Post"] ?? row["post"] ?? row["POST"]),
        pinCode: normalizeImportedValue(
          row["PinCode"] ?? row["pinCode"] ?? row["pincode"] ?? row["PINCODE"],
        ),
        farmerName:
          normalizeImportedValue(row["Farmer Name"] ?? row["farmer name"]) ??
          normalizeImportedValue(
            row["CONSIGNEE"] ?? row["Consignee"] ?? row["consignee"],
          ),
        farmerContactNo:
          normalizeImportedValue(
            row["Contact No."] ??
              row["Contact No"] ??
              row["contact no."] ??
              row["contact no"],
          ) ??
          normalizeImportedValue(
            row["Number"] ?? row["number"] ?? row["NUMBER"],
          ),
        orderId: rawOrderId,
        orderValue: amountNumber,
        amount: amountNumber,
        deliveryAddress: normalizeImportedValue(
          row["Delivery Address"] ??
            row["delivery address"] ??
            row["ADDRESS"] ??
            row["Address"] ??
            row["address"],
        ),
        paymentMode: normalizeImportedValue(
          row["Payment Mode"] ?? row["payment mode"] ?? row["PAYMENT MODE"],
        ),
        items: [],
      };

      grouped.push(currentOrder);
    }

    if (!currentOrder || !rawProductName) continue;

    currentOrder.items.push({
      productName: rawProductName,
      rawProductName,
      variantName: explicitVariantName,
      quantity:
        quantityValue != null && Number.isFinite(Number(quantityValue))
          ? Number(quantityValue)
          : null,
    });
  }

  return grouped;
}

function parseCSVBuffer(buffer: Buffer, delimiter = ","): Promise<ParseResult> {
  return new Promise((resolve) => {
    resolve(parseCsvText(buffer.toString("utf-8"), delimiter));
  });
}

function parseCsvText(textInput: string, delimiter = ","): ParseResult {
  const text = textInput.replace(/^\uFEFF/, "");
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (!lines.length) {
    return {
      data: [],
      meta: {
        totalRows: 0,
        columns: [],
        parsedAt: new Date().toISOString(),
      },
    };
  }

  const parseLine = (line: string) => {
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

      if (char === delimiter && !inQuotes) {
        values.push(current);
        current = "";
        continue;
      }

      current += char;
    }

    values.push(current);
    return values.map((value) => value.trim());
  };

  const originalHeaders = parseLine(lines[0]);
  const duplicateCount = new Map<string, number>();
  const headers = originalHeaders.map((header, index) => {
    const normalizedHeader = header || `column_${index + 1}`;
    const nextCount = (duplicateCount.get(normalizedHeader) ?? 0) + 1;
    duplicateCount.set(normalizedHeader, nextCount);
    return nextCount === 1
      ? normalizedHeader
      : `${normalizedHeader}__${nextCount}`;
  });
  const rows = lines.slice(1).map((line) => {
    const values = parseLine(line);
    const row: Record<string, unknown> = {};
    headers.forEach((header, index) => {
      row[header || `column_${index + 1}`] = values[index] ?? "";
    });
    return row;
  });

  return {
    data: rows,
    meta: {
      totalRows: rows.length,
      columns: headers,
      parsedAt: new Date().toISOString(),
    },
  };
}
