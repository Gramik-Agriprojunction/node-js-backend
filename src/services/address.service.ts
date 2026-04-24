import { prisma } from "../prisma";
import { Prisma } from "@prisma/client";
import { reverseGeocode } from "./userProfile.service";
import {
  syncAddressToOdooChildContact,
  syncFarmerToOdooCrm,
} from "./odooCrm.service";

import { PaginationResult, PaginationParams } from "../types/pagination";

const ensureParentUserOdooId = async (
  tx: any,
  input: {
    userId: number;
    name?: string | null;
    mobile?: string | null;
    createdBy?: number | null;
    location: {
      fullAddress: string;
      state: string;
      district: string;
      block?: string | null;
      village?: string | null;
      pin: string;
      lat?: number | null;
      long?: number | null;
    };
  },
) => {
  const parentUser = await tx.user.findUnique({
    where: { id: Number(input.userId) },
    select: {
      id: true,
      name: true,
      mobile: true,
      odooId: true,
    },
  });

  if (!parentUser) {
    throw new Error("Farmer not found");
  }

  if (parentUser.odooId) {
    return parentUser.odooId;
  }

  const odooSyncResult = await syncFarmerToOdooCrm({
    name: String(input.name ?? parentUser.name ?? "").trim() || "Customer",
    mobile:
      String(input.mobile ?? parentUser.mobile ?? "").trim() ||
      String(parentUser.id),
    source: "APP",
    userId: parentUser.id,
    createdBy: input.createdBy ?? undefined,
    location: {
      fullAddress: input.location.fullAddress,
      state: input.location.state,
      district: input.location.district,
      block: input.location.block ?? undefined,
      village: input.location.village ?? undefined,
      pin: input.location.pin,
      lat: input.location.lat ?? undefined,
      long: input.location.long ?? undefined,
    },
    crops: [],
  });

  if (!odooSyncResult.success) {
    throw new Error(
      `Parent farmer Odoo sync failed: ${odooSyncResult.message}`,
    );
  }

  const resolvedOdooId = odooSyncResult.odooId?.trim();
  if (!resolvedOdooId) {
    throw new Error("Parent farmer Odoo ID not returned");
  }

  const existingOdooOwner = await tx.user.findFirst({
    where: {
      odooId: resolvedOdooId,
      id: { not: parentUser.id },
    },
    select: { id: true },
  });

  if (!existingOdooOwner) {
    await tx.user.update({
      where: { id: parentUser.id },
      data: { odooId: resolvedOdooId },
    });
  } else {
  }

  return resolvedOdooId;
};

export const createAddress = async (
  data: any,
  options?: {
    syncToOdooChild?: boolean;
  },
) => {
  const reqLat =
    data?.lat !== undefined && data?.lat !== null && data?.lat !== ""
      ? Number(data.lat)
      : undefined;
  const reqLong =
    data?.long !== undefined && data?.long !== null && data?.long !== ""
      ? Number(data.long)
      : undefined;
  const hasCoords = Number.isFinite(reqLat) && Number.isFinite(reqLong);

  const isEmpty = (v: any) =>
    v === undefined || v === null || (typeof v === "string" && v.trim() === "");

  // If coords provided but address fields missing, fill from Google reverse geocode
  if (
    hasCoords &&
    (isEmpty(data.stateName) ||
      isEmpty(data.state_name) ||
      isEmpty(data.district) ||
      isEmpty(data.city) ||
      isEmpty(data.pinCode) ||
      isEmpty(data.pin_code))
  ) {
    const geo = await reverseGeocode(reqLat as number, reqLong as number);
    data.stateName =
      isEmpty(data.stateName) && isEmpty(data.state_name)
        ? (geo.state ?? data.stateName)
        : data.stateName;
    data.district = isEmpty(data.district)
      ? (geo.district ?? data.district)
      : data.district;
    data.city = isEmpty(data.city) ? (geo.city ?? data.city) : data.city;
    data.pinCode =
      isEmpty(data.pinCode) && isEmpty(data.pin_code)
        ? (geo.pin ?? data.pinCode)
        : data.pinCode;
    // If address itself is missing, prefer formatted address
    data.address = isEmpty(data.address)
      ? (geo.fullAddress ?? data.address)
      : data.address;
  }

  const payload = {
    userId: data.userId,
    createdBy: data.createdBy ?? data.userId,
    fullName: data.fullName,
    mobile: data.mobile,
    address: data.address,
    landMark: data.landMark ?? data.land_mark ?? null,
    city: data.city ?? "",
    stateName: data.stateName ?? data.state_name ?? "",
    district: data.district ?? null,
    block: data.block ?? null,
    village: data.village ?? null,
    pinCode: data.pinCode ?? data.pin_code ?? "",
    lat: hasCoords ? (reqLat as number) : (data.lat ?? null),
    long: hasCoords ? (reqLong as number) : (data.long ?? null),
    isDefault: data.isDefault ?? false,
  };
  try {
    const res = await prisma.$transaction(async (tx) => {
      const userRow = await tx.user.findUnique({
        where: { id: Number(data.userId) },
        select: { id: true, locationId: true },
      });
      if (!userRow) {
        throw new Error("User not found");
      }

      // Create location only when login user has no location linked.
      // Never update existing location from this API.
      if (!userRow.locationId) {
        const location = await tx.location.create({
          data: {
            lat:
              payload.lat !== undefined && payload.lat !== null
                ? Number(payload.lat)
                : null,
            long:
              payload.long !== undefined && payload.long !== null
                ? Number(payload.long)
                : null,
            fullAddress: payload.address ?? null,
            state: payload.stateName ?? null,
            district: payload.district ?? null,
            block: payload.block ?? null,
            pin: payload.pinCode ?? null,
            village: payload.village ?? null,
          },
        });

        await tx.user.update({
          where: { id: userRow.id },
          data: { locationId: location.id },
        });
      }

      const addressCount = await tx.address.count({
        where: { userId: data.userId },
      });

      if (addressCount === 0) {
        payload.isDefault = true;
      }

      if (payload.isDefault) {
        await tx.address.updateMany({
          where: { userId: data.userId },
          data: { isDefault: false },
        });
      }

      return tx.address.create({ data: payload });
    });

    const shouldSyncToOdoo = options?.syncToOdooChild === true || !res.odooId;

    if (shouldSyncToOdoo) {
      const parentUserOdooId = await ensureParentUserOdooId(prisma, {
        userId: Number(data.userId),
        name: data.fullName,
        mobile: data.mobile,
        createdBy: data.createdBy ?? data.userId,
        location: {
          fullAddress: res.address,
          state: res.stateName,
          district: res.district ?? res.city,
          block: res.block,
          village: res.village,
          pin: res.pinCode,
          lat: res.lat,
          long: res.long,
        },
      });

      const odooSyncResult = await syncAddressToOdooChildContact({
        ...res,
        first_name: res.fullName,
        last_name: "",
        phone: res.mobile,
        pin_code: res.pinCode,
        address: res.address,
        post: res.village,
        district: res.district,
        state: res.stateName,
        crm_id: data.crm_id ?? data.crmId ?? res.id,
        parent_id: data.parent_id ?? data.parentId ?? parentUserOdooId,
        parentOdooId: parentUserOdooId,
        type: data.type ?? "shipping_address",
      });

      if (!odooSyncResult.success) {
        throw new Error(odooSyncResult.message);
      }

      if (!odooSyncResult.odooId) {
        throw new Error("Odoo child contact ID not returned");
      }

      await prisma.$executeRaw(
        Prisma.sql`UPDATE "addresses" SET "odoo_id" = ${odooSyncResult.odooId} WHERE "id" = ${res.id}`,
      );

      return {
        status: true,
        statusCode: 200,
        data: { ...res, odooId: odooSyncResult.odooId },
        msg: "Address created Sccefully",
      };
    }

    return {
      status: true,
      statusCode: 200,
      data: res,
      msg: "Address created Sccefully",
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 502,
      data: null,
      msg: error?.message || "Address create failed during Odoo sync",
    };
  }
};

export const updateAddress = async (
  id: number,
  data: any,
  options?: {
    syncToOdooChild?: boolean;
  },
) => {
  const existingAddress = await prisma.address.findUnique({ where: { id } });

  if (!existingAddress) {
    return {
      status: false,
      statusCode: 400,
      data: null,
      msg: "Address not found",
    };
  }

  const isEmpty = (v: any) =>
    v === undefined || v === null || (typeof v === "string" && v.trim() === "");

  const nextLatRaw =
    data?.lat !== undefined && data?.lat !== null && data?.lat !== ""
      ? Number(data.lat)
      : undefined;
  const nextLongRaw =
    data?.long !== undefined && data?.long !== null && data?.long !== ""
      ? Number(data.long)
      : undefined;

  const baseLat = Number((existingAddress as any).lat);
  const baseLong = Number((existingAddress as any).long);
  const finalLat =
    nextLatRaw !== undefined && Number.isFinite(nextLatRaw)
      ? nextLatRaw
      : Number.isFinite(baseLat)
        ? baseLat
        : undefined;
  const finalLong =
    nextLongRaw !== undefined && Number.isFinite(nextLongRaw)
      ? nextLongRaw
      : Number.isFinite(baseLong)
        ? baseLong
        : undefined;

  const hasCoords = finalLat !== undefined && finalLong !== undefined;

  if (
    hasCoords &&
    (isEmpty(data.stateName) ||
      isEmpty(data.state_name) ||
      isEmpty(data.district) ||
      isEmpty(data.city) ||
      isEmpty(data.pinCode) ||
      isEmpty(data.pin_code) ||
      isEmpty(data.address))
  ) {
    const geo = await reverseGeocode(finalLat as number, finalLong as number);
    if (
      isEmpty(data.stateName) &&
      isEmpty((data as any).state_name) &&
      geo.state
    )
      data.stateName = geo.state;
    if (isEmpty(data.district) && geo.district) data.district = geo.district;
    if (isEmpty(data.city) && geo.city) data.city = geo.city;
    if (isEmpty(data.pinCode) && isEmpty((data as any).pin_code) && geo.pin)
      data.pinCode = geo.pin;
    if (isEmpty(data.address) && geo.fullAddress)
      data.address = geo.fullAddress;
  }

  if (hasCoords) {
    if (data.lat === undefined) data.lat = finalLat;
    if (data.long === undefined) data.long = finalLong;
  }

  const updatePayload = {
    ...(data.fullName !== undefined ? { fullName: data.fullName } : {}),
    ...(data.mobile !== undefined ? { mobile: data.mobile } : {}),
    ...(data.address !== undefined ? { address: data.address } : {}),
    ...(data.landMark !== undefined
      ? { landMark: data.landMark }
      : data.land_mark !== undefined
        ? { landMark: data.land_mark }
        : {}),
    ...(data.city !== undefined ? { city: data.city } : {}),
    ...(data.stateName !== undefined
      ? { stateName: data.stateName }
      : data.state_name !== undefined
        ? { stateName: data.state_name }
        : {}),
    ...(data.district !== undefined ? { district: data.district } : {}),
    ...(data.block !== undefined ? { block: data.block } : {}),
    ...(data.village !== undefined ? { village: data.village } : {}),
    ...(data.pinCode !== undefined
      ? { pinCode: data.pinCode }
      : data.pin_code !== undefined
        ? { pinCode: data.pin_code }
        : {}),
    ...(data.isDefault !== undefined ? { isDefault: data.isDefault } : {}),
    ...(data.lat !== undefined ? { lat: data.lat } : {}),
    ...(data.long !== undefined ? { long: data.long } : {}),
  };

  try {
    // ✅ STEP 1: Do only DB work inside the transaction (fast, no external calls)
    const res = await prisma.$transaction(async (tx) => {
      if (data.isDefault) {
        await tx.address.updateMany({
          where: { userId: existingAddress.userId },
          data: { isDefault: false },
        });
      }

      return tx.address.update({ where: { id }, data: updatePayload });
    });

    const shouldSyncToOdoo = options?.syncToOdooChild === true || !res.odooId;

    // ✅ STEP 2: Call Odoo OUTSIDE the transaction to avoid timeout
    if (shouldSyncToOdoo) {
      const parentUserOdooId = await ensureParentUserOdooId(
        prisma, // use plain prisma client, not a tx
        {
          userId: Number(existingAddress.userId),
          name: res.fullName,
          mobile: res.mobile,
          createdBy: data.createdBy ?? existingAddress.userId,
          location: {
            fullAddress: res.address,
            state: res.stateName,
            district: res.district ?? res.city,
            block: res.block,
            village: res.village,
            pin: res.pinCode,
            lat: res.lat,
            long: res.long,
          },
        },
      );

      const odooSyncResult = await syncAddressToOdooChildContact({
        ...existingAddress,
        ...res,
        crm_id: id,
        parent_id: data.parent_id ?? data.parentId ?? parentUserOdooId,
        parentOdooId: parentUserOdooId,
        type: data.type ?? "shipping_address",
        alternate_phone: data.alternate_phone ?? data.alternatePhone ?? "",
        pan_no: data.pan_no ?? data.panNo ?? "",
        post: data.post ?? "",
      });

      if (!odooSyncResult.success) {
        throw new Error(odooSyncResult.message);
      }

      if (!odooSyncResult.odooId) {
        throw new Error("Odoo child contact ID not returned");
      }

      // ✅ STEP 3: Persist odooId with a plain update (no transaction needed)
      await prisma.$executeRaw(
        Prisma.sql`UPDATE "addresses" SET "odoo_id" = ${odooSyncResult.odooId} WHERE "id" = ${id}`,
      );

      return {
        status: true,
        statusCode: 200,
        data: { ...res, odooId: odooSyncResult.odooId },
        msg: "Address updated successfully",
      };
    }

    return {
      status: true,
      statusCode: 200,
      data: res,
      msg: "Address updated successfully",
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 502,
      data: null,
      msg: error?.message || "Address update failed during Odoo sync",
    };
  }
};

export const deleteAddress = async (id: number) => {
  const existingAddress = await prisma.address.findUnique({
    where: { id },
  });

  if (!existingAddress) {
    return {
      status: false,
      statusCode: 400,
      data: null,
      msg: "Address not found",
    };
  }
  const res = await prisma.address.delete({ where: { id } });
  return {
    status: true,
    statusCode: 200,
    data: res,
    msg: "Address Deleted",
  };
};

export const getAddresses = async (
  params: PaginationParams = {},
): Promise<PaginationResult<any>> => {
  const { page = "1", limit = "10", search, userId } = params;

  const pageNum = Math.max(1, parseInt(page as string) || 1);
  const limitNum = Math.min(100, Math.max(1, parseInt(limit as string) || 10));
  const skip = (pageNum - 1) * limitNum;

  const where: Prisma.AddressWhereInput = {
    ...(userId && { userId: Number(userId) }),
    ...(search && {
      OR: [
        { fullName: { contains: search, mode: "insensitive" } },
        { city: { contains: search, mode: "insensitive" } },
        { stateName: { contains: search, mode: "insensitive" } },
        { pinCode: { contains: search, mode: "insensitive" } },
      ],
    }),
  };

  const [addresses, total] = await Promise.all([
    prisma.address.findMany({
      where,
      skip,
      take: limitNum,
      include: {
        user: true,
      },
      orderBy: { id: "desc" },
    }),
    prisma.address.count({
      where,
    }),
  ]);

  return {
    data: addresses,
    meta: {
      total,
      page: pageNum,
      limit: limitNum,
      totalPages: Math.ceil(total / limitNum),
    },
  };
};

export const stateGetList = async (params: PaginationParams = {}) => {
  try {
    const pageNum = Number(params.page) || 1;
    const limitNum = Number(params.limit) || 10;
    const skip = (pageNum - 1) * limitNum;

    const [states, total] = await Promise.all([
      prisma.state.findMany({
        orderBy: { name: "asc" },
        skip,
        take: limitNum,
      }),
      prisma.state.count(),
    ]);

    return {
      data: states,
      meta: {
        total,
        page: pageNum,
        limit: limitNum,
        totalPages: Math.ceil(total / limitNum),
      },
    };
  } catch (error) {
    throw error;
  }
};

export const updateDefault = async (id: number) => {
  const existingAddress = await prisma.address.findUnique({ where: { id } });

  if (!existingAddress) {
    return {
      status: false,
      statusCode: 404,
      data: null,
      msg: "Address not found",
    };
  }

  await prisma.address.updateMany({
    where: { userId: existingAddress.userId },
    data: { isDefault: false },
  });

  const res = await prisma.address.update({
    where: { id },
    data: { isDefault: true },
  });

  return {
    status: true,
    statusCode: 200,
    data: res,
    msg: "Default address updated successfully",
  };
};
