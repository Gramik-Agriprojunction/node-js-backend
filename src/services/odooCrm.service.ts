import axios from "axios";
import { prisma } from "../prisma";
import { CreateFarmerDto } from "../types/farmerDto";

type OdooContactPayload = {
  crm_id: string;
  first_name: string;
  last_name: string;
  phone: string;
  alternate_phone: string;
  pan_no: string;
  pin_code: string;
  post: string;
  crop_sown_annually: string[];
  currently_sown_crop: string[];
  land_area: string;
  land_area_unit: string;
  cattle: Array<{ type: string; count: number }>;
  address: string;
  district: string;
  state: string;
};

type OdooChildContactPayload = {
  crm_id: string;
  parent_id: string;
  type: string;
  first_name: string;
  last_name: string;
  phone: string;
  alternate_phone: string;
  pan_no?: string;
  pin_code: string;
  post: string;
  address: string;
  district: string;
  state: string;
};

type OdooSalesOrderPayload = {
  orders: Array<{
    order_no: string;
    crm_company_id: number | string;
    customer_id: number | string;
    shipping_id: number | string;
    employee_id?: number | string;
    discount_amount?: number | string;
    coupon_code?: string;
    coupon_discount_amount?: number | string;
    order_items: Array<{
      crm_product_variant_id: string;
      price: number | string;
      quantity: number | string;
      total_amount: number | string;
    }>;
    shipping?: {
      crm_shipping_id?: number | string;
      shipping_amount?: number | string;
      expected_shipping_cost?: number | string;
      weight?: string;
    };
    totals: {
      total_order_amount: number | string;
      grand_total: number | string;
      discount_amount?: number | string;
      coupon_discount_amount?: number | string;
      net_order_amount?: number | string;
    };
    payment?: {
      payment_type?: string;
      payment_mode?: string;
      total_paid_amount?: number | string;
      remaining_amount?: number | string;
    };
    transactions?: {
      transaction_id?: string;
      gateway?: string;
      method?: string;
      status?: string;
      paid_amount?: number | string;
      payment_date?: string;
      payment_time?: string;
    };
  }>;
};

const saveOdooSalesOrderSyncToDb = async (payload: {
  orderId: number;
  odooOrderId?: number | null;
  invoiceDownloadUrl?: string | null;
  db?: any;
}) => {
  const db = payload.db ?? prisma;
  await db.order.update({
    where: { id: payload.orderId },
    data: {
      odooOrderId: payload.odooOrderId ?? null,
      invoiceDownloadUrl: payload.invoiceDownloadUrl ?? null,
    },
  });
};

type OdooConfirmSalesOrderPayload = {
  orders: Array<{
    order_id: number | string;
    warehouse_id?: number | string;
    tracking_no?: string;
    order_status: string;
    shipping?: {
      crm_shipping_id?: number | string;
      shipping_amount?: number | string;
      expected_shipping_cost?: number | string;
      weight?: string;
    };
    payment?: {
      amounts?: {
        order_amount?: number | string;
        paid_amount?: number | string;
        remaining_amount?: number | string;
      };
      payment_type?: string;
      payment_mode?: string;
      total_paid_amount?: number | string;
      remaining_amount?: number | string;
    };
    transactions?: Array<{
      transaction_id?: string;
      gateway?: string;
      method?: string;
      status?: string;
      paid_amount?: number | string;
      payment_date?: string;
      payment_time?: string;
    }>;
  }>;
};

type OdooCancelSalesOrderPayload = {
  orders: Array<{
    order_id: number | string;
    cancellation_reason?: string;
    order_status: string;
  }>;
};

const isHtmlResponse = (value: unknown): value is string => {
  if (typeof value !== "string") return false;

  const normalized = value.trim().toLowerCase();
  return (
    normalized.startsWith("<!doctype html") ||
    normalized.startsWith("<html") ||
    normalized.includes("<title>odoo</title>")
  );
};

const buildOdooSyncUrlCandidates = (inputUrl: string): string[] => {
  const normalizedUrl = inputUrl.trim().replace(/\/+$/, "");
  if (!normalizedUrl) return [];

  if (normalizedUrl.endsWith("/api/crm/create_update_contact")) {
    return [normalizedUrl];
  }

  if (normalizedUrl.endsWith("/crm/create_update_contact")) {
    return [
      normalizedUrl.replace(
        /\/crm\/create_update_contact$/,
        "/api/crm/create_update_contact",
      ),
      normalizedUrl,
    ];
  }

  if (normalizedUrl.endsWith("/api")) {
    return [`${normalizedUrl}/crm/create_update_contact`];
  }

  return [
    `${normalizedUrl}/api/crm/create_update_contact`,
    `${normalizedUrl}/crm/create_update_contact`,
  ];
};

const getOdooContactSyncUrls = (): string[] => {
  const explicitUrl = process.env.ODOO_CRM_CONTACT_SYNC_URL?.trim();
  if (explicitUrl) return buildOdooSyncUrlCandidates(explicitUrl);

  const baseUrl =
    process.env.ODOO_CRM_BASE_URL?.trim() ??
    process.env.ODOO_BASE_URL?.trim() ??
    process.env.CRM_BASE_URL?.trim();

  if (!baseUrl) return [];

  return buildOdooSyncUrlCandidates(baseUrl);
};

const getOdooChildContactSyncUrls = (): string[] => {
  const explicitUrl = process.env.ODOO_CRM_CHILD_CONTACT_SYNC_URL?.trim();
  if (explicitUrl) {
    const normalizedUrl = explicitUrl.trim().replace(/\/+$/, "");
    if (normalizedUrl.endsWith("/api/crm/create_child_contact")) {
      return [normalizedUrl];
    }
    if (normalizedUrl.endsWith("/api")) {
      return [`${normalizedUrl}/crm/create_child_contact`];
    }
    return [
      `${normalizedUrl}/api/crm/create_child_contact`,
      `${normalizedUrl}/crm/create_child_contact`,
    ];
  }

  const baseUrl =
    process.env.ODOO_CRM_BASE_URL?.trim() ??
    process.env.ODOO_BASE_URL?.trim() ??
    process.env.CRM_BASE_URL?.trim();

  if (!baseUrl) return [];

  const normalizedBaseUrl = baseUrl.trim().replace(/\/+$/, "");
  if (normalizedBaseUrl.endsWith("/api")) {
    return [`${normalizedBaseUrl}/crm/create_child_contact`];
  }

  return [
    `${normalizedBaseUrl}/api/crm/create_child_contact`,
    `${normalizedBaseUrl}/crm/create_child_contact`,
  ];
};

const getOdooSalesOrderSyncUrls = (): string[] => {
  const explicitUrl = process.env.ODOO_SALES_ORDER_SYNC_URL?.trim();
  if (explicitUrl) {
    const normalizedUrl = explicitUrl.trim().replace(/\/+$/, "");
    if (normalizedUrl.endsWith("/api/sales/create_sales_order")) {
      return [normalizedUrl];
    }
    if (normalizedUrl.endsWith("/api")) {
      return [`${normalizedUrl}/sales/create_sales_order`];
    }
    return [
      `${normalizedUrl}/api/sales/create_sales_order`,
      `${normalizedUrl}/sales/create_sales_order`,
    ];
  }

  const baseUrl =
    process.env.ODOO_CRM_BASE_URL?.trim() ??
    process.env.ODOO_BASE_URL?.trim() ??
    process.env.CRM_BASE_URL?.trim();

  if (!baseUrl) return [];

  const normalizedBaseUrl = baseUrl.trim().replace(/\/+$/, "");
  if (normalizedBaseUrl.endsWith("/api")) {
    return [`${normalizedBaseUrl}/sales/create_sales_order`];
  }

  return [
    `${normalizedBaseUrl}/api/sales/create_sales_order`,
    `${normalizedBaseUrl}/sales/create_sales_order`,
  ];
};

const getOdooConfirmSalesOrderSyncUrls = (): string[] => {
  const explicitUrl = process.env.ODOO_CONFIRM_SALES_ORDER_SYNC_URL?.trim();
  if (explicitUrl) {
    const normalizedUrl = explicitUrl.trim().replace(/\/+$/, "");
    if (normalizedUrl.endsWith("/api/sales/confirm_sales_order")) {
      return [normalizedUrl];
    }
    if (normalizedUrl.endsWith("/api")) {
      return [`${normalizedUrl}/sales/confirm_sales_order`];
    }
    return [
      `${normalizedUrl}/api/sales/confirm_sales_order`,
      `${normalizedUrl}/sales/confirm_sales_order`,
    ];
  }

  const baseUrl =
    process.env.ODOO_CRM_BASE_URL?.trim() ??
    process.env.ODOO_BASE_URL?.trim() ??
    process.env.CRM_BASE_URL?.trim();

  if (!baseUrl) return [];

  const normalizedBaseUrl = baseUrl.trim().replace(/\/+$/, "");
  if (normalizedBaseUrl.endsWith("/api")) {
    return [`${normalizedBaseUrl}/sales/confirm_sales_order`];
  }

  return [
    `${normalizedBaseUrl}/api/sales/confirm_sales_order`,
    `${normalizedBaseUrl}/sales/confirm_sales_order`,
  ];
};

const getOdooCancelSalesOrderSyncUrls = (): string[] => {
  const explicitUrl = process.env.ODOO_CANCEL_SALES_ORDER_SYNC_URL?.trim();
  if (explicitUrl) {
    const normalizedUrl = explicitUrl.trim().replace(/\/+$/, "");
    if (normalizedUrl.endsWith("/api/sales/cancel_sales_order")) {
      return [normalizedUrl];
    }
    if (normalizedUrl.endsWith("/api")) {
      return [`${normalizedUrl}/sales/cancel_sales_order`];
    }
    return [
      `${normalizedUrl}/api/sales/cancel_sales_order`,
      `${normalizedUrl}/sales/cancel_sales_order`,
    ];
  }

  const baseUrl =
    process.env.ODOO_CRM_BASE_URL?.trim() ??
    process.env.ODOO_BASE_URL?.trim() ??
    process.env.CRM_BASE_URL?.trim();

  if (!baseUrl) return [];

  const normalizedBaseUrl = baseUrl.trim().replace(/\/+$/, "");
  if (normalizedBaseUrl.endsWith("/api")) {
    return [`${normalizedBaseUrl}/sales/cancel_sales_order`];
  }

  return [
    `${normalizedBaseUrl}/api/sales/cancel_sales_order`,
    `${normalizedBaseUrl}/sales/cancel_sales_order`,
  ];
};

const getOdooProductStateWisePriceUrls = (): string[] => {
  const explicitUrl = process.env.ODOO_PRODUCT_STATE_PRICE_URL?.trim();
  if (explicitUrl) {
    const normalizedUrl = explicitUrl.trim().replace(/\/+$/, "");
    if (normalizedUrl.endsWith("/api/product/get_products_state_wise_prices")) {
      return [normalizedUrl];
    }
    if (normalizedUrl.endsWith("/api")) {
      return [`${normalizedUrl}/product/get_products_state_wise_prices`];
    }
    return [
      `${normalizedUrl}/api/product/get_products_state_wise_prices`,
      `${normalizedUrl}/product/get_products_state_wise_prices`,
    ];
  }

  const baseUrl =
    process.env.ODOO_CRM_BASE_URL?.trim() ??
    process.env.ODOO_BASE_URL?.trim() ??
    process.env.CRM_BASE_URL?.trim() ??
    "https://gramik-stg.odoo.com";

  const normalizedBaseUrl = baseUrl.trim().replace(/\/+$/, "");
  if (!normalizedBaseUrl) return [];
  if (normalizedBaseUrl.endsWith("/api")) {
    return [`${normalizedBaseUrl}/product/get_products_state_wise_prices`];
  }

  return [
    `${normalizedBaseUrl}/api/product/get_products_state_wise_prices`,
    `${normalizedBaseUrl}/product/get_products_state_wise_prices`,
  ];
};

const getOdooWarehouseUrls = (): string[] => {
  const explicitUrl = process.env.ODOO_WAREHOUSE_LIST_URL?.trim();
  if (explicitUrl) {
    const normalizedUrl = explicitUrl.trim().replace(/\/+$/, "");
    if (normalizedUrl.endsWith("/api/inventory/get_warehouses")) {
      return [normalizedUrl];
    }
    if (normalizedUrl.endsWith("/api")) {
      return [`${normalizedUrl}/inventory/get_warehouses`];
    }
    return [
      `${normalizedUrl}/api/inventory/get_warehouses`,
      `${normalizedUrl}/inventory/get_warehouses`,
    ];
  }

  const baseUrl =
    process.env.ODOO_CRM_BASE_URL?.trim() ??
    process.env.ODOO_BASE_URL?.trim() ??
    process.env.CRM_BASE_URL?.trim() ??
    "https://gramik-stg.odoo.com/api";

  const normalizedBaseUrl = baseUrl.trim().replace(/\/+$/, "");
  if (!normalizedBaseUrl) return [];
  if (normalizedBaseUrl.endsWith("/api")) {
    return [`${normalizedBaseUrl}/inventory/get_warehouses`];
  }

  return [
    `${normalizedBaseUrl}/api/inventory/get_warehouses`,
    `${normalizedBaseUrl}/inventory/get_warehouses`,
  ];
};

const getOdooProductStockByLocationUrls = (): string[] => {
  const explicitUrl = process.env.ODOO_PRODUCT_STOCK_BY_LOCATION_URL?.trim();
  if (explicitUrl) {
    const normalizedUrl = explicitUrl.trim().replace(/\/+$/, "");
    if (
      normalizedUrl.endsWith("/api/inventory/get_product_stock_by_location")
    ) {
      return [normalizedUrl];
    }
    if (normalizedUrl.endsWith("/api")) {
      return [`${normalizedUrl}/inventory/get_product_stock_by_location`];
    }
    return [
      `${normalizedUrl}/api/inventory/get_product_stock_by_location`,
      `${normalizedUrl}/inventory/get_product_stock_by_location`,
    ];
  }

  const baseUrl =
    process.env.ODOO_CRM_BASE_URL?.trim() ??
    process.env.ODOO_BASE_URL?.trim() ??
    process.env.CRM_BASE_URL?.trim() ??
    "https://gramik-stg.odoo.com/api";

  const normalizedBaseUrl = baseUrl.trim().replace(/\/+$/, "");
  if (!normalizedBaseUrl) return [];
  if (normalizedBaseUrl.endsWith("/api")) {
    return [`${normalizedBaseUrl}/inventory/get_product_stock_by_location`];
  }

  return [
    `${normalizedBaseUrl}/api/inventory/get_product_stock_by_location`,
    `${normalizedBaseUrl}/inventory/get_product_stock_by_location`,
  ];
};

const splitName = (name: string) => {
  const normalized = name.trim().replace(/\s+/g, " ");
  const [firstName = "", ...rest] = normalized.split(" ");

  return {
    firstName,
    lastName: rest.join(" "),
  };
};

const buildCattlePayload = (
  cattleCount?: CreateFarmerDto["cattleCount"],
): Array<{ type: string; count: number }> => {
  if (!cattleCount) return [];

  return Object.entries(cattleCount)
    .filter(([, count]) => Number(count ?? 0) > 0)
    .map(([type, count]) => ({
      type,
      count: Number(count),
    }));
};

const getCropNamesByIds = async (
  cropIds: number[],
): Promise<Map<number, string>> => {
  if (cropIds.length === 0) return new Map();

  const crops = await prisma.crop.findMany({
    where: { id: { in: cropIds } },
    select: { id: true, name: true },
  });

  return new Map(crops.map((crop) => [crop.id, crop.name]));
};

export const buildOdooContactPayload = async (
  body: CreateFarmerDto,
): Promise<OdooContactPayload> => {
  const uniqueCropIds = [
    ...new Set(
      (body.crops ?? [])
        .map((crop) => crop.cropId)
        .filter((cropId): cropId is number => Number.isInteger(cropId)),
    ),
  ];
  const cropNameMap = await getCropNamesByIds(uniqueCropIds);

  const cropSownAnnually = uniqueCropIds
    .map((cropId) => cropNameMap.get(cropId))
    .filter((name): name is string => Boolean(name));

  const currentlySownCrop = (body.crops ?? [])
    .filter((crop) => crop.cropId && crop.isCurrent !== false)
    .map((crop) => cropNameMap.get(crop.cropId!))
    .filter((name): name is string => Boolean(name));

  const fallbackCropName = body.land?.crop?.trim() || "";
  const normalizedAnnualCrops =
    cropSownAnnually.length > 0
      ? [...new Set(cropSownAnnually)]
      : fallbackCropName
        ? [fallbackCropName]
        : [];
  const normalizedCurrentCrops =
    currentlySownCrop.length > 0
      ? [...new Set(currentlySownCrop)]
      : fallbackCropName
        ? [fallbackCropName]
        : [];

  const { firstName, lastName } = splitName(body.name);
  const landAreaValue = body.land?.area ?? body.land?.sowingArea ?? 0;

  return {
    crm_id: String(
      (body as any).crm_id ??
        (body as any).crmId ??
        (body as any).userId ??
        body.mobile,
    ),
    first_name: firstName,
    last_name: lastName,
    phone: body.mobile,
    alternate_phone: String(
      (body as any).alternate_phone ?? (body as any).alternatePhone ?? "",
    ),
    pan_no: String((body as any).pan_no ?? (body as any).panNo ?? ""),
    pin_code: body.location.pin,
    post: String((body as any).post ?? ""),
    crop_sown_annually: normalizedAnnualCrops,
    currently_sown_crop: normalizedCurrentCrops,
    land_area: String(landAreaValue),
    land_area_unit: String(
      (body as any).land_area_unit ?? (body as any).landAreaUnit ?? "Acres",
    ),
    cattle: buildCattlePayload(body.cattleCount),
    address: body.location.fullAddress,
    district: body.location.district,
    state: body.location.state,
  };
};

export const buildOdooChildContactPayload = (
  data: any,
): OdooChildContactPayload => {
  const normalizedName = String(data.first_name ?? data.fullName ?? "").trim();
  const { firstName, lastName } = splitName(normalizedName);

  return {
    crm_id: String(data.crm_id ?? data.crmId ?? data.userId ?? data.mobile),
    parent_id: String(
      data.parent_id ?? data.parentId ?? data.parentOdooId ?? "",
    ),
    type: String(data.type ?? "shipping_address"),
    first_name: firstName,
    last_name: lastName,
    phone: String(data.phone ?? data?.mobile ?? ""),
    alternate_phone: String(data.alternate_phone ?? data.alternatePhone ?? ""),
    ...(data.pan_no !== undefined || data.panNo !== undefined
      ? { pan_no: String(data.pan_no ?? data.panNo ?? "") }
      : {}),
    pin_code: String(data.pinCode ?? data.pin_code ?? ""),
    post: String(data.post ?? ""),
    address: String(data.address ?? ""),
    district: String(data.district ?? ""),
    state: String(data.stateName ?? data.state_name ?? data.state ?? ""),
  };
};

export const syncFarmerToOdooCrm = async (
  body: CreateFarmerDto,
): Promise<{
  success: boolean;
  message: string;
  data?: any;
  odooId?: string;
}> => {
  const urls = getOdooContactSyncUrls();

  if (urls.length === 0) {
    return {
      success: false,
      message:
        "Odoo CRM sync is not configured. Set ODOO_CRM_CONTACT_SYNC_URL or ODOO_CRM_BASE_URL.",
    };
  }

  const payload = {
    contacts: [await buildOdooContactPayload(body)],
  };
  const apiKey = process.env.ODOO_CRM_API_KEY?.trim();
  const cookie = process.env.ODOO_CRM_COOKIE?.trim();

  if (!apiKey) {
    return {
      success: false,
      message: "Odoo CRM API key is not configured. Set ODOO_CRM_API_KEY.",
    };
  }

  let lastErrorData: any = null;
  let lastErrorMessage = "Failed to sync farmer to Odoo CRM";

  for (const url of urls) {
    try {
      console.log(
        "[syncSalesOrderToOdoo] create_sales_order payload",
        JSON.stringify(payload, null, 2),
      );
      console.log("[syncSalesOrderToOdoo] target url", url);

      const response = await axios.post(url, payload, {
        headers: {
          "Content-Type": "application/json",
          "x-api-key": apiKey,
          ...(cookie ? { Cookie: cookie } : {}),
        },
        timeout: 20000,
        validateStatus: () => true,
      });

      if (isHtmlResponse(response.data)) {
        lastErrorData = response.data;
        lastErrorMessage = `Odoo route not found for URL: ${url}`;
        continue;
      }

      const responseData = (response.data ?? {}) as Record<string, any>;
      const success =
        response.status >= 200 &&
        response.status < 300 &&
        (responseData?.success === undefined || Boolean(responseData?.success));

      const nestedContact =
        responseData?.contact ??
        responseData?.data?.contact ??
        responseData?.data?.contacts?.[0] ??
        responseData?.data?.successful?.[0] ??
        responseData?.contacts?.[0] ??
        null;

      const resolvedOdooId = [
        responseData?.odoo_id,
        responseData?.odooId,
        responseData?.crm_id,
        responseData?.crmId,
        responseData?.id,
        responseData?.data?.odoo_id,
        responseData?.data?.odooId,
        responseData?.data?.crm_id,
        responseData?.data?.crmId,
        responseData?.data?.id,
        responseData?.data?.successful?.[0]?.odoo_id,
        responseData?.data?.successful?.[0]?.odooId,
        responseData?.data?.successful?.[0]?.crm_id,
        responseData?.data?.successful?.[0]?.crmId,
        responseData?.data?.successful?.[0]?.id,
        nestedContact?.odoo_id,
        nestedContact?.odooId,
        nestedContact?.crm_id,
        nestedContact?.crmId,
        nestedContact?.id,
      ]
        .map((value) => (value == null ? "" : String(value).trim()))
        .find((value) => value.length > 0);

      if (!success) {
        lastErrorData = responseData;
        lastErrorMessage =
          responseData?.message || `Odoo CRM sync failed for URL: ${url}`;
        continue;
      }

      return {
        success: true,
        message: responseData?.message || "Odoo CRM sync successful",
        data: responseData,
        odooId: resolvedOdooId,
      };
    } catch (error: any) {
      lastErrorData = error?.response?.data ?? null;
      lastErrorMessage =
        error?.response?.data?.message ||
        error?.message ||
        `Failed to sync farmer to Odoo CRM for URL: ${url}`;
    }
  }

  return {
    success: false,
    message: lastErrorMessage,
    data: lastErrorData,
  };
};

export const syncAddressToOdooChildContact = async (
  data: any,
): Promise<{
  success: boolean;
  message: string;
  data?: any;
  odooId?: string;
}> => {
  const urls = getOdooChildContactSyncUrls();

  if (urls.length === 0) {
    return {
      success: false,
      message:
        "Odoo child contact sync is not configured. Set ODOO_CRM_CHILD_CONTACT_SYNC_URL or ODOO_CRM_BASE_URL.",
    };
  }

  const apiKey = process.env.ODOO_CRM_API_KEY?.trim();
  const cookie = process.env.ODOO_CRM_COOKIE?.trim();

  if (!apiKey) {
    return {
      success: false,
      message: "Odoo CRM API key is not configured. Set ODOO_CRM_API_KEY.",
    };
  }

  const payload = {
    contacts: [buildOdooChildContactPayload(data)],
  };

  let lastErrorData: any = null;
  let lastErrorMessage = "Failed to sync address to Odoo child contact";

  for (const url of urls) {
    try {
      const response = await axios.post(url, payload, {
        headers: {
          "Content-Type": "application/json",
          "x-api-key": apiKey,
          ...(cookie ? { Cookie: cookie } : {}),
        },
        timeout: 20000,
        validateStatus: () => true,
      });

      if (isHtmlResponse(response.data)) {
        lastErrorData = response.data;
        lastErrorMessage = `Odoo child contact route not found for URL: ${url}`;
        continue;
      }

      const responseData = (response.data ?? {}) as Record<string, any>;

      const success =
        response.status >= 200 &&
        response.status < 300 &&
        (responseData?.status === "success" ||
          responseData?.success === true ||
          Number(responseData?.failed_count ?? 0) === 0);

      if (!success) {
        lastErrorMessage =
          responseData?.message || `Odoo sync failed for URL: ${url}`;
        lastErrorData = responseData;
        continue;
      }

      // ✅ Handle both array and object shapes for responseData.data
      const firstContact = Array.isArray(responseData?.data)
        ? responseData.data[0]
        : responseData?.data && typeof responseData.data === "object"
          ? responseData.data
          : null;

      // ✅ Resolve odooId — check nested contact first, then top-level fallbacks
      const rawOdooId =
        firstContact?.odoo_id ??
        firstContact?.odooId ??
        responseData?.odoo_id ??
        responseData?.odooId ??
        null;

      const resolvedOdooId = rawOdooId != null ? String(rawOdooId).trim() : "";

      // ✅ Resolve crmId — check nested contact first, then top-level fallbacks
      const rawCrmId =
        firstContact?.crm_id ??
        firstContact?.crmId ??
        firstContact?.id ??
        responseData?.crm_id ??
        null;

      const crmId = rawCrmId != null ? Number(rawCrmId) : null;

      console.log(
        "[Odoo Sync] resolvedOdooId:",
        resolvedOdooId,
        "| crmId:",
        crmId,
      );

      // ✅ Persist odooId back to DB if we got valid values
      if (crmId && resolvedOdooId) {
        await prisma.address.update({
          where: { id: crmId },
          data: { odooId: resolvedOdooId },
        });
        console.log("[Odoo Sync] odooId persisted for crmId:", crmId);
      } else {
        console.warn(
          "[Odoo Sync] Skipped DB update — crmId:",
          crmId,
          "| resolvedOdooId:",
          resolvedOdooId,
          "| raw responseData:",
          JSON.stringify(responseData, null, 2),
        );
      }

      return {
        success: true,
        message: responseData?.message || "Odoo child contact sync successful",
        data: responseData,
        odooId: resolvedOdooId,
      };
    } catch (error: any) {
      lastErrorData = error?.response?.data ?? null;
      lastErrorMessage =
        error?.response?.data?.message ||
        error?.message ||
        `Failed to sync address to Odoo child contact for URL: ${url}`;
    }
  }

  return {
    success: false,
    message: lastErrorMessage,
    data: lastErrorData,
  };
};
export const syncSalesOrderToOdoo = async (
  payload: OdooSalesOrderPayload,
  options?: {
    orderId?: number | null;
    db?: any;
  },
): Promise<{
  success: boolean;
  message: string;
  data?: any;
  odooOrderId?: number | null;
  invoice_id?: number | null;
  invoiceDownloadUrl?: string | null;
  invoice_download_url?: string | null;
}> => {
  const urls = getOdooSalesOrderSyncUrls();

  if (urls.length === 0) {
    return {
      success: false,
      message:
        "Odoo sales order sync is not configured. Set ODOO_SALES_ORDER_SYNC_URL or ODOO_CRM_BASE_URL.",
    };
  }

  const apiKey = process.env.ODOO_CRM_API_KEY?.trim();
  const cookie = process.env.ODOO_CRM_COOKIE?.trim();

  if (!apiKey) {
    return {
      success: false,
      message: "Odoo CRM API key is not configured. Set ODOO_CRM_API_KEY.",
    };
  }

  let lastErrorData: any = null;
  let lastErrorMessage = "Failed to sync sales order to Odoo";

  for (const url of urls) {
    try {
      const response = await axios.post(url, payload, {
        headers: {
          "Content-Type": "application/json",
          "x-api-key": apiKey,
          ...(cookie ? { Cookie: cookie } : {}),
        },
        timeout: 20000,
        validateStatus: () => true,
      });

      console.log(
        "[syncSalesOrderToOdoo] create_sales_order response",
        JSON.stringify(response.data, null, 2),
      );

      if (isHtmlResponse(response.data)) {
        lastErrorData = response.data;
        lastErrorMessage = `Odoo sales order route not found for URL: ${url}`;
        continue;
      }

      const responseData = (response.data ?? {}) as Record<string, any>;
      const responseErrors = Array.isArray(responseData?.result?.errors)
        ? responseData.result.errors
        : [];
      const createdOrders = Array.isArray(responseData?.result?.created_orders)
        ? responseData.result.created_orders
        : [];
      const firstCreatedOrder = createdOrders?.[0] ?? null;
      const resolvedOdooOrderId =
        Number(
          firstCreatedOrder?.odoo_order_id ?? firstCreatedOrder?.order_id ?? 0,
        ) || null;
      const resolvedInvoiceId =
        Number(firstCreatedOrder?.invoice_id ?? 0) || null;
      const resolvedInvoiceDownloadUrl =
        firstCreatedOrder?.invoice_download_url != null
          ? String(firstCreatedOrder.invoice_download_url)
          : null;

      const success =
        response.status >= 200 &&
        response.status < 300 &&
        responseErrors.length === 0 &&
        (responseData?.status === "success" ||
          responseData?.success === true ||
          createdOrders.length > 0 ||
          Number(responseData?.failed_count ?? 0) === 0);

      if (!success) {
        lastErrorData = responseData;
        lastErrorMessage =
          responseErrors?.[0]?.error ||
          responseData?.message ||
          `Odoo sales order sync failed for URL: ${url}`;
        continue;
      }

      const localOrderId = Number(options?.orderId ?? 0) || null;
      if (localOrderId) {
        await saveOdooSalesOrderSyncToDb({
          orderId: localOrderId,
          odooOrderId: resolvedOdooOrderId,
          invoiceDownloadUrl: resolvedInvoiceDownloadUrl,
          db: options?.db,
        });
      }

      return {
        success: true,
        message: responseData?.message || "Odoo sales order sync successful",
        data: responseData,
        odooOrderId: resolvedOdooOrderId,
        invoice_id: resolvedInvoiceId,
        invoiceDownloadUrl: resolvedInvoiceDownloadUrl,
        invoice_download_url: resolvedInvoiceDownloadUrl,
      };
    } catch (error: any) {
      lastErrorData = error?.response?.data ?? null;
      lastErrorMessage =
        error?.response?.data?.message ||
        error?.message ||
        `Failed to sync sales order to Odoo for URL: ${url}`;
    }
  }

  return {
    success: false,
    message: lastErrorMessage,
    data: lastErrorData,
  };
};

export const confirmSalesOrderInOdoo = async (
  payload: OdooConfirmSalesOrderPayload,
): Promise<{
  success: boolean;
  message: string;
  data?: any;
  odooOrderId?: number | null;
  invoice_id?: number | null;
  invoiceDownloadUrl?: string | null;
  invoice_download_url?: string | null;
}> => {
  const urls = getOdooConfirmSalesOrderSyncUrls();

  if (urls.length === 0) {
    return {
      success: false,
      message:
        "Odoo confirm sales order sync is not configured. Set ODOO_CONFIRM_SALES_ORDER_SYNC_URL or ODOO_CRM_BASE_URL.",
    };
  }

  const apiKey = process.env.ODOO_CRM_API_KEY?.trim();
  const cookie = process.env.ODOO_CRM_COOKIE?.trim();

  if (!apiKey) {
    return {
      success: false,
      message: "Odoo CRM API key is not configured. Set ODOO_CRM_API_KEY.",
    };
  }

  let lastErrorData: any = null;
  let lastErrorMessage = "Failed to confirm sales order in Odoo";

  for (const url of urls) {
    try {
      const response = await axios.post(url, payload, {
        headers: {
          "Content-Type": "application/json",
          "x-api-key": apiKey,
          ...(cookie ? { Cookie: cookie } : {}),
        },
        timeout: 20000,
        validateStatus: () => true,
      });

      if (isHtmlResponse(response.data)) {
        lastErrorData = response.data;
        lastErrorMessage = `Odoo confirm sales order route not found for URL: ${url}`;
        continue;
      }

      const responseData = (response.data ?? {}) as Record<string, any>;
      const confirmedOrders = Array.isArray(
        responseData?.result?.confirmed_orders,
      )
        ? responseData.result.confirmed_orders
        : [];
      const firstConfirmedOrder = confirmedOrders?.[0] ?? null;
      const resolvedOdooOrderId =
        Number(
          firstConfirmedOrder?.odoo_order_id ??
            firstConfirmedOrder?.order_id ??
            0,
        ) || null;
      const resolvedInvoiceId =
        Number(firstConfirmedOrder?.invoice_id ?? 0) || null;
      const resolvedInvoiceDownloadUrl =
        firstConfirmedOrder?.invoice_download_url != null
          ? String(firstConfirmedOrder.invoice_download_url)
          : null;

      const responseErrors = Array.isArray(responseData?.result?.errors)
        ? responseData.result.errors
        : [];
      const success =
        response.status >= 200 &&
        response.status < 300 &&
        responseErrors.length === 0 &&
        (responseData?.status === "success" ||
          responseData?.success === true ||
          responseData?.result?.success === true ||
          Number(responseData?.result?.total_failed ?? 0) === 0);

      if (!success) {
        lastErrorData = responseData;
        lastErrorMessage =
          responseErrors?.[0]?.error ||
          responseData?.message ||
          responseData?.result?.message ||
          `Odoo confirm sales order sync failed for URL: ${url}`;
        continue;
      }

      return {
        success: true,
        message:
          responseData?.message ||
          responseData?.result?.message ||
          "Odoo sales order confirmed successfully",
        data: responseData,
        odooOrderId: resolvedOdooOrderId,
        invoice_id: resolvedInvoiceId,
        invoiceDownloadUrl: resolvedInvoiceDownloadUrl,
        invoice_download_url: resolvedInvoiceDownloadUrl,
      };
    } catch (error: any) {
      lastErrorData = error?.response?.data ?? null;
      lastErrorMessage =
        error?.response?.data?.message ||
        error?.message ||
        `Failed to confirm sales order in Odoo for URL: ${url}`;
    }
  }

  return {
    success: false,
    message: lastErrorMessage,
    data: lastErrorData,
  };
};

export const cancelSalesOrderInOdoo = async (
  payload: OdooCancelSalesOrderPayload,
): Promise<{
  success: boolean;
  message: string;
  data?: any;
  odooOrderId?: number | null;
}> => {
  const urls = getOdooCancelSalesOrderSyncUrls();

  if (urls.length === 0) {
    return {
      success: false,
      message:
        "Odoo cancel sales order sync is not configured. Set ODOO_CANCEL_SALES_ORDER_SYNC_URL or ODOO_CRM_BASE_URL.",
    };
  }

  const apiKey = process.env.ODOO_CRM_API_KEY?.trim();
  const cookie = process.env.ODOO_CRM_COOKIE?.trim();

  if (!apiKey) {
    return {
      success: false,
      message: "Odoo CRM API key is not configured. Set ODOO_CRM_API_KEY.",
    };
  }

  let lastErrorData: any = null;
  let lastErrorMessage = "Failed to cancel sales order in Odoo";

  for (const url of urls) {
    try {
      const response = await axios.post(url, payload, {
        headers: {
          "Content-Type": "application/json",
          "x-api-key": apiKey,
          ...(cookie ? { Cookie: cookie } : {}),
        },
        timeout: 20000,
        validateStatus: () => true,
      });

      if (isHtmlResponse(response.data)) {
        lastErrorData = response.data;
        lastErrorMessage = `Odoo cancel sales order route not found for URL: ${url}`;
        continue;
      }

      const responseData = (response.data ?? {}) as Record<string, any>;
      const cancelledOrders = Array.isArray(
        responseData?.result?.cancelled_orders,
      )
        ? responseData.result.cancelled_orders
        : Array.isArray(responseData?.result?.cancelled_order)
          ? responseData.result.cancelled_order
          : [];
      const firstCancelledOrder = cancelledOrders?.[0] ?? null;
      const resolvedOdooOrderId =
        Number(
          firstCancelledOrder?.odoo_order_id ??
            firstCancelledOrder?.order_id ??
            0,
        ) || null;

      const responseErrors = Array.isArray(responseData?.result?.errors)
        ? responseData.result.errors
        : [];
      const success =
        response.status >= 200 &&
        response.status < 300 &&
        responseErrors.length === 0 &&
        (responseData?.status === "success" ||
          responseData?.success === true ||
          responseData?.result?.success === true ||
          Number(responseData?.result?.total_failed ?? 0) === 0);

      if (!success) {
        lastErrorData = responseData;
        lastErrorMessage =
          responseErrors?.[0]?.error ||
          responseData?.message ||
          responseData?.result?.message ||
          `Odoo cancel sales order sync failed for URL: ${url}`;
        continue;
      }

      return {
        success: true,
        message:
          responseData?.message ||
          responseData?.result?.message ||
          "Odoo sales order cancelled successfully",
        data: responseData,
        odooOrderId: resolvedOdooOrderId,
      };
    } catch (error: any) {
      lastErrorData = error?.response?.data ?? null;
      lastErrorMessage =
        error?.response?.data?.message ||
        error?.message ||
        `Failed to cancel sales order in Odoo for URL: ${url}`;
    }
  }

  return {
    success: false,
    message: lastErrorMessage,
    data: lastErrorData,
  };
};

export const getOdooProductsStateWisePrices = async (): Promise<{
  success: boolean;
  message: string;
  data?: any[];
  raw?: any;
}> => {
  const urls = getOdooProductStateWisePriceUrls();

  if (urls.length === 0) {
    return {
      success: false,
      message:
        "Odoo product price sync URL is not configured. Set ODOO_PRODUCT_STATE_PRICE_URL or ODOO_CRM_BASE_URL.",
    };
  }

  const apiKey = process.env.ODOO_CRM_API_KEY?.trim();
  const cookie = process.env.ODOO_CRM_COOKIE?.trim();

  let lastErrorData: any = null;
  let lastErrorMessage = "Failed to fetch products from Odoo";

  for (const url of urls) {
    try {
      const response = await axios.post(
        url,
        {},
        {
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
            ...(apiKey ? { "x-api-key": apiKey } : {}),
            ...(cookie ? { Cookie: cookie } : {}),
          },
          timeout: 20000,
          validateStatus: () => true,
        },
      );

      if (isHtmlResponse(response.data)) {
        lastErrorData = response.data;
        lastErrorMessage = `Odoo product route not found for URL: ${url}`;
        continue;
      }

      const responseData = (response.data ?? {}) as Record<string, any>;
      const success =
        response.status >= 200 &&
        response.status < 300 &&
        (responseData?.success === undefined || Boolean(responseData?.success));

      if (!success) {
        lastErrorData = responseData;
        lastErrorMessage =
          responseData?.message || `Odoo product fetch failed for URL: ${url}`;
        continue;
      }

      return {
        success: true,
        message: responseData?.message || "Odoo products fetched successfully",
        data: Array.isArray(responseData?.data) ? responseData.data : [],
        raw: responseData,
      };
    } catch (error: any) {
      lastErrorData = error?.response?.data ?? null;
      lastErrorMessage =
        error?.response?.data?.message ||
        error?.message ||
        `Failed to fetch Odoo products for URL: ${url}`;
    }
  }

  return {
    success: false,
    message: lastErrorMessage,
    raw: lastErrorData,
  };
};

export const getOdooWarehouses = async (): Promise<{
  success: boolean;
  message: string;
  data?: any[];
  raw?: any;
}> => {
  const urls = getOdooWarehouseUrls();

  if (urls.length === 0) {
    return {
      success: false,
      message:
        "Odoo warehouse URL is not configured. Set ODOO_WAREHOUSE_LIST_URL or ODOO_CRM_BASE_URL.",
    };
  }

  const apiKey = process.env.ODOO_CRM_API_KEY?.trim();
  const cookie = process.env.ODOO_CRM_COOKIE?.trim();

  if (!apiKey) {
    return {
      success: false,
      message: "Odoo CRM API key is not configured. Set ODOO_CRM_API_KEY.",
    };
  }

  let lastErrorData: any = null;
  let lastErrorMessage = "Failed to fetch warehouses from Odoo";

  for (const url of urls) {
    try {
      const response = await axios.get(url, {
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "x-api-key": apiKey,
          ...(cookie ? { Cookie: cookie } : {}),
        },
        timeout: 20000,
        validateStatus: () => true,
      });

      if (isHtmlResponse(response.data)) {
        lastErrorData = response.data;
        lastErrorMessage = `Odoo warehouse route not found for URL: ${url}`;
        continue;
      }

      const responseData = (response.data ?? {}) as Record<string, any>;
      const success =
        response.status >= 200 &&
        response.status < 300 &&
        (responseData?.success === undefined || Boolean(responseData?.success));

      if (!success) {
        lastErrorData = responseData;
        lastErrorMessage =
          responseData?.message ||
          `Odoo warehouse fetch failed for URL: ${url}`;
        continue;
      }

      return {
        success: true,
        message:
          responseData?.message || "Odoo warehouses fetched successfully",
        data: Array.isArray(responseData?.data) ? responseData.data : [],
        raw: responseData,
      };
    } catch (error: any) {
      lastErrorData = error?.response?.data ?? null;
      lastErrorMessage =
        error?.response?.data?.message ||
        error?.message ||
        `Failed to fetch Odoo warehouses for URL: ${url}`;
    }
  }

  return {
    success: false,
    message: lastErrorMessage,
    raw: lastErrorData,
  };
};

export const getOdooProductStockByLocation = async (payload: {
  product_id?: number | string;
  warehouse_id: number | string;
  location_id?: number | string | null;
}): Promise<{
  success: boolean;
  message: string;
  data?: any;
  raw?: any;
}> => {
  const urls = getOdooProductStockByLocationUrls();

  if (urls.length === 0) {
    return {
      success: false,
      message:
        "Odoo product stock URL is not configured. Set ODOO_PRODUCT_STOCK_BY_LOCATION_URL or ODOO_CRM_BASE_URL.",
    };
  }

  const apiKey = process.env.ODOO_CRM_API_KEY?.trim();
  const cookie = process.env.ODOO_CRM_COOKIE?.trim();

  if (!apiKey) {
    return {
      success: false,
      message: "Odoo CRM API key is not configured. Set ODOO_CRM_API_KEY.",
    };
  }

  let lastErrorData: any = null;
  let lastErrorMessage = "Failed to fetch product stock from Odoo";

  for (const url of urls) {
    try {
      const response = await axios.post(url, payload, {
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "x-api-key": apiKey,
          ...(cookie ? { Cookie: cookie } : {}),
        },
        timeout: 20000,
        validateStatus: () => true,
      });

      if (isHtmlResponse(response.data)) {
        lastErrorData = response.data;
        lastErrorMessage = `Odoo product stock route not found for URL: ${url}`;
        continue;
      }

      const responseData = (response.data ?? {}) as Record<string, any>;
      const success =
        response.status >= 200 &&
        response.status < 300 &&
        (responseData?.success === undefined || Boolean(responseData?.success));

      if (!success) {
        lastErrorData = responseData;
        lastErrorMessage =
          responseData?.message ||
          `Odoo product stock fetch failed for URL: ${url}`;
        continue;
      }

      return {
        success: true,
        message:
          responseData?.message || "Odoo product stock fetched successfully",
        data: responseData?.data ?? responseData,
        raw: responseData,
      };
    } catch (error: any) {
      lastErrorData = error?.response?.data ?? null;
      lastErrorMessage =
        error?.response?.data?.message ||
        error?.message ||
        `Failed to fetch Odoo product stock for URL: ${url}`;
    }
  }

  return {
    success: false,
    message: lastErrorMessage,
    raw: lastErrorData,
  };
};

export const syncProductVariantMappingsToOdoo = async (payload: {
  mappings: Array<{
    product_id: number | string;
    crm_product_id: number | string;
  }>;
}): Promise<{
  success: boolean;
  message: string;
  data?: any;
}> => {
  if (!payload.mappings.length) {
    return {
      success: true,
      message: "No product variant mappings to sync",
      data: { mappings: [] },
    };
  }

  const explicitUrl = process.env.ODOO_PRODUCT_VARIANT_MAPPING_URL?.trim();
  const baseUrl =
    explicitUrl ??
    process.env.ODOO_CRM_BASE_URL?.trim() ??
    process.env.ODOO_BASE_URL?.trim() ??
    process.env.CRM_BASE_URL?.trim() ??
    "https://gramik-stg.odoo.com";
  const normalizedBaseUrl = baseUrl.trim().replace(/\/+$/, "");
  const urls = explicitUrl
    ? [normalizedBaseUrl]
    : [`${normalizedBaseUrl}/product/create_crm_product_mapping`];

  const apiKey =
    process.env.ODOO_CRM_API_KEY?.trim() ??
    "eda0a8d55e522318808e00741547b9f05e66be14";
  const cookie =
    process.env.ODOO_CRM_COOKIE?.trim() ??
    "frontend_lang=en_US; session_id=2EZJWMUc4GtyFoXU-pNnNgIRbHQwBRCoCzogMbXt9BC_Kx7vx0b7E6eXNdgc-nRs9seB9Rdw91s2atrIwNkM";

  let lastErrorData: any = null;
  let lastErrorMessage = "Failed to sync product variant mappings to Odoo";

  for (const url of urls) {
    try {
      const response = await axios.post(url, payload, {
        headers: {
          "Content-Type": "application/json",
          ...(apiKey ? { "x-api-key": apiKey } : {}),
          ...(cookie ? { Cookie: cookie } : {}),
        },
        timeout: 20000,
        validateStatus: () => true,
      });

      if (isHtmlResponse(response.data)) {
        lastErrorData = response.data;
        lastErrorMessage = `Odoo product mapping route not found for URL: ${url}`;
        continue;
      }

      const responseData = (response.data ?? {}) as Record<string, any>;
      const success =
        response.status >= 200 &&
        response.status < 300 &&
        (responseData?.success === undefined || Boolean(responseData?.success));

      if (!success) {
        lastErrorData = responseData;
        lastErrorMessage =
          responseData?.message ||
          `Odoo product mapping sync failed for URL: ${url}`;
        continue;
      }

      return {
        success: true,
        message:
          responseData?.message || "Odoo product mapping synced successfully",
        data: responseData,
      };
    } catch (error: any) {
      lastErrorData = error?.response?.data ?? null;
      lastErrorMessage =
        error?.response?.data?.message ||
        error?.message ||
        `Failed to sync Odoo product mappings for URL: ${url}`;
    }
  }

  return {
    success: false,
    message: lastErrorMessage,
    data: lastErrorData,
  };
};

/**
 * POST inventory/get_delivery_details → first delivery `picking_id` (not sale `order_id`).
 * URL: ODOO_INVENTORY_GET_DELIVERY_DETAILS_URL or `${ODOO_CRM_BASE_URL}/api/inventory/get_delivery_details`
 */
export const fetchOdooDeliveryPickingIdFromInventoryApi = async (
  odooOrderId: number,
): Promise<
  { ok: true; pickingId: number } | { ok: false; message: string; data?: any }
> => {
  const explicitUrl = `${process.env.ODOO_CRM_BASE_URL?.trim()}/inventory/get_delivery_details`;
  const baseUrl = explicitUrl;

  if (!baseUrl) {
    return {
      ok: false,
      message:
        "Inventory delivery-details URL not configured. Set ODOO_CRM_BASE_URL or ODOO_INVENTORY_GET_DELIVERY_DETAILS_URL.",
    };
  }

  const apiKey = process.env.ODOO_CRM_API_KEY?.trim();
  const cookie = process.env.ODOO_CRM_COOKIE?.trim();

  try {
    const response = await axios.post(
      baseUrl,
      { odoo_order_id: odooOrderId },
      {
        headers: {
          "Content-Type": "application/json",
          ...(apiKey ? { "x-api-key": apiKey } : {}),
          ...(cookie ? { Cookie: cookie } : {}),
        },
        timeout: 25000,
        validateStatus: () => true,
      },
    );

    const raw = response.data as Record<string, any>;
    if (response.status < 200 || response.status >= 300) {
      return {
        ok: false,
        message:
          raw?.message ||
          raw?.description ||
          `get_delivery_details failed (HTTP ${response.status})`,
        data: raw,
      };
    }

    if (raw && raw.success === false) {
      return {
        ok: false,
        message: raw?.message || "get_delivery_details returned success: false",
        data: raw,
      };
    }

    const data = raw?.data ?? raw;
    const deliveries = Array.isArray(data?.deliveries)
      ? data.deliveries
      : Array.isArray(raw?.deliveries)
        ? raw.deliveries
        : [];

    const pickingRaw =
      deliveries[0]?.picking_id ??
      deliveries[0]?.pickingId ??
      deliveries[0]?.id;
    const pickingId = Number(pickingRaw);

    if (!Number.isFinite(pickingId) || pickingId <= 0) {
      return {
        ok: false,
        message:
          "No delivery picking_id returned for this Odoo order. Confirm stock moves exist in Odoo.",
        data: raw,
      };
    }

    return { ok: true, pickingId };
  } catch (error: any) {
    return {
      ok: false,
      message:
        error?.response?.data?.message ||
        error?.response?.data?.description ||
        error?.message ||
        "get_delivery_details request failed",
      data: error?.response?.data ?? null,
    };
  }
};

/** Use cached `odoo_delivery_picking_id` or fetch from inventory API and persist. */
export const resolveAndPersistOdooDeliveryPickingIdForOrder = async (order: {
  id: number;
  odooOrderId: number | null;
  odooDeliveryPickingId: number | null;
}): Promise<
  { ok: true; pickingId: number } | { ok: false; message: string; data?: any }
> => {
  const cached = Number(order.odooDeliveryPickingId ?? 0);
  if (Number.isFinite(cached) && cached > 0) {
    return { ok: true, pickingId: cached };
  }

  const oid = Number(order.odooOrderId ?? 0);
  if (!Number.isFinite(oid) || oid <= 0) {
    return {
      ok: false,
      message:
        "Order has no Odoo sale order id (odoo_order_id). Sync to Odoo first.",
    };
  }

  const fetched = await fetchOdooDeliveryPickingIdFromInventoryApi(oid);
  if (!fetched.ok) {
    return {
      ok: false,
      message: fetched.message,
      data: (fetched as any).data,
    };
  }

  await prisma.order.update({
    where: { id: order.id },
    data: { odooDeliveryPickingId: fetched.pickingId },
  });

  return { ok: true, pickingId: fetched.pickingId };
};

export const syncTransitDetailsToAPI = async (payload: {
  delivery_order_id: number;
  transit_details: Array<{
    datetime: string;
    location: string;
    note: string;
    status: string;
  }>;
}): Promise<{
  success: boolean;
  message: string;
  data?: any;
}> => {
  if (!payload.transit_details.length) {
    return {
      success: true,
      message: "No transit details to sync",
      data: { transit_details: [] },
    };
  }

  const explicitUrl = process.env.ODOO_CRM_BASE_URL?.trim();
  const baseUrl = explicitUrl ?? "";
  const normalizedBaseUrl = baseUrl.trim().replace(/\/+$/, "");
  const urls = [`${normalizedBaseUrl}/inventory/update_transit_details`];

  console.log(payload, "??????????????????????????????");

  const apiKey = process.env.ODOO_CRM_API_KEY?.trim();

  let lastErrorData: any = null;
  let lastErrorMessage = "Failed to sync transit details";

  for (const url of urls) {
    try {
      const response = await axios.post(url, payload, {
        headers: {
          "Content-Type": "application/json",
          ...(apiKey ? { "x-api-key": apiKey } : {}),
        },
        timeout: 20000,
        validateStatus: () => true,
      });

      if (isHtmlResponse(response.data)) {
        lastErrorData = response.data;
        lastErrorMessage = `Transit details route not found for URL: ${url}`;
        continue;
      }

      const responseData = (response.data ?? {}) as Record<string, any>;
      const success =
        response.status >= 200 &&
        response.status < 300 &&
        (responseData?.success === undefined || Boolean(responseData?.success));

      if (!success) {
        lastErrorData = responseData;
        lastErrorMessage =
          responseData?.message ||
          `Transit details sync failed for URL: ${url}`;
        continue;
      }

      return {
        success: true,
        message: responseData?.message || "Transit details synced successfully",
        data: responseData,
      };
    } catch (error: any) {
      lastErrorData = error?.response?.data ?? null;
      lastErrorMessage =
        error?.response?.data?.message ||
        error?.message ||
        `Failed to sync transit details for URL: ${url}`;
    }
  }

  return {
    success: false,
    message: lastErrorMessage,
    data: lastErrorData,
  };
};
