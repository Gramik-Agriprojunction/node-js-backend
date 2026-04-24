import { BusinessLocation, InventoryAction, Prisma } from "@prisma/client";
import { prisma } from "../prisma";
import * as productService from "../services/products.service";
import { getAdminProductStockByLocation } from "../services/dashboard.service";

type PaginationParams = {
  page?: string | number;
  limit?: string | number;
  search?: string;
  status?: string;
};

type BusinessLocationBody = {
  name: string;
  odooLocationId?: number;
  odoo_location_id?: number;
  code?: string;
  companyId?: number;
  company_id?: number;
  companyName?: string;
  company_name?: string;
  crmCompanyId?: string | number | boolean | null;
  crm_company_id?: string | number | boolean | null;
  state?: string;
  city?: string;
  pincode?: string;
  address?: string;
  lat?: number;
  long?: number;
  gstin?: string;
  status?: string;
  contactPersonName?: string;
  contact_person_name?: string;
  contactPersonNumber?: string;
  contact_person_number?: string;
  contactPersonMobile?: string;
  contact_person_mobile?: string;
  locationType?: string;
  location_type?: string;
};

const normalizeCrmCompanyId = (
  value: string | number | boolean | null | undefined,
): string | null | undefined => {
  if (value === undefined) return undefined;
  if (value === null || value === false || value === "") return null;
  return String(value);
};

const normalizeLocationType = (
  value: string | undefined | null,
): "GRAMIK" | "DARKSTORE" => {
  const upper = String(value ?? "")
    .trim()
    .toUpperCase();
  if (upper === "DARKSTORE" || upper === "DARK_STORE") return "DARKSTORE";
  return "GRAMIK";
};

const normalizeStatus = (value: string | undefined | null): string => {
  const upper = String(value ?? "")
    .trim()
    .toUpperCase();
  if (upper === "INACTIVE") return "INACTIVE";
  return "ACTIVE";
};

const buildBusinessLocationCreateData = (
  body: Partial<BusinessLocationBody>,
): Prisma.BusinessLocationUncheckedCreateInput => {
  const data = {
    name: body.name as string,
    odooLocationId: body.odooLocationId ?? body.odoo_location_id,
    code: body.code,
    companyId: body.companyId ?? body.company_id,
    companyName: body.companyName ?? body.company_name,
    crmCompanyId: normalizeCrmCompanyId(body.crmCompanyId ?? body.crm_company_id),
    state: body.state,
    city: body.city,
    pincode: body.pincode,
    address: body.address,
    lat: body.lat,
    long: body.long,
    gstin: body.gstin,
    locationType: normalizeLocationType(
      body.locationType ?? body.location_type,
    ),
    status: normalizeStatus(body.status),
    contactPersonName: body.contactPersonName ?? body.contact_person_name,
    contactPersonNumber: body.contactPersonNumber ?? body.contact_person_number,
    contactPersonMobile: body.contactPersonMobile ?? body.contact_person_mobile,
  };
  return data as unknown as Prisma.BusinessLocationUncheckedCreateInput;
};

const buildBusinessLocationUpdateData = (
  body: Partial<BusinessLocationBody>,
): Prisma.BusinessLocationUncheckedUpdateInput => {
  const data: Record<string, unknown> = {
    name: body.name,
    odooLocationId: body.odooLocationId ?? body.odoo_location_id,
    code: body.code,
    companyId: body.companyId ?? body.company_id,
    companyName: body.companyName ?? body.company_name,
    crmCompanyId: normalizeCrmCompanyId(body.crmCompanyId ?? body.crm_company_id),
    state: body.state,
    city: body.city,
    pincode: body.pincode,
    address: body.address,
    lat: body.lat,
    long: body.long,
    gstin: body.gstin,
    contactPersonName: body.contactPersonName ?? body.contact_person_name,
    contactPersonNumber: body.contactPersonNumber ?? body.contact_person_number,
    contactPersonMobile: body.contactPersonMobile ?? body.contact_person_mobile,
  };
  if (body.locationType !== undefined || body.location_type !== undefined) {
    data.locationType = normalizeLocationType(
      body.locationType ?? body.location_type,
    );
  }
  if (body.status !== undefined) {
    data.status = normalizeStatus(body.status);
  }
  return data as unknown as Prisma.BusinessLocationUncheckedUpdateInput;
};

type VariantInventorySyncRow = {
  variantId: number;
  productId: number | null;
  businessLocationId: number;
  odooBusinessLocationId: number | null;
  companyId: number | null;
  action: InventoryAction;
  quantity: number;
  note: string | null;
};

/**
 * Pulls Odoo stock for a warehouse and upserts CRM variant inventory via
 * `createVariantInventory`. No-op when `odooLocationId` is missing.
 */
const syncVariantInventoryFromOdooWarehouse = async (params: {
  businessLocationId: number;
  odooLocationId: number | null;
  companyId: number | null;
}): Promise<{
  variantRows: VariantInventorySyncRow[];
  inventoryResult: Awaited<ReturnType<typeof productService.createVariantInventory>> | null;
  totalProducts: number;
  syncedCount: number;
}> => {
  const { businessLocationId, odooLocationId, companyId } = params;

  if (!odooLocationId || odooLocationId <= 0) {
    return {
      variantRows: [],
      inventoryResult: null,
      totalProducts: 0,
      syncedCount: 0,
    };
  }

  const stockResponse = await getAdminProductStockByLocation({
    warehouseId: odooLocationId,
  });

  const allData = Array.isArray(stockResponse?.data?.products)
    ? stockResponse.data.products
    : [];

  const payload = await Promise.all(
    allData.map(async (variant: any) => {
      const variantRow = await prisma.productVariant.findFirst({
        where: {
          odooVariantId: String(variant?.product_id),
        },
        include: {
          product: true,
        },
      });

      if (!variantRow?.id) {
        return null;
      }

      return {
        variantId: variantRow.id,
        productId: variantRow.product?.id ?? null,
        businessLocationId,
        odooBusinessLocationId: odooLocationId,
        companyId,
        action: InventoryAction.STOCK_IN,
        quantity: Number(variant?.stocks?.[0]?.available_quantity ?? 0) || 0,
        note: "Odoo warehouse stock sync",
      } satisfies VariantInventorySyncRow;
    }),
  );

  const validPayload = payload.filter(
    (item): item is VariantInventorySyncRow =>
      item !== null && item !== undefined,
  );

  let inventoryResult = null;
  if (validPayload.length > 0) {
    inventoryResult =
      await productService.createVariantInventory(validPayload);
  }

  return {
    variantRows: validPayload,
    inventoryResult,
    totalProducts: allData.length,
    syncedCount: validPayload.length,
  };
};

export const findAllBusinessLocations = async (
  params: PaginationParams = {},
): Promise<{
  data: BusinessLocation[];
  meta: { total: number; page: number; limit: number; totalPages: number };
}> => {
  const { page = "1", limit = "10", search, status } = params;
  const pageNum = Math.max(1, parseInt(page as string) || 1);
  const limitNum = Math.min(100, Math.max(1, parseInt(limit as string) || 10));
  const skip = (pageNum - 1) * limitNum;

  const where: Prisma.BusinessLocationWhereInput = {};
  if (status && String(status).trim().toUpperCase() !== "ALL") {
    where.status = String(status).trim().toUpperCase();
  }
  if (search) {
    where.OR = [
      { name: { contains: search, mode: "insensitive" } },
      { city: { contains: search, mode: "insensitive" } },
      { state: { contains: search, mode: "insensitive" } },
      { gstin: { contains: search, mode: "insensitive" } },
    ];
  }

  const [data, total] = await Promise.all([
    prisma.businessLocation.findMany({
      where,
      skip,
      take: limitNum,
      orderBy: { id: "desc" },
    }),
    prisma.businessLocation.count({ where }),
  ]);

  return {
    data,
    meta: {
      total,
      page: pageNum,
      limit: limitNum,
      totalPages: Math.ceil(total / limitNum),
    },
  };
};

export const getBusinessLocationById = async (id: number) => {
  const data = await prisma.businessLocation.findUnique({ where: { id } });
  if (!data) {
    return {
      status: false,
      statusCode: 404,
      data: null,
      msg: "Business location not found",
    };
  }
  return {
    status: true,
    statusCode: 200,
    data,
    msg: "Business location details",
  };
};

export const createBusinessLocation = async (body: BusinessLocationBody) => {
  const data = await prisma.businessLocation.create({
    data: buildBusinessLocationCreateData(body),
  });

  const sync = await syncVariantInventoryFromOdooWarehouse({
    businessLocationId: data.id,
    odooLocationId: data.odooLocationId ?? null,
    companyId: data.companyId ?? null,
  });

  return {
    status: true,
    statusCode: 201,
    data: {
      businessLocation: data,
      variantRows: sync.variantRows,
      inventoryResult: sync.inventoryResult,
      totalProducts: sync.totalProducts,
      syncedCount: sync.syncedCount,
    },
    msg: "Business location created",
  };
};

export const updateBusinessLocation = async (id: number, body: any) => {
  const exists = await prisma.businessLocation.findUnique({
    where: { id },
  });

  if (!exists) {
    return {
      status: false,
      statusCode: 404,
      data: null,
      msg: "Business location not found",
    };
  }

  const updatedLocation = await prisma.businessLocation.update({
    where: { id },
    data: buildBusinessLocationUpdateData(body),
  });

  const sync = await syncVariantInventoryFromOdooWarehouse({
    businessLocationId: id,
    odooLocationId: updatedLocation.odooLocationId ?? null,
    companyId: updatedLocation.companyId ?? null,
  });

  return {
    status: true,
    statusCode: 200,
    data: {
      businessLocation: updatedLocation,
      variantRows: sync.variantRows,
      inventoryResult: sync.inventoryResult,
      totalProducts: sync.totalProducts,
      syncedCount: sync.syncedCount,
    },
    msg: "Business location updated",
  };
};

export const deleteBusinessLocation = async (id: number) => {
  const exists = await prisma.businessLocation.findUnique({ where: { id } });
  if (!exists) {
    return {
      status: false,
      statusCode: 404,
      data: null,
      msg: "Business location not found",
    };
  }

  await prisma.businessLocation.delete({ where: { id } });
  return {
    status: true,
    statusCode: 200,
    data: null,
    msg: "Business location deleted",
  };
};
