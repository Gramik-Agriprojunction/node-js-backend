import {
  type Address,
  DarkStoreCommissionType,
  InventoryAction,
} from "@prisma/client";
import { prisma } from "../prisma";
import { reverseGeocode } from "./userProfile.service";
import { sendAndStoreNotification } from "./pushNotification.service";

const normalizeRole = (raw: string) =>
  String(raw ?? "")
    .trim()
    .toUpperCase()
    .replace(/[\s_-]+/g, "");

const normalizeMobile = (value: string | number | null | undefined): string => {
  const digits = String(value ?? "").replace(/\D/g, "");
  return digits.length > 10 ? digits.slice(-10) : digits;
};

/** DB `where` bbox (~±90m lat); phir haversine se tight match */
const ADDRESS_LAT_LON_EPS_DEG = 0.0008;
const ADDRESS_COORD_MATCH_MAX_KM = 0.08;

const haversineKm = (
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number => {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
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

export type DarkStoreWalkInOrderItem = {
  productId: number;
  variantId: number;
  quantity: number;
};

export type DarkStoreWalkInOrderPayload = {
  darkStoreUserId: number;
  farmerName: string;
  farmerMobile: string;
  /** Free-text line; counter sale can send only this (+ farmer + items). */
  address?: string;
  /** Optional; pricing state falls back to warehouse `BusinessLocation.state` */
  lat?: number;
  lng?: number;
  long?: number;
  /** Optional if lat/long present (reverse geocode fills gaps) */
  city?: string;
  state?: string;
  stateName?: string;
  district?: string;
  pinCode?: string;
  pin_code?: string;
  items: DarkStoreWalkInOrderItem[];
  paymentMode?: string;
  couponCode?: string | null;
};

const resolveState = async (stateNameRaw: string) => {
  const trimmed = String(stateNameRaw ?? "").trim();
  if (!trimmed) return null;
  return prisma.state.findFirst({
    where: { name: { equals: trimmed, mode: "insensitive" } },
  });
};

/** When counter-sale sends only a free-text address, PIN may be unknown. */
const COUNTER_SALE_PLACEHOLDER_PIN = "000000";

export const createDarkStoreWalkInOrderService = async (
  payload: DarkStoreWalkInOrderPayload,
) => {
  try {
    const {
      darkStoreUserId,
      farmerName,
      farmerMobile,
      items,
      couponCode = null,
    } = payload;

    const parseCoord = (v: unknown): number | null => {
      if (v == null || v === "") return null;
      const n = Number(v);
      return Number.isFinite(n) ? n : null;
    };

    const lat = parseCoord(payload.lat);
    const lng = parseCoord(
      payload.lng ?? payload.long ?? (payload as any).longitude,
    );
    const hasCoords = lat != null && lng != null;

    if (!farmerName?.trim()) {
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: "Farmer name is required",
      };
    }

    const mobile = normalizeMobile(farmerMobile);
    if (mobile.length !== 10) {
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: "Valid 10-digit farmer mobile is required",
      };
    }

    if (!items?.length) {
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: "At least one order item is required",
      };
    }

    for (const item of items) {
      if (!item.quantity || item.quantity <= 0) {
        return {
          status: false,
          statusCode: 400,
          data: null,
          msg: "Each item quantity must be greater than 0",
        };
      }
    }

    const actor = await prisma.user.findFirst({
      where: { id: darkStoreUserId, deletedAt: null },
      select: { role: { select: { name: true } } },
    });
    const roleNorm = normalizeRole(actor?.role?.name ?? "");
    if (!new Set(["DARKSTORE", "DSO", "BSO"]).has(roleNorm)) {
      return {
        status: false,
        statusCode: 403,
        data: null,
        msg: "Dark store walk-in order is not allowed for this role",
      };
    }

    const userDetails = await prisma.userDetails.findFirst({
      where: { userId: darkStoreUserId, deletedAt: null },
      select: { warehouseId: true },
    });
    const businessLocationId = userDetails?.warehouseId ?? null;
    if (
      businessLocationId == null ||
      !Number.isFinite(Number(businessLocationId))
    ) {
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: "Data not found",
      };
    }

    const warehouse = await prisma.businessLocation.findFirst({
      where: { id: Number(businessLocationId) },
      select: { state: true, pincode: true, city: true },
    });

    let lineAddress = String(payload.address ?? "").trim() || null;
    let city = String(payload.city ?? "").trim() || null;
    let district = String(payload.district ?? "").trim() || null;
    let stateName = String(payload.stateName ?? payload.state ?? "").trim() || null;
    let pin = String(payload.pinCode ?? payload.pin_code ?? "").trim() || null;

    if (hasCoords) {
      const geo = await reverseGeocode(lat!, lng!);
      if (!lineAddress && geo.fullAddress) lineAddress = geo.fullAddress;
      if (!city && geo.city) city = geo.city;
      if (!district && geo.district) district = geo.district;
      if (!stateName && geo.state) stateName = geo.state;
      if (!pin && geo.pin) pin = geo.pin;
    }

    if (!lineAddress) {
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: hasCoords
          ? "Address is required (address, or resolvable via lat/lng)"
          : "address is required when lat/lng are not sent",
      };
    }

    if (!pin) {
      const whPin = warehouse?.pincode?.trim();
      if (whPin) pin = whPin;
    }
    if (!pin) pin = COUNTER_SALE_PLACEHOLDER_PIN;

    /** Counter sale: stock from VariantInventory — state is optional (display + optional LP preference only). */
    let stateRow: { id: number; name: string } | null = null;
    let stateDisplayName = "—";
    if (stateName) {
      stateRow = await resolveState(stateName);
      stateDisplayName = (stateRow?.name ?? stateName).trim() || "—";
    } else {
      const whState = warehouse?.state?.trim();
      if (whState) {
        stateRow = await resolveState(whState);
        stateDisplayName = (stateRow?.name ?? whState).trim() || "—";
      }
    }

    const whCity = warehouse?.city?.trim() || null;
    const cityResolved = city || district || whCity || "—";

    const farmerRole = await prisma.role.findFirst({
      where: { name: "FARMER" },
    });
    if (!farmerRole) {
      return {
        status: false,
        statusCode: 500,
        data: null,
        msg: "FARMER role is not configured",
      };
    }

    const productIds = Array.from(new Set(items.map((i) => i.productId)));
    const variantIds = Array.from(new Set(items.map((i) => i.variantId)));
    const warehouseLocationId = Number(businessLocationId);

    const [products, variants, locationPrices, variantInventories] =
      await Promise.all([
      prisma.product.findMany({
        where: { id: { in: productIds } },
        select: { id: true, name: true, price: true },
      }),
      prisma.productVariant.findMany({
        where: { id: { in: variantIds } },
        select: { id: true, sku: true, productId: true },
      }),
      prisma.productVariantLocationPrice.findMany({
        where: {
          variantId: { in: variantIds },
          status: "ACTIVE",
        },
        select: {
          variantId: true,
          farmerPrice: true,
          isAvailable: true,
        },
        orderBy: [{ variantId: "asc" }, { id: "asc" }],
      }),
      prisma.variantInventory.findMany({
        where: {
          variantId: { in: variantIds },
          businessLocationId: warehouseLocationId,
        },
        select: { id: true, variantId: true, quantity: true },
        orderBy: { id: "asc" },
      }),
    ]);

    const productMap = new Map(products.map((p) => [p.id, p]));
    const variantMap = new Map(variants.map((v) => [v.id, v]));
    /**
     * Counter sale + dark-store inventory: farmer price only (`getDarkStoreInventoryService` rule first),
     * else first ACTIVE row with farmerPrice; never seller price.
     */
    const lpFarmerListStyleByVariant = new Map<
      number,
      (typeof locationPrices)[number]
    >();
    const lpFarmerAnyRowByVariant = new Map<
      number,
      (typeof locationPrices)[number]
    >();
    for (const row of locationPrices) {
      if (row.farmerPrice == null) continue;
      if (
        row.isAvailable &&
        !lpFarmerListStyleByVariant.has(row.variantId)
      ) {
        lpFarmerListStyleByVariant.set(row.variantId, row);
      }
      if (!lpFarmerAnyRowByVariant.has(row.variantId)) {
        lpFarmerAnyRowByVariant.set(row.variantId, row);
      }
    }

    const unitPriceForVariant = (variantId: number, productId: number) => {
      const listRow = lpFarmerListStyleByVariant.get(variantId);
      if (listRow) return Number(listRow.farmerPrice);
      const anyFarmer = lpFarmerAnyRowByVariant.get(variantId);
      if (anyFarmer) return Number(anyFarmer.farmerPrice);
      return Number(productMap.get(productId)?.price ?? 0);
    };

    const inventoryByVariant = new Map<
      number,
      { id: number; quantity: number }
    >();
    for (const row of variantInventories) {
      if (inventoryByVariant.has(row.variantId)) continue;
      inventoryByVariant.set(row.variantId, {
        id: row.id,
        quantity: Number(row.quantity ?? 0),
      });
    }

    for (const item of items) {
      const p = productMap.get(item.productId);
      const v = variantMap.get(item.variantId);
      if (!p || !v || v.productId !== item.productId) {
        return {
          status: false,
          statusCode: 404,
          data: null,
          msg: `Invalid product/variant: productId ${item.productId}, variantId ${item.variantId}`,
        };
      }
    }

    const requiredQtyByVariant = new Map<number, number>();
    for (const item of items) {
      requiredQtyByVariant.set(
        item.variantId,
        (requiredQtyByVariant.get(item.variantId) ?? 0) + item.quantity,
      );
    }

    for (const [variantId, requiredQty] of requiredQtyByVariant.entries()) {
      const v = variantMap.get(variantId);
      const unit = v ? unitPriceForVariant(variantId, v.productId) : 0;
      if (!Number.isFinite(unit) || unit <= 0) {
        return {
          status: false,
          statusCode: 400,
          data: null,
          msg: `Pricing not configured for variant ${variantId} (no farmer price on catalog row or product price)`,
        };
      }
      const inv = inventoryByVariant.get(variantId);
      if (!inv) {
        return {
          status: false,
          statusCode: 400,
          data: null,
          msg: `No inventory for variant ${variantId} at this store`,
        };
      }
      if (inv.quantity < requiredQty) {
        return {
          status: false,
          statusCode: 400,
          data: null,
          msg: `Insufficient stock for variant ${variantId}`,
        };
      }
    }

    let subtotal = 0;
    const orderItemsData = items.map((item) => {
      const price = unitPriceForVariant(item.variantId, item.productId);
      const total = price * item.quantity;
      subtotal += total;
      return {
        productId: item.productId,
        variantId: item.variantId,
        quantity: item.quantity,
        price,
        total,
      };
    });

    let couponDiscount = 0;
    let couponRecord: { id: number; code: string } | null = null;
    if (couponCode?.trim()) {
      const coupon = await prisma.coupon.findFirst({
        where: { code: couponCode.toUpperCase().trim(), status: "ACTIVE" },
      });
      if (!coupon) {
        return {
          status: false,
          statusCode: 400,
          data: null,
          msg: "Invalid or inactive coupon code",
        };
      }
      couponRecord = { id: coupon.id, code: coupon.code };
      couponDiscount =
        coupon.type === "PERCENTAGE"
          ? Math.min(
              (subtotal * coupon.value) / 100,
              coupon.maxDiscount ?? Infinity,
            )
          : coupon.value;
      couponDiscount = Math.min(couponDiscount, subtotal);
    }

    const deliveryFee = 0;
    const totalAmount = subtotal - couponDiscount + deliveryFee;
    const paymentMode =
      String(payload.paymentMode ?? "COD")
        .trim()
        .toUpperCase() === "ONLINE"
        ? "ONLINE"
        : "COD";

    const shippingJson = {
      fullName: farmerName.trim(),
      mobile,
      address: lineAddress,
      city: cityResolved,
      stateName: stateDisplayName,
      district,
      pinCode: pin,
      lat: lat,
      long: lng,
    };

    const hasOtp = await hasOrderOtpColumn();

    const { order, farmer, addressRow, addressReused } =
      await prisma.$transaction(async (tx) => {
      let fr = await tx.user.findFirst({
        where: { mobile, deletedAt: null },
      });

      if (!fr) {
        fr = await tx.user.create({
          data: {
            mobile,
            name: farmerName.trim(),
            roleId: farmerRole.id,
            status: "ACTIVE",
            createdBy: darkStoreUserId,
          },
        });
      } else if (farmerName.trim() && fr.name !== farmerName.trim()) {
        fr = await tx.user.update({
          where: { id: fr.id },
          data: { name: farmerName.trim() },
        });
      }

      const farmerId = fr.id;

      let matched: Address | null = null;
      if (hasCoords) {
        const latMin = lat! - ADDRESS_LAT_LON_EPS_DEG;
        const latMax = lat! + ADDRESS_LAT_LON_EPS_DEG;
        const lngMin = lng! - ADDRESS_LAT_LON_EPS_DEG;
        const lngMax = lng! + ADDRESS_LAT_LON_EPS_DEG;

        const inBox = await tx.address.findMany({
          where: {
            userId: farmerId,
            lat: { gte: latMin, lte: latMax },
            long: { gte: lngMin, lte: lngMax },
          },
        });

        let bestKm = Infinity;
        for (const row of inBox) {
          if (row.lat == null || row.long == null) continue;
          const d = haversineKm(Number(row.lat), Number(row.long), lat!, lng!);
          if (d <= ADDRESS_COORD_MATCH_MAX_KM && d < bestKm) {
            bestKm = d;
            matched = row;
          }
        }
      } else {
        const normalizedAddr = lineAddress.trim().toLowerCase();
        const candidates = await tx.address.findMany({
          where: { userId: farmerId, pinCode: pin },
        });
        for (const row of candidates) {
          if (row.address.trim().toLowerCase() === normalizedAddr) {
            matched = row;
            break;
          }
        }
      }

      let ar: Address;
      let addressReused = false;
      if (matched) {
        ar = matched;
        addressReused = true;
      } else {
        const addrCount = await tx.address.count({
          where: { userId: farmerId },
        });
        const makeDefault = addrCount === 0;
        if (makeDefault) {
          await tx.address.updateMany({
            where: { userId: farmerId },
            data: { isDefault: false },
          });
        }

        ar = await tx.address.create({
          data: {
            userId: farmerId,
            createdBy: darkStoreUserId,
            fullName: farmerName.trim(),
            mobile,
            address: lineAddress,
            city: cityResolved,
            stateName: stateDisplayName,
            district: district ?? null,
            pinCode: pin,
            lat: lat ?? null,
            long: lng ?? null,
            isDefault: makeDefault,
          },
        });
      }

      const orderCode = await generateOrderCode(tx);
      const otp = generateOrderOtp();
      const createdOrder = await tx.order.create({
        data: {
          code: orderCode,
          ...(hasOtp ? { otp } : {}),
          userId: farmerId,
          createdBy: darkStoreUserId,
          businessLocationId: Number(businessLocationId),
          addressId: ar.id,
          shippingAddress: shippingJson as any,
          billingAddress: shippingJson as any,
          status: "DELIVERED",
          subtotal,
          discount: 0,
          couponCode: couponCode?.trim() ? couponCode.toUpperCase().trim() : null,
          couponDiscount,
          deliveryFee,
          totalAmount,
          paymentMode,
          paymentStatus: "PAID",
          confirmedAt: new Date(),
          items: { create: orderItemsData },
        } as any,
        include: { items: true },
      });

      /** Direct counter-sale: commission % from singleton config → `dark_store_commision`. */
      const commissionConfig = await tx.darkStoreOrderCommissionConfig.findUnique({
        where: { id: 1 },
        select: { directOrderCommissionPercent: true },
      });
      const commissionPct = Math.min(
        100,
        Math.max(
          0,
          Number(commissionConfig?.directOrderCommissionPercent ?? 0),
        ),
      );
      const commissionAmount =
        Math.round(((Number(totalAmount) * commissionPct) / 100) * 100) / 100;

      await tx.darkStoreCommission.create({
        data: {
          userId: darkStoreUserId,
          orderId: createdOrder.id,
          commissionType: DarkStoreCommissionType.DIRECT_SALE,
          commissionPercentage: commissionPct,
          commissionAmount,
        },
      });

      for (const [variantId, requiredQty] of requiredQtyByVariant.entries()) {
        const invRow = await tx.variantInventory.findFirst({
          where: {
            variantId,
            businessLocationId: warehouseLocationId,
          },
          select: { id: true, quantity: true },
          orderBy: { id: "asc" },
        });
        if (!invRow) {
          throw new Error(`No inventory for variant ${variantId} at this store`);
        }
        const nextQty = Math.max(
          0,
          Number(invRow.quantity ?? 0) - requiredQty,
        );
        await tx.variantInventory.update({
          where: { id: invRow.id },
          data: {
            quantity: nextQty,
            action: InventoryAction.STOCK_OUT,
          },
        });
      }

      if (couponRecord) {
        await tx.coupon.update({
          where: { id: couponRecord.id },
          data: { usedCount: { increment: 1 } },
        });
      }

      return { order: createdOrder, farmer: fr, addressRow: ar, addressReused };
    });

    const enrichedItems = order.items.map((item: any) => ({
      ...item,
      productName: productMap.get(item.productId)?.name ?? null,
      variantSku: variantMap.get(item.variantId)?.sku ?? null,
    }));

    const farmerId = farmer.id;
    if (farmerId) {
      await sendAndStoreNotification({
        userId: farmerId,
        title: "Order delivered",
        message: `Aapka order #${order.code ?? order.id} ₹${Math.round(
          Number(order.totalAmount ?? 0),
        )} — delivered`,
        type: "ORDER_DELIVERED",
        data: {
          screen: "OrderDetail",
          orderId: String(order.id),
        },
        meta: {
          screen: "OrderDetail",
          entityType: "ORDER",
          entityId: order.id,
          status: "DELIVERED",
        },
      });
    }

    return {
      status: true,
      statusCode: 201,
      msg: "Walk-in order created and marked delivered",
      data: {
        order: { ...order, items: enrichedItems },
        farmer: { id: farmerId, mobile, name: farmer.name ?? farmerName.trim() },
        address: { id: addressRow.id, reused: addressReused },
      },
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
