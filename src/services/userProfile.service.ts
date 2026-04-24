import path from "path";
import axios from "axios";
import AWS from "aws-sdk";
import type { Prisma } from "@prisma/client";
import { prisma } from "../prisma";
import { getWeatherData } from "../config/helper";
import { syncFarmerToOdooCrm } from "./odooCrm.service";
import { CreateFarmerDto } from "../types/farmerDto";

const s3 = new AWS.S3({
  accessKeyId: process.env.AWS_ACCESS_KEY,
  secretAccessKey: process.env.AWS_SECRET_KEY,
  region: process.env.AWS_REGION,
});

type UpdateDppProfileArgs = {
  userId: number;
  name?: string;
  address?: string;
  lat?: number;
  long?: number;
  idProofUrl?: string;
  idProofFile?: Express.Multer.File;
};

type CreateConnectionArgs = {
  actorUserId: number;
  id?: number;
  userType: string;
  mobile?: string;
  name?: string;
  address?: string;
  lat?: number;
  long?: number;
  idProofUrl?: string;
  idProofFile?: Express.Multer.File;
};

const CONNECTION_ROLE_ALIASES: Record<string, string> = {
  PEER_PARTNER: "PP",
  PEER: "PP",
  PARTNER: "PP",
  PP: "PP",
  DSO: "DSO",
  BSO: "BSO",
  RETAILER: "RETAILER",
};

function normalizeConnectionRole(input: string): string | null {
  const raw = String(input ?? "")
    .trim()
    .toUpperCase();
  if (!raw) return null;
  if (CONNECTION_ROLE_ALIASES[raw]) return CONNECTION_ROLE_ALIASES[raw];
  if (["DSO", "RETAILER", "BSO", "PP"].includes(raw)) return raw;
  return null;
}

function actorMayCreateConnectionRole(
  actorRole: string | null,
  newRole: string,
): boolean {
  if (!actorRole) return false;
  // DSO cannot create DSO.
  if (actorRole === "DSO")
    return newRole === "BSO" || newRole === "PP" || newRole === "RETAILER";
  if (actorRole === "BSO")
    return newRole === "BSO" || newRole === "PP" || newRole === "RETAILER";
  if (actorRole === "PP") return newRole === "PP";
  if (actorRole === "RETAILER") return newRole === "RETAILER";
  return false;
}

function actorMayUpdateConnectionRole(
  actorRole: string | null,
  targetRole: string,
): boolean {
  if (!actorRole) return false;
  if (actorRole === "DSO")
    return (
      targetRole === "DSO" ||
      targetRole === "BSO" ||
      targetRole === "PP" ||
      targetRole === "RETAILER"
    );
  if (actorRole === "BSO")
    return targetRole === "BSO" || targetRole === "PP" || targetRole === "RETAILER";
  if (actorRole === "PP")
    return targetRole === "PP" || targetRole === "RETAILER";
  if (actorRole === "RETAILER") return targetRole === "RETAILER";
  return false;
}

type ConnectionGeo = {
  state: string | null;
  district: string | null;
  city: string | null;
  country: string | null;
  pin: string | null;
  fullAddress: string | null;
  lat: number | null;
  long: number | null;
};

/** Default shipping-style row for a connection user; filled from geocode + form. */
async function upsertDefaultAddressForConnection(
  tx: Prisma.TransactionClient,
  opts: {
    userId: number;
    actorUserId: number;
    fullName: string;
    mobile: string;
    addressLine: string;
    geo: ConnectionGeo | null;
    resolvedLat: number | null;
    resolvedLong: number | null;
  },
): Promise<void> {
  const {
    userId,
    actorUserId,
    fullName,
    mobile,
    addressLine,
    geo,
    resolvedLat,
    resolvedLong,
  } = opts;
  const trimmed = String(addressLine ?? "").trim();
  if (!trimmed && !geo) return;

  const stateName = (geo?.state && String(geo.state).trim()) || "NA";
  const city =
    (geo?.city && String(geo.city).trim()) ||
    (geo?.district && String(geo.district).trim()) ||
    "NA";
  const pinRaw = geo?.pin != null ? String(geo.pin).trim() : "";
  const pinCode = pinRaw.length >= 4 ? pinRaw : "000000";
  const addrText =
    trimmed ||
    (geo?.fullAddress ? String(geo.fullAddress).trim() : "") ||
    "—";

  await tx.address.updateMany({
    where: { userId },
    data: { isDefault: false },
  });

  const existing = await tx.address.findFirst({
    where: { userId },
    orderBy: { id: "asc" },
    select: { id: true },
  });

  /** Prisma / JSON sometimes gives strings; `Number.isFinite("26.9")` is false — that was leaving Address.lat/long null while Location still saved. */
  const toFiniteCoord = (v: unknown): number | null => {
    if (v === null || v === undefined || v === "") return null;
    const n = typeof v === "number" ? v : Number(v);
    return Number.isFinite(n) ? n : null;
  };

  const latNum =
    toFiniteCoord(resolvedLat) ??
    toFiniteCoord(geo?.lat ?? null) ??
    null;
  const longNum =
    toFiniteCoord(resolvedLong) ??
    toFiniteCoord(geo?.long ?? null) ??
    null;

  const base = {
    fullName: String(fullName).trim() || "—",
    mobile: String(mobile).trim(),
    address: addrText,
    landMark: null as string | null,
    city,
    stateName,
    district: geo?.district ? String(geo.district).trim() : null,
    block: null as string | null,
    village: null as string | null,
    pinCode,
    lat: latNum,
    long: longNum,
    createdBy: actorUserId,
    isDefault: true,
  };

  if (existing) {
    await tx.address.update({ where: { id: existing.id }, data: base });
  } else {
    await tx.address.create({ data: { userId, ...base } });
  }
}

/**
 * Creates a downline peer user (DSO/BSO/PP only).
 * DSO → DSO, BSO, PP | BSO → BSO, PP
 */
export const createConnectionUserService = async ({
  actorUserId,
  id,
  userType,
  mobile,
  name,
  address,
  lat,
  long,
  idProofUrl,
  idProofFile,
}: CreateConnectionArgs) => {
  try {
    const actor = await prisma.user.findUnique({
      where: { id: actorUserId, deletedAt: null },
      include: { role: { select: { name: true } } },
    });
    if (!actor) {
      return {
        status: false,
        statusCode: 404,
        msg: "User not found",
        data: null,
      };
    }

    const actorRole = normalizeConnectionRole(actor.role?.name ?? "");
    if (!actorRole || actorRole === "FARMER" || actorRole === "RETAILER") {
      return {
        status: false,
        statusCode: 403,
        msg: "Only DSO/BSO/PP are allowed",
        data: null,
      };
    }

    const requestedRole = normalizeConnectionRole(userType);
    if (!requestedRole || requestedRole === "FARMER") {
      return {
        status: false,
        statusCode: 400,
        msg: "Invalid user_type. Allowed: RETAILER, BSO, PP",
        data: null,
      };
    }

    if (!actorMayCreateConnectionRole(actorRole, requestedRole)) {
      return {
        status: false,
        statusCode: 403,
        msg: "You cannot create this user type for your role",
        data: null,
      };
    }

    const roleRow = await prisma.role.findFirst({ where: { name: requestedRole } });
    if (!roleRow) {
      return {
        status: false,
        statusCode: 500,
        msg: `Role "${requestedRole}" is not configured`,
        data: null,
      };
    }

    const { trimmedAddress, requestHasLatLong, connectionGeo } =
      await resolveConnectionGeoForConnection({ address, lat, long });

    let idProof = idProofUrl ?? null;
    if (!idProof && idProofFile) {
      idProof = await uploadIdProofToS3(idProofFile);
    }

    const resultData = await prisma.$transaction(async (tx) => {
      if (id) {
        const existing = await tx.user.findFirst({
          where: { id: Number(id), deletedAt: null },
          include: { location: true, role: { select: { name: true } } },
        });
        if (!existing) {
          throw new Error("Connection not found");
        }

        const existingRole = normalizeConnectionRole(existing.role?.name ?? "");
        if (!existingRole || existingRole !== requestedRole) {
          throw new Error("Role cannot be updated");
        }
        if (!actorMayUpdateConnectionRole(actorRole, existingRole)) {
          throw new Error("You are not allowed to update this connection");
        }

        const effectiveMobile = String(
          mobile != null ? mobile : existing.mobile ?? "",
        ).trim();
        if (!effectiveMobile) {
          throw new Error("mobile is required");
        }

        const mobileTaken = await tx.user.findFirst({
          where: {
            mobile: effectiveMobile,
            deletedAt: null,
            id: { not: existing.id },
          },
          select: { id: true },
        });
        if (mobileTaken) {
          throw new Error("Mobile number already exists");
        }

        let locationId: number | null = existing.locationId ?? null;
        let addrResolvedLat: number | null = null;
        let addrResolvedLong: number | null = null;

        if (requestHasLatLong || trimmedAddress) {
          const resolvedLat = requestHasLatLong
            ? Number(lat)
            : connectionGeo?.lat ?? existing.location?.lat ?? null;
          const resolvedLong = requestHasLatLong
            ? Number(long)
            : connectionGeo?.long ?? existing.location?.long ?? null;
          addrResolvedLat = resolvedLat;
          addrResolvedLong = resolvedLong;
        }

        const updated = await tx.user.update({
          where: { id: existing.id },
          data: {
            name: name ?? existing.name,
            mobile: effectiveMobile,
            idProof: idProof ?? existing.idProof,
            isDpp: "submitted",
            isUserFormer: requestedRole === "FARMER",
            locationId,
          },
          include: {
            location: true,
            role: { select: { id: true, name: true } },
          },
        });

        if (requestHasLatLong || trimmedAddress) {
          await upsertDefaultAddressForConnection(tx, {
            userId: updated.id,
            actorUserId: actor.id,
            fullName: String(name ?? existing.name ?? "").trim(),
            mobile: effectiveMobile,
            addressLine: trimmedAddress,
            geo: connectionGeo,
            resolvedLat: addrResolvedLat,
            resolvedLong: addrResolvedLong,
          });
        }

        return { mode: "update" as const, user: updated };
      }

      const effectiveMobile = String(mobile ?? "").trim();
      if (!effectiveMobile) {
        throw new Error("mobile is required");
      }
      const effectiveName = String(name ?? "").trim();
      if (!effectiveName) {
        throw new Error("name is required");
      }

      const mobileTaken = await tx.user.findFirst({
        where: { mobile: effectiveMobile, deletedAt: null },
        select: { id: true },
      });
      if (mobileTaken) {
        throw new Error("Mobile number already exists");
      }

      let locationId: number | null = null;
      let addrResolvedLat: number | null = null;
      let addrResolvedLong: number | null = null;

      if (requestHasLatLong || trimmedAddress) {
        const resolvedLat = requestHasLatLong
          ? Number(lat)
          : connectionGeo?.lat ?? null;
        const resolvedLong = requestHasLatLong
          ? Number(long)
          : connectionGeo?.long ?? null;
        addrResolvedLat = resolvedLat;
        addrResolvedLong = resolvedLong;
      }

      const created = await tx.user.create({
        data: {
          name: effectiveName,
          mobile: effectiveMobile,
          roleId: roleRow.id,
          createdBy: actor.id,
          status: "ACTIVE",
          source: "PP",
          locationId,
          idProof,
          isDpp: "submitted",
          isUserFormer: requestedRole === "FARMER",
        },
        include: {
          location: true,
          role: { select: { id: true, name: true } },
        },
      });

      if (requestHasLatLong || trimmedAddress) {
        await upsertDefaultAddressForConnection(tx, {
          userId: created.id,
          actorUserId: actor.id,
          fullName: effectiveName,
          mobile: effectiveMobile,
          addressLine: trimmedAddress,
          geo: connectionGeo,
          resolvedLat: addrResolvedLat,
          resolvedLong: addrResolvedLong,
        });
      }

      return { mode: "create" as const, user: created };
    });

    if (requestedRole === "RETAILER") {
      const connectionUser = resultData.user as any;
      const displayName =
        String(connectionUser?.name ?? "").trim() ||
        String(connectionUser?.mobile ?? "").trim();
      const odooSyncResult = await syncFarmerToOdooCrm({
        mobile: String(connectionUser?.mobile ?? "").trim(),
        name: displayName,
        source: "APP",
        location: {
          lat: connectionUser?.location?.lat ?? undefined,
          long: connectionUser?.location?.long ?? undefined,
          fullAddress: String(connectionUser?.location?.fullAddress ?? ""),
          state: String(connectionUser?.location?.state ?? ""),
          district: String(connectionUser?.location?.district ?? ""),
          block: String(connectionUser?.location?.block ?? ""),
          pin: String(connectionUser?.location?.pin ?? ""),
          village: String(connectionUser?.location?.village ?? ""),
        },
        cattleCount: { cow: 0, buffalo: 0, goat: 0, other: 0 },
        land: {},
        crops: [],
        userId: Number(connectionUser?.id),
        crm_id: String(connectionUser?.id),
      } as CreateFarmerDto & { crm_id: string });

      if (!odooSyncResult.success) {
        return {
          status: false,
          statusCode: 502,
          msg: `Retailer connection saved locally but Odoo sync failed: ${odooSyncResult.message}`,
          data: resultData.user,
        };
      }

      if (odooSyncResult.odooId) {
        await prisma.user.update({
          where: { id: Number(connectionUser.id) },
          data: { odooId: String(odooSyncResult.odooId) },
        });
        (resultData.user as any).odooId = String(odooSyncResult.odooId);
      }
    }

    return {
      status: true,
      statusCode: resultData.mode === "create" ? 201 : 200,
      msg:
        resultData.mode === "create"
          ? `${requestedRole} connection created successfully`
          : "Connection updated successfully",
      data: resultData.user,
    };
  } catch (error: any) {
    const knownMessage = String(error?.message ?? "");
    if (
      knownMessage === "Connection not found" ||
      knownMessage === "Role cannot be updated" ||
      knownMessage === "mobile is required" ||
      knownMessage === "name is required"
    ) {
      return {
        status: false,
        statusCode:
          knownMessage === "Connection not found"
            ? 404
            : knownMessage === "Role cannot be updated"
              ? 400
              : 400,
        msg: knownMessage,
        data: null,
      };
    }
    if (knownMessage === "You are not allowed to update this connection") {
      return {
        status: false,
        statusCode: 403,
        msg: knownMessage,
        data: null,
      };
    }
    if (knownMessage === "Mobile number already exists") {
      return {
        status: false,
        statusCode: 409,
        msg: knownMessage,
        data: null,
      };
    }
    if (error?.code === "P2002") {
      return {
        status: false,
        statusCode: 409,
        msg: "Mobile number already exists",
        data: null,
      };
    }
    return {
      status: false,
      statusCode: 500,
      msg: error?.message || "Internal server error",
      data: null,
    };
  }
};

const uploadIdProofToS3 = async (
  file: Express.Multer.File,
): Promise<string> => {
  const timestamp = Date.now();
  const ext = path.extname(file.originalname) || ".jpg";
  const safeBase = path
    .parse(file.originalname)
    .name.replace(/\s+/g, "_")
    .replace(/[^a-zA-Z0-9_-]/g, "");
  const key = `uploads/id_proof/${timestamp}_${safeBase}${ext}`;

  const result = await s3
    .upload({
      Bucket: process.env.AWS_BUCKET as string,
      Key: key,
      Body: file.buffer,
      ContentType: file.mimetype,
    })
    .promise();

  return result.Location;
};

export const reverseGeocode = async (lat: number, long: number) => {
  const apiKey = process.env.GOOGLE_MAPS_API_KEY;

  if (!apiKey) {
    return {
      state: null,
      district: null,
      city: null,
      country: null,
      pin: null,
      fullAddress: null,
    };
  }

  try {
    const response = await axios.get(
      "https://maps.googleapis.com/maps/api/geocode/json",
      {
        params: {
          latlng: `${lat},${long}`,
          key: apiKey,
        },
        timeout: 10000,
      },
    );

    const data = response.data as any;
    const result = data?.results?.[0];
        const components: any[] = result?.address_components || [];

    const getComponent = (type: string) =>
      components.find((c) => (c.types || []).includes(type))?.long_name || null;

    const state = getComponent("administrative_area_level_1");
    const district = getComponent("administrative_area_level_2");
    const city =
      getComponent("locality") ||
      getComponent("sublocality_level_1") ||
      getComponent("administrative_area_level_3");
    const country = getComponent("country");
    const pin = getComponent("postal_code");

    return {
      state,
      district,
      city,
      country,
      pin,
      fullAddress: result?.formatted_address || null,
    };
  } catch (_error) {
    return {
      state: null,
      district: null,
      city: null,
      country: null,
      pin: null,
      fullAddress: null,
    };
  }
};

export const forwardGeocode = async (address: string) => {
  const apiKey = process.env.GOOGLE_MAPS_API_KEY;
  const normalizedAddress = String(address ?? "").trim();

  if (!apiKey || !normalizedAddress) {
    return {
      lat: null,
      long: null,
      state: null,
      district: null,
      city: null,
      country: null,
      pin: null,
      fullAddress: normalizedAddress || null,
    };
  }

  try {
    const response = await axios.get(
      "https://maps.googleapis.com/maps/api/geocode/json",
      {
        params: {
          address: normalizedAddress,
          key: apiKey,
        },
        timeout: 10000,
      },
    );

    const data = response.data as any;
    const result = data?.results?.[0];
    const components: any[] = result?.address_components || [];

    const getComponent = (type: string) =>
      components.find((c) => (c.types || []).includes(type))?.long_name || null;

    const state = getComponent("administrative_area_level_1");
    const district = getComponent("administrative_area_level_2");
    const city =
      getComponent("locality") ||
      getComponent("sublocality_level_1") ||
      getComponent("administrative_area_level_3");
    const country = getComponent("country");
    const pin = getComponent("postal_code");

    return {
      lat: result?.geometry?.location?.lat ?? null,
      long: result?.geometry?.location?.lng ?? null,
      state,
      district,
      city,
      country,
      pin,
      fullAddress: result?.formatted_address || normalizedAddress,
    };
  } catch {
    return {
      lat: null,
      long: null,
      state: null,
      district: null,
      city: null,
      country: null,
      pin: null,
      fullAddress: normalizedAddress,
    };
  }
};

async function resolveConnectionGeoForConnection(args: {
  address?: string;
  lat?: number;
  long?: number;
}): Promise<{
  trimmedAddress: string;
  requestHasLatLong: boolean;
  connectionGeo: ConnectionGeo | null;
}> {
  const trimmedAddress = String(args.address ?? "").trim();
  const requestHasLatLong =
    Number.isFinite(args.lat) && Number.isFinite(args.long);
  let connectionGeo: ConnectionGeo | null = null;
  if (requestHasLatLong) {
    const r = await reverseGeocode(Number(args.lat), Number(args.long as number));
    connectionGeo = {
      state: r.state,
      district: r.district,
      city: r.city,
      country: r.country,
      pin: r.pin,
      fullAddress: r.fullAddress,
      lat: Number(args.lat),
      long: Number(args.long),
    };
  } else if (trimmedAddress) {
    const f = await forwardGeocode(trimmedAddress);
    connectionGeo = {
      state: f.state,
      district: f.district,
      city: f.city,
      country: f.country,
      pin: f.pin,
      fullAddress: f.fullAddress ?? trimmedAddress,
      lat: f.lat != null ? Number(f.lat) : null,
      long: f.long != null ? Number(f.long) : null,
    };
  }
  return { trimmedAddress, requestHasLatLong, connectionGeo };
}

export const updateLoggedInUserDppProfile = async ({
  userId,
  name,
  address,
  lat,
  long,
  idProofUrl,
  idProofFile,
}: UpdateDppProfileArgs) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { location: true },
    });

    if (!user) {
      return {
        status: false,
        statusCode: 404,
        msg: "User not found",
        data: null,
      };
    }

    const hasLatLong = Number.isFinite(lat) && Number.isFinite(long);
    const geo = hasLatLong
      ? await reverseGeocode(Number(lat), Number(long))
      : null;

    const weatherPayloadToStore = async () => {
      if (!hasLatLong) return null;
      try {
        const weather = await getWeatherData(Number(lat), Number(long));
        const payload = {
          lat: Number(lat),
          long: Number(long),
          location: weather?.name || "Lucknow",
          temp: weather?.main?.temp || 18,
          condition: weather?.weather?.[0]?.description || "Aaj halki barish",
          warning: "Rust rog ka khatra",
        };
        return JSON.stringify(payload);
      } catch (_e) {
        return null;
      }
    };

    let idProof = idProofUrl;
    if (!idProof && idProofFile) {
      idProof = await uploadIdProofToS3(idProofFile);
    }

    const updated = await prisma.$transaction(async (tx) => {
      let locationId = user.locationId ?? null;

      if (hasLatLong || address) {
        const resolvedLat = hasLatLong
          ? Number(lat)
          : (user.location?.lat ?? null);
        const resolvedLong = hasLatLong
          ? Number(long)
          : (user.location?.long ?? null);

        const locationPayload: any = {
          lat: resolvedLat,
          long: resolvedLong,
          fullAddress: address ?? user.location?.fullAddress ?? null,
          state: geo?.state ?? user.location?.state ?? null,
          district: geo?.district ?? user.location?.district ?? null,
          pin: geo?.pin ?? user.location?.pin ?? null,
        };

        if (Number.isFinite(resolvedLat) && Number.isFinite(resolvedLong)) {
          const weatherJson = await weatherPayloadToStore();
          if (weatherJson) locationPayload.weather = weatherJson;
        }

        if (locationId) {
          await tx.location.update({
            where: { id: locationId },
            data: locationPayload,
          });
        } else {
          const location = await tx.location.create({
            data: locationPayload,
          });
          locationId = location.id;
        }
      }

      const updatedUser = await tx.user.update({
        where: { id: userId },
        data: {
          name: name ?? user.name,
          idProof: idProof ?? user.idProof,
          isDpp: "submitted",
          locationId,
        },
        include: {
          location: true,
        },
      });

      return updatedUser;
    });

    return {
      status: true,
      statusCode: 200,
      msg: "DDP details submitted.",
      data: updated,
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

export const getLoggedInUserDppViewService = async (userId: number) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        mobile: true,
        email: true,
        idProof: true,
        isDpp: true,
        location: {
          select: {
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

    if (!user) {
      return {
        status: false,
        statusCode: 404,
        msg: "User not found",
        data: null,
      };
    }

    return {
      status: true,
      statusCode: 200,
      msg: "DPP details fetched successfully",
      data: {
        id: user.id,
        name: user.name ?? null,
        mobile: user.mobile ?? null,
        email: user.email ?? null,
        isDpp: user.isDpp ?? null,
        id_proof: user.idProof ?? null,
        address: user.location?.fullAddress ?? null,
        lat: user.location?.lat ?? null,
        long: user.location?.long ?? null,
        state: user.location?.state ?? null,
        district: user.location?.district ?? null,
        pin: user.location?.pin ?? null,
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

type UpsertLocationArgs = {
  userId: number;
  lat?: number;
  long?: number;
  fullAddress?: string;
  state?: string;
  district?: string;
  block?: string;
  pin?: string;
  village?: string;
};

export const upsertUserLocation = async ({
  userId,
  lat,
  long,
  fullAddress,
  state,
  district,
  block,
  pin,
  village,
}: UpsertLocationArgs) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { location: true, role: true },
    });

    if (!user) {
      return {
        status: false,
        statusCode: 404,
        msg: "User not found",
        data: null,
      };
    }

    const updated = await prisma.$transaction(async (tx) => {
      let locationId = user.locationId ?? null;

      const hasLocationPayload =
        lat !== undefined ||
        long !== undefined ||
        fullAddress !== undefined ||
        state !== undefined ||
        district !== undefined ||
        block !== undefined ||
        pin !== undefined ||
        village !== undefined;

      if (hasLocationPayload) {
        const resolvedLat = lat ?? user.location?.lat ?? null;
        const resolvedLong = long ?? user.location?.long ?? null;

        const locationPayload: any = {
          lat: resolvedLat,
          long: resolvedLong,
          fullAddress: fullAddress ?? user.location?.fullAddress ?? null,
          state: state ?? user.location?.state ?? null,
          district: district ?? user.location?.district ?? null,
          block: block ?? user.location?.block ?? null,
          pin: pin ?? user.location?.pin ?? null,
          village: village ?? user.location?.village ?? null,
        };

        if (Number.isFinite(resolvedLat) && Number.isFinite(resolvedLong)) {
          // Weather object will be stored in `Location.weather` as JSON string.
          try {
            const weather = await getWeatherData(
              Number(resolvedLat),
              Number(resolvedLong),
            );
            const payload = {
              lat: Number(resolvedLat),
              long: Number(resolvedLong),
              location: weather?.name || "Lucknow",
              temp: weather?.main?.temp || 18,
              condition:
                weather?.weather?.[0]?.description || "Aaj halki barish",
              warning: "Rust rog ka khatra",
            };
            locationPayload.weather = JSON.stringify(payload);
          } catch (_e) {
            // Ignore weather failures; still store location fields.
          }
        }

        if (locationId) {
          await tx.location.update({
            where: { id: locationId },
            data: locationPayload,
          });
        } else {
          const location = await tx.location.create({
            data: locationPayload,
          });
          locationId = location.id;
        }
      }

      const updatedUser = await tx.user.update({
        where: { id: userId },
        data: {
          locationId,
        },
        include: {
          location: true,
        },
      });

      return updatedUser;
    });

    return {
      status: true,
      statusCode: 200,
      msg: "Location updated successfully.",
      data: updated,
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
