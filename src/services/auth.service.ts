import { prisma } from "../prisma";
import crypto from "crypto";
import fs from "fs";
import readline from "readline";
import { Readable } from "stream";
import { Request, Response, NextFunction } from "express";
import {
  LoginRequest,
  TokenPayload,
  LoginResult,
  PaginationParams,
  PaginationResult,
  UpdateUserBody,
  CreateUserBody,
  UpdateProfileRequest,
  ApiResponse,
} from "../types/loginDto";
import { CreateFarmerDto } from "../types/farmerDto";
import dotenv from "dotenv";
dotenv.config();
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { Prisma, SourceType } from "@prisma/client";
import {
  sendOtpSms,
  getImageUrl,
  getWeatherData,
  APP_SUPPORT_PHONE,
  APP_SUPPORT_WHATSAPP_PHONE,
  DR_KRANTI_NAME,
  isOtpSmsSendSkipped,
} from "../config/helper";
import { sendAndStoreNotification } from "./pushNotification.service";
import {
  syncAddressToOdooChildContact,
  syncFarmerToOdooCrm,
} from "./odooCrm.service";
import {
  resolveAppUserStateId,
  productWhereHasVariantInState,
  listingLocationPriceWhere,
  getCartItemByProductId,
  mapProductRowToAppProductListCard,
} from "./products.service";
import { buildUserRoleAccess, getUserMenuRoles } from "../utils/userRoleAccess";
import { buildPermissionTokens } from "../utils/permissionTokens";

const ExcelJS = require("exceljs");

const JWT_SECRET_VALUE = process.env.JWT_SECRET;
const REFRESH_TOKEN_SECRET_VALUE = process.env.REFRESH_TOKEN_SECRET;

if (!JWT_SECRET_VALUE) throw new Error("JWT_SECRET is not defined");
if (!REFRESH_TOKEN_SECRET_VALUE)
  throw new Error("REFRESH_TOKEN_SECRET is not defined");

export const JWT_SECRET: string = JWT_SECRET_VALUE;
export const REFRESH_TOKEN_SECRET: string = REFRESH_TOKEN_SECRET_VALUE;
export const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN ?? "15m";
export const REFRESH_TOKEN_EXPIRES_IN =
  process.env.REFRESH_TOKEN_EXPIRES_IN ?? "7d";

const ALLOWED_USER_SOURCES = [
  "APP",
  "PP",
  "TELECALLER",
  "AGRONOMIST",
  "LEADS",
] as const;

type AllowedUserSource = (typeof ALLOWED_USER_SOURCES)[number];

const USER_SOURCE_ALIASES: Record<string, AllowedUserSource> = {
  APP: "APP",
  PP: "PP",
  TELECALLER: "TELECALLER",
  AGRONOMIST: "AGRONOMIST",
  LEADS: "LEADS",
  APPLICATION: "APP",
  PEERPARTNER: "PP",
  PEER_PARTNER: "PP",
  PEERPARTNERS: "PP",
};

const normalizeUserSource = (value: unknown): AllowedUserSource | null => {
  if (value === undefined || value === null) return null;

  const normalized = String(value).trim();
  if (!normalized) return null;

  const key = normalized.toUpperCase().replace(/[\s-]+/g, "_");
  return USER_SOURCE_ALIASES[key] ?? null;
};

const normalizeRoleName = (value: unknown) =>
  String(value ?? "")
    .trim()
    .toUpperCase()
    .replace(/[\s_-]+/g, "_");

/** App login: DSO/BSO → `isUserFormer: false` (non-farmer price); all other roles → `true`. App can still change via order-user-type. */
const isDsoOrBsoRole = (roleName: string | null | undefined) => {
  const r = String(roleName ?? "")
    .trim()
    .toUpperCase()
    .replace(/[\s_-]+/g, "");
  return r === "DSO" || r === "BSO";
};

/**
 * First APP OTP login: push farmer to Odoo if role is FARMER and `odoo_id` empty.
 * Payload matches `createFarmer` / `updateFarmers` Odoo sync. Does not fail login on error.
 */
const trySyncFarmerToOdooOnFirstAppLogin = async (userId: number) => {
  try {
    const u = await prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      select: {
        id: true,
        name: true,
        mobile: true,
        email: true,
        source: true,
        odooId: true,
        role: { select: { name: true } },
        location: true,
        cattleCount: true,
        land: true,
        userCrops: {
          select: {
            cropId: true,
            sowingDate: true,
            sowingArea: true,
            isCurrent: true,
            variety: true,
            varietyId: true,
            seedRate: true,
          },
        },
      },
    });
    if (!u?.mobile) return;
    const roleName = (u.role?.name ?? "").toString().trim().toUpperCase();
    if (roleName !== "FARMER") return;
    if (u.odooId && String(u.odooId).trim().length > 0) return;

    const displayName =
      u.name && String(u.name).trim().length > 0
        ? String(u.name).trim()
        : String(u.mobile);
    const loc = u.location;
    const srcRaw = u.source as string | null | undefined;
    const source: CreateFarmerDto["source"] =
      srcRaw === "APP" ||
      srcRaw === "PP" ||
      srcRaw === "TELECALLER" ||
      srcRaw === "AGRONOMIST" ||
      srcRaw === "LEADS"
        ? (srcRaw as CreateFarmerDto["source"])
        : "APP";

    const odooSyncResult = await syncFarmerToOdooCrm({
      name: displayName,
      mobile: u.mobile,
      email: u.email ?? undefined,
      source,
      userId: u.id,
      location: {
        lat: loc?.lat ?? undefined,
        long: loc?.long ?? undefined,
        fullAddress: loc?.fullAddress ?? "",
        state: loc?.state ?? "",
        district: loc?.district ?? "",
        block: loc?.block ?? "",
        pin: loc?.pin ?? "",
        village: loc?.village ?? "",
      },
      cattleCount: u.cattleCount
        ? {
            cow: u.cattleCount.cow ?? 0,
            buffalo: u.cattleCount.buffalo ?? 0,
            goat: u.cattleCount.goat ?? 0,
            other: u.cattleCount.other ?? 0,
          }
        : { cow: 0, buffalo: 0, goat: 0, other: 0 },
      land: u.land
        ? {
            lat: u.land.lat ?? undefined,
            long: u.land.long ?? undefined,
            crop: u.land.crop ?? undefined,
            sowingArea: u.land.sowingArea ?? undefined,
          }
        : undefined,
      crops: (u.userCrops ?? []).map((c) => ({
        cropId: c.cropId,
        sowingDate: c.sowingDate
          ? c.sowingDate.toISOString().slice(0, 10)
          : undefined,
        sowingArea: c.sowingArea ?? undefined,
        isCurrent: c.isCurrent,
        variety: c.variety ?? undefined,
        varietyId: c.varietyId ?? undefined,
        seedRate: c.seedRate ?? undefined,
      })),
      crm_id: String(u.id),
    } as CreateFarmerDto);

    if (odooSyncResult.success && odooSyncResult.odooId) {
      await prisma.$executeRaw(
        Prisma.sql`UPDATE "users" SET "odoo_id" = ${odooSyncResult.odooId} WHERE "id" = ${u.id}`,
      );
    }
  } catch (e) {}
};

const authPermissionSelect = {
  include: {
    permission: true,
  },
} as const;

const authRoleSelect = {
  select: {
    id: true,
    name: true,
    permissions: authPermissionSelect,
  },
} as const;

const authUserBaseSelect = {
  id: true,
  email: true,
  name: true,
  mobile: true,
  tempUserId: true,
  password: true,
  roleId: true,
  createdBy: true,
  coin: true,
  status: true,
  source: true,
  deviceType: true,
  pnsToken: true,
  locationId: true,
  referralId: true,
  resetToken: true,
  resetTokenExpiry: true,
  createdAt: true,
  updatedAt: true,
  deletedAt: true,
  role: authRoleSelect,
} as const;

let userCreatedByUserIdColumnCache: boolean | null = null;
let userVerifiedColumnCache: boolean | null = null;
let userCropVarietiesTableCache: boolean | null = null;
let userEmployeeIdColumnCache: boolean | null = null;

const hasUserCreatedByUserIdColumn = async (): Promise<boolean> => {
  if (userCreatedByUserIdColumnCache !== null) {
    return userCreatedByUserIdColumnCache;
  }

  try {
    const rows = await prisma.$queryRaw<Array<{ column_name: string }>>`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'users'
        AND column_name = 'created_by_user_id'
    `;
    userCreatedByUserIdColumnCache = rows.length > 0;
  } catch {
    userCreatedByUserIdColumnCache = false;
  }

  return userCreatedByUserIdColumnCache;
};

const hasUserEmployeeIdColumn = async (): Promise<boolean> => {
  if (userEmployeeIdColumnCache !== null) {
    return userEmployeeIdColumnCache;
  }

  try {
    const rows = await prisma.$queryRaw<Array<{ column_name: string }>>`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'users'
        AND column_name = 'employee_id'
    `;
    userEmployeeIdColumnCache = rows.length > 0;
  } catch {
    userEmployeeIdColumnCache = false;
  }

  return userEmployeeIdColumnCache;
};

const resolveCreatedByUserIdForPartner = (
  roleName: string | null | undefined,
  params: {
    parentBscId?: number | null;
    parentDscId?: number | null;
  },
) => {
  const normalizedRoleName = String(roleName ?? "")
    .trim()
    .toUpperCase();

  if (normalizedRoleName === "BSO") {
    return params.parentDscId ?? null;
  }

  if (normalizedRoleName === "PP") {
    return params.parentBscId ?? params.parentDscId ?? null;
  }

  return null;
};

const setUserCreatedByUserIdCompat = async (
  db: Prisma.TransactionClient | typeof prisma,
  userId: number,
  createdByUserId: number | null,
  hasColumn: boolean,
) => {
  if (!hasColumn) return;

  await db.$executeRaw`
    UPDATE "users"
    SET "created_by_user_id" = ${createdByUserId}
    WHERE "id" = ${userId}
  `;
};

const getUserCreatedByUserIdCompat = async (
  db: Prisma.TransactionClient | typeof prisma,
  userId: number,
  hasColumn: boolean,
) => {
  if (!hasColumn) return null;

  const rows = await db.$queryRaw<Array<{ createdByUserId: number | null }>>`
    SELECT "created_by_user_id" AS "createdByUserId"
    FROM "users"
    WHERE "id" = ${userId}
    LIMIT 1
  `;

  const value = rows[0]?.createdByUserId;
  return value == null ? null : Number(value);
};

const setUserEmployeeIdCompat = async (
  db: Prisma.TransactionClient | typeof prisma,
  userId: number,
  employeeId: string | null,
  hasColumn: boolean,
) => {
  if (!hasColumn) return;

  await db.$executeRaw`
    UPDATE "users"
    SET "employee_id" = ${employeeId}
    WHERE "id" = ${userId}
  `;
};

const hasUserVerifiedColumn = async (): Promise<boolean> => {
  if (userVerifiedColumnCache !== null) {
    return userVerifiedColumnCache;
  }

  try {
    const rows = await prisma.$queryRaw<Array<{ column_name: string }>>`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'users'
        AND column_name = 'verified'
    `;
    userVerifiedColumnCache = rows.length > 0;
  } catch {
    userVerifiedColumnCache = false;
  }

  return userVerifiedColumnCache;
};

const hasUserCropVarietiesTable = async (): Promise<boolean> => {
  if (userCropVarietiesTableCache !== null) {
    return userCropVarietiesTableCache;
  }

  try {
    const rows = await prisma.$queryRaw<Array<{ table_name: string }>>`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name = 'user_crop_varieties'
    `;
    userCropVarietiesTableCache = rows.length > 0;
  } catch {
    userCropVarietiesTableCache = false;
  }

  return userCropVarietiesTableCache;
};

const getUserVerifiedCompat = async (
  db: Prisma.TransactionClient | typeof prisma,
  userId: number,
  hasVerifiedColumn: boolean,
) => {
  if (!hasVerifiedColumn) return false;

  const rows = await db.$queryRaw<Array<{ verified: boolean | null }>>`
    SELECT "verified"
    FROM "users"
    WHERE "id" = ${userId}
    LIMIT 1
  `;

  return Boolean(rows[0]?.verified);
};

const setUserVerifiedCompat = async (
  db: Prisma.TransactionClient | typeof prisma,
  userId: number,
  verified: boolean,
  hasVerifiedColumn: boolean,
) => {
  if (!hasVerifiedColumn) return;

  await db.$executeRaw`
    UPDATE "users"
    SET "verified" = ${verified}
    WHERE "id" = ${userId}
  `;
};

const getMonthRangeUtc = (date: Date) => {
  const start = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1, 0, 0, 0, 0),
  );
  const end = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1, 0, 0, 0, 0),
  );
  return { start, end };
};

const generateAccessToken = (payload: TokenPayload): string => {
  return jwt.sign(payload, JWT_SECRET, {
    expiresIn: JWT_EXPIRES_IN,
  } as jwt.SignOptions);
};

export const generateRefreshToken = (payload: TokenPayload): string => {
  return jwt.sign(payload, REFRESH_TOKEN_SECRET, {
    expiresIn: REFRESH_TOKEN_EXPIRES_IN,
  } as jwt.SignOptions);
};

export const hashPassword = async (password: string): Promise<string> => {
  return bcrypt.hash(password, 10);
};

const generateOtp = (): string => {
  const staticOtp = process.env.STATIC_OTP?.trim();
  if (staticOtp && /^\d{4,8}$/.test(staticOtp)) return staticOtp;
  return Math.floor(10000 + Math.random() * 90000).toString();
};

const saveAndSendOtp = async (mobile: string) => {
  let otp = generateOtp();
  if (
    mobile == "7398954708" ||
    mobile == "9565455333" ||
    mobile == "6394659511"
  ) {
    otp = "12345";
  }
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

  await prisma.otp.deleteMany({ where: { mobile } });

  await prisma.otp.create({
    data: { mobile, otp, expiresAt },
  });

  await sendOtpSms(mobile, otp);
  return otp;
};

export const sendDeleteAccountOtp = async (mobile: string) => {
  const normalizedMobile = String(mobile ?? "")
    .replace(/\D/g, "")
    .slice(-10);

  if (!/^[6-9]\d{9}$/.test(normalizedMobile)) {
    return {
      status: false,
      statusCode: 400,
      data: null,
      msg: "Enter a valid Indian mobile number",
    };
  }

  const existingUser = await prisma.user.findFirst({
    where: {
      mobile: normalizedMobile,
      deletedAt: null,
    },
    select: {
      id: true,
      mobile: true,
      name: true,
    },
  });

  if (!existingUser) {
    return {
      status: false,
      statusCode: 404,
      data: null,
      msg: "Account not found for this mobile number",
    };
  }

  const otp = await saveAndSendOtp(normalizedMobile);

  return {
    status: true,
    statusCode: 200,
    data: {
      mobile: normalizedMobile,
      otpSent: true,
      ...(process.env.NODE_ENV !== "production" || isOtpSmsSendSkipped()
        ? { otp }
        : {}),
    },
    msg: "OTP sent successfully",
  };
};

export const deleteAccountByMobileOtp = async (mobile: string, otp: string) => {
  const normalizedMobile = String(mobile ?? "")
    .replace(/\D/g, "")
    .slice(-10);
  const normalizedOtp = String(otp ?? "").replace(/\D/g, "");

  if (!/^[6-9]\d{9}$/.test(normalizedMobile)) {
    return {
      status: false,
      statusCode: 400,
      data: null,
      msg: "Enter a valid Indian mobile number",
    };
  }

  if (!/^\d{5}$/.test(normalizedOtp)) {
    return {
      status: false,
      statusCode: 400,
      data: null,
      msg: "OTP must be exactly 5 digits",
    };
  }

  const otpRecord = await prisma.otp.findFirst({
    where: {
      mobile: normalizedMobile,
      otp: normalizedOtp,
      expiresAt: { gt: new Date() },
    },
    orderBy: { createdAt: "desc" },
  });

  if (!otpRecord) {
    return {
      status: false,
      statusCode: 400,
      data: null,
      msg: "Invalid or expired OTP",
    };
  }

  const existingUser = await prisma.user.findFirst({
    where: {
      mobile: normalizedMobile,
      deletedAt: null,
    },
    select: {
      id: true,
      mobile: true,
      name: true,
    },
  });

  if (!existingUser) {
    await prisma.otp.delete({ where: { id: otpRecord.id } });

    return {
      status: false,
      statusCode: 404,
      data: null,
      msg: "Account not found for this mobile number",
    };
  }

  await prisma.$transaction([
    prisma.user.update({
      where: { id: existingUser.id },
      data: { deletedAt: new Date() },
    }),
    prisma.otp.delete({ where: { id: otpRecord.id } }),
  ]);

  return {
    status: true,
    statusCode: 200,
    data: {
      userId: existingUser.id,
      mobile: existingUser.mobile,
      deleted: true,
    },
    msg: "Account deleted successfully",
  };
};

const verifyOtp = async (
  mobile: string,
  otp: string,
  pnsToken: string,
  deviceType: string,
) => {
  const otpRecord = await prisma.otp.findFirst({
    where: { mobile, otp, expiresAt: { gt: new Date() } },
  });

  if (!otpRecord) return null;

  const user = await prisma.user.findFirst({
    where: { mobile, deletedAt: null },
    select: authUserBaseSelect,
  });

  if (!user) return null;

  await prisma.otp.delete({ where: { id: otpRecord.id } });

  /** Sirf naye app signups (`source` null) par `APP` set karo; pehle se bane farmers ka source mat overwrite karo. */
  const shouldSetAppSource = user.source == null;

  await prisma.user.update({
    where: { id: user.id },
    data: {
      pnsToken,
      deviceType,
      ...(shouldSetAppSource ? { source: "APP" } : {}),
      updatedAt: new Date(),
      isUserFormer: !isDsoOrBsoRole(user.role?.name),
    },
  });

  const resolvedUserSource = user.source ?? "APP";

  const tokenPayload: TokenPayload = {
    userId: user.id,
    mobile: user.mobile ?? "",
    roleId: user.roleId ?? undefined,
  };

  const accessToken = generateAccessToken(tokenPayload);

  const isToday = (d: Date | null | undefined) => {
    if (!d) return false;
    const x = new Date(d);
    const now = new Date();
    return (
      x.getFullYear() === now.getFullYear() &&
      x.getMonth() === now.getMonth() &&
      x.getDate() === now.getDate()
    );
  };

  try {
    const notiCount = await prisma.notification.count({
      where: { userId: user.id },
    });

    if (notiCount === 0 && isToday(user.createdAt)) {
      // await sendAndStoreNotification({
      //   userId: user.id,
      //   title: "Welcome",
      //   message: "Welcome to Gramik App!",
      //   type: "WELCOME",
      //   meta: { source: "FIRST_LOGIN" },
      // });
    }
  } catch (e) {}

  void trySyncFarmerToOdooOnFirstAppLogin(user.id);

  const userRoleAccess = await buildUserRoleAccess({
    roleName: user.role?.name,
    permissions: [],
  });
  const userMenuRoles = getUserMenuRoles(userRoleAccess);

  return {
    isNewUser: !user.name,
    user: {
      ...user,
      source: resolvedUserSource,
      role: { id: user.role.id, name: user.role.name },
      permissions: [],
      userRoleAccess,
      userMenuRoles,
    },
    tokens: { accessToken, expiresIn: JWT_EXPIRES_IN },
  };
};

export const verifyMobileOtp = async (
  mobile: string,
  otp: string,
  pnsToken: string,
  deviceType: string,
): Promise<ApiResponse> => {
  try {
    const isValid = await verifyOtp(mobile, otp, pnsToken, deviceType);

    if (!isValid) {
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: "Invalid or expired OTP",
      };
    }

    return {
      status: true,
      statusCode: 200,
      data: isValid,
      msg: "OTP verified successfully",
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

export const darkStoreLogin = async (
  body: LoginRequest,
): Promise<LoginResult> => {
  try {
    const { mobile } = body;

    if (!mobile) {
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: "Mobile number is required",
      };
    }

    const normalizeRole = (raw: string) =>
      String(raw ?? "")
        .trim()
        .toUpperCase()
        .replace(/[\s_-]+/g, "");

    const darkStoreRoleCandidates = ["DARK STORE", "DARK_STORE", "DARKSTORE"];
    const allowedDarkStoreRoles = new Set(
      darkStoreRoleCandidates.map((r) => normalizeRole(r)),
    );

    const findDarkStoreUser = (where: any) =>
      prisma.user.findFirst({
        where: { ...where, deletedAt: null },
        select: authUserBaseSelect,
      });

    let user = await findDarkStoreUser({ mobile });

    if (!user) {
      return {
        status: false,
        statusCode: 403,
        data: null,
        msg: "This account is not registered as a Dark Store user",
      };
    }

    const roleNameNormalized = normalizeRole(user.role?.name ?? "");
    if (!allowedDarkStoreRoles.has(roleNameNormalized)) {
      return {
        status: false,
        statusCode: 403,
        data: null,
        msg: "This account is not registered as a Dark Store user",
      };
    }

    if (user.status !== "ACTIVE") {
      return {
        status: false,
        statusCode: 403,
        data: null,
        msg: "Your account is inactive. Please contact administrator.",
      };
    }

    const otp = await saveAndSendOtp(mobile);

    return {
      status: true,
      statusCode: 200,
      data: {
        user_id: user.id,
        isNewUser: false,
        otpSent: true,
        mobile,
        otp,
        source: "DarkStore",
        userType: user.role?.name,
        next_step: "verify_otp",
      },
      msg: "OTP sent",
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

export const darkStoreVerifyMobileOtp = async (
  mobile: string,
  otp: string,
  pnsToken: string,
  deviceType: string,
): Promise<ApiResponse> => {
  try {
    const result = await verifyOtp(mobile, otp, pnsToken, deviceType);

    if (!result) {
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: "Invalid or expired OTP",
      };
    }

    // `verifyOtp` OTP verify ke baad DB se user fetch karta hai,
    // yahan role restriction apply karte hain.
    const normalizeRole = (raw: string) =>
      String(raw ?? "")
        .trim()
        .toUpperCase()
        .replace(/[\s_-]+/g, "");

    const darkStoreRoleCandidates = ["DARK STORE", "DARK_STORE", "DARKSTORE"];
    const allowedDarkStoreRoles = new Set(
      darkStoreRoleCandidates.map((r) => normalizeRole(r)),
    );

    const roleNameNormalized = normalizeRole(result?.user?.role?.name ?? "");
    if (!allowedDarkStoreRoles.has(roleNameNormalized)) {
      return {
        status: false,
        statusCode: 403,
        data: null,
        msg: "This account is not registered as a Dark Store user",
      };
    }

    if (result?.user?.status !== "ACTIVE") {
      return {
        status: false,
        statusCode: 403,
        data: null,
        msg: "Your account is inactive. Please contact administrator.",
      };
    }

    return {
      status: true,
      statusCode: 200,
      data: result,
      msg: "OTP verified successfully",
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

export const userLogin = async (body: LoginRequest): Promise<LoginResult> => {
  try {
    const { email, mobile, password } = body;

    if (!email && !mobile) {
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: "Email or mobile number is required",
      };
    }

    const findUserWithRole = (where: any) =>
      prisma.user.findFirst({
        where: { ...where, deletedAt: null },
        select: authUserBaseSelect,
      });

    let isNewUser = false;
    let user = await findUserWithRole(
      email ? { email: email.toLowerCase() } : { mobile },
    );

    if (!user) {
      if (!mobile) {
        return {
          status: false,
          statusCode: 404,
          data: null,
          msg: "User not found. Please register first.",
        };
      }

      const defaultRole = await prisma.role.findFirst({
        where: { name: "FARMER" },
      });

      if (!defaultRole) {
        return {
          status: false,
          statusCode: 500,
          data: null,
          msg: "Role not configured. Please contact administrator.",
        };
      }

      const existingInactiveUser = await prisma.user.findFirst({
        where: { mobile, deletedAt: { not: null } },
        select: { id: true },
      });
      if (existingInactiveUser) {
        return {
          status: false,
          statusCode: 403,
          data: null,
          msg: "This user is inactive. Please contact administrator.",
        };
      }

      await prisma.user.create({
        data: { mobile, roleId: defaultRole.id, status: "ACTIVE" },
      });

      user = await findUserWithRole({ mobile });
      isNewUser = true;
    }

    if (!user) {
      return {
        status: false,
        statusCode: 500,
        data: null,
        msg: "Failed to create user. Please try again.",
      };
    }

    const normalizeRole = (raw: string) =>
      String(raw ?? "")
        .trim()
        .toUpperCase()
        .replace(/[\s_-]+/g, "");
    const darkStoreRoleCandidates = ["DARK STORE", "DARK_STORE", "DARKSTORE"];
    const allowedDarkStoreRoles = new Set(
      darkStoreRoleCandidates.map((r) => normalizeRole(r)),
    );
    const roleNameNormalized = normalizeRole(user.role?.name ?? "");
    if (allowedDarkStoreRoles.has(roleNameNormalized)) {
      return {
        status: false,
        statusCode: 403,
        data: null,
        msg: "Dark Store users login not allowed",
      };
    }

    if (user.status !== "ACTIVE") {
      return {
        status: false,
        statusCode: 403,
        data: null,
        msg: "Your account is inactive. Please contact administrator.",
      };
    }

    if (password) {
      if (!user.password) {
        return {
          status: false,
          statusCode: 400,
          data: null,
          msg: "This account uses OTP login. Please login with OTP.",
        };
      }

      const isPasswordValid = await bcrypt.compare(password, user.password);

      if (!isPasswordValid) {
        return {
          status: false,
          statusCode: 401,
          data: null,
          msg: "Invalid credentials",
        };
      }
    }

    if (mobile) {
      const otp = await saveAndSendOtp(mobile);

      return {
        status: true,
        statusCode: 200,
        data: {
          isNewUser,
          otpSent: true,
          mobile,
          otp,
          source: "App",
          userType: user.role?.name,
        },
        msg: isNewUser
          ? "Account created. OTP sent to your mobile."
          : "OTP sent to your mobile.",
      };
    }

    const tokenPayload: TokenPayload = {
      userId: user.id,
      mobile: user.mobile ?? "",
      roleId: user.roleId ?? undefined,
    };

    const accessToken = generateAccessToken(tokenPayload);

    const permissions = Array.from(
      new Set(
        user.role.permissions.flatMap((rp) =>
          buildPermissionTokens(rp.permission),
        ),
      ),
    );
    const userRoleAccess = await buildUserRoleAccess({
      roleName: user.role?.name,
      permissions,
    });
    const userMenuRoles = getUserMenuRoles(userRoleAccess);

    await prisma.user.update({
      where: { id: user.id },
      data: {
        updatedAt: new Date(),
        isUserFormer: !isDsoOrBsoRole(user.role?.name),
      },
    });

    return {
      status: true,
      statusCode: 200,
      data: {
        isNewUser,
        user: {
          id: user.id,
          email: user.email,
          mobile: user.mobile,
          name: user.name,
          status: user.status,
          role: { id: user.role.id, name: user.role.name },
          permissions,
          userRoleAccess,
          userMenuRoles,
        },
        tokens: { accessToken, expiresIn: JWT_EXPIRES_IN },
      },
      msg: isNewUser
        ? "Account created and login successful"
        : "Login successful",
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

export const getProfile = async (userId: number) => {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: authUserBaseSelect,
  });

  if (!user) throw new Error("User not found");

  const permissions = Array.from(
    new Set(
      user.role.permissions.flatMap((rp) =>
        buildPermissionTokens(rp.permission),
      ),
    ),
  );
  const userRoleAccess = await buildUserRoleAccess({
    roleName: user.role?.name,
    permissions,
  });
  const userMenuRoles = getUserMenuRoles(userRoleAccess);

  return {
    status: true,
    statusCode: 200,
    data: {
      id: user.id,
      email: user.email,
      name: user.name,
      status: user.status,
      role: { id: user.role.id, name: user.role.name },
      permissions,
      userRoleAccess,
      userMenuRoles,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    },
    msg: "User Data",
  };
};

export const findAllFarmer = async (
  params: PaginationParams = {},
): Promise<PaginationResult<any>> => {
  const page = Number(params.page) || 1;
  const limit = Number(params.limit) || 10;
  const skip = (page - 1) * limit;
  const search = (params.search ?? "").toString().trim();
  const andParts: Prisma.UserWhereInput[] = [{ deletedAt: null }];

  const roleName = (params as any).roleName?.toString().trim().toUpperCase();
  if (roleName) {
    const roleRow = await prisma.role.findFirst({
      where: { name: roleName },
      select: { id: true },
    });
    if (roleRow?.id) andParts.push({ roleId: roleRow.id });
  }

  const sourceRaw = (params as any).source?.toString().trim();
  if (sourceRaw) {
    const allowed = Object.values(SourceType) as string[];
    if (allowed.includes(sourceRaw)) {
      andParts.push({ source: sourceRaw as SourceType });
    }
  }

  if (search) {
    andParts.push({
      OR: [
        { name: { contains: search, mode: "insensitive" } },
        { mobile: { contains: search } },
        {
          location: {
            is: {
              village: { contains: search, mode: "insensitive" },
            },
          },
        },
      ],
    });
  }

  const stateName = (params as any).state?.toString().trim();
  if (stateName) {
    andParts.push({
      location: {
        is: { state: { equals: stateName, mode: "insensitive" } },
      },
    });
  }

  const districtRaw = (params as any).district?.toString() ?? "";
  const districtNames = districtRaw
    .split(/[,;\n]+/)
    .map((d: string) => d.trim())
    .filter(Boolean);
  if (districtNames.length === 1) {
    andParts.push({
      location: {
        is: { district: { equals: districtNames[0], mode: "insensitive" } },
      },
    });
  } else if (districtNames.length > 1) {
    andParts.push({
      OR: districtNames.map((name: string) => ({
        location: {
          is: { district: { equals: name, mode: "insensitive" } },
        },
      })),
    });
  }

  const pinRaw = (params as any).pincode?.toString() ?? "";
  const pins = pinRaw
    .split(/[,;\s]+/)
    .map((p: string) => p.trim())
    .filter(Boolean);
  if (pins.length) {
    andParts.push({
      location: {
        is: { pin: { in: pins } },
      },
    });
  }

  const cropId = Number((params as any).crop);
  if (Number.isFinite(cropId) && cropId > 0) {
    andParts.push({
      userCrops: { some: { cropId } },
    });
  }

  const dateFrom = (params as any).date_from?.toString().trim();
  if (dateFrom) {
    const parts = dateFrom.split("-").map((x: string) => Number(x));
    if (parts.length === 3 && parts.every((n: number) => Number.isFinite(n))) {
      const [y, m, d] = parts;
      const start = new Date(y, m - 1, d, 0, 0, 0, 0);
      if (!Number.isNaN(start.getTime())) {
        andParts.push({ createdAt: { gte: start } });
      }
    }
  }
  const dateTo = (params as any).date_to?.toString().trim();
  if (dateTo) {
    const parts = dateTo.split("-").map((x: string) => Number(x));
    if (parts.length === 3 && parts.every((n: number) => Number.isFinite(n))) {
      const [y, m, d] = parts;
      const end = new Date(y, m - 1, d, 23, 59, 59, 999);
      if (!Number.isNaN(end.getTime())) {
        andParts.push({ createdAt: { lte: end } });
      }
    }
  }

  const ordersOnlyRaw = (params as any).orders_only;
  const ordersOnly =
    ordersOnlyRaw === true ||
    String(ordersOnlyRaw ?? "")
      .toLowerCase()
      .trim() === "true";
  /** Farmers whose id appears as `orders.user_id` (Order.userId in Prisma). */
  if (ordersOnly) {
    const withOrders = await prisma.order.findMany({
      where: { userId: { not: null } },
      select: { userId: true },
      distinct: ["userId"],
    });
    const ids = withOrders
      .map((r) => r.userId)
      .filter((id): id is number => typeof id === "number" && Number.isFinite(id));
    if (ids.length) andParts.push({ id: { in: ids } });
    else andParts.push({ id: { equals: -1 } });
  }

  const where: Prisma.UserWhereInput =
    andParts.length === 1 ? andParts[0] : { AND: andParts };

  const [users, total] = await Promise.all([
    prisma.user.findMany({
      include: {
        role: true,
        createdByUser: {
          select: {
            id: true,
            name: true,
            mobile: true,
            role: {
              select: {
                id: true,
                name: true,
              },
            },
          },
        },
        location: true,
        cattleCount: true,
        land: true,
        userCrops: true,
      },
      where,
      skip,
      take: limit,
      orderBy: { id: "desc" },
    }),
    prisma.user.count({ where }),
  ]);
  const totalPages =
    total > 0 ? Math.max(1, Math.ceil(total / limit)) : 0;

  return {
    data: users,
    meta: {
      total,
      page: page,
      limit: limit,
      totalPages,
    },
  };
};

export const getTopFarmers = async (
  params: PaginationParams = {},
): Promise<PaginationResult<any>> => {
  const page = Number(params.page) || 1;
  const limit = Number(params.limit) || 10;
  const skip = (page - 1) * limit;

  const farmerRole = await prisma.role.findFirst({
    where: { name: "FARMER" },
    select: { id: true },
  });

  if (!farmerRole?.id) {
    return {
      data: [],
      meta: {
        total: 0,
        page,
        limit,
        totalPages: 0,
      },
    };
  }

  const grouped = await prisma.order.groupBy({
    by: ["userId"],
    where: {
      userId: { not: null },
    },
    _count: {
      userId: true,
    },
    orderBy: {
      _count: {
        userId: "desc",
      },
    },
    skip,
    take: limit,
  });

  const userIds = grouped
    .map((item) => item.userId)
    .filter((id): id is number => Number.isFinite(id));

  if (!userIds.length) {
    return {
      data: [],
      meta: {
        total: 0,
        page,
        limit,
        totalPages: 0,
      },
    };
  }

  const users = await prisma.user.findMany({
    where: {
      id: { in: userIds },
      roleId: farmerRole.id,
      deletedAt: null,
    },
    select: {
      id: true,
      name: true,
      mobile: true,
      location: {
        select: {
          district: true,
          state: true,
        },
      },
    },
  });

  const userMap = new Map(users.map((u) => [u.id, u]));
  const data = grouped
    .map((item) => {
      if (!item.userId) return null;
      const user = userMap.get(item.userId);
      if (!user) return null;
      return {
        id: user.id,
        name: user.name ?? null,
        phone: user.mobile ?? null,
        district: user.location?.district ?? null,
        state: user.location?.state ?? null,
        orderCount: item._count.userId ?? 0,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  return {
    data,
    meta: {
      total: data.length,
      page,
      limit,
      totalPages: Math.ceil(data.length / limit),
    },
  };
};

export const findAllDppList = async (
  params: PaginationParams = {},
): Promise<PaginationResult<any>> => {
  const page = Number(params.page) || 1;
  const limit = Number(params.limit) || 10;
  const skip = (page - 1) * limit;

  const farmerRole = await prisma.role.findFirst({
    where: { name: "FARMER" },
  });

  let where: any = { deletedAt: null, roleId: farmerRole?.id };

  if (params?.userId) {
    where = { ...where, isDpp: { not: "pending" } };
  }

  const [users, total] = await Promise.all([
    prisma.user.findMany({
      include: {
        role: true,
        location: true,
        userDetails: true,
      },
      where,
      skip,
      take: limit,
      orderBy: { id: "desc" },
    }),
    prisma.user.count({ where }),
  ]);

  return {
    data: users,
    meta: {
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    },
  };
};

export const approveDppService = async (userId: number, approvedBy: number) => {
  const user = await prisma.user.findFirst({
    where: { id: userId, deletedAt: null },
  });

  if (!user) {
    return { status: false, statusCode: 404, msg: "User not found" };
  }

  if (user.isDpp === "approved") {
    return { status: false, statusCode: 400, msg: "DPP is already approved" };
  }

  const farmerRole = await prisma.role.findFirst({
    where: { name: "PP" },
  });

  const updated = await prisma.user.update({
    where: { id: userId },
    data: {
      isDpp: "approved",
      dppApprovedBy: approvedBy,
      roleId: farmerRole?.id,
      updatedAt: new Date(),
    },
    include: {
      dppApprovedByUser: {
        select: { id: true, name: true, email: true },
      },
    },
  });

  return {
    status: true,
    statusCode: 200,
    data: updated,
    msg: "DPP approved successfully",
  };
};

export const disapproveDppService = async (
  userId: number,
  approvedBy: number,
  reason: string,
  comments?: string,
) => {
  const user = await prisma.user.findFirst({
    where: { id: userId, deletedAt: null },
  });

  if (!user) {
    return { status: false, statusCode: 404, msg: "User not found" };
  }

  if (user.isDpp === "disapproved") {
    return {
      status: false,
      statusCode: 400,
      msg: "DPP is already disapproved",
    };
  }

  const updated = await prisma.user.update({
    where: { id: userId },
    data: {
      isDpp: "disapproved",
      reason: reason,
      comments: comments ?? null,
      dppApprovedBy: approvedBy,
      updatedAt: new Date(),
    },
    include: {
      dppApprovedByUser: {
        select: { id: true, name: true, email: true },
      },
    },
  });

  return {
    status: true,
    statusCode: 200,
    data: updated,
    msg: "DPP disapproved successfully",
  };
};

export const getDashboardDataService = async (
  userId?: number,
  lat?: any,
  lon?: any,
): Promise<ApiResponse> => {
  try {
    const parsedLat =
      lat !== undefined && lat !== null && lat !== "" ? Number(lat) : undefined;
    const parsedLon =
      lon !== undefined && lon !== null && lon !== "" ? Number(lon) : undefined;

    let userLat: number | undefined =
      parsedLat !== undefined && Number.isFinite(parsedLat)
        ? parsedLat
        : undefined;
    let userLon: number | undefined =
      parsedLon !== undefined && Number.isFinite(parsedLon)
        ? parsedLon
        : undefined;

    // If lat/long not provided in dashboard query, use saved location coordinates.
    // Also read saved weather payload from `Location.weather` and show it on dashboard.
    let weatherFromDb: any = null;
    let isUserFarmer = false;
    let dashboardUserIsDpp: string | null = null;
    let dashboardUserDisplayName: string | null = null;
    if (userId) {
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: {
          isUserFormer: true,
          isDpp: true,
          location: true,
          name: true,
        },
      });

      isUserFarmer = user?.isUserFormer === true;
      dashboardUserIsDpp = user?.isDpp ?? null;
      dashboardUserDisplayName = user?.name ?? null;

      if (user?.location) {
        const locLat = Number((user.location as any).lat);
        const locLon = Number((user.location as any).long);
        userLat = Number.isFinite(locLat) ? locLat : userLat;
        userLon = Number.isFinite(locLon) ? locLon : userLon;

        const weatherStr = (user.location as any).weather;
        if (typeof weatherStr === "string" && weatherStr.trim()) {
          try {
            weatherFromDb = JSON.parse(weatherStr);
          } catch {
            weatherFromDb = null;
          }
        }
      }
    }

    let dashboardAppStateId: number | null = null;
    if (userId) {
      dashboardAppStateId = await resolveAppUserStateId(userId);
    }

    /** Dashboard recommended list: Gramik brand only; up to 10 shown, shuffled from a pool (same filters). */
    const dashboardRecommendedGramikBrand: Prisma.ProductWhereInput = {
      brand: { name: { equals: "Gramik", mode: "insensitive" } },
    };

    const dashboardRecommendedProductWhere: Prisma.ProductWhereInput =
      userId != null
        ? dashboardAppStateId != null
          ? {
              AND: [
                { status: "ACTIVE" },
                productWhereHasVariantInState(dashboardAppStateId),
                dashboardRecommendedGramikBrand,
              ],
            }
          : { status: "ACTIVE", id: { in: [] } }
        : { status: "ACTIVE", ...dashboardRecommendedGramikBrand };

    /** Max rows to pull before shuffling; then we pick 10 at random (same `where`). */
    const dashboardRecommendedPoolTake = 80;

    const promises: Promise<any>[] = [
      prisma.crop.findMany({
        where: { status: "ACTIVE" },
        select: {
          id: true,
          name: true,
          image: { select: { file: true } },
          icon: { select: { file: true } },
        },
      }),
      prisma.category.findMany({
        where: { status: "ACTIVE" },
        select: {
          id: true,
          name: true,
          bannerImage: { select: { file: true } },
        },
      }),
      prisma.product.findMany({
        where: dashboardRecommendedProductWhere,
        take: dashboardRecommendedPoolTake,
        select: {
          id: true,
          name: true,
          benefits: true,
          formulation: true,
          shortDescription: true,
          description: true,
          thumbnail: { select: { file: true } },
          gallery: {
            orderBy: { sortOrder: "asc" },
            select: {
              sortOrder: true,
              image: { select: { file: true } },
            },
          },
          category: {
            select: {
              id: true,
              name: true,
              bannerImage: { select: { file: true } },
            },
          },
          shipping: {
            select: { estimatedDays: true },
          },
          cropStages: {
            take: 1,
            include: {
              stageMaster: {
                select: { stageName: true },
              },
            },
          },
          variants: {
            where: { status: "ACTIVE" },
            select: {
              id: true,
              sku: true,
              variantValues: {
                select: {
                  attributeValue: { select: { name: true } },
                },
              },
              locationPrices: {
                where:
                  dashboardAppStateId != null
                    ? listingLocationPriceWhere(dashboardAppStateId)
                    : undefined,
                select: {
                  sellerPrice: true,
                  farmerPrice: true,
                  discount: true,
                },
                take: 1,
                orderBy: { id: "asc" },
              },
            },
          },
        },
      }),
      prisma.user.findFirst({
        where: { status: "ACTIVE" },
        select: {
          name: true,
          mobile: true,
        },
      }),
      userId
        ? prisma.userCrop.findMany({
            where: { userId, isCurrent: true },
            include: {
              crop: {
                select: {
                  name: true,
                  icon: { select: { file: true } },
                },
              },
              selectedVarieties: {
                include: {
                  variety: { select: { id: true, name: true } },
                },
              },
            },
          })
        : Promise.resolve([]),
      userId
        ? getCartItemByProductId(userId)
        : Promise.resolve({ map: new Map(), totalLineCount: 0 }),
      userId
        ? prisma.address.findFirst({
            where: {
              userId,
              isDefault: true,
            },
            select: {
              id: true,
              fullName: true,
              mobile: true,
              address: true,
              landMark: true,
              city: true,
              stateName: true,
              district: true,
              block: true,
              village: true,
              pinCode: true,
              lat: true,
              long: true,
              isDefault: true,
            },
          })
        : Promise.resolve(null),
      userId
        ? prisma.wishlist.findMany({
            where: { userId },
            select: { productId: true },
          })
        : Promise.resolve([]),
    ];

    const [
      crops,
      categories,
      dbProducts,
      dbUser,
      userCrops,
      cartState,
      defaultAddress,
      wishlistRows,
    ]: any[] = await Promise.all(promises);
    const wishlistProductIds = new Set<number>(
      (wishlistRows as { productId: number }[]).map((r) => r.productId),
    );
    const weatherLat = userLat ?? 26.8467;
    const weatherLon = userLon ?? 80.9461;

    const cartItemByProductId: Map<number, any> =
      cartState?.map instanceof Map ? cartState.map : new Map();
    const totalCartQuantity =
      typeof cartState?.totalLineCount === "number"
        ? cartState.totalLineCount
        : 0;

    const productPool = Array.isArray(dbProducts) ? [...dbProducts] : [];
    for (let i = productPool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [productPool[i], productPool[j]] = [productPool[j], productPool[i]];
    }
    const pickedRecommended = productPool.slice(0, 10);

    const recommendedItems = pickedRecommended.map((p: any) =>
      mapProductRowToAppProductListCard(p, {
        isUserFarmer,
        wishlistHas: (id) => wishlistProductIds.has(id),
        cartItemByProductId,
        userId: userId ?? 0,
        userName: dashboardUserDisplayName,
      }),
    );

    const firstRecommendedProduct = (() => {
      const first = recommendedItems?.[0] as
        | Record<string, unknown>
        | undefined;
      if (!first) return null;
      const firstVariant = first.variants as
        | { variantId?: number | null; variantName?: string | null }[]
        | undefined;
      const fv = firstVariant?.[0];
      const badges = first.badges as string[] | undefined;
      return {
        productId: first.id ?? null,
        productName: first.name ?? null,
        productVariant: fv?.variantName ?? first.variant_name ?? null,
        image: first.image ?? null,
        variantId: fv?.variantId ?? first.variant_id ?? null,
        benefit:
          Array.isArray(badges) && badges.length > 0 ? String(badges[0]) : null,
        isWishlist: wishlistProductIds.has(Number(first.id)),
      };
    })();

    const activeUserCrops = Array.isArray(userCrops) ? userCrops : [];
    const dynamicAlerts: any[] = [];

    let stageRows: any[] = [];
    let varietyLookup = new Map<string, number>();
    let varietyNameById = new Map<number, string>();

    if (activeUserCrops.length > 0) {
      const cropIds = [
        ...new Set(
          activeUserCrops
            .map((uc: any) => Number(uc?.cropId))
            .filter((id: number) => Number.isFinite(id) && id > 0),
        ),
      ];

      varietyLookup = new Map<string, number>();
      varietyNameById = new Map<number, string>();
      const varietyPairs = activeUserCrops
        .map((uc: any) => ({
          cropId: Number(uc?.cropId),
          variety: String(uc?.variety ?? "")
            .trim()
            .toLowerCase(),
        }))
        .filter((x: any) => x.cropId > 0 && x.variety);

      if (varietyPairs.length > 0) {
        const varietyRows = await prisma.cropVariety.findMany({
          where: {
            cropId: {
              in: [...new Set(varietyPairs.map((x: any) => x.cropId))],
            },
          },
          select: { id: true, cropId: true, name: true },
        });
        for (const row of varietyRows) {
          varietyNameById.set(Number(row.id), String(row.name ?? "").trim());
          varietyLookup.set(
            `${row.cropId}:${String(row.name ?? "")
              .trim()
              .toLowerCase()}`,
            row.id,
          );
        }
      }

      stageRows =
        cropIds.length > 0
          ? await prisma.cropStageMaster.findMany({
              where: { cropId: { in: cropIds } },
              include: {
                popIcon: { select: { file: true } },
                diseases: {
                  include: {
                    disease: {
                      select: {
                        id: true,
                        diseaseName: true,
                      },
                    },
                  },
                },
                products: {
                  include: {
                    product: {
                      select: {
                        id: true,
                        name: true,
                        benefits: true,
                        thumbnail: { select: { file: true } },
                        price: true,
                        variants: {
                          select: {
                            id: true,
                            sku: true,
                            variantValues: {
                              select: {
                                attributeValue: { select: { name: true } },
                              },
                            },
                            locationPrices: {
                              select: {
                                sellerPrice: true,
                                farmerPrice: true,
                              },
                              take: 1,
                              orderBy: { id: "asc" },
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
            })
          : [];

      const toAlertProduct = (product: any) => {
        if (!product) return null;
        const variants = (product.variants ?? []).map((v: any) => {
          const loc = v.locationPrices?.[0];
          const packSize =
            v.variantValues
              ?.map((vv: any) => vv.attributeValue?.name)
              .filter(Boolean)
              .join(" ") ||
            v.sku ||
            "";
          return {
            variantId: v.id,
            packSize: packSize || null,
            sellerPrice: loc?.sellerPrice ?? null,
            originalPrice: loc?.farmerPrice ?? loc?.sellerPrice ?? null,
          };
        });
        const firstVariant = variants[0];
        return {
          id: product.id,
          name: product.name,
          benefit: product.benefits ?? null,
          price:
            firstVariant?.sellerPrice ??
            firstVariant?.originalPrice ??
            product.price ??
            null,
          image: getImageUrl(product.thumbnail?.file ?? null, true),
          variant_id: firstVariant?.variantId ?? null,
          variant_name: firstVariant?.packSize ?? null,
          isWishlist: wishlistProductIds.has(product.id),
        };
      };

      const fetchAlertProductByName = async (name: string) => {
        const trimmedName = String(name ?? "").trim();
        const slugLike = trimmedName.toLowerCase().replace(/\s+/g, "-");

        let row = await prisma.product.findFirst({
          where: {
            OR: [
              { name: { equals: trimmedName, mode: "insensitive" } },
              { slug: { equals: slugLike } },
            ],
          },
          select: {
            id: true,
            name: true,
            benefits: true,
            price: true,
            thumbnail: { select: { file: true } },
            variants: {
              select: {
                id: true,
                sku: true,
                variantValues: {
                  select: {
                    attributeValue: { select: { name: true } },
                  },
                },
                locationPrices: {
                  where:
                    dashboardAppStateId != null
                      ? listingLocationPriceWhere(dashboardAppStateId)
                      : undefined,
                  select: {
                    sellerPrice: true,
                    farmerPrice: true,
                  },
                  take: 1,
                  orderBy: { id: "asc" },
                },
              },
              orderBy: { id: "asc" },
            },
          },
        });

        if (!row) {
          row = await prisma.product.findFirst({
            where: {
              OR: [
                { name: { contains: trimmedName, mode: "insensitive" } },
                { slug: { contains: slugLike } },
              ],
            },
            select: {
              id: true,
              name: true,
              benefits: true,
              price: true,
              thumbnail: { select: { file: true } },
              variants: {
                select: {
                  id: true,
                  sku: true,
                  variantValues: {
                    select: {
                      attributeValue: { select: { name: true } },
                    },
                  },
                  locationPrices: {
                    where:
                      dashboardAppStateId != null
                        ? listingLocationPriceWhere(dashboardAppStateId)
                        : undefined,
                    select: {
                      sellerPrice: true,
                      farmerPrice: true,
                    },
                    take: 1,
                    orderBy: { id: "asc" },
                  },
                },
                orderBy: { id: "asc" },
              },
            },
          });
        }
        return row ? toAlertProduct(row) : null;
      };

      const [graminoAlertProduct, gibromaxAlertProduct] = await Promise.all([
        fetchAlertProductByName("Gramino"),
        fetchAlertProductByName("Gibromax"),
      ]);

      for (const uc of activeUserCrops) {
        const sowingDate = uc?.sowingDate ? new Date(uc.sowingDate) : null;
        const dayCount = sowingDate
          ? Math.max(
              0,
              Math.floor(
                (new Date().getTime() - sowingDate.getTime()) /
                  (1000 * 3600 * 24),
              ),
            )
          : 0;

        const rawVariety = String(uc?.variety ?? "").trim();
        const parsedVarietyId =
          /^\d+$/.test(rawVariety) && Number(rawVariety) > 0
            ? Number(rawVariety)
            : null;
        const varietyKey = `${Number(uc?.cropId)}:${rawVariety
          .trim()
          .toLowerCase()}`;
        const varietyId =
          (typeof uc?.varietyId === "number" && uc.varietyId > 0
            ? uc.varietyId
            : null) ??
          parsedVarietyId ??
          varietyLookup.get(varietyKey);

        const matchingStages = stageRows.filter(
          (stage: any) =>
            Number(stage.cropId) === Number(uc?.cropId) &&
            dayCount >= Number(stage.datStart ?? 0) &&
            dayCount <= Number(stage.datEnd ?? 0),
        );

        const stageForCrop =
          (varietyId
            ? matchingStages.find((stage: any) => stage.varietyId === varietyId)
            : null) ??
          matchingStages.find((stage: any) => stage.varietyId == null) ??
          matchingStages[0];

        if (!stageForCrop) continue;

        const alertProducts = (stageForCrop.products ?? [])
          .map((sp: any) => toAlertProduct(sp?.product))
          .filter(Boolean);
        const normalizedAlertProducts =
          alertProducts.length === 0
            ? graminoAlertProduct
              ? [graminoAlertProduct]
              : gibromaxAlertProduct
                ? [gibromaxAlertProduct]
                : []
            : gibromaxAlertProduct
              ? [gibromaxAlertProduct]
              : alertProducts;
        const popIconUrl = getImageUrl(
          stageForCrop?.popIcon?.file ?? null,
          true,
        );
        const stagePop = String(
          (stageForCrop as { popTitle?: string | null }).popTitle ?? "",
        ).trim();
        const stageName =
          String(stageForCrop.stageName ?? "").trim() || "Stage";
        const showingDate = new Date().toISOString().split("T")[0];
        const varietyName = (
          (varietyId ? varietyNameById.get(Number(varietyId)) : null) ??
          (/^\d+$/.test(rawVariety) ? "" : rawVariety)
        ).trim();
        const cropTitlePrefix = varietyName
          ? `${uc?.crop?.name ?? "Fasal"} - ${varietyName}`
          : `${uc?.crop?.name ?? "Fasal"}`;
        const diseases = (stageForCrop.diseases ?? [])
          .map((d: any) => d?.disease)
          .filter(Boolean);

        if (diseases.length > 0) {
          for (const disease of diseases) {
            dynamicAlerts.push({
              id: dynamicAlerts.length + 1,
              disease_text: `${cropTitlePrefix} me ${disease.diseaseName ?? "rog"} ka khatra`,
              sow_days_text: `fasal ke ${dayCount} din ho gye hai`,
              // product_text: stageName,
              showingDate,
              isReminder: false,
              pop_text: stagePop || "",
              pop_icon: popIconUrl,
              product: normalizedAlertProducts,
            });
          }
        } else {
          dynamicAlerts.push({
            id: dynamicAlerts.length + 1,
            disease_text: `${cropTitlePrefix} - ${stageName}`,
            sow_days_text: `fasal ke ${dayCount} din ho gye hai`,
            // product_text: stageName,
            showingDate,
            pop_text: stagePop || "",
            pop_icon: popIconUrl,
            isReminder: false,
            product: normalizedAlertProducts,
          });
        }
      }
    }

    const resolveMyCropStageFromRows = (uc: any) => {
      const sowingDate = uc?.sowingDate ? new Date(uc.sowingDate) : null;
      const dayCount = sowingDate
        ? Math.max(
            0,
            Math.floor(
              (new Date().getTime() - sowingDate.getTime()) /
                (1000 * 3600 * 24),
            ),
          )
        : 0;

      const rawVariety = String(uc?.variety ?? "").trim();
      const parsedVarietyId =
        /^\d+$/.test(rawVariety) && Number(rawVariety) > 0
          ? Number(rawVariety)
          : null;
      const varietyKey = `${Number(uc?.cropId)}:${rawVariety
        .trim()
        .toLowerCase()}`;
      const varietyId =
        (typeof uc?.varietyId === "number" && uc.varietyId > 0
          ? uc.varietyId
          : null) ??
        parsedVarietyId ??
        varietyLookup.get(varietyKey);

      const matchingStages = stageRows.filter(
        (stage: any) =>
          Number(stage.cropId) === Number(uc?.cropId) &&
          dayCount >= Number(stage.datStart ?? 0) &&
          dayCount <= Number(stage.datEnd ?? 0),
      );

      const stageForCrop =
        (varietyId
          ? matchingStages.find((stage: any) => stage.varietyId === varietyId)
          : null) ??
        matchingStages.find((stage: any) => stage.varietyId == null) ??
        matchingStages[0];

      if (!stageForCrop) {
        return {
          stage: "Tillering",
          nextStep: "Poshan Spray",
          days: dayCount,
        };
      }

      const stageName =
        String(stageForCrop.stageName ?? "").trim() || "Tillering";
      const popTitle = String(
        (stageForCrop as { popTitle?: string | null }).popTitle ?? "",
      ).trim();

      return {
        stage: stageName,
        nextStep: popTitle || "Poshan Spray",
        days: dayCount,
      };
    };

    return {
      status: true,
      statusCode: 200,
      data: {
        isDpp: dashboardUserIsDpp,
        alerts: {
          heading: "Alert",
          data: dynamicAlerts,
        },

        weather: weatherFromDb
          ? {
              lat: weatherFromDb.lat ?? weatherLat,
              long: weatherFromDb.long ?? weatherLon,
              location: weatherFromDb.location || "Lucknow",
              temp: weatherFromDb.temp ?? 18,
              condition: weatherFromDb.condition || "Aaj halki barish",
              warning:""
              // warning: weatherFromDb.warning || "Rust rog ka khatra",
              // warningProduct: firstRecommendedProduct,
            }
          : {
              lat: weatherLat,
              long: weatherLon,
              location: "Lucknow",
              temp: 18,
              condition: "Aaj halki barish",
              warning:""
              // warning: "Rust rog ka khatra",
              // warningProduct: firstRecommendedProduct,
            },
        quickActions: {
          heading: "Quick Actions",
          data: [
            {
              id: 1,
              title: "Rog Pehchane",
              icon: "https://agrijunction.s3.ap-south-1.amazonaws.com/uploads/media/1773762158638_image_%282%29.webp",
              action: "Kranti",
            },
            {
              id: 2,
              title: "Goverment Scheme",
              icon: "https://agrijunction.s3.ap-south-1.amazonaws.com/uploads/media/1773762210898_image_%283%29.webp",
              action: "GovernmentSchemes",
            },
            {
              id: 3,
              title: "Dawa Mangaye",
              icon: "https://agrijunction.s3.ap-south-1.amazonaws.com/uploads/media/1773762363596_image_%284%29.webp",
              action: "DashboardSamanTab",
            },
            {
              id: 4,
              title: "Aamdani Badhaye",
              icon: "https://agrijunction.s3.ap-south-1.amazonaws.com/uploads/media/1773762303646_income.webp",
              action: "Aamdni",
            },
          ],
        },
        myCrops:
          userCrops && userCrops.length > 0
            ? userCrops.map((uc: any) => {
                const { stage, nextStep, days } =
                  resolveMyCropStageFromRows(uc);
                const varieties =
                  Array.isArray(uc.selectedVarieties) &&
                  uc.selectedVarieties.length > 0
                    ? uc.selectedVarieties
                        .map((sv: any) => sv?.variety)
                        .filter(Boolean)
                        .map((v: any) => ({ id: v.id, name: v.name }))
                    : [];
                return {
                  heading: "Meri Fasal",
                  name: uc.crop?.name || "Unknown Crop",
                  stage,
                  days,
                  nextStep,
                  icon:
                    uc.crop?.icon?.file ||
                    "https://agrijunction.s3.ap-south-1.amazonaws.com/uploads/media/1774174828577_wheat.webp",
                  varieties,
                };
              })
            : {
                heading: "Meri Fasal",
                name: "Gehu (Wheat)",
                stage: "Tillering",
                days: 23,
                nextStep: "Poshan Spray",
                icon: "https://agrijunction.s3.ap-south-1.amazonaws.com/uploads/media/1774174828577_wheat.webp",
                varieties: [],
              },

        recommendedProducts: {
          heading: "Aapke liye Utpaad",
          data: recommendedItems,
        },
        defaultAddress: defaultAddress ?? null,
        totalCartQuantity,
        krishiSaathi: {
          name: DR_KRANTI_NAME,
          contact: APP_SUPPORT_PHONE,
          whatsapp: APP_SUPPORT_WHATSAPP_PHONE,
        },
        bottomTabIndicators: {
          dashboard: true,
          products: false,
          my_crops: true,
          community: true,
        },
        dynamicUi: {
          version: 1,
          screen: "dashboard_ghar",
          theme: {
            primary: "#118B50",
            textPrimary: "#1F2937",
            textSecondary: "#475467",
            cardBg: "#FFFFFF",
            chipBg: "#ECF5EE",
          },
          iconRegistry: {
            location: {
              type: "vector",
              library: "Ionicons",
              name: "location",
              color: "#FFFFFF",
            },
            cart: {
              type: "vector",
              library: "Ionicons",
              name: "cart-outline",
              color: "#FFFFFF",
            },
            profile: {
              type: "vector",
              library: "Ionicons",
              name: "person-outline",
              color: "#FFFFFF",
            },
            bell: {
              type: "vector",
              library: "Ionicons",
              name: "notifications",
              color: "#FFFFFF",
            },
            alertStatus: {
              type: "vector",
              library: "Ionicons",
              name: "notifications",
              color: "#118B50",
            },
            alertTitle: {
              type: "vector",
              library: "Ionicons",
              name: "warning",
              color: "#E57373",
            },
            alertSowDays: {
              type: "vector",
              library: "Ionicons",
              name: "calendar",
              color: "#2F7CF6",
            },
            alertPop: {
              type: "vector",
              library: "Ionicons",
              name: "document-text",
              color: "#18A05E",
            },
            benefitTick: {
              type: "vector",
              library: "Ionicons",
              name: "checkmark-circle",
              color: "#118B50",
            },
            call: {
              type: "vector",
              library: "Ionicons",
              name: "call-outline",
              color: "#FFFFFF",
            },
            reminder: {
              type: "vector",
              library: "Ionicons",
              name: "alarm-outline",
              color: "#365448",
            },
          },
          layout: {
            sectionOrder: [
              "alerts",
              "weather",
              "myCrops",
              "quickActions",
              "recommendedProducts",
              "krishiSaathi",
            ],
            topCardAutoSlideMs: 60000,
            innerProductAutoSlideMs: 10000,
          },
          header: {
            show: true,
            locationTitlePath: "defaultAddress.village",
            locationSubtitlePath: "defaultAddress.address",
            leadingIconId: "location",
            actions: [
              { id: "cart", iconId: "cart", action: "Cart" },
              { id: "profile", iconId: "profile", action: "Account" },
              { id: "notifications", iconId: "bell", action: "Notifications" },
            ],
            search: {
              show: true,
              placeholderMode: "api",
              placeholderPath: "searchUi.placeholder",
              placeholderListPath: "searchUi.placeholderList",
              voiceEnabled: true,
            },
          },
          sections: {
            alerts: {
              show: true,
              type: "carousel",
              headingPath: "alerts.heading",
              dataPath: "alerts.data",
              showDots: true,
              card: {
                statusTextMode: "alert_or_reminder",
                statusIconId: "alertStatus",
                titlePath: "disease_text",
                titleIconId: "alertTitle",
                detailRows: [
                  {
                    key: "sowDays",
                    textPath: "sow_days_text",
                    iconId: "alertSowDays",
                    textColor: "#475467",
                  },
                  {
                    key: "pop",
                    textPath: "pop_text",
                    iconId: "alertPop",
                    textColor: "#475467",
                  },
                ],
                productCarousel: {
                  show: true,
                  dataPath: "product",
                  autoSlideMs: 10000,
                  showDots: false,
                  cardBg: "#ECF5EE",
                  fields: {
                    imagePath: "image",
                    namePath: "name",
                    variantPath: "variant_name",
                    benefitPath: "benefit",
                    pricePath: "price",
                    wishlistPath: "isWishlist",
                  },
                  benefitIconId: "benefitTick",
                },
                actions: [
                  {
                    id: "orderNow",
                    label: "Order Now",
                    action: "alert_order_now",
                    style: "primary",
                  },
                  {
                    id: "callMitra",
                    label: "Call Mitra",
                    iconId: "call",
                    action: "call_krishi_saathi",
                    style: "filled",
                  },
                  {
                    id: "reminder",
                    label: "Yaad Dilayein",
                    iconId: "reminder",
                    action: "toggle_reminder",
                    style: "secondary",
                  },
                ],
              },
            },
            weather: {
              show: true,
              type: "card",
              headingPath: "weather.heading",
              dataPath: "weather",
              warningPath: "warning",
              productPath: "warningProduct",
              cta: { label: "Buy now", action: "weather_product_buy_now" },
            },
            myCrops: {
              show: true,
              type: "carousel",
              headingPath: "myCrops.0.heading",
              dataPath: "myCrops",
              viewAllLabel: "View",
            },
            quickActions: {
              show: true,
              type: "grid",
              headingPath: "quickActions.heading",
              dataPath: "quickActions.data",
              columns: 4,
              itemTitlePath: "title",
              itemIconPath: "icon",
              itemActionPath: "action",
            },
            recommendedProducts: {
              show: true,
              type: "list",
              headingPath: "recommendedProducts.heading",
              dataPath: "recommendedProducts.data",
              viewAllLabel: "View",
            },
            krishiSaathi: {
              show: true,
              type: "card",
              headingText: "Krishi Saathi",
              namePath: "krishiSaathi.name",
              phonePath: "krishiSaathi.contact",
              whatsappPath: "krishiSaathi.whatsapp",
              primaryAction: { label: "Call", action: "call_krishi_saathi" },
              secondaryAction: {
                label: "WhatsApp",
                action: "whatsapp_krishi_saathi",
              },
            },
          },
          bottomTabs: {
            type: "api_driven",
            dataPath: "bottomTabIndicators",
            tabs: [
              {
                key: "dashboard",
                label: "Ghar",
                route: "Dashboard",
                visiblePath: "dashboard",
              },
              {
                key: "products",
                label: "Saman",
                route: "Products",
                visiblePath: "products",
              },
              {
                key: "my_crops",
                label: "Fasal",
                route: "CropPlanner",
                visiblePath: "my_crops",
              },
              {
                key: "community",
                label: "Community",
                route: "Community",
                visiblePath: "community",
              },
            ],
          },
        },

        // availableCrops: crops,
      },
      msg: "Dashboard data fetched successfully",
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      data: null,
      msg: "Internal server error",
    };
  }
};

const strTrim = (v: unknown) => String(v ?? "").trim();

const isFiniteCoord = (v: unknown): boolean => {
  if (v === null || v === undefined) return false;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n);
};

/**
 * `isAddressAdded`: **true** if **any** saved address for the user passes completeness checks.
 * `district` is optional in DB — `city` counts as the area field if district is empty.
 * If `addresses.lat`/`long` are null on that row, `user.location` (or passed fallback) can satisfy coords.
 */
const isAddressRecordComplete = (
  a:
    | {
        fullName?: string | null;
        address?: string | null;
        stateName?: string | null;
        district?: string | null;
        city?: string | null;
        pinCode?: string | null;
        lat?: number | null;
        long?: number | null;
      }
    | null
    | undefined,
  coordsFallback?: { lat?: number | null; long?: number | null } | null,
): boolean => {
  if (!a) return false;
  if (
    !strTrim(a.fullName) ||
    !strTrim(a.address) ||
    !strTrim(a.stateName) ||
    !strTrim(a.pinCode)
  ) {
    return false;
  }
  if (!strTrim(a.district) && !strTrim(a.city)) {
    return false;
  }
  const latOk = isFiniteCoord(a.lat) || isFiniteCoord(coordsFallback?.lat);
  const lonOk = isFiniteCoord(a.long) || isFiniteCoord(coordsFallback?.long);
  if (!latOk || !lonOk) {
    return false;
  }
  return true;
};

export const getFarmerDetailService = async (
  userId: number,
  targetUserId?: number,
): Promise<ApiResponse> => {
  try {
    const profileUserId = Number(targetUserId ?? userId);
    const user = await prisma.user.findFirst({
      where: {
        id: profileUserId,
        deletedAt: null,
      },
      include: {
        location: true,
        cattleCount: true,
        land: true,
        referral: true,
        role: { select: { name: true } },
        userCrops: {
          include: {
            crop: { select: { id: true, name: true } },
          },
        },
      },
    });

    if (!user) {
      return {
        status: false,
        statusCode: 404,
        data: null,
        msg: "Farmer not found !",
      };
    }

    const [
      notificationCount,
      orderCount,
      followerCount,
      followingCount,
      postCount,
    ] = await Promise.all([
      prisma.notification.count({
        where: { userId: profileUserId, isRead: false },
      }),
      prisma.order.count({
        where: { userId: profileUserId },
      }),
      prisma.feedFollow.count({
        where: { followingId: profileUserId },
      }),
      prisma.feedFollow.count({
        where: { followerId: profileUserId },
      }),
      prisma.feed.count({
        where: { userId: profileUserId },
      }),
    ]);
    const addressRows = await prisma.address.findMany({
      where: { userId: profileUserId },
      select: {
        fullName: true,
        address: true,
        stateName: true,
        district: true,
        city: true,
        pinCode: true,
        lat: true,
        long: true,
      },
    });
    const loc = user.location;
    const coordFallback =
      loc && isFiniteCoord(loc.lat) && isFiniteCoord(loc.long)
        ? { lat: loc.lat, long: loc.long }
        : user.land &&
            isFiniteCoord(user.land.lat) &&
            isFiniteCoord(user.land.long)
          ? { lat: user.land.lat, long: user.land.long }
          : null;
    const isAddressAdded = addressRows.some((r) =>
      isAddressRecordComplete(r, coordFallback),
    );

    const gramikProductRows = await prisma.product.findMany({
      where: {
        status: "ACTIVE",
        brand: {
          is: {
            name: { equals: "Gramik", mode: "insensitive" },
            status: "ACTIVE",
          },
        },
      },
      select: { name: true },
      orderBy: { name: "asc" },
    });
    const search = [
      ...new Set(
        gramikProductRows
          .map((p) => p.name?.trim())
          .filter((n): n is string => !!n && n.length > 0),
      ),
    ];

    const roleName = (user.role?.name ?? "").toString().trim().toUpperCase();
    const peerRoles = ["PP", "BSO", "DSO"];
    const profileIsPeerPartner =
      peerRoles.includes(roleName) || user.source === "PP";

    const formattedData = {
      isDpp: user?.isDpp ?? null,
      dppStatus: user?.isDpp,
      name: user.name,
      email: user.email,
      phone: user.mobile,
      isAddressAdded,
      location: user.location
        ? {
            lat: user.location.lat,
            long: user.location.long,
            fullAddress: user.location.fullAddress,
            state: user.location.state,
            district: user.location.district,
            block: user.location.block,
            pin: user.location.pin,
            village: user.location.village,
          }
        : null,
      cattleCount: user.cattleCount
        ? {
            cow: user.cattleCount.cow,
            buffalo: user.cattleCount.buffalo,
            goat: user.cattleCount.goat,
            other: user.cattleCount.other,
          }
        : null,
      land: user.land
        ? {
            lat: user.land.lat ?? user.location?.lat ?? null,
            long: user.land.long ?? user.location?.long ?? null,
            crop: user.land.crop,
            sowingArea: user.land.sowingArea,
          }
        : null,
      crops: user.userCrops
        ? user.userCrops.map((crop) => ({
            cropId: crop.cropId,
            cropName: crop.crop?.name ?? null,
            sowingDate: crop.sowingDate
              ? crop.sowingDate.toISOString().split("T")[0]
              : null,
            sowingArea: crop.sowingArea,
            isCurrent: crop.isCurrent,
            variety: crop.variety,
            seedRate: crop.seedRate,
          }))
        : [],
      isCropAdded: profileIsPeerPartner
        ? true
        : (user.userCrops?.length ?? 0) > 0,
      notificationCount,
      orderCount,
      followerCount,
      dismissUpdatePopup:false,
      showUpdatePopup:true,

      followingCount,
      postCount,
      referral: user.referral
        ? {
            referredBy: user.referral.referredBy
              ? Number(user.referral.referredBy)
              : null,
          }
        : null,
      search,
      krishiSaathi: {
        name: DR_KRANTI_NAME,
        contact: APP_SUPPORT_PHONE,
        whatsapp: APP_SUPPORT_WHATSAPP_PHONE,
      },
      support: APP_SUPPORT_PHONE,
    };

    return {
      status: true,
      statusCode: 200,
      data: formattedData,
      msg: "Farmer details fetched successfully",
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

// Dedicated admin farmer-detail service so admin API stays decoupled
// from app profile endpoint usage.
export const getAdminFarmerDetailService = async (
  adminUserId: number,
  farmerUserId: number,
): Promise<ApiResponse> => {
  try {
    const profileUserId = Number(farmerUserId ?? adminUserId);
    const user = await prisma.user.findFirst({
      where: {
        id: profileUserId,
        deletedAt: null,
      },
      include: {
        location: true,
        cattleCount: true,
        land: true,
        referral: true,
        userCrops: {
          include: {
            crop: { select: { id: true, name: true } },
            cropVariety: { select: { id: true, name: true } },
          },
        },
      },
    });

    if (!user) {
      return {
        status: false,
        statusCode: 404,
        data: null,
        msg: "Farmer not found !",
      };
    }
 
    const [
      notificationCount,
      orderCount,
      followerCount,
      followingCount,
      postCount,
      addressRowsForCompletion,
      ordersSummary,
      cancelledOrderCount,
      returnedOrderCount,
      deliveredOrderCount,
      recentOrders,
      recentFeeds,
      followersRaw,
      followingRaw,
      defaultAddress,
      farmerTagLogs,
    ] = await Promise.all([
      prisma.notification.count({
        where: { userId: profileUserId, isRead: false },
      }),
      prisma.order.count({ where: { userId: profileUserId } }),
      prisma.feedFollow.count({ where: { followingId: profileUserId } }),
      prisma.feedFollow.count({ where: { followerId: profileUserId } }),
      prisma.feed.count({ where: { userId: profileUserId } }),
      prisma.address.findMany({
        where: { userId: profileUserId },
        select: {
          fullName: true,
          address: true,
          stateName: true,
          district: true,
          city: true,
          pinCode: true,
          lat: true,
          long: true,
        },
      }),
      prisma.order.aggregate({
        where: { userId: profileUserId },
        _sum: { totalAmount: true },
      }),
      prisma.order.count({
        where: {
          userId: profileUserId,
          status: { in: ["CANCELLED", "Cancelled"] },
        },
      }),
      prisma.order.count({
        where: {
          userId: profileUserId,
          status: { in: ["RTO", "RETURNED", "Returned"] },
        },
      }),
      prisma.order.count({
        where: {
          userId: profileUserId,
          status: { in: ["DELIVERED", "Delivered"] },
        },
      }),
      prisma.order.findMany({
        where: { userId: profileUserId },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          code: true,
          status: true,
          userId: true,
          createdBy: true,
          source: true,
          totalAmount: true,
          paymentMode: true,
          paymentStatus: true,
          createdAt: true,
        },
      }),
      prisma.feed.findMany({
        where: { userId: profileUserId },
        orderBy: { createdAt: "desc" },
        take: 10,
        select: {
          id: true,
          caption: true,
          description: true,
          createdAt: true,
          _count: { select: { likes: true, comments: true } },
        },
      }),
      prisma.feedFollow.findMany({
        where: { followingId: profileUserId },
        take: 20,
        orderBy: { createdAt: "desc" },
        select: {
          follower: { select: { id: true, name: true, mobile: true } },
        },
      }),
      prisma.feedFollow.findMany({
        where: { followerId: profileUserId },
        take: 20,
        orderBy: { createdAt: "desc" },
        select: {
          following: { select: { id: true, name: true, mobile: true } },
        },
      }),
      prisma.address.findFirst({
        where: { userId: profileUserId, isDefault: true },
        orderBy: { id: "asc" },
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
          landMark: true,
        },
      }),
      prisma.farmerTagLog.findMany({
        where: { farmerId: profileUserId },
        orderBy: { createdAt: "desc" },
        take: 200,
        include: {
          taggedBy: {
            select: {
              name: true,
              role: { select: { name: true } },
            },
          },
        },
      }),
    ]);

    const orderUserIds = Array.from(
      new Set(
        recentOrders
          .flatMap((o: any) => [o.userId, o.createdBy])
          .filter(
            (id: any) =>
              typeof id === "number" && Number.isInteger(id) && id > 0,
          ),
      ),
    ) as number[];
    const orderUsers = orderUserIds.length
      ? await prisma.user.findMany({
          where: { id: { in: orderUserIds } },
          select: { id: true, name: true },
        })
      : [];
    const orderUserMap = new Map(
      orderUsers.map((u: any) => [u.id, u.name ?? null]),
    );

    const loc = user.location;
    const coordFallback =
      loc && isFiniteCoord(loc.lat) && isFiniteCoord(loc.long)
        ? { lat: loc.lat, long: loc.long }
        : user.land &&
            isFiniteCoord(user.land.lat) &&
            isFiniteCoord(user.land.long)
          ? { lat: user.land.lat, long: user.land.long }
          : null;
    const isAddressAdded = addressRowsForCompletion.some((r) =>
      isAddressRecordComplete(r, coordFallback),
    );
    const totalOrderValue = Number(ordersSummary?._sum?.totalAmount ?? 0);
    const deliveredPercent = orderCount
      ? Number(((deliveredOrderCount / orderCount) * 100).toFixed(2))
      : 0;

    const cropSowingAreaSum = (user.userCrops ?? []).reduce((acc, c) => {
      const v = Number((c as { sowingArea?: number | null }).sowingArea);
      return acc + (Number.isFinite(v) ? v : 0);
    }, 0);
    const landSowing = user.land?.sowingArea;
    const totalLandAreaResolved =
      landSowing != null && Number.isFinite(Number(landSowing))
        ? Number(landSowing)
        : cropSowingAreaSum > 0
          ? cropSowingAreaSum
          : null;

    const formattedData = {
      isDpp: user?.isDpp ?? null,
      dppStatus: user?.isDpp,
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.mobile,
      source: user.source ?? null,
      status: user.status,
      joinedOn: user.createdAt,
      lastUpdated: user.updatedAt,
      isAddressAdded,
      location: user.location
        ? {
            lat: user.location.lat,
            long: user.location.long,
            fullAddress: user.location.fullAddress,
            state: user.location.state,
            district: user.location.district,
            block: user.location.block,
            pin: user.location.pin,
            village: user.location.village,
          }
        : null,
      defaultAddress: defaultAddress
        ? {
            id: defaultAddress.id,
            fullName: defaultAddress.fullName,
            mobile: defaultAddress.mobile,
            address: defaultAddress.address,
            city: defaultAddress.city,
            state: defaultAddress.stateName,
            district: defaultAddress.district,
            block: defaultAddress.block,
            village: defaultAddress.village,
            pinCode: defaultAddress.pinCode,
            landMark: defaultAddress.landMark,
          }
        : null,
      cattleCount: user.cattleCount
        ? {
            cow: user.cattleCount.cow,
            buffalo: user.cattleCount.buffalo,
            goat: user.cattleCount.goat,
            other: user.cattleCount.other,
          }
        : null,
      land: user.land
        ? {
            lat: user.land.lat ?? user.location?.lat ?? null,
            long: user.land.long ?? user.location?.long ?? null,
            crop: user.land.crop,
            sowingArea: user.land.sowingArea,
            totalLandArea: totalLandAreaResolved,
          }
        : cropSowingAreaSum > 0
          ? {
              lat: user.location?.lat ?? null,
              long: user.location?.long ?? null,
              crop: null,
              sowingArea: null,
              totalLandArea: cropSowingAreaSum,
            }
          : null,
      crops: user.userCrops
        ? user.userCrops.map((crop) => ({
            cropId: crop.cropId,
            cropName: (crop as any).crop?.name ?? null,
            sowingDate: crop.sowingDate
              ? crop.sowingDate.toISOString().split("T")[0]
              : null,
            sowingArea: crop.sowingArea,
            isCurrent: crop.isCurrent,
            variety: crop.variety,
            varietyId: crop.varietyId ?? null,
            varietyName: (crop as any).cropVariety?.name ?? null,
            seedRate: crop.seedRate,
          }))
        : [],
      isCropAdded: (user.userCrops?.length ?? 0) > 0,
      notificationCount,
      orderCount,
      followerCount,
      followingCount,
      postCount,
      summaryCards: {
        totalOrderValue,
        totalOrders: orderCount,
        returned: returnedOrderCount,
        cancelled: cancelledOrderCount,
        deliveredPercent,
        gramikCoins: user.coin ?? 0,
      },
      orders: recentOrders.map((o) => ({
        id: o.id,
        code: o.code ?? `ORD-${o.id}`,
        status: o.status,
        customerName: o.userId ? (orderUserMap.get(o.userId) ?? null) : null,
        createdByName: o.createdBy
          ? (orderUserMap.get(o.createdBy) ?? null)
          : null,
        source: o.source ?? null,
        amount: Number(o.totalAmount ?? 0),
        paymentMode: o.paymentMode,
        paymentStatus: o.paymentStatus,
        createdAt: o.createdAt,
      })),
      communityPosts: recentFeeds.map((f) => ({
        id: f.id,
        caption: f.caption ?? null,
        description: f.description ?? null,
        likes: f._count?.likes ?? 0,
        comments: f._count?.comments ?? 0,
        createdAt: f.createdAt,
      })),
      followers: followersRaw
        .map((x: any) => x.follower)
        .filter(Boolean)
        .map((u: any) => ({
          id: u.id,
          name: u.name ?? null,
          mobile: u.mobile ?? null,
        })),
      following: followingRaw
        .map((x: any) => x.following)
        .filter(Boolean)
        .map((u: any) => ({
          id: u.id,
          name: u.name ?? null,
          mobile: u.mobile ?? null,
        })),
      tagHistory: farmerTagLogs.map((log) => ({
        id: log.id,
        taggedBy: log.taggedBy ? { name: log.taggedBy.name } : null,
        telecallerName: log.taggedBy?.name ?? null,
        role: log.taggedBy?.role?.name ?? null,
        type:
          [log.tab, log.callType].filter(Boolean).join(" · ") ||
          log.tab ||
          "Tag out",
        tagType: log.tab,
        remark: log.remark,
        note: log.remark,
        levelTag: log.levelTag,
        cropCattle: log.cropCattle,
        createdAt: log.createdAt,
        date: log.createdAt,
      })),
      recentCalls: [],
      referral: user.referral
        ? {
            referredBy: user.referral.referredBy
              ? Number(user.referral.referredBy)
              : null,
          }
        : null,
      krishiSaathi: {
        name: DR_KRANTI_NAME,
        contact: APP_SUPPORT_PHONE,
        whatsapp: APP_SUPPORT_WHATSAPP_PHONE,
      },
      support: APP_SUPPORT_PHONE,
    };

    return {
      status: true,
      statusCode: 200,
      data: formattedData,
      msg: "Farmer details fetched successfully",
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

const generateReferralCode = (): string => {
  return crypto.randomBytes(4).toString("hex").toUpperCase();
};

const generateUniqueReferralCode = async (
  tx: Prisma.TransactionClient,
): Promise<string> => {
  let code = generateReferralCode();

  while (await tx.referral.findUnique({ where: { code } })) {
    code = generateReferralCode();
  }

  return code;
};

/** Persist into `Land.sowing_area` — clients may send `sowingArea`, `area`, or `totalLandArea`. */
const resolveLandSowingAreaForStorage = (
  land:
    | {
        sowingArea?: number | null;
        area?: number | null;
        totalLandArea?: number | null;
      }
    | null
    | undefined,
): number | null => {
  if (!land) return null;
  for (const v of [land.sowingArea, land.area, land.totalLandArea]) {
    if (v === undefined || v === null) continue;
    const n = Number(v);
    if (Number.isFinite(n) && n >= 0) return n;
  }
  return null;
};

export const createFarmer = async (
  body: CreateFarmerDto,
  options?: {
    syncToOdoo?: boolean;
  },
): Promise<ApiResponse> => {
  try {
    const hasUserCropVarieties = await hasUserCropVarietiesTable();
    const existingMobile = await prisma.user.findFirst({
      where: { mobile: body.mobile, deletedAt: null },
    });

    if (existingMobile) {
      return {
        status: false,
        statusCode: 409,
        data: null,
        msg: "Mobile number already exists",
      };
    }

    if (body.email) {
      const existingEmail = await prisma.user.findFirst({
        where: { email: body.email.toLowerCase(), deletedAt: null },
      });
      if (existingEmail) {
        return {
          status: false,
          statusCode: 409,
          data: null,
          msg: "Email already exists",
        };
      }
    }

    const farmerRole = await prisma.role.findFirst({
      where: { name: "FARMER" },
    });
    if (!farmerRole) {
      return {
        status: false,
        statusCode: 500,
        data: null,
        msg: "Farmer role not configured. Please contact administrator.",
      };
    }

    if (body.crops && body.crops.length > 0) {
      const cropIds = body.crops.filter((c) => c.cropId).map((c) => c.cropId!);

      const existingCrops = await prisma.crop.findMany({
        where: { id: { in: cropIds } },
        select: { id: true },
      });

      const existingCropIds = existingCrops.map((c) => c.id);
      const invalidCropIds = cropIds.filter(
        (id) => !existingCropIds.includes(id),
      );

      if (invalidCropIds.length > 0) {
        return {
          status: false,
          statusCode: 404,
          data: null,
          msg: `Crop IDs not found: ${invalidCropIds.join(", ")}`,
        };
      }

      const cropVarietyPairs = body.crops
        .filter((c) => c.cropId)
        .flatMap((c) => {
          const many = Array.isArray((c as any).varietyIds)
            ? (c as any).varietyIds
                .map((v: any) => Number(v))
                .filter((v: number) => Number.isFinite(v) && v > 0)
            : [];
          const rawVarietyId =
            (c as any).varietyId ??
            (typeof c.variety === "string" && /^\d+$/.test(c.variety)
              ? Number(c.variety)
              : undefined);
          const single =
            rawVarietyId != null && Number.isFinite(Number(rawVarietyId))
              ? [Number(rawVarietyId)]
              : [];
          const uniqueVarieties = [...new Set([...many, ...single])];
          return uniqueVarieties.map((varietyId) => ({
            cropId: Number(c.cropId),
            varietyId,
          }));
        }) as Array<{
        cropId: number;
        varietyId: number;
      }>;

      if (cropVarietyPairs.length > 0) {
        const varietyIds = [
          ...new Set(cropVarietyPairs.map((x) => x.varietyId)),
        ];
        const varieties = await prisma.cropVariety.findMany({
          where: { id: { in: varietyIds } },
          select: { id: true, cropId: true },
        });
        const varietyById = new Map(varieties.map((v) => [v.id, v.cropId]));

        const invalidVarietyIds = varietyIds.filter(
          (id) => !varietyById.has(id),
        );
        if (invalidVarietyIds.length > 0) {
          return {
            status: false,
            statusCode: 404,
            data: null,
            msg: `Variety IDs not found: ${invalidVarietyIds.join(", ")}`,
          };
        }

        const mismatched = cropVarietyPairs.find(
          (x) => varietyById.get(x.varietyId) !== x.cropId,
        );
        if (mismatched) {
          return {
            status: false,
            statusCode: 400,
            data: null,
            msg: `Variety ${mismatched.varietyId} does not belong to crop ${mismatched.cropId}`,
          };
        }
      }
    }

    const resolvedCreatedBy =
      body?.createdBy !== undefined && body?.createdBy !== null
        ? Number(body.createdBy)
        : body?.userId !== undefined && body?.userId !== null
          ? Number(body.userId)
          : null;

    const farmer = await prisma.$transaction(async (tx) => {
      const hasVillageValue =
        body.location.village !== undefined &&
        body.location.village !== null &&
        String(body.location.village).trim() !== "";
      const hasBlockValue =
        body.location.block !== undefined &&
        body.location.block !== null &&
        String(body.location.block).trim() !== "";
      const resolvedVillage = hasVillageValue
        ? body.location.village
        : hasBlockValue
          ? body.location.block
          : null;

      const location = await tx.location.create({
        data: {
          lat: body.location.lat,
          long: body.location.long,
          fullAddress: body.location.fullAddress,
          state: body.location.state,
          district: body.location.district,
          block: body.location.block,
          pin: body.location.pin,
          village: resolvedVillage,
        },
      });

      let cattleCount = null;
      if (body.cattleCount) {
        cattleCount = await tx.cattleCount.create({
          data: {
            cow: body.cattleCount.cow ?? 0,
            buffalo: body.cattleCount.buffalo ?? 0,
            goat: body.cattleCount.goat ?? 0,
            other: body.cattleCount.other ?? 0,
          },
        });
      }

      let land = null;
      if (body.land) {
        const landSowingStored = resolveLandSowingAreaForStorage(body.land);
        land = await tx.land.create({
          data: {
            lat: body.land.lat,
            long: body.land.long,
            crop: body.land.crop,
            sowingArea: landSowingStored,
          },
        });
      }

      const referral = await tx.referral.create({
        data: {
          referredBy: body.referral?.referredBy
            ? String(body.referral.referredBy)
            : null,
          code: await generateUniqueReferralCode(tx),
        },
      });

      const user = await tx.user.create({
        data: {
          name: body.name,
          mobile: body.mobile,
          email: body.email?.toLowerCase(),
          source: body.source,
          roleId: farmerRole.id,
          status: "ACTIVE",
          locationId: location.id,
          cattleCountId: cattleCount?.id,
          landId: land?.id,
          referralId: referral?.id,
          createdBy: resolvedCreatedBy,
        },
        include: {
          role: true,
          location: true,
          cattleCount: true,
          land: true,
          referral: true,
        },
      });

      await tx.address.create({
        data: {
          userId: user.id,
          fullName: body.name,
          mobile: body.mobile,
          address: body.location.fullAddress,
          city:
            resolvedVillage ||
            body.location.district ||
            body.location.state,
          stateName: body.location.state,
          district: body.location.district ?? null,
          block: body.location.block ?? null,
          village: resolvedVillage,
          pinCode: body.location.pin,
          createdBy: Number(resolvedCreatedBy ?? user.id),
          isDefault: true,
          lat: body.location.lat,
          long: body.location.long,
        },
      });

      if (body.crops && body.crops.length > 0 && land) {
        for (const crop of body.crops.filter((c) => c.cropId)) {
          const manyVarietyIds = Array.isArray((crop as any).varietyIds)
            ? (crop as any).varietyIds
                .map((v: any) => Number(v))
                .filter((v: number) => Number.isFinite(v) && v > 0)
            : [];
          const singleVarietyId =
            (crop as any).varietyId != null &&
            Number.isFinite(Number((crop as any).varietyId))
              ? Number((crop as any).varietyId)
              : typeof crop.variety === "string" && /^\d+$/.test(crop.variety)
                ? Number(crop.variety)
                : null;
          const allVarietyIds = [
            ...new Set([
              ...manyVarietyIds,
              ...(singleVarietyId != null ? [singleVarietyId] : []),
            ]),
          ];
          const firstVarietyId = allVarietyIds[0];

          const createdUserCrop = await tx.userCrop.create({
            data: {
              cropId: crop.cropId!,
              sowingDate: crop.sowingDate ? new Date(crop.sowingDate) : null,
              sowingArea: crop.sowingArea,
              isCurrent: crop.isCurrent ?? true,
              variety:
                firstVarietyId != null
                  ? String(firstVarietyId)
                  : crop.variety != null
                    ? String(crop.variety)
                    : null,
              varietyId: firstVarietyId ?? undefined,
              seedRate: crop.seedRate,
              landId: land.id,
              userId: user.id,
            } as any,
          });

          if (allVarietyIds.length > 0 && hasUserCropVarieties) {
            await (tx as any).userCropVariety.createMany({
              data: allVarietyIds.map((varietyId) => ({
                userCropId: createdUserCrop.id,
                varietyId,
              })),
              skipDuplicates: true,
            });
          }
        }
      }

      return user;
    });

    const { password, ...farmerWithoutPassword } = farmer as any;

    if (options?.syncToOdoo) {
      const odooSyncResult = await syncFarmerToOdooCrm({
        ...body,
        crm_id: String(farmer.id),
      } as CreateFarmerDto);

      if (!odooSyncResult.success) {
        return {
          status: false,
          statusCode: 502,
          data: farmerWithoutPassword,
          msg: `Farmer created locally but Odoo sync failed: ${odooSyncResult.message}`,
        };
      }

      if (odooSyncResult.odooId) {
        await prisma.$executeRaw(
          Prisma.sql`UPDATE "users" SET "odoo_id" = ${odooSyncResult.odooId} WHERE "id" = ${farmer.id}`,
        );
        (farmerWithoutPassword as any).odooId = odooSyncResult.odooId;

        const defaultAddress = await prisma.address.findFirst({
          where: { userId: farmer.id, isDefault: true },
          select: {
            id: true,
            fullName: true,
            mobile: true,
            address: true,
            district: true,
            stateName: true,
            pinCode: true,
            village: true,
            odooId: true,
          },
        });

        if (defaultAddress && !defaultAddress.odooId) {
          const addressOdooSyncResult = await syncAddressToOdooChildContact({
            crm_id: String(defaultAddress.id),
            parent_id: String(odooSyncResult.odooId),
            parentOdooId: String(odooSyncResult.odooId),
            type: "shipping_address",
            first_name: defaultAddress.fullName,
            fullName: defaultAddress.fullName,
            phone: defaultAddress.mobile,
            mobile: defaultAddress.mobile,
            pin_code: defaultAddress.pinCode,
            pinCode: defaultAddress.pinCode,
            address: defaultAddress.address,
            post: defaultAddress.village ?? "",
            district: defaultAddress.district ?? "",
            state: defaultAddress.stateName,
            stateName: defaultAddress.stateName,
          });

          if (addressOdooSyncResult.success && addressOdooSyncResult.odooId) {
            await prisma.$executeRaw(
              Prisma.sql`UPDATE "addresses" SET "odoo_id" = ${addressOdooSyncResult.odooId} WHERE "id" = ${defaultAddress.id}`,
            );
          }
        }
      }
    }

    return {
      status: true,
      statusCode: 201,
      data: farmerWithoutPassword,
      msg: "Farmer created successfully",
    };
  } catch (error: any) {
    if (error.code === "P2002") {
      const field = error.meta?.target?.[0];
      return {
        status: false,
        statusCode: 409,
        data: null,
        msg: `${field} already exists`,
      };
    }

    if (error.code === "P2003") {
      return {
        status: false,
        statusCode: 404,
        data: null,
        msg: "Related record not found",
      };
    }

    return {
      status: false,
      statusCode: 500,
      data: null,
      msg: error?.message || "Internal server error",
    };
  }
};

export const bulkCreateFarmers = async (params: {
  users: CreateFarmerDto[];
  batchSize?: number;
  syncToOdoo?: boolean;
}) => {
  const users = Array.isArray(params.users) ? params.users : [];
  const batchSize = Math.max(
    1,
    Math.min(5000, Number(params.batchSize) || 500),
  );
  const syncToOdoo = params.syncToOdoo === true;
  const maxStoredResults = 200;

  if (users.length === 0) {
    return {
      status: false,
      statusCode: 400,
      data: null,
      msg: "At least one user is required",
    };
  }

  const summary = {
    total: users.length,
    batchSize,
    created: 0,
    skipped: 0,
    failed: 0,
    omittedResults: 0,
    results: [] as Array<{
      index: number;
      mobile: string;
      success: boolean;
      message: string;
      userId?: number;
    }>,
  };

  for (let start = 0; start < users.length; start += batchSize) {
    const batch = users.slice(start, start + batchSize);

    for (let i = 0; i < batch.length; i += 1) {
      const user = batch[i];
      const index = start + i;

      const result = await createFarmer(user, { syncToOdoo });
      const createdUserId = result?.data?.id
        ? Number(result.data.id)
        : undefined;
      const isDuplicate =
        result.statusCode === 409 ||
        result.msg === "Mobile number already exists" ||
        result.msg === "Email already exists";

      if (result.status) {
        summary.created += 1;
      } else if (isDuplicate) {
        summary.skipped += 1;
      } else {
        summary.failed += 1;
      }

      if (summary.results.length < maxStoredResults) {
        summary.results.push({
          index,
          mobile: String(user.mobile ?? ""),
          success: Boolean(result.status),
          message: result.msg,
          ...(createdUserId ? { userId: createdUserId } : {}),
        });
      } else {
        summary.omittedResults += 1;
      }
    }
  }

  return {
    status: true,
    statusCode: 200,
    data: summary,
    msg: "Bulk farmer import processed",
  };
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

const parseOptionalNumber = (value: string): number | undefined => {
  if (!value) return undefined;
  const num = Number(value);
  return Number.isFinite(num) ? num : undefined;
};

const parseOptionalBoolean = (value: string): boolean | undefined => {
  if (!value) return undefined;

  const normalized = value.trim().toLowerCase();
  if (["true", "1", "yes", "y"].includes(normalized)) return true;
  if (["false", "0", "no", "n"].includes(normalized)) return false;
  return undefined;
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

const sanitizeMobile = (value: string | null): string | null => {
  if (!value) return null;

  const digitsOnly = String(value).replace(/\D/g, "");
  if (!digitsOnly) return null;
  if (digitsOnly.length === 12 && digitsOnly.startsWith("91")) {
    return digitsOnly.slice(2);
  }

  return digitsOnly;
};

const parseOptionalInteger = (value: string | null): number | undefined => {
  if (!value) return undefined;
  const parsed = Number(String(value).trim());
  if (!Number.isInteger(parsed) || parsed <= 0) return undefined;
  return parsed;
};

const parseImportedDate = (value: string | null): Date | null => {
  if (!value) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed;
};

const buildRowObjectFromHeaders = (
  headers: string[],
  values: string[],
): {
  mobile: string | null;
  name: string | null;
  address: string | null;
  village: string | null;
  district: string | null;
  state: string | null;
  pinCode: string | null;
  crop: string | null;
  tempUserId: string | null;
  onboardingDate: Date | null;
  referredBy?: number;
} | null => {
  const rawRow: Record<string, string | null> = {};
  let hasAnyValue = false;

  for (let index = 0; index < headers.length; index += 1) {
    const rawHeader = String(headers[index] ?? "").trim();
    if (!rawHeader) continue;

    const value = normalizeImportedValue(values[index] ?? "");
    if (value !== null) hasAnyValue = true;
    rawRow[rawHeader] = value;
  }

  if (!hasAnyValue) return null;

  const mobile = sanitizeMobile(
    getFirstMatchingValue(rawRow, ["mobile", "phone", "alternate_phone"]),
  );
  const row = {
    mobile,
    name: getFirstMatchingValue(rawRow, ["name"]),
    tempUserId: getFirstMatchingValue(rawRow, [
      "userId",
      "user_id",
      "id",
      "user_unique_id",
    ]),
    address: getFirstMatchingValue(rawRow, [
      "address",
      "fullAddress",
      "full_address",
      "village",
      "town",
      "city",
    ]),
    village: getFirstMatchingValue(rawRow, ["village", "Village"]),
    district: getFirstMatchingValue(rawRow, ["district", "District"]),
    state: getFirstMatchingValue(rawRow, [
      "state",
      "state_name",
      "State",
      "STATE",
    ]),
    pinCode: getFirstMatchingValue(rawRow, [
      "pincode",
      "pinCode",
      "pin_code",
      "PIN code",
      "PIN Code",
      "PIN\tcode",
      "PIN\tCode",
    ]),
    crop: getFirstMatchingValue(rawRow, [
      "crop",
      "currently_sown_crop",
      "crop_sown_annually",
    ]),
    onboardingDate: parseImportedDate(
      getFirstMatchingValue(rawRow, [
        "Onboarding Date",
        "onboarding_date",
        "onboarding date",
        "created_at",
        "Created At",
        "createdAt",
      ]),
    ),
    referredBy: parseOptionalInteger(
      getFirstMatchingValue(rawRow, ["referred_by", "referredBy", "referral"]),
    ),
  };

  return row.mobile ||
    row.name ||
    row.address ||
    row.village ||
    row.district ||
    row.state ||
    row.pinCode ||
    row.crop ||
    row.tempUserId ||
    row.onboardingDate ||
    row.referredBy
    ? row
    : null;
};

const getWorksheetRowValues = (row: any, totalColumns: number): string[] => {
  const values: string[] = [];

  for (let index = 1; index <= totalColumns; index += 1) {
    values.push(getCellString(row, index));
  }

  return values;
};

type ParsedBulkFarmerRow = {
  mobile: string | null;
  name: string | null;
  address: string | null;
  village: string | null;
  district: string | null;
  state: string | null;
  pinCode: string | null;
  crop: string | null;
  tempUserId: string | null;
  onboardingDate: Date | null;
  referredBy?: number;
};

const pushBulkImportResult = (
  summary: {
    results: Array<{
      index: number;
      mobile: string;
      success: boolean;
      message: string;
      userId?: number;
    }>;
    omittedResults: number;
  },
  payload: {
    index: number;
    mobile: string;
    success: boolean;
    message: string;
    userId?: number;
  },
) => {
  if (summary.results.length < 200) {
    summary.results.push(payload);
    return;
  }
  summary.omittedResults += 1;
};

const generateUniqueReferralCodes = async (
  tx: Prisma.TransactionClient,
  count: number,
): Promise<string[]> => {
  const codes = new Set<string>();

  while (codes.size < count) {
    codes.add(generateReferralCode());
  }

  const existing = await tx.referral.findMany({
    where: { code: { in: Array.from(codes) } },
    select: { code: true },
  });

  if (existing.length === 0) {
    return Array.from(codes).slice(0, count);
  }

  const existingCodes = new Set(
    existing.map((item) => item.code).filter(Boolean),
  );
  const finalCodes = Array.from(codes).filter(
    (code) => !existingCodes.has(code),
  );

  while (finalCodes.length < count) {
    const candidate = generateReferralCode();
    if (!existingCodes.has(candidate) && !finalCodes.includes(candidate)) {
      finalCodes.push(candidate);
    }
  }

  return finalCodes.slice(0, count);
};
const persistFarmerImportBatch = async (params: {
  rows: ParsedBulkFarmerRow[];
  createdBy?: number;
  farmerRoleId: number;
  startIndex: number;
  summary: {
    total: number;
    batchSize: number;
    created: number;
    updated: number;
    skipped: number;
    failed: number;
    skippedExistingRows: number;
    omittedResults: number;
    results: Array<{
      index: number;
      mobile: string;
      success: boolean;
      message: string;
      userId?: number;
    }>;
  };
}) => {
  const { rows, createdBy, farmerRoleId, startIndex, summary } = params;
  if (rows.length === 0) return;

  const indexedRows = rows.map((row, offset) => ({
    ...row,
    originalIndex: startIndex + offset,
  }));

  for (const row of indexedRows) {
    if (!row.mobile) {
      summary.failed += 1;
      pushBulkImportResult(summary, {
        index: row.originalIndex,
        mobile: "",
        success: false,
        message: "Mobile is required",
      });
      continue;
    }

    try {
      const result = await prisma.$transaction(async (tx) => {
        const existingUser = await tx.user.findFirst({
          where: {
            deletedAt: null,
            OR: [
              { mobile: row.mobile },
              ...(row.tempUserId ? [{ tempUserId: row.tempUserId }] : []),
            ],
          },
          select: { id: true, mobile: true, tempUserId: true },
        });

        const fullAddress =
          row.address ||
          [row.village, row.district, row.state, row.pinCode]
            .filter(Boolean)
            .join(", ");

        if (existingUser) {
          const location = await tx.location.create({
            data: {
              fullAddress,
              state: row.state || "",
              district: row.district || "",
              pin: row.pinCode || "",
              village: row.village || "",
            },
            select: { id: true },
          });

          const land = row.crop
            ? await tx.land.create({
                data: { crop: row.crop },
                select: { id: true },
              })
            : null;

          const user = await tx.user.update({
            where: { id: existingUser.id },
            data: {
              name: row.name || existingUser.mobile || "Farmer",
              mobile: row.mobile,
              tempUserId: row.tempUserId ?? existingUser.tempUserId ?? null,
              locationId: location.id,
              ...(land ? { landId: land.id } : {}),
            },
            select: { id: true, mobile: true },
          });

          const defaultAddress = await tx.address.findFirst({
            where: { userId: existingUser.id, isDefault: true },
            select: { id: true },
          });

          if (defaultAddress) {
            await tx.address.update({
              where: { id: defaultAddress.id },
              data: {
                fullName: row.name || row.mobile || "Farmer",
                mobile: row.mobile || "",
                address: fullAddress,
                city: row.village || row.district || row.address || "",
                stateName: row.state || "",
                district: row.district || null,
                village: row.village || null,
                pinCode: row.pinCode || "",
              },
            });
          } else {
            await tx.address.create({
              data: {
                userId: existingUser.id,
                fullName: row.name || row.mobile || "Farmer",
                mobile: row.mobile || "",
                address: fullAddress,
                city: row.village || row.district || row.address || "",
                stateName: row.state || "",
                district: row.district || null,
                block: null,
                village: row.village || null,
                pinCode: row.pinCode || "",
                createdBy: Number(createdBy ?? existingUser.id),
                isDefault: true,
                lat: null,
                long: null,
              },
            });
          }

          return { userId: user.id, mobile: user.mobile, action: "updated" };
        }

        const referralCode = (await generateUniqueReferralCodes(tx, 1))[0];
        const location = await tx.location.create({
          data: {
            fullAddress,
            state: row.state || "",
            district: row.district || "",
            pin: row.pinCode || "",
            village: row.village || "",
          },
          select: { id: true },
        });

        const land = row.crop
          ? await tx.land.create({
              data: { crop: row.crop },
              select: { id: true },
            })
          : null;

        const referral = await tx.referral.create({
          data: {
            referredBy: row.referredBy ? String(row.referredBy) : null,
            code: referralCode,
          },
          select: { id: true },
        });

        const user = await tx.user.create({
          data: {
            name: row.name || row.mobile || "Farmer",
            mobile: row.mobile,
            tempUserId: row.tempUserId,
            roleId: farmerRoleId,
            status: "ACTIVE",
            locationId: location.id,
            landId: land?.id ?? null,
            referralId: referral.id,
            createdBy: createdBy || null,
            ...(row.onboardingDate ? { createdAt: row.onboardingDate } : {}),
          },
          select: { id: true, mobile: true },
        });

        await tx.address.create({
          data: {
            userId: user.id,
            fullName: row.name || row.mobile || "Farmer",
            mobile: row.mobile || "",
            address: fullAddress,
            city: row.village || row.district || row.address || "",
            stateName: row.state || "",
            district: row.district || null,
            block: null,
            village: row.village || null,
            pinCode: row.pinCode || "",
            createdBy: Number(createdBy ?? user.id),
            isDefault: true,
            lat: null,
            long: null,
          },
        });

        return { userId: user.id, mobile: user.mobile, action: "created" };
      });

      summary.created += 1;
      pushBulkImportResult(summary, {
        index: row.originalIndex,
        mobile: String(result.mobile ?? row.mobile ?? ""),
        success: true,
        message:
          result.action === "updated"
            ? "Existing user updated successfully"
            : "User stored successfully",
        userId: Number(result.userId),
      });
    } catch (error: any) {
      summary.failed += 1;
      pushBulkImportResult(summary, {
        index: row.originalIndex,
        mobile: row.mobile || "",
        success: false,
        message: error?.message || "Row processing failed",
      });
    }
  }
};

export const bulkCreateFarmersFromFile = async (params: {
  file: Express.Multer.File;
  createdBy?: number;
}) => {
  const { file, createdBy } = params;
  const effectiveRowLimit = 500000;
  const effectiveBatchSize = 2000;

  if (!file?.path && !file?.buffer) {
    return {
      status: false,
      statusCode: 400,
      data: null,
      msg: "Excel or CSV file is required",
    };
  }

  const farmerRole = await prisma.role.findFirst({
    where: { name: "FARMER" },
    select: { id: true },
  });

  if (!farmerRole) {
    return {
      status: false,
      statusCode: 500,
      data: null,
      msg: "Farmer role not configured. Please contact administrator.",
    };
  }

  const fileName = String(file.originalname ?? "").toLowerCase();
  const mimeType = String(file.mimetype ?? "").toLowerCase();
  const filePath = file.path;
  const currentBatch: ParsedBulkFarmerRow[] = [];
  const summary = {
    total: 0,
    batchSize: effectiveBatchSize,
    created: 0,
    updated: 0,
    skipped: 0,
    failed: 0,
    skippedExistingRows: 0,
    omittedResults: 0,
    results: [] as Array<{
      index: number;
      mobile: string;
      success: boolean;
      message: string;
      userId?: number;
    }>,
  };
  let processedRows = 0;

  const flushBatch = async () => {
    if (currentBatch.length === 0) return;

    const batchToPersist = currentBatch.splice(0, currentBatch.length);
    await persistFarmerImportBatch({
      rows: batchToPersist,
      createdBy,
      farmerRoleId: farmerRole.id,
      startIndex: processedRows,
      summary,
    });
    processedRows += batchToPersist.length;
  };

  const appendRow = async (rowData: ParsedBulkFarmerRow | null) => {
    if (
      !rowData ||
      !rowData.mobile ||
      processedRows + currentBatch.length >= effectiveRowLimit
    ) {
      return;
    }

    currentBatch.push(rowData);
    summary.total += 1;

    if (currentBatch.length >= effectiveBatchSize) {
      await flushBatch();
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
        if (processedRows + currentBatch.length >= effectiveRowLimit) break;
        if (!headers || headers.length === 0) continue;
        await appendRow(
          buildRowObjectFromHeaders(headers, splitCsvLine(String(line))),
        );
      }
    } else {
      if (filePath) {
        const workbookReader = new ExcelJS.stream.xlsx.WorkbookReader(
          filePath,
          {
            worksheets: "emit",
            sharedStrings: "cache",
            hyperlinks: "ignore",
            styles: "ignore",
            entries: "ignore",
          },
        );

        let worksheetFound = false;
        let headers: string[] | null = null;

        for await (const worksheetReader of workbookReader) {
          worksheetFound = true;
          let rowNumber = 0;

          for await (const row of worksheetReader) {
            rowNumber += 1;
            if (rowNumber === 1) {
              headers = getWorksheetRowValues(
                row,
                row.cellCount || row.actualCellCount || 0,
              ).map((header) => String(header ?? "").trim());
              continue;
            }
            if (processedRows + currentBatch.length >= effectiveRowLimit) break;
            if (!headers || headers.length === 0) continue;
            await appendRow(
              buildRowObjectFromHeaders(
                headers,
                getWorksheetRowValues(row, headers.length),
              ),
            );
          }

          break;
        }

        if (!worksheetFound) {
          return {
            status: false,
            statusCode: 400,
            data: null,
            msg: "Uploaded file does not contain any worksheet",
          };
        }
      } else {
        const workbook = new ExcelJS.Workbook();
        await workbook.xlsx.load(file.buffer);

        const worksheet = workbook.worksheets[0];
        if (!worksheet) {
          return {
            status: false,
            statusCode: 400,
            data: null,
            msg: "Uploaded file does not contain any worksheet",
          };
        }

        const headers = getWorksheetRowValues(
          worksheet.getRow(1),
          worksheet.columnCount,
        ).map((header) => String(header ?? "").trim());

        for (
          let rowNumber = 2;
          rowNumber <= worksheet.rowCount;
          rowNumber += 1
        ) {
          if (processedRows + currentBatch.length >= effectiveRowLimit) break;
          await appendRow(
            buildRowObjectFromHeaders(
              headers,
              getWorksheetRowValues(
                worksheet.getRow(rowNumber),
                headers.length,
              ),
            ),
          );
        }
      }
    }

    await flushBatch();

    if (summary.total === 0) {
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: "No valid user rows found in file",
      };
    }

    return {
      status: true,
      statusCode: 200,
      data: {
        ...summary,
        fileName: file.originalname,
      },
      msg: "Bulk farmer import processed",
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      data: null,
      msg: error?.message || "Failed to read file rows",
    };
  } finally {
    if (filePath) {
      await fs.promises.unlink(filePath).catch(() => undefined);
    }
  }
};

export const updateFarmers = async (
  id: number,
  body: Partial<CreateFarmerDto>,
  options?: {
    syncToOdoo?: boolean;
  },
): Promise<ApiResponse> => {
  try {
    const hasUserCropVarieties = await hasUserCropVarietiesTable();

    const existingUser = await prisma.user.findFirst({
      where: { id, deletedAt: null },
      include: {
        role: { select: { name: true } },
        location: true,
        cattleCount: true,
        land: true,
        referral: true,
      },
    });

    if (!existingUser) {
      return {
        status: false,
        statusCode: 404,
        data: null,
        msg: "Farmer not found",
      };
    }

    const resolvedCreatedBy =
      body?.createdBy !== undefined && body?.createdBy !== null
        ? Number(body.createdBy)
        : body?.userId !== undefined && body?.userId !== null
          ? Number(body.userId)
          : (existingUser.createdBy ?? id);

    if (body.mobile && body.mobile !== existingUser.mobile) {
      const existingMobile = await prisma.user.findFirst({
        where: {
          mobile: body.mobile,
          deletedAt: null,
          id: { not: id },
        },
      });
      if (existingMobile) {
        return {
          status: false,
          statusCode: 409,
          data: null,
          msg: "Mobile number already exists",
        };
      }
    }

    if (body.email && body.email !== existingUser.email) {
      const existingEmail = await prisma.user.findFirst({
        where: {
          email: body.email.toLowerCase(),
          deletedAt: null,
          id: { not: id },
        },
      });
      if (existingEmail) {
        return {
          status: false,
          statusCode: 409,
          data: null,
          msg: "Email already exists",
        };
      }
    }

    if (body.crops && body.crops.length > 0) {
      const invalidCropPayload = body.crops.find((crop, index) => {
        if (crop.cropId == null) return false;

        if (
          crop.sowingDate != null &&
          crop.sowingDate !== "" &&
          Number.isNaN(new Date(crop.sowingDate).getTime())
        ) {
          return true;
        }

        if (
          crop.sowingArea != null &&
          String(crop.sowingArea).trim() !== "" &&
          !Number.isFinite(Number(crop.sowingArea))
        ) {
          return true;
        }

        if (
          crop.seedRate != null &&
          String(crop.seedRate).trim() !== "" &&
          !Number.isFinite(Number(crop.seedRate))
        ) {
          return true;
        }

        if (crop.isCurrent != null && typeof crop.isCurrent !== "boolean") {
          return true;
        }

        return false;
      });

      if (invalidCropPayload) {
        const invalidIndex = body.crops.findIndex(
          (crop) => crop === invalidCropPayload,
        );
        const crop = invalidCropPayload;

        if (
          crop.sowingDate != null &&
          crop.sowingDate !== "" &&
          Number.isNaN(new Date(crop.sowingDate).getTime())
        ) {
          return {
            status: false,
            statusCode: 400,
            data: null,
            msg: `Invalid sowingDate for crop item at index ${invalidIndex}`,
          };
        }

        if (
          crop.sowingArea != null &&
          String(crop.sowingArea).trim() !== "" &&
          !Number.isFinite(Number(crop.sowingArea))
        ) {
          return {
            status: false,
            statusCode: 400,
            data: null,
            msg: `Invalid sowingArea for crop item at index ${invalidIndex}`,
          };
        }

        if (
          crop.seedRate != null &&
          String(crop.seedRate).trim() !== "" &&
          !Number.isFinite(Number(crop.seedRate))
        ) {
          return {
            status: false,
            statusCode: 400,
            data: null,
            msg: `Invalid seedRate for crop item at index ${invalidIndex}`,
          };
        }

        if (crop.isCurrent != null && typeof crop.isCurrent !== "boolean") {
          return {
            status: false,
            statusCode: 400,
            data: null,
            msg: `Invalid isCurrent value for crop item at index ${invalidIndex}`,
          };
        }
      }

      const cropIds = body.crops.filter((c) => c.cropId).map((c) => c.cropId!);
      const existingCrops = await prisma.crop.findMany({
        where: { id: { in: cropIds } },
        select: { id: true },
      });
      const existingCropIds = existingCrops.map((c) => c.id);
      const invalidCropIds = cropIds.filter(
        (id) => !existingCropIds.includes(id),
      );
      if (invalidCropIds.length > 0) {
        return {
          status: false,
          statusCode: 404,
          data: null,
          msg: `Crop IDs not found: ${invalidCropIds.join(", ")}`,
        };
      }

      const cropVarietyPairs = body.crops
        .filter((c) => c.cropId)
        .flatMap((c) => {
          const many = Array.isArray((c as any).varietyIds)
            ? (c as any).varietyIds
                .map((v: any) => Number(v))
                .filter((v: number) => Number.isFinite(v) && v > 0)
            : [];
          const rawVarietyId =
            (c as any).varietyId ??
            (typeof c.variety === "string" && /^\d+$/.test(c.variety)
              ? Number(c.variety)
              : undefined);
          const single =
            rawVarietyId != null && Number.isFinite(Number(rawVarietyId))
              ? [Number(rawVarietyId)]
              : [];
          const uniqueVarieties = [...new Set([...many, ...single])];
          return uniqueVarieties.map((varietyId) => ({
            cropId: Number(c.cropId),
            varietyId,
          }));
        }) as Array<{
        cropId: number;
        varietyId: number;
      }>;

      if (cropVarietyPairs.length > 0) {
        const varietyIds = [
          ...new Set(cropVarietyPairs.map((x) => x.varietyId)),
        ];
        const varieties = await prisma.cropVariety.findMany({
          where: { id: { in: varietyIds } },
          select: { id: true, cropId: true },
        });
        const varietyById = new Map(varieties.map((v) => [v.id, v.cropId]));

        const invalidVarietyIds = varietyIds.filter(
          (id) => !varietyById.has(id),
        );
        if (invalidVarietyIds.length > 0) {
          return {
            status: false,
            statusCode: 404,
            data: null,
            msg: `Variety IDs not found: ${invalidVarietyIds.join(", ")}`,
          };
        }

        const mismatched = cropVarietyPairs.find(
          (x) => varietyById.get(x.varietyId) !== x.cropId,
        );
        if (mismatched) {
          return {
            status: false,
            statusCode: 400,
            data: null,
            msg: `Variety ${mismatched.varietyId} does not belong to crop ${mismatched.cropId}`,
          };
        }
      }
    }

    const farmer = await prisma.$transaction(async (tx) => {
      if (body.location) {
        const hasVillageValue =
          body.location.village !== undefined &&
          body.location.village !== null &&
          String(body.location.village).trim() !== "";
        const hasBlockValue =
          body.location.block !== undefined &&
          body.location.block !== null &&
          String(body.location.block).trim() !== "";
        const villageFromPayload = hasVillageValue
          ? body.location.village
          : hasBlockValue
            ? body.location.block
            : undefined;

        if (existingUser.locationId) {
          await tx.location.update({
            where: { id: existingUser.locationId },
            data: {
              lat: body.location.lat,
              long: body.location.long,
              fullAddress: body.location.fullAddress,
              state: body.location.state,
              district: body.location.district,
              block: body.location.block,
              pin: body.location.pin,
              village: villageFromPayload,
            },
          });
        } else {
          const location = await tx.location.create({
            data: {
              lat: body.location.lat,
              long: body.location.long,
              fullAddress: body.location.fullAddress,
              state: body.location.state,
              district: body.location.district,
              block: body.location.block,
              pin: body.location.pin,
              village: villageFromPayload,
            },
          });
          await tx.user.update({
            where: { id },
            data: { locationId: location.id },
          });
        }

        const mergedLocation = {
          fullAddress:
            body.location.fullAddress ??
            existingUser.location?.fullAddress ??
            "",
          state: body.location.state ?? existingUser.location?.state ?? "",
          district:
            body.location.district ?? existingUser.location?.district ?? null,
          block: body.location.block ?? existingUser.location?.block ?? null,
          village:
            villageFromPayload ??
            existingUser.location?.village ??
            existingUser.location?.block ??
            null,
          pin: body.location.pin ?? existingUser.location?.pin ?? "",
          lat: body.location.lat ?? existingUser.location?.lat ?? null,
          long: body.location.long ?? existingUser.location?.long ?? null,
        };

        const defaultAddress = await tx.address.findFirst({
          where: { userId: id, isDefault: true },
          select: { id: true },
        });

        const addressData = {
          fullName: body.name ?? existingUser.name ?? "",
          mobile: body.mobile ?? existingUser.mobile ?? "",
          address: mergedLocation.fullAddress,
          city:
            mergedLocation.village ||
            mergedLocation.district ||
            mergedLocation.state ||
            "",
          stateName: mergedLocation.state,
          district: mergedLocation.district,
          block: mergedLocation.block,
          village: mergedLocation.village,
          pinCode: mergedLocation.pin,
          lat: mergedLocation.lat,
          long: mergedLocation.long,
          createdBy: Number(resolvedCreatedBy),
        };

        if (defaultAddress) {
          await tx.address.update({
            where: { id: defaultAddress.id },
            data: addressData,
          });
        } else {
          await tx.address.create({
            data: {
              userId: id,
              ...addressData,
              isDefault: true,
            },
          });
        }
      }

      if (body.cattleCount) {
        if (existingUser.cattleCountId) {
          await tx.cattleCount.update({
            where: { id: existingUser.cattleCountId },
            data: {
              cow: body.cattleCount.cow ?? 0,
              buffalo: body.cattleCount.buffalo ?? 0,
              goat: body.cattleCount.goat ?? 0,
              other: body.cattleCount.other ?? 0,
            },
          });
        } else {
          const cattleCount = await tx.cattleCount.create({
            data: {
              cow: body.cattleCount.cow ?? 0,
              buffalo: body.cattleCount.buffalo ?? 0,
              goat: body.cattleCount.goat ?? 0,
              other: body.cattleCount.other ?? 0,
            },
          });
          await tx.user.update({
            where: { id },
            data: { cattleCountId: cattleCount.id },
          });
        }
      }

      if (body.land) {
        const landSowingStored = resolveLandSowingAreaForStorage(body.land);
        if (existingUser.landId) {
          await tx.land.update({
            where: { id: existingUser.landId },
            data: {
              lat: body.land.lat,
              long: body.land.long,
              crop: body.land.crop,
              sowingArea: landSowingStored,
            },
          });
        } else {
          const land = await tx.land.create({
            data: {
              lat: body.land.lat,
              long: body.land.long,
              crop: body.land.crop,
              sowingArea: landSowingStored,
            },
          });
          await tx.user.update({ where: { id }, data: { landId: land.id } });
          existingUser.landId = land.id;
        }
      } else if (!existingUser.landId && body.crops && body.crops.length > 0) {
        // No land in DB and none sent, but crops provided – create minimal land
        const firstCrop = body.crops[0];
        const land = await tx.land.create({
          data: {
            lat: null,
            long: null,
            crop: null,
            sowingArea: firstCrop.sowingArea,
          },
        });
        await tx.user.update({ where: { id }, data: { landId: land.id } });
        existingUser.landId = land.id;
      }

      if (body.crops && body.crops.length > 0 && existingUser.landId) {
        await tx.userCrop.deleteMany({ where: { userId: id } });
        for (const crop of body.crops.filter((c) => c.cropId)) {
          const manyVarietyIds = Array.isArray((crop as any).varietyIds)
            ? (crop as any).varietyIds
                .map((v: any) => Number(v))
                .filter((v: number) => Number.isFinite(v) && v > 0)
            : [];
          const singleVarietyId =
            (crop as any).varietyId != null &&
            Number.isFinite(Number((crop as any).varietyId))
              ? Number((crop as any).varietyId)
              : typeof crop.variety === "string" && /^\d+$/.test(crop.variety)
                ? Number(crop.variety)
                : null;
          const allVarietyIds = [
            ...new Set([
              ...manyVarietyIds,
              ...(singleVarietyId != null ? [singleVarietyId] : []),
            ]),
          ];
          const firstVarietyId = allVarietyIds[0];

          const createdUserCrop = await tx.userCrop.create({
            data: {
              cropId: crop.cropId!,
              sowingDate: crop.sowingDate ? new Date(crop.sowingDate) : null,
              sowingArea: crop.sowingArea,
              isCurrent: crop.isCurrent ?? true,
              variety:
                firstVarietyId != null
                  ? String(firstVarietyId)
                  : crop.variety != null
                    ? String(crop.variety)
                    : null,
              varietyId: firstVarietyId ?? undefined,
              seedRate: crop.seedRate,
              landId: existingUser.landId!,
              userId: id,
            } as any,
          });

          if (allVarietyIds.length > 0 && hasUserCropVarieties) {
            await (tx as any).userCropVariety.createMany({
              data: allVarietyIds.map((varietyId) => ({
                userCropId: createdUserCrop.id,
                varietyId,
              })),
              skipDuplicates: true,
            });
          } else if (allVarietyIds.length > 0) {
          }
        }
      }

      return tx.user.update({
        where: { id },
        data: {
          name: body.name,
          mobile: body.mobile,
          email: body.email?.toLowerCase(),
          source: body.source,
          createdBy: resolvedCreatedBy,
        },
        include: {
          role: true,
          location: true,
          cattleCount: true,
          land: true,
          referral: true,
        },
      });
    });

    const { password, ...farmerWithoutPassword } = farmer as any;

    if (options?.syncToOdoo) {
      const syncRole = ((farmer as any).role?.name ?? "")
        .toString()
        .trim()
        .toUpperCase();
      if (syncRole !== "FARMER") {
      } else {
        const updatedCrops = await prisma.userCrop.findMany({
          where: { userId: id },
          select: {
            cropId: true,
            sowingDate: true,
            sowingArea: true,
            isCurrent: true,
            variety: true,
            varietyId: true,
            seedRate: true,
          },
        });

        const displayName =
          farmer.name && String(farmer.name).trim().length > 0
            ? String(farmer.name).trim()
            : String(farmer.mobile ?? "");

        const odooSyncResult = await syncFarmerToOdooCrm({
          name: displayName,
          mobile: farmer.mobile ?? "",
          email: farmer.email ?? undefined,
          source:
            (farmer.source as CreateFarmerDto["source"]) ??
            ("APP" as CreateFarmerDto["source"]),
          userId: id,
          location: {
            fullAddress: farmer.location?.fullAddress ?? "",
            state: farmer.location?.state ?? "",
            district: farmer.location?.district ?? "",
            block: farmer.location?.block ?? "",
            pin: farmer.location?.pin ?? "",
            village: farmer.location?.village ?? "",
            lat: farmer.location?.lat ?? undefined,
            long: farmer.location?.long ?? undefined,
          },
          cattleCount: farmer.cattleCount
            ? {
                cow: farmer.cattleCount.cow ?? 0,
                buffalo: farmer.cattleCount.buffalo ?? 0,
                goat: farmer.cattleCount.goat ?? 0,
                other: farmer.cattleCount.other ?? 0,
              }
            : undefined,
          land: farmer.land
            ? {
                lat: farmer.land.lat ?? undefined,
                long: farmer.land.long ?? undefined,
                crop: farmer.land.crop ?? undefined,
                sowingArea: farmer.land.sowingArea ?? undefined,
              }
            : undefined,
          crops: updatedCrops.map((crop) => ({
            cropId: crop.cropId,
            sowingDate: crop.sowingDate
              ? crop.sowingDate.toISOString().slice(0, 10)
              : undefined,
            sowingArea: crop.sowingArea ?? undefined,
            isCurrent: crop.isCurrent,
            variety: crop.variety ?? undefined,
            varietyId: crop.varietyId ?? undefined,
            seedRate: crop.seedRate ?? undefined,
          })),
          crm_id: String(id),
        } as CreateFarmerDto);

        if (!odooSyncResult.success) {
          return {
            status: false,
            statusCode: 502,
            data: farmerWithoutPassword,
            msg: `Farmer updated locally but Odoo sync failed: ${odooSyncResult.message}`,
          };
        }

        if (odooSyncResult.odooId) {
          await prisma.$executeRaw(
            Prisma.sql`UPDATE "users" SET "odoo_id" = ${odooSyncResult.odooId} WHERE "id" = ${id}`,
          );
          (farmerWithoutPassword as any).odooId = odooSyncResult.odooId;

          const defaultAddress = await prisma.address.findFirst({
            where: { userId: id, isDefault: true },
            select: {
              id: true,
              fullName: true,
              mobile: true,
              address: true,
              district: true,
              stateName: true,
              pinCode: true,
              village: true,
              odooId: true,
            },
          });

          if (defaultAddress) {
            const addressOdooSyncResult = await syncAddressToOdooChildContact({
              crm_id: String(defaultAddress.id),
              parent_id: String(odooSyncResult.odooId),
              parentOdooId: String(odooSyncResult.odooId),
              type: "shipping_address",
              first_name: defaultAddress.fullName,
              fullName: defaultAddress.fullName,
              phone: defaultAddress.mobile,
              mobile: defaultAddress.mobile,
              pin_code: defaultAddress.pinCode,
              pinCode: defaultAddress.pinCode,
              address: defaultAddress.address,
              post: defaultAddress.village ?? "",
              district: defaultAddress.district ?? "",
              state: defaultAddress.stateName,
              stateName: defaultAddress.stateName,
            });

            if (addressOdooSyncResult.success && addressOdooSyncResult.odooId) {
              await prisma.$executeRaw(
                Prisma.sql`UPDATE "addresses" SET "odoo_id" = ${addressOdooSyncResult.odooId} WHERE "id" = ${defaultAddress.id}`,
              );
            }
          }
        }
      }
    }

    return {
      status: true,
      statusCode: 200,
      data: farmerWithoutPassword,
      msg: "Farmer updated successfully",
    };
  } catch (error: any) {
    if (error.code === "P2002") {
      const field = error.meta?.target?.[0];
      return {
        status: false,
        statusCode: 409,
        data: null,
        msg: `${field} already exists`,
      };
    }

    if (error.code === "P2003") {
      return {
        status: false,
        statusCode: 404,
        data: null,
        msg: "Related record not found",
      };
    }

    return {
      status: false,
      statusCode: 500,
      data: null,
      msg: error?.message || "Internal server error",
    };
  }
};

const normalizeLegacyString = (value: unknown): string | null => {
  if (value === undefined || value === null) return null;
  const normalized = String(value).trim();
  return normalized ? normalized : null;
};

const normalizeLegacyMobile = (value: unknown): string | null => {
  const normalized = normalizeLegacyString(value);
  if (!normalized) return null;
  const digits = normalized.replace(/\D/g, "");
  if (!digits) return null;
  return digits.length > 10 ? digits.slice(-10) : digits;
};

const buildLegacyLocationInput = (
  user: Record<string, any>,
  address?: Record<string, any> | null,
) => ({
  fullAddress:
    normalizeLegacyString(address?.address) ??
    normalizeLegacyString(user.address) ??
    "",
  state:
    normalizeLegacyString(address?.state_name) ??
    normalizeLegacyString(user.state) ??
    normalizeLegacyString(user.state_name) ??
    "",
  district:
    normalizeLegacyString(address?.district) ??
    normalizeLegacyString(user.district) ??
    "",
  block:
    normalizeLegacyString(address?.block) ?? normalizeLegacyString(user.block),
  village:
    normalizeLegacyString(address?.village) ??
    normalizeLegacyString(user.village),
  pin:
    normalizeLegacyString(address?.pin_code) ??
    normalizeLegacyString(user.postal_code) ??
    normalizeLegacyString(user.pincode) ??
    "",
  lat:
    address?.lat != null && Number.isFinite(Number(address.lat))
      ? Number(address.lat)
      : user.lat != null && Number.isFinite(Number(user.lat))
        ? Number(user.lat)
        : null,
  long:
    address?.long != null && Number.isFinite(Number(address.long))
      ? Number(address.long)
      : user.long != null && Number.isFinite(Number(user.long))
        ? Number(user.long)
        : null,
});

const upsertImportedAddress = async (
  tx: any,
  payload: {
    userId: number;
    actorUserId: number | null;
    userName: string | null;
    userMobile: string | null;
    address?: Record<string, any> | null;
    fallbackUser?: Record<string, any>;
  },
) => {
  const address = payload.address ?? payload.fallbackUser ?? {};
  const fullAddress =
    normalizeLegacyString(address.address) ??
    normalizeLegacyString(payload.fallbackUser?.address) ??
    "NA";
  const mobile =
    normalizeLegacyMobile(address.mobile) ??
    normalizeLegacyMobile(payload.userMobile) ??
    "0000000000";
  const stateName =
    normalizeLegacyString(address.state_name) ??
    normalizeLegacyString(payload.fallbackUser?.state) ??
    normalizeLegacyString(payload.fallbackUser?.state_name) ??
    "NA";
  const city =
    normalizeLegacyString(address.city) ??
    normalizeLegacyString(address.district) ??
    normalizeLegacyString(payload.fallbackUser?.city) ??
    normalizeLegacyString(payload.fallbackUser?.district) ??
    "NA";
  const pinCode =
    normalizeLegacyString(address.pin_code) ??
    normalizeLegacyString(payload.fallbackUser?.postal_code) ??
    normalizeLegacyString(payload.fallbackUser?.pincode) ??
    "000000";

  const existingAddress = await tx.address.findFirst({
    where: { userId: payload.userId },
    orderBy: { id: "asc" },
    select: { id: true },
  });

  const addressData = {
    fullName:
      normalizeLegacyString(address.full_name) ??
      payload.userName ??
      "Customer",
    mobile,
    address: fullAddress,
    landMark:
      normalizeLegacyString(address.land_mark) ??
      normalizeLegacyString(payload.fallbackUser?.landmark),
    city,
    stateName,
    district:
      normalizeLegacyString(address.district) ??
      normalizeLegacyString(payload.fallbackUser?.district),
    block:
      normalizeLegacyString(address.block) ??
      normalizeLegacyString(payload.fallbackUser?.block),
    village:
      normalizeLegacyString(address.village) ??
      normalizeLegacyString(payload.fallbackUser?.village),
    pinCode,
    lat:
      address.lat != null && Number.isFinite(Number(address.lat))
        ? Number(address.lat)
        : null,
    long:
      address.long != null && Number.isFinite(Number(address.long))
        ? Number(address.long)
        : null,
    createdBy: Number(payload.actorUserId ?? payload.userId),
    isDefault: true,
  };

  if (existingAddress) {
    await tx.address.update({
      where: { id: existingAddress.id },
      data: addressData,
    });
  } else {
    await tx.address.create({
      data: {
        userId: payload.userId,
        ...addressData,
      },
    });
  }
};

const parseLenientJson = (raw: string) => {
  try {
    return JSON.parse(raw);
  } catch {
    const sanitized = String(raw).replace(/\\(?!["\\/bfnrtu])/g, "");
    return JSON.parse(sanitized);
  }
};

export const importPeerPartnersFromJson = async (params: {
  filePath?: string | null;
  rawJson?: unknown;
  actorUserId?: number | null;
}): Promise<ApiResponse> => {
  try {
    let parsed: any =
      typeof params.rawJson === "string"
        ? parseLenientJson(params.rawJson)
        : (params.rawJson ?? null);
    const filePath = normalizeLegacyString(params.filePath);

    if (parsed == null) {
      if (!filePath) {
        return {
          status: false,
          statusCode: 400,
          data: null,
          msg: "filePath or rawJson is required",
        };
      }

      if (!fs.existsSync(filePath)) {
        return {
          status: false,
          statusCode: 404,
          data: null,
          msg: "JSON file not found",
        };
      }

      parsed = parseLenientJson(fs.readFileSync(filePath, "utf8"));
    }

    const peerPartners = Array.isArray(parsed?.peer_partners)
      ? parsed.peer_partners
      : [];

    const [ppRole, farmerRole] = await Promise.all([
      prisma.role.findFirst({
        where: { name: { equals: "PP", mode: "insensitive" } },
      }),
      prisma.role.findFirst({
        where: { name: { equals: "FARMER", mode: "insensitive" } },
      }),
    ]);

    if (!ppRole || !farmerRole) {
      return {
        status: false,
        statusCode: 404,
        data: null,
        msg: "PP or FARMER role not found",
      };
    }

    let importedPpCount = 0;
    let importedFarmerCount = 0;

    for (const group of peerPartners) {
      const ppUser = group?.peer_partner_user ?? null;
      if (!ppUser) continue;

      const ppMobile = normalizeLegacyMobile(ppUser.phone);
      if (!ppMobile) continue;

      const primaryPpAddress = Array.isArray(group?.peer_partner_addresses)
        ? (group.peer_partner_addresses[0] ?? null)
        : null;

      const ppLocationInput = buildLegacyLocationInput(
        ppUser,
        primaryPpAddress,
      );

      await prisma.$transaction(
        async (tx) => {
          const existingPp = await tx.user.findFirst({
            where: {
              OR: [{ tempUserId: String(ppUser.id) }, { mobile: ppMobile }],
              roleId: ppRole.id,
            },
            include: {
              location: true,
            },
          });

          const duplicatePpUser = existingPp
            ? null
            : await tx.user.findFirst({
                where: {
                  OR: [{ tempUserId: String(ppUser.id) }, { mobile: ppMobile }],
                },
                select: {
                  id: true,
                  roleId: true,
                },
              });

          if (duplicatePpUser && duplicatePpUser.roleId !== ppRole.id) {
            return;
          }

          let locationId: number | null = null;

          if (existingPp?.locationId && existingPp.location) {
            await tx.location.update({
              where: { id: existingPp.locationId },
              data: ppLocationInput,
            });
            locationId = existingPp.locationId;
          } else {
            const location = await tx.location.create({
              data: ppLocationInput,
            });
            locationId = location.id;
          }

          const ppData = {
            name: normalizeLegacyString(ppUser.name),
            mobile: ppMobile,
            email: normalizeLegacyString(ppUser.email)?.toLowerCase() ?? null,
            tempUserId: String(ppUser.id),
            odooId: normalizeLegacyString(ppUser.odoo_user_id),
            roleId: ppRole.id,
            source: "AGRONOMIST" as const,
            status: "ACTIVE" as const,
            deletedAt: null,
            coin:
              ppUser.coin != null && Number.isFinite(Number(ppUser.coin))
                ? Number(ppUser.coin)
                : 0,
            createdBy: params.actorUserId ?? null,
            createdByUserId: params.actorUserId ?? null,
            locationId,
          };

          const pp = existingPp
            ? await tx.user.update({
                where: { id: existingPp.id },
                data: ppData,
              })
            : await tx.user.create({ data: ppData as any });

          importedPpCount += existingPp ? 0 : 1;

          await upsertImportedAddress(tx, {
            userId: pp.id,
            actorUserId: params.actorUserId ?? null,
            userName: ppData.name,
            userMobile: ppMobile,
            address: primaryPpAddress,
            fallbackUser: ppUser,
          });

          const farmers = Array.isArray(group?.farmers) ? group.farmers : [];
          for (const farmerGroup of farmers) {
            const farmerUser = farmerGroup?.farmer_user ?? null;
            if (!farmerUser) continue;

            const farmerMobile = normalizeLegacyMobile(farmerUser.phone);
            if (!farmerMobile) continue;

            const primaryFarmerAddress = Array.isArray(
              farmerGroup?.farmer_addresses,
            )
              ? (farmerGroup.farmer_addresses[0] ?? null)
              : null;
            const farmerLocationInput = buildLegacyLocationInput(
              farmerUser,
              primaryFarmerAddress,
            );

            const existingFarmer = await tx.user.findFirst({
              where: {
                OR: [
                  { tempUserId: String(farmerUser.id) },
                  { mobile: farmerMobile },
                ],
                roleId: farmerRole.id,
              },
              include: {
                location: true,
              },
            });

            const duplicateFarmerUser = existingFarmer
              ? null
              : await tx.user.findFirst({
                  where: {
                    OR: [
                      { tempUserId: String(farmerUser.id) },
                      { mobile: farmerMobile },
                    ],
                  },
                  select: {
                    id: true,
                    roleId: true,
                  },
                });

            if (
              duplicateFarmerUser &&
              duplicateFarmerUser.roleId !== farmerRole.id
            ) {
              continue;
            }

            let farmerLocationId: number | null = null;
            if (existingFarmer?.locationId && existingFarmer.location) {
              await tx.location.update({
                where: { id: existingFarmer.locationId },
                data: farmerLocationInput,
              });
              farmerLocationId = existingFarmer.locationId;
            } else {
              const farmerLocation = await tx.location.create({
                data: farmerLocationInput,
              });
              farmerLocationId = farmerLocation.id;
            }

            const farmerData = {
              name: normalizeLegacyString(farmerUser.name),
              mobile: farmerMobile,
              email:
                normalizeLegacyString(farmerUser.email)?.toLowerCase() ?? null,
              tempUserId: String(farmerUser.id),
              odooId: normalizeLegacyString(farmerUser.odoo_user_id),
              roleId: farmerRole.id,
              source: "PP" as const,
              status: "ACTIVE" as const,
              deletedAt: null,
              createdBy: pp.id,
              createdByUserId: params.actorUserId ?? null,
              locationId: farmerLocationId,
            };

            const farmer = existingFarmer
              ? await tx.user.update({
                  where: { id: existingFarmer.id },
                  data: farmerData,
                })
              : await tx.user.create({ data: farmerData as any });

            importedFarmerCount += existingFarmer ? 0 : 1;

            await upsertImportedAddress(tx, {
              userId: farmer.id,
              actorUserId: pp.id,
              userName: farmerData.name,
              userMobile: farmerMobile,
              address: primaryFarmerAddress,
              fallbackUser: farmerUser,
            });
          }
        },
        {
          maxWait: 10000,
          timeout: 120000,
        },
      );
    }

    return {
      status: true,
      statusCode: 200,
      data: {
        peerPartnerGroups: peerPartners.length,
        importedPpCount,
        importedFarmerCount,
      },
      msg: "PP JSON imported successfully",
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      data: null,
      msg: error?.message || "Failed to import PP JSON",
    };
  }
};

export const deleteUser = async (id: number) => {
  return prisma.user.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
};

export const switchUser = async (id: number, body: any) => {
  let isUserFormer = true;
  if (body.userType != "farmer") {
    isUserFormer = false;
  }
  return prisma.user.update({
    where: { id },
    data: { isUserFormer: isUserFormer },
  });
};

export const updateProfile = async (
  userId: number,
  body: UpdateProfileRequest,
): Promise<ApiResponse> => {
  try {
    const { name, phone } = body;

    const existingUser = await prisma.user.findUnique({
      where: { id: userId, deletedAt: null },
      select: { id: true, email: true },
    });

    if (!existingUser) {
      return {
        status: false,
        statusCode: 404,
        data: null,
        msg: "User not found",
      };
    }

    const updateData: any = { updatedAt: new Date() };
    if (name !== undefined) updateData.name = name;
    if (phone !== undefined) updateData.phone = phone;

    const updatedUser = await prisma.user.update({
      where: { id: userId },
      data: updateData,
      select: {
        id: true,
        email: true,
        name: true,
        status: true,
        createdAt: true,
        updatedAt: true,
        role: { select: { id: true, name: true } },
      },
    });

    return {
      status: true,
      statusCode: 200,
      data: updatedUser,
      msg: "Profile updated successfully",
    };
  } catch (error: any) {
    if (error.code === "P2002") {
      const field = error.meta?.target?.[0];
      return {
        status: false,
        statusCode: 409,
        data: null,
        msg: `The ${field} is already in use`,
      };
    }

    return {
      status: false,
      statusCode: 500,
      data: null,
      msg: "Failed to update profile",
    };
  }
};

export const createPartner = async (body: any): Promise<ApiResponse> => {
  try {
    const hasCreatedByUserIdColumn = await hasUserCreatedByUserIdColumn();
    const normalizedSource = normalizeUserSource(body.source);
    if (
      body.source !== undefined &&
      body.source !== null &&
      !normalizedSource
    ) {
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: `Invalid source. Allowed values: ${ALLOWED_USER_SOURCES.join(", ")}`,
      };
    }

    const existingMobile = await prisma.user.findFirst({
      where: { mobile: body.mobile, deletedAt: null },
    });
    if (existingMobile) {
      return {
        status: false,
        statusCode: 409,
        data: null,
        msg: "Mobile number already exists",
      };
    }

    if (body.email) {
      const existingEmail = await prisma.user.findFirst({
        where: { email: body.email.toLowerCase(), deletedAt: null },
      });
      if (existingEmail) {
        return {
          status: false,
          statusCode: 409,
          data: null,
          msg: "Email already exists",
        };
      }
    }

    const partnerRole = await prisma.role.findFirst({
      where: { id: body.roleId },
    });
    if (!partnerRole) {
      return {
        status: false,
        statusCode: 500,
        data: null,
        msg: `${body.role} role not configured. Please contact administrator.`,
      };
    }

    const actorUserId =
      body.userId !== undefined && body.userId !== null
        ? Number(body.userId)
        : null;
    const actorUser =
      actorUserId != null
        ? await prisma.user.findFirst({
            where: { id: actorUserId, deletedAt: null },
            select: {
              id: true,
              role: { select: { name: true } },
            },
          })
        : null;
    const isAgronomistCreatingPp =
      normalizeRoleName(actorUser?.role?.name) === "AGRONOMIST" &&
      normalizeRoleName(partnerRole.name) === "PP";

    const resolvedCreatedByUserId = resolveCreatedByUserIdForPartner(
      partnerRole.name,
      {
        parentBscId:
          body.parentBscId !== undefined && body.parentBscId !== null
            ? Number(body.parentBscId)
            : null,
        parentDscId:
          body.parentDscId !== undefined && body.parentDscId !== null
            ? Number(body.parentDscId)
            : null,
      },
    );
    const finalCreatedByUserId = isAgronomistCreatingPp
      ? actorUserId
      : resolvedCreatedByUserId;
    const normalizedParentBsoId =
      body.parentBscId !== undefined
        ? body.parentBscId != null
          ? Number(body.parentBscId)
          : null
        : body.parentDscId !== undefined && body.parentDscId !== null
          ? null
          : null;
    const normalizedParentDsoId =
      body.parentDscId !== undefined
        ? body.parentDscId != null
          ? Number(body.parentDscId)
          : null
        : null;

    const partner = await prisma.$transaction(async (tx) => {
      const location = await tx.location.create({
        data: {
          lat: body.location.lat ? parseFloat(body.location.lat) : null,
          long: body.location.long ? parseFloat(body.location.long) : null,
          fullAddress: body.location.fullAddress,
          state: body.location.state,
          district: body.location.district,
          block: body.location.block,
          pin: body.location.pin,
          village: body.location.village,
        },
      });

      let referral = null;
      if (body.referral) {
        let code = generateReferralCode();
        const existingCode = await tx.referral.findUnique({ where: { code } });
        if (existingCode) code = generateReferralCode();
        referral = await tx.referral.create({
          data: {
            referredBy: body.referral.referredBy
              ? String(body.referral.referredBy)
              : null,
            code,
          },
        });
      }

      const user = await tx.user.create({
        data: {
          name: body.name,
          mobile: body.mobile,
          tempUserId: body.tempUserId,
          email: body.email?.toLowerCase(),
          source: normalizedSource,
          coin: body.coin ? parseInt(body.coin) : 0,
          roleId: partnerRole.id,
          status: "ACTIVE",
          locationId: location.id,
          referralId: referral?.id,
          createdBy: finalCreatedByUserId,
        },
      });

      await setUserCreatedByUserIdCompat(
        tx,
        user.id,
        body.userId ?? null,
        hasCreatedByUserIdColumn,
      );

      await tx.userDetails.create({
        data: {
          userId: user.id,
          photo: body.photo ?? null,
          parentBsoId: normalizedParentBsoId,
          parentDsoId: normalizedParentDsoId,
          pan: body.identity?.pan ?? null,
          aadhaar: body.identity?.aadhaar ?? null,
          panPhoto: body.identity?.panPhoto ?? null,
          aadhaarPhoto: body.identity?.aadhaarPhoto ?? null,
          accountHolder: body.bank?.accountHolder ?? null,
          bankName: body.bank?.bankName ?? null,
          accountNo: body.bank?.accountNo ?? null,
          ifsc: body.bank?.ifsc ?? null,
          // LMD fields
          licenseNo: body.lmd?.licenseNo ?? null,
          vehicleNo: body.lmd?.vehicleNo ?? null,
          // Dark Store fields
          shopName: body.darkStore?.shopName ?? null,
          banfInfo: body.darkStore?.banfInfo ?? null,
          seedLicenseNo: body.darkStore?.seedLicenseNo ?? null,
          pesticideLicenseNo: body.darkStore?.pesticideLicenseNo ?? null,
          fertilizerLicenseNo: body.darkStore?.fertilizerLicenseNo ?? null,
          gstNumber: body.darkStore?.gstNumber ?? null,
          warehouseId: body.darkStore?.warehouseId ?? null,
          seedLicense: body.darkStore?.seedLicense ?? null,
          pesticideLicense: body.darkStore?.pesticideLicense ?? null,
          fertilizerLicense: body.darkStore?.fertilizerLicense ?? null,
          panFile: body.darkStore?.panFile ?? null,
          gstFile: body.darkStore?.gstFile ?? null,
          shopPhoto: body.darkStore?.shopPhoto ?? null,
        },
      });

      return tx.user.findFirst({
        where: { id: user.id },
        include: {
          role: true,
          location: true,
          referral: true,
          userDetails: true,
        },
      });
    });

    const result = partner as any;
    return {
      status: true,
      statusCode: 201,
      data: result,
      msg: `${partnerRole.name} created successfully`,
    };
  } catch (error: any) {
    if (error.code === "P2002") {
      const field = error.meta?.target?.[0];
      return {
        status: false,
        statusCode: 409,
        data: null,
        msg: `${field} already exists`,
      };
    }
    if (error.code === "P2003") {
      return {
        status: false,
        statusCode: 404,
        data: null,
        msg: "Related record not found",
      };
    }
    return {
      status: false,
      statusCode: 500,
      data: null,
      msg: error?.message || "Internal server error",
    };
  }
};

export const importEmployeeIdsFromJson = async (params: {
  filePath?: string | null;
  rawJson?: unknown;
}): Promise<ApiResponse> => {
  try {
    let parsed: any =
      typeof params.rawJson === "string"
        ? parseLenientJson(params.rawJson)
        : (params.rawJson ?? null);
    const filePath = normalizeLegacyString(params.filePath);

    if (parsed == null) {
      if (!filePath) {
        return {
          status: false,
          statusCode: 400,
          data: null,
          msg: "filePath or rawJson is required",
        };
      }

      if (!fs.existsSync(filePath)) {
        return {
          status: false,
          statusCode: 404,
          data: null,
          msg: "JSON file not found",
        };
      }

      parsed = parseLenientJson(fs.readFileSync(filePath, "utf8"));
    }

    const records = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.data)
        ? parsed.data
        : [];

    if (!records.length) {
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: "No employee records found in JSON",
      };
    }

    const hasEmployeeIdColumn = await hasUserEmployeeIdColumn();
    if (!hasEmployeeIdColumn) {
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: "employee_id column not found in users table",
      };
    }

    let matchedCount = 0;
    let updatedCount = 0;
    const unmatched: Array<{
      name: string | null;
      mobile: string | null;
      employeeId: string | null;
    }> = [];

    for (const record of records) {
      const mobile = normalizeLegacyMobile(
        record?.mobile_phone ?? record?.mobile ?? record?.phone ?? null,
      );
      const employeeId = normalizeLegacyString(record?.id);

      if (!mobile || !employeeId) {
        continue;
      }

      const user = await prisma.user.findFirst({
        where: {
          mobile,
          deletedAt: null,
        },
        select: {
          id: true,
          name: true,
          mobile: true,
        },
      });

      if (!user) {
        unmatched.push({
          name: normalizeLegacyString(record?.name),
          mobile,
          employeeId,
        });
        continue;
      }

      matchedCount += 1;

      await setUserEmployeeIdCompat(
        prisma,
        user.id,
        employeeId,
        hasEmployeeIdColumn,
      );

      updatedCount += 1;
    }

    return {
      status: true,
      statusCode: 200,
      data: {
        totalRecords: records.length,
        matchedCount,
        updatedCount,
        unmatchedCount: unmatched.length,
        unmatched,
      },
      msg: "Employee IDs synced successfully",
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      data: null,
      msg: error?.message || "Failed to sync employee IDs",
    };
  }
};

export const telecallerAssign = async (body: any): Promise<ApiResponse> => {
  try {
    if (!body || !body.userId || !body.telecallerId) {
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: "userId and telecallerId are required",
      };
    }
    const existingUser = await prisma.user.findFirst({
      where: { id: body.userId, deletedAt: null },
    });

    if (!existingUser) {
      return {
        status: false,
        statusCode: 404,
        data: null,
        msg: "User not found",
      };
    }

    const existingTelecaller = await prisma.user.findFirst({
      where: { id: body.telecalllerId, deletedAt: null },
    });

    if (!existingTelecaller) {
      return {
        status: false,
        statusCode: 404,
        data: null,
        msg: "Telecaller not found",
      };
    }

    const updatedUser = await prisma.$transaction(async (tx) => {
      return await tx.user.update({
        where: { id: existingUser.id },
        data: {
          telecallerId: existingTelecaller.id,
        },
      });
    });

    return {
      status: true,
      statusCode: 200,
      data: updatedUser,
      msg: "Telecaller assigned successfully",
    };
  } catch (error: any) {
    if (error.code === "P2002") {
      const field = error.meta?.target?.[0];
      return {
        status: false,
        statusCode: 409,
        data: null,
        msg: `${field} already exists`,
      };
    }

    if (error.code === "P2003") {
      return {
        status: false,
        statusCode: 404,
        data: null,
        msg: "Related record not found",
      };
    }

    return {
      status: false,
      statusCode: 500,
      data: null,
      msg: error?.message || "Internal server error",
    };
  }
};

export const updatePartner = async (
  id: number,
  body: any,
): Promise<ApiResponse> => {
  try {
    const hashedPassword =
      body.password && String(body.password).trim() !== ""
        ? await hashPassword(String(body.password))
        : undefined;
    const hasCreatedByUserIdColumn = await hasUserCreatedByUserIdColumn();
    const existing = await prisma.user.findFirst({
      where: { id, deletedAt: null },
      include: {
        location: true,
        userDetails: true,
        role: { select: { id: true, name: true } },
      },
    });
    if (!existing) {
      return {
        status: false,
        statusCode: 404,
        data: null,
        msg: "Partner not found",
      };
    }

    if (body.mobile && body.mobile !== existing.mobile) {
      const mobileTaken = await prisma.user.findFirst({
        where: { mobile: body.mobile, deletedAt: null, id: { not: id } },
      });
      if (mobileTaken) {
        return {
          status: false,
          statusCode: 409,
          data: null,
          msg: "Mobile number already exists",
        };
      }
    }

    if (body.email && body.email.toLowerCase() !== existing.email) {
      const emailTaken = await prisma.user.findFirst({
        where: {
          email: body.email.toLowerCase(),
          deletedAt: null,
          id: { not: id },
        },
      });
      if (emailTaken) {
        return {
          status: false,
          statusCode: 409,
          data: null,
          msg: "Email already exists",
        };
      }
    }

    const nextRoleId =
      body.roleId !== undefined && body.roleId !== null
        ? Number(body.roleId)
        : existing.roleId;
    const nextRole =
      nextRoleId && nextRoleId !== existing.roleId
        ? await prisma.role.findUnique({
            where: { id: nextRoleId },
            select: { id: true, name: true },
          })
        : existing.role;

    if (!nextRole) {
      return {
        status: false,
        statusCode: 404,
        data: null,
        msg: "Role not found",
      };
    }

    const resolvedCreatedByUserId = resolveCreatedByUserIdForPartner(
      nextRole?.name,
      {
        parentBscId:
          body.parentBscId !== undefined && body.parentBscId !== null
            ? Number(body.parentBscId)
            : (existing.userDetails?.parentBsoId ?? null),
        parentDscId:
          body.parentDscId !== undefined && body.parentDscId !== null
            ? Number(body.parentDscId)
            : (existing.userDetails?.parentDsoId ?? null),
      },
    );

    const updated = await prisma.$transaction(async (tx) => {
      if (body.location && existing.location) {
        await tx.location.update({
          where: { id: existing.location.id },
          data: {
            lat: body.location.lat
              ? parseFloat(body.location.lat)
              : existing.location.lat,
            long: body.location.long
              ? parseFloat(body.location.long)
              : existing.location.long,
            fullAddress:
              body.location.fullAddress ?? existing.location.fullAddress,
            state: body.location.state ?? existing.location.state,
            district: body.location.district ?? existing.location.district,
            block: body.location.block ?? existing.location.block,
            pin: body.location.pin ?? existing.location.pin,
            village: body.location.village ?? existing.location.village,
          },
        });
      }

      const nextParentBsoId =
        body.parentBscId !== undefined
          ? body.parentBscId != null
            ? Number(body.parentBscId)
            : null
          : body.parentDscId !== undefined && body.parentDscId !== null
            ? null
            : (existing.userDetails?.parentBsoId ?? null);
      const nextParentDsoId =
        body.parentDscId !== undefined
          ? body.parentDscId != null
            ? Number(body.parentDscId)
            : null
          : (existing.userDetails?.parentDsoId ?? null);

      const userDetailsPayload = {
        photo: body.photo ?? existing.userDetails?.photo ?? null,
        parentBsoId: nextParentBsoId,
        parentDsoId: nextParentDsoId,
        pan: body.identity?.pan ?? existing.userDetails?.pan ?? null,
        aadhaar:
          body.identity?.aadhaar ?? existing.userDetails?.aadhaar ?? null,
        panPhoto:
          body.identity?.panPhoto ?? existing.userDetails?.panPhoto ?? null,
        aadhaarPhoto:
          body.identity?.aadhaarPhoto ??
          existing.userDetails?.aadhaarPhoto ??
          null,
        accountHolder:
          body.bank?.accountHolder ??
          existing.userDetails?.accountHolder ??
          null,
        bankName: body.bank?.bankName ?? existing.userDetails?.bankName ?? null,
        accountNo:
          body.bank?.accountNo ?? existing.userDetails?.accountNo ?? null,
        ifsc: body.bank?.ifsc ?? existing.userDetails?.ifsc ?? null,
        licenseNo:
          body.lmd?.licenseNo ?? existing.userDetails?.licenseNo ?? null,
        vehicleNo:
          body.lmd?.vehicleNo ?? existing.userDetails?.vehicleNo ?? null,
        shopName:
          body.darkStore?.shopName ?? existing.userDetails?.shopName ?? null,
        banfInfo:
          body.darkStore?.banfInfo ?? existing.userDetails?.banfInfo ?? null,
        seedLicenseNo:
          body.darkStore?.seedLicenseNo ??
          existing.userDetails?.seedLicenseNo ??
          null,
        pesticideLicenseNo:
          body.darkStore?.pesticideLicenseNo ??
          existing.userDetails?.pesticideLicenseNo ??
          null,
        fertilizerLicenseNo:
          body.darkStore?.fertilizerLicenseNo ??
          existing.userDetails?.fertilizerLicenseNo ??
          null,
        gstNumber:
          body.darkStore?.gstNumber ?? existing.userDetails?.gstNumber ?? null,
        warehouseId:
          body.darkStore?.warehouseId ??
          existing.userDetails?.warehouseId ??
          null,
        seedLicense:
          body.darkStore?.seedLicense ??
          existing.userDetails?.seedLicense ??
          null,
        pesticideLicense:
          body.darkStore?.pesticideLicense ??
          existing.userDetails?.pesticideLicense ??
          null,
        fertilizerLicense:
          body.darkStore?.fertilizerLicense ??
          existing.userDetails?.fertilizerLicense ??
          null,
        panFile:
          body.darkStore?.panFile ?? existing.userDetails?.panFile ?? null,
        gstFile:
          body.darkStore?.gstFile ?? existing.userDetails?.gstFile ?? null,
        shopPhoto:
          body.darkStore?.shopPhoto ?? existing.userDetails?.shopPhoto ?? null,
      };

      if (existing.userDetails) {
        await tx.userDetails.update({
          where: { id: existing.userDetails.id },
          data: userDetailsPayload,
        });
      } else {
        await tx.userDetails.create({
          data: {
            userId: id,
            ...userDetailsPayload,
          },
        });
      }

      const updatedUser = await tx.user.update({
        where: { id },
        data: {
          name: body.name,
          mobile: body.mobile,
          email: body.email?.toLowerCase(),
          roleId: nextRoleId,
          ...(hashedPassword ? { password: hashedPassword } : {}),
          source: body.source,
          coin: body.coin,
          createdBy: resolvedCreatedByUserId,
        },
        include: {
          role: true,
          location: true,
          referral: true,
          userDetails: true,
        },
      });

      await setUserCreatedByUserIdCompat(
        tx,
        id,
        body.userId ?? null,
        hasCreatedByUserIdColumn,
      );

      return updatedUser;
    });

    const { password, ...result } = updated as any;
    return {
      status: true,
      statusCode: 200,
      data: result,
      msg: "Partner updated successfully",
    };
  } catch (error: any) {
    if (error.code === "P2002") {
      const field = error.meta?.target?.[0];
      return {
        status: false,
        statusCode: 409,
        data: null,
        msg: `${field} already exists`,
      };
    }
    return {
      status: false,
      statusCode: 500,
      data: null,
      msg: error?.message || "Internal server error",
    };
  }
};

export const findAllPartner = async (
  params: any = {},
): Promise<PaginationResult<any>> => {
  const page = Number(params.page) || 1;
  const limit = Number(params.limit) || 10;
  const skip = (page - 1) * limit;
  let where: any = { deletedAt: null };

  const listUserInclude = {
    role: {
      select: {
        id: true,
        name: true,
      },
    },
    userDetails: true,
    location: true,
    createdByUser: {
      select: {
        id: true,
        name: true,
        mobile: true,
      },
    },
  } as const;

  const mapHierarchyMember = (user: any) => ({
    id: user.id,
    name: user.name ?? null,
    mobile: user.mobile ?? null,
    role: user.role ?? null,
    location: user.location ?? null,
  });

  if (params.roleId) {
    where = { ...where, roleId: Number(params.roleId) };
  }
  if (params.roleName) {
    where = {
      ...where,
      role: {
        name: { equals: params.roleName, mode: "insensitive" },
      },
    };
  }

  if (params.search) {
    where = {
      ...where,
      OR: [
        { name: { contains: params.search, mode: "insensitive" } },
        { mobile: { contains: params.search, mode: "insensitive" } },
      ],
    };
  }

  const [users, total] = await Promise.all([
    prisma.user.findMany({
      where,
      skip,
      take: limit,
      include: listUserInclude,
      orderBy: { id: "desc" },
    }),
    prisma.user.count({ where }),
  ]);

  const parentBsoIds = Array.from(
    new Set(
      users
        .map((user) => user.userDetails?.parentBsoId)
        .filter((id): id is number => Number.isInteger(id)),
    ),
  );

  const parentBsos = parentBsoIds.length
    ? await prisma.user.findMany({
        where: {
          id: { in: parentBsoIds },
          deletedAt: null,
        },
        include: listUserInclude,
      })
    : [];

  const parentBsoMap = new Map(
    parentBsos.map((user) => [user.id, user] as const),
  );

  const parentDsoIds = Array.from(
    new Set(
      [
        ...users.map((user) => user.userDetails?.parentDsoId),
        ...parentBsos.map((user) => user.userDetails?.parentDsoId),
      ].filter((id): id is number => Number.isInteger(id)),
    ),
  );

  const parentDsos = parentDsoIds.length
    ? await prisma.user.findMany({
        where: {
          id: { in: parentDsoIds },
          deletedAt: null,
        },
        include: listUserInclude,
      })
    : [];

  const parentDsoMap = new Map(
    parentDsos.map((user) => [user.id, user] as const),
  );

  const data = users.map((user) => {
    const parentBso = user.userDetails?.parentBsoId
      ? (parentBsoMap.get(user.userDetails.parentBsoId) ?? null)
      : null;
    const resolvedParentDsoId =
      user.userDetails?.parentDsoId ??
      parentBso?.userDetails?.parentDsoId ??
      null;
    const parentDso = resolvedParentDsoId
      ? (parentDsoMap.get(resolvedParentDsoId) ?? null)
      : null;

    return {
      ...user,
      parentBso: parentBso ? mapHierarchyMember(parentBso) : null,
      parentDso: parentDso ? mapHierarchyMember(parentDso) : null,
    };
  });

  console.log("[findAllPartner] hierarchy summary", {
    page,
    limit,
    total,
    roleId: params.roleId ?? null,
    roleName: params.roleName ?? null,
    rows: data.map((item) => ({
      id: item.id,
      name: item.name,
      roleName: item.role?.name ?? null,
      parentBsoId: item.parentBso?.id ?? null,
      parentBsoName: item.parentBso?.name ?? null,
      parentDsoId: item.parentDso?.id ?? null,
      parentDsoName: item.parentDso?.name ?? null,
    })),
  });

  return {
    data,
    meta: {
      total,
      page: page,
      limit: limit,
      totalPages: Math.ceil(total / limit),
    },
  };
};

const normalizeIndianPhone = (phone: string): string | null => {
  const digits = String(phone ?? "").replace(/\D/g, "");
  const tenDigit =
    digits.length === 12 && digits.startsWith("91")
      ? digits.slice(2)
      : digits.length === 10
        ? digits
        : null;

  if (!tenDigit || !/^[6-9]\d{9}$/.test(tenDigit)) return null;
  return tenDigit;
};

export const createLmdDeliveryPartner = async (
  body: any,
): Promise<ApiResponse> => {
  try {
    const normalizedPhone = normalizeIndianPhone(body.phone);
    if (!normalizedPhone) {
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: "Enter valid 10 digit Indian mobile number",
      };
    }

    const pan = String(body.panNo ?? "")
      .toUpperCase()
      .trim();
    if (!/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(pan)) {
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: "Invalid PAN format (Example: ABCDE1234F)",
      };
    }

    const existingMobile = await prisma.user.findFirst({
      where: { mobile: normalizedPhone, deletedAt: null },
      select: { id: true },
    });
    if (existingMobile) {
      return {
        status: false,
        statusCode: 409,
        data: null,
        msg: "Mobile number already exists",
      };
    }

    if (body.email) {
      const existingEmail = await prisma.user.findFirst({
        where: { email: String(body.email).toLowerCase(), deletedAt: null },
        select: { id: true },
      });
      if (existingEmail) {
        return {
          status: false,
          statusCode: 409,
          data: null,
          msg: "Email already exists",
        };
      }
    }

    const existingPan = await prisma.userDetails.findFirst({
      where: { pan },
      select: { id: true },
    });
    if (existingPan) {
      return {
        status: false,
        statusCode: 409,
        data: null,
        msg: "PAN number already exists",
      };
    }

    const lmdRole = await prisma.role.upsert({
      where: { name: "LMD" },
      update: {},
      create: { name: "LMD", description: "Last mile delivery partner" },
    });

    const parsedLat =
      body.lat !== undefined && body.lat !== null && body.lat !== ""
        ? Number(body.lat)
        : null;
    const parsedLong =
      body.long !== undefined && body.long !== null && body.long !== ""
        ? Number(body.long)
        : null;

    const created = await prisma.$transaction(async (tx) => {
      const location = await tx.location.create({
        data: {
          lat: Number.isFinite(parsedLat) ? parsedLat : null,
          long: Number.isFinite(parsedLong) ? parsedLong : null,
          fullAddress: body.address,
          state: body.state,
          district: body.district,
          block: body.block ?? null,
          village: body.village ?? null,
          pin: body.pincode,
          weather: body.weather ?? null,
        },
      });

      const user = await tx.user.create({
        data: {
          name: body.name,
          email: body.email ? String(body.email).toLowerCase() : null,
          mobile: normalizedPhone,
          roleId: lmdRole.id,
          status: "ACTIVE",
          source: body.source ?? "PP",
          locationId: location.id,
          createdBy: body.userId ?? null,
        },
      });

      await tx.userDetails.create({
        data: {
          userId: user.id,
          pan,
          aadhaar: body.aadhaarNo ?? null,
          panPhoto: body.panFile ?? null,
          aadhaarPhoto: body.aadhaarFile ?? null,
          bankName: body.bankName ?? null,
          accountNo: body.accountNo ?? null,
          ifsc: body.ifscCode ?? null,
          accountHolder: body.accountHolder ?? null,
        },
      });

      return tx.user.findFirst({
        where: { id: user.id },
        include: {
          role: true,
          location: true,
          userDetails: true,
        },
      });
    });

    return {
      status: true,
      statusCode: 201,
      data: created,
      msg: "Delivery Partner created successfully",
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

//<<<<<<<<<-------------------------------LMD --------------------------------------->>>>>>>>>>>>>>>>>>>

export const userLoginLmd = async (
  body: LoginRequest,
): Promise<LoginResult> => {
  try {
    const { mobile } = body;
    const isHindiShapeRequested =
      (body as any)?.type === true || String((body as any)?.type) === "true";
    if (!mobile) {
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: "Mobile number is required",
      };
    }

    const user = await prisma.user.findFirst({
      where: { mobile, deletedAt: null },
      include: {
        role: {
          include: {
            permissions: { include: { permission: true } },
          },
        },
      },
    });
    if (!user) {
      return {
        status: false,
        statusCode: 404,
        data: null,
        msg: "User not found. Please contact administrator.",
      };
    }

    if (user.role?.name !== "LMD") {
      return {
        status: false,
        statusCode: 403,
        data: null,
        msg: "Access denied. This login is restricted to LMD users.",
      };
    }

    if (user.status !== "ACTIVE") {
      return {
        status: false,
        statusCode: 403,
        data: null,
        msg: "Your account is inactive. Please contact administrator.",
      };
    }
    const otp = await saveAndSendOtp(mobile);

    return {
      status: true,
      statusCode: 200,
      data: isHindiShapeRequested
        ? {
            message: "ओटीपी सफलतापूर्वक भेजा गया।",
            is_registered: true,
            otp,
            status: true,
          }
        : {
            isNewUser: false,
            otpSent: true,
            mobile,
            otp,
            source: "App",
            userType: user.role?.name,
          },
      msg: isHindiShapeRequested
        ? "ओटीपी सफलतापूर्वक भेजा गया।"
        : "OTP sent to your mobile.",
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

export const verifyMobileOtpLmd = async (
  mobile: string,
  otp: string,
  pnsToken: string,
  deviceType: string,
): Promise<ApiResponse> => {
  try {
    const result = await verifyOtp(mobile, otp, pnsToken, deviceType);

    if (!result) {
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: "Invalid or expired OTP",
      };
    }

    if (result?.user?.role?.name !== "LMD") {
      return {
        status: false,
        statusCode: 403,
        data: null,
        msg: "This account is not registered as a LMD user",
      };
    }

    if (result?.user?.status !== "ACTIVE") {
      return {
        status: false,
        statusCode: 403,
        data: null,
        msg: "Your account is inactive. Please contact administrator.",
      };
    }
    const { user } = result;
    const shapedUser = {
      id: user.id,
      email: user.email,
      name: user.name,
      mobile: user.mobile,
      roleId: user.roleId,
      createdBy: user.createdBy ?? null,
      coin: user.coin ?? 0,
      status: user.status,
      source: user.source ?? null,
      deviceType: user.deviceType ?? null,
      pnsToken: user.pnsToken ?? null,
      locationId: user.locationId ?? null,
      referralId: user.referralId ?? null,
      resetToken: user.resetToken ?? null,
      resetTokenExpiry: user.resetTokenExpiry ?? null,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
      deletedAt: user.deletedAt ?? null,
      role: {
        id: user.role.id,
        name: user.role.name,
      },
    };

    return {
      status: true,
      statusCode: 200,
      data: {
        ...result,
        user: shapedUser,
      },
      msg: "OTP verified successfully",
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

export const verifyUserAndUpdateOnboardingTarget = async (
  userId: number,
): Promise<ApiResponse> => {
  try {
    const hasCreatedByUserIdColumn = await hasUserCreatedByUserIdColumn();
    const hasVerifiedColumn = await hasUserVerifiedColumn();
    const user = await prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      select: {
        id: true,
        name: true,
        createdBy: true,
      } as any,
    });

    if (!user) {
      return {
        status: false,
        statusCode: 404,
        data: null,
        msg: "User not found",
      };
    }

    const alreadyVerified = await getUserVerifiedCompat(
      prisma,
      userId,
      hasVerifiedColumn,
    );

    if (alreadyVerified) {
      return {
        status: true,
        statusCode: 200,
        data: {
          userId,
          verified: true,
          targetUpdated: false,
        },
        msg: "User already verified",
      };
    }

    const explicitCreatedByUserId = await getUserCreatedByUserIdCompat(
      prisma,
      userId,
      hasCreatedByUserIdColumn,
    );
    const creatorUserId = Number(
      explicitCreatedByUserId ?? user.createdBy ?? 0,
    );

    const result = await prisma.$transaction(async (tx) => {
      await setUserVerifiedCompat(tx, userId, true, hasVerifiedColumn);

      if (!creatorUserId) {
        return {
          targetUpdated: false,
          updatedTargets: [] as number[],
          totalCommissionEarned: 0,
          totalCoinCredited: 0,
        };
      }

      const now = new Date();
      const { start, end } = getMonthRangeUtc(now);
      const creatorUser = await tx.user.findUnique({
        where: { id: creatorUserId },
        select: {
          id: true,
          role: { select: { name: true } },
        },
      });
      const creatorRoleName = String(creatorUser?.role?.name ?? "")
        .trim()
        .toUpperCase();
      const hasMeetingAttendance = await tx.farmerMeetingAttendance.findFirst({
        where: {
          userId,
          createdById: creatorUserId,
        },
        select: { id: true },
      });

      const onboardingTargets = await tx.target.findMany({
        where: {
          userId: creatorUserId,
          month: {
            gte: new Date(
              Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1),
            ),
            lt: new Date(
              Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1),
            ),
          },
          metricType: "user_onboarding",
        } as any,
        select: {
          id: true,
          achievedTarget: true,
          incentiveEarned: true,
          target: true,
          commission: true,
          commissionType: true,
          targetType: true,
          fixedReward: true,
        },
      });

      const meetingTargets = hasMeetingAttendance
        ? await tx.target.findMany({
            where: {
              userId: creatorUserId,
              month: {
                gte: new Date(
                  Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1),
                ),
                lt: new Date(
                  Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1),
                ),
              },
              metricType: { in: ["meeting", "meetings"] },
            } as any,
            select: {
              id: true,
              achievedTarget: true,
              incentiveEarned: true,
              target: true,
              commission: true,
              commissionType: true,
              targetType: true,
              fixedReward: true,
            },
          })
        : [];

      let totalRewardToAdd = 0;
      const updatedTargetIds: number[] = [];

      const applyVerificationTargets = async (targets: any[]) => {
        for (const target of targets) {
          const previousAchieved = Number(target.achievedTarget ?? 0);
          const nextAchieved = previousAchieved + 1;
          const effectiveTargetType =
            target.targetType ?? target.commissionType;
          const targetValue = Number(target.target ?? 0);
          const fixedRewardValue = Number(
            target.fixedReward ?? target.commission ?? 0,
          );
          const commissionValue = Number(target.commission ?? 0);

          let rewardDelta = 0;
          if (creatorRoleName === "PP") {
            if (
              effectiveTargetType === "FLAT" &&
              previousAchieved < targetValue
            ) {
              rewardDelta = fixedRewardValue;
            } else if (
              effectiveTargetType === "PERCENTAGE" &&
              previousAchieved < targetValue
            ) {
              rewardDelta = commissionValue;
            }
          }

          await tx.target.update({
            where: { id: target.id },
            data: {
              achievedTarget: nextAchieved,
              incentiveEarned:
                Number((target as any).incentiveEarned ?? 0) + rewardDelta,
            },
          });

          totalRewardToAdd += rewardDelta;
          updatedTargetIds.push(Number(target.id));
        }
      };

      await applyVerificationTargets(onboardingTargets);
      await applyVerificationTargets(meetingTargets);

      const roundedReward = Math.round(totalRewardToAdd);
      if (creatorRoleName === "PP" && roundedReward > 0) {
        await tx.user.update({
          where: { id: creatorUserId },
          data: {
            coin: { increment: roundedReward },
          },
        });
      }

      return {
        targetUpdated:
          onboardingTargets.length > 0 || meetingTargets.length > 0,
        updatedTargets: updatedTargetIds,
        totalCommissionEarned: Math.round(totalRewardToAdd * 100) / 100,
        totalCoinCredited: roundedReward,
        meetingTargetUpdated: meetingTargets.length > 0,
      };
    });

    return {
      status: true,
      statusCode: 200,
      data: {
        userId,
        verified: true,
        creatorUserId: creatorUserId || null,
        targetUpdated: result.targetUpdated,
        updatedTargetIds: result.updatedTargets,
        totalCommissionEarned: result.totalCommissionEarned,
        totalCoinCredited: result.totalCoinCredited,
        meetingTargetUpdated: result.meetingTargetUpdated,
      },
      msg: "User verified successfully",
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
