import { Request, Response, NextFunction } from "express";
import {
  createFarmer,
  bulkCreateFarmers,
  bulkCreateFarmersFromFile,
  deleteAccountByMobileOtp,
  findAllFarmer,
  getTopFarmers,
  updateFarmers,
  getAdminFarmerDetailService,
  createPartner,
  importPeerPartnersFromJson,
  importEmployeeIdsFromJson,
  updatePartner,
  findAllPartner,
  createLmdDeliveryPartner,
  findAllDppList,
  disapproveDppService,
  approveDppService,
  sendDeleteAccountOtp,
  telecallerAssign,
  verifyUserAndUpdateOnboardingTarget,
} from "../../services/auth.service";
import { apiResponse } from "../../config/helper";
import { prisma } from "../../prisma";
import {
  getAdminRecentCallLogsService,
  getAdminRecentExotelCallLogsService,
} from "../../services/adminUserCallLog.service";
import { createFarmerTagOutService } from "../../services/farmerTagLog.service";
import { hasPermission } from "../../middleware/auth.middleware";

const normalizePermissionToken = (value: unknown) =>
  String(value ?? "")
    .trim()
    .toLowerCase();

const normalizeRoleName = (value: unknown) =>
  String(value ?? "")
    .trim()
    .toUpperCase();

const hasCreateAccessForRole = (
  permissions: string[] = [],
  roleName: string,
): boolean => {
  const normalizedPermissions = new Set(
    (permissions || []).map((permission) =>
      normalizePermissionToken(permission),
    ),
  );

  if (
    normalizedPermissions.has(normalizePermissionToken("Create user/farmer"))
  ) {
    return true;
  }

  const normalizedRole = normalizeRoleName(roleName);
  if (!normalizedRole) return false;

  console.log(normalizedRole, "?////////////////////////s");

  const candidates = [
    `create ${normalizedRole} user list`,
    `create ${normalizedRole} user`,
    `create ${normalizedRole}`,
    `create on ${normalizedRole}`,
  ].map((token) => normalizePermissionToken(token));

  return candidates.some((candidate) => normalizedPermissions.has(candidate));
};

export const createFarmerController = async (
  req: any,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    req.body = { ...req.body, userId: req?.user?.userId };
    const result = await createFarmer(req.body, { syncToOdoo: true });
    apiResponse(res, result?.statusCode, result?.data, result?.msg);
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const bulkCreateFarmerController = async (
  req: any,
  res: Response,
): Promise<void> => {
  try {
    const users = Array.isArray(req.body?.users)
      ? req.body.users.map((user: any) => ({
          ...user,
          userId: req?.user?.userId,
        }))
      : [];

    const result = await bulkCreateFarmers({
      users,
      batchSize: req.body?.batchSize,
      syncToOdoo: req.body?.syncToOdoo === true,
    });

    apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const bulkCreateFarmerFileController = async (
  req: any,
  res: Response,
): Promise<void> => {
  try {
    const result = await bulkCreateFarmersFromFile({
      file: req.file,
      createdBy: req?.user?.userId,
    });

    apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const updateFarmer = async (req: any, res: Response) => {
  try {
    req.body = { ...req.body, userId: req?.user?.userId };
    const { id } = req.params;
    if (!id || Number.isNaN(Number(id))) {
      apiResponse(res, 400, null, "Valid user id is required");
      return;
    }
    const result = await updateFarmers(Number(id), req.body, {
      syncToOdoo: true,
    });
    apiResponse(res, result?.statusCode, result?.data, result?.msg);
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const findAll = async (req: any, res: Response) => {
  try {
    const params = { ...req.query, userId: req?.user?.userId };
    const result = await findAllFarmer(params);
    apiResponse(res, 200, result, "User lists");
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const farmerDetails = async (req: any, res: Response) => {
  try {
    const authUserId = Number(req?.user?.userId);
    const targetUserId = Number(req?.params?.id);

    if (!targetUserId || Number.isNaN(targetUserId)) {
      return apiResponse(res, 400, null, "Valid farmer id is required");
    }

    const result = await getAdminFarmerDetailService(authUserId, targetUserId);
    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};

export const farmerTagOut = async (req: any, res: Response) => {
  try {
    const authUserId = Number(req?.user?.userId);
    const targetUserId = Number(req?.params?.id);

    if (!targetUserId || Number.isNaN(targetUserId)) {
      return apiResponse(res, 400, null, "Valid farmer id is required");
    }

    const result = await createFarmerTagOutService(
      authUserId,
      targetUserId,
      req.body ?? {},
    );
    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};

export const topFarmers = async (req: any, res: Response) => {
  try {
    const params = { ...req.query };
    const result = await getTopFarmers(params);
    apiResponse(res, 200, result, "User-wise order count fetched successfully");
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const getRecentCallLogsController = async (
  req: Request,
  res: Response,
) => {
  try {
    const userId = Number(req.params.id);
    if (!userId || Number.isNaN(userId)) {
      return apiResponse(res, 400, null, "Invalid user id");
    }

    const result = await getAdminRecentCallLogsService(userId, req.query);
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

export const getRecentExotelCallLogsController = async (
  req: Request,
  res: Response,
) => {
  try {
    const userId = Number(req.params.id);
    if (!userId || Number.isNaN(userId)) {
      return apiResponse(res, 400, null, "Invalid user id");
    }

    const result = await getAdminRecentExotelCallLogsService(userId, req.query);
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

export const sendDeleteAccountOtpController = async (
  req: Request,
  res: Response,
) => {
  try {
    const result = await sendDeleteAccountOtp(req.body?.mobile);
    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};

export const deleteAccountByOtpController = async (
  req: Request,
  res: Response,
) => {
  try {
    const result = await deleteAccountByMobileOtp(
      req.body?.mobile,
      req.body?.otp,
    );
    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};

export const getDppList = async (req: any, res: Response) => {
  try {
    const params = { ...req.query, userId: req?.user?.userId };
    const result = await findAllDppList(params);
    apiResponse(res, 200, result, "DPP list fetched successfully");
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const approveDpp = async (req: any, res: Response) => {
  try {
    const userId = parseInt(req.params.id);
    const approvedBy = req?.user?.userId;

    if (!userId || isNaN(userId)) {
      return apiResponse(res, 400, null, "Invalid user ID");
    }

    if (!approvedBy) {
      return apiResponse(res, 401, null, "Unauthorized");
    }

    const result = await approveDppService(userId, approvedBy);
    return apiResponse(res, result.statusCode, result.data ?? null, result.msg);
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const disapproveDpp = async (req: any, res: Response) => {
  try {
    const userId = parseInt(req.params.id);
    const approvedBy = req?.user?.userId;

    if (!userId || isNaN(userId)) {
      return apiResponse(res, 400, null, "Invalid user ID");
    }

    if (!approvedBy) {
      return apiResponse(res, 401, null, "Unauthorized");
    }

    const { reason, comments } = req.body;

    if (!reason || reason.trim() === "") {
      return apiResponse(res, 400, null, "Reason is required for disapproval");
    }

    const result = await disapproveDppService(
      userId,
      approvedBy,
      reason,
      comments,
    );
    return apiResponse(res, result.statusCode, result.data ?? null, result.msg);
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const partnerCreate = async (req: Request, res: Response) => {
  try {
    const roleId = Number(req.body?.roleId);
    if (!roleId || Number.isNaN(roleId)) {
      return apiResponse(res, 400, null, "Valid roleId is required");
    }

    const targetRole = await prisma.role.findFirst({
      where: { id: roleId },
      select: { name: true },
    });
    if (!targetRole?.name) {
      return apiResponse(res, 404, null, "Role not found");
    }

    const actorPermissions = Array.isArray((req as any)?.user?.permissions)
      ? ((req as any).user.permissions as string[])
      : [];
    const actorRole = normalizeRoleName((req as any)?.user?.role?.name);
    const isSuperAdmin =
      actorRole === "SUPERADMIN" || actorRole === "SUPER_ADMIN";

    if (
      !isSuperAdmin &&
      !hasCreateAccessForRole(actorPermissions, targetRole.name)
    ) {
      return apiResponse(
        res,
        403,
        null,
        `You do not have permission to create ${targetRole.name} user`,
      );
    }

    const files = req.files as Record<string, Express.Multer.File[]>;
    const authReq = req as any;
    let location = req.body.location;
    let referral = req.body.referral;
    let productDetails = req.body.productDetails;

    if (typeof location === "string") location = JSON.parse(location);
    if (typeof referral === "string") referral = JSON.parse(referral);
    req.body.roleId = Number(req.body.roleId);
    if (typeof productDetails === "string")
      productDetails = JSON.parse(productDetails);

    const normalizeOptionalId = (value: unknown) => {
      if (
        value === undefined ||
        value === null ||
        String(value).trim() === ""
      ) {
        return null;
      }
      const parsed = Number(value);
      return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
    };

    const body = {
      ...req.body,
      userId: authReq?.user?.userId ?? null,
      location,
      referral,
      identity: {
        pan: productDetails?.pan,
        aadhaar: productDetails?.aadhaar,
        panPhoto: files?.panPhoto?.[0]?.path ?? productDetails?.panPhoto,
        aadhaarPhoto:
          files?.aadhaarPhoto?.[0]?.path ?? productDetails?.aadhaarPhoto,
      },
      bank: {
        accountHolder: productDetails?.accountHolder,
        bankName: productDetails?.bankName,
        accountNo: productDetails?.accountNo,
        ifsc: productDetails?.ifsc,
      },
      photo:
        files?.profilePhoto?.[0]?.path ?? productDetails?.profileImage ?? null,
      parentBscId: normalizeOptionalId(
        productDetails?.parentBsoId ??
          req.body.parentBsoId ??
          req.body.parentBscId,
      ),
      parentDscId: normalizeOptionalId(
        productDetails?.parentDsoId ??
          req.body.parentDsoId ??
          req.body.parentDscId,
      ),
      lmd: {
        licenseNo: productDetails?.licenseNo ?? null,
        vehicleNo: productDetails?.vehicleNo ?? null,
      },
      darkStore: {
        shopName: productDetails?.shopName ?? null,
        banfInfo: productDetails?.banfInfo ?? null,
        seedLicenseNo: productDetails?.seedLicenseNo ?? null,
        pesticideLicenseNo: productDetails?.pesticideLicenseNo ?? null,
        fertilizerLicenseNo: productDetails?.fertilizerLicenseNo ?? null,
        gstNumber: productDetails?.gstNumber ?? null,
        warehouseId: productDetails?.warehouseId
          ? Number(productDetails.warehouseId)
          : null,
        seedLicense: files?.seedLicense?.[0]?.path ?? null,
        pesticideLicense: files?.pesticideLicense?.[0]?.path ?? null,
        fertilizerLicense: files?.fertilizerLicense?.[0]?.path ?? null,
        panFile: files?.panFile?.[0]?.path ?? null,
        gstFile: files?.gstFile?.[0]?.path ?? null,
        shopPhoto: files?.shopPhoto?.[0]?.path ?? null,
      },
    };

    const result = await createPartner(body);
    apiResponse(res, result?.statusCode, result?.data, result?.msg);
  } catch (error: any) {
    return res
      .status(500)
      .json({ status: false, statusCode: 500, data: null, msg: error.message });
  }
};

export const importPpJsonController = async (req: any, res: Response) => {
  try {
    const result = await importPeerPartnersFromJson({
      filePath: req.body?.filePath,
      actorUserId: req?.user?.userId ?? null,
    });
    apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    return res
      .status(500)
      .json({ status: false, statusCode: 500, data: null, msg: error.message });
  }
};

export const importPpJsonFileController = async (req: any, res: Response) => {
  try {
    if (!req.file?.buffer) {
      return apiResponse(res, 400, null, "JSON file is required");
    }

    const result = await importPeerPartnersFromJson({
      filePath: null,
      rawJson: req.file.buffer.toString("utf8"),
      actorUserId: req?.user?.userId ?? null,
    });
    apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    return res
      .status(500)
      .json({ status: false, statusCode: 500, data: null, msg: error.message });
  }
};

export const importEmployeeIdsJsonFileController = async (
  req: any,
  res: Response,
) => {
  try {
    if (!req.file?.buffer) {
      return apiResponse(res, 400, null, "JSON file is required");
    }

    const result = await importEmployeeIdsFromJson({
      filePath: null,
      rawJson: req.file.buffer.toString("utf8"),
    });
    apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    return res
      .status(500)
      .json({ status: false, statusCode: 500, data: null, msg: error.message });
  }
};

export const importEmployeeIdsJsonController = async (
  req: any,
  res: Response,
) => {
  try {
    const payload =
      req.body && typeof req.body === "object" && Object.keys(req.body).length
        ? req.body
        : Array.isArray(req.body?.data)
          ? { data: req.body.data }
          : null;

    if (payload == null) {
      return apiResponse(
        res,
        400,
        null,
        "JSON body is required. Use /employee/import-json with Content-Type: application/json",
      );
    }

    const result = await importEmployeeIdsFromJson({
      filePath: null,
      rawJson: payload,
    });
    apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    return res
      .status(500)
      .json({ status: false, statusCode: 500, data: null, msg: error.message });
  }
};

export const partnerUpdate = async (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);
    const authReq = req as any;
    if (isNaN(id))
      return res.status(400).json({
        status: false,
        statusCode: 400,
        data: null,
        msg: "Invalid ID",
      });

    const files = req.files as Record<string, Express.Multer.File[]>;

    let location = req.body.location;
    let referral = req.body.referral;
    let productDetails = req.body.productDetails;

    if (typeof location === "string") location = JSON.parse(location);
    if (typeof referral === "string") referral = JSON.parse(referral);
    if (typeof productDetails === "string")
      productDetails = JSON.parse(productDetails);

    const normalizeOptionalId = (value: unknown) => {
      if (
        value === undefined ||
        value === null ||
        String(value).trim() === ""
      ) {
        return null;
      }
      const parsed = Number(value);
      return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
    };

    const body = {
      ...req.body,
      userId: authReq?.user?.userId ?? null,
      location,
      referral,
      photo:
        files?.profilePhoto?.[0]?.path ?? productDetails?.profileImage ?? null,
      identity: {
        pan: productDetails?.pan,
        aadhaar: productDetails?.aadhaar,
        panPhoto:
          files?.panPhoto?.[0]?.path ?? productDetails?.panPhoto ?? null,
        aadhaarPhoto:
          files?.aadhaarPhoto?.[0]?.path ??
          productDetails?.aadhaarPhoto ??
          null,
      },
      bank: {
        accountHolder: productDetails?.accountHolder,
        bankName: productDetails?.bankName,
        accountNo: productDetails?.accountNo,
        ifsc: productDetails?.ifsc,
      },
      parentBscId: normalizeOptionalId(
        productDetails?.parentBsoId ??
          req.body.parentBsoId ??
          req.body.parentBscId,
      ),
      parentDscId: normalizeOptionalId(
        productDetails?.parentDsoId ??
          req.body.parentDsoId ??
          req.body.parentDscId,
      ),
      lmd: {
        licenseNo: productDetails?.licenseNo ?? null,
        vehicleNo: productDetails?.vehicleNo ?? null,
      },
      darkStore: {
        shopName: productDetails?.shopName ?? null,
        banfInfo: productDetails?.banfInfo ?? null,
        seedLicenseNo: productDetails?.seedLicenseNo ?? null,
        pesticideLicenseNo: productDetails?.pesticideLicenseNo ?? null,
        fertilizerLicenseNo: productDetails?.fertilizerLicenseNo ?? null,
        gstNumber: productDetails?.gstNumber ?? null,
        warehouseId: productDetails?.warehouseId
          ? Number(productDetails.warehouseId)
          : null,
        seedLicense:
          files?.seedLicense?.[0]?.path ?? productDetails?.seedLicense ?? null,
        pesticideLicense:
          files?.pesticideLicense?.[0]?.path ??
          productDetails?.pesticideLicense ??
          null,
        fertilizerLicense:
          files?.fertilizerLicense?.[0]?.path ??
          productDetails?.fertilizerLicense ??
          null,
        panFile: files?.panFile?.[0]?.path ?? productDetails?.panFile ?? null,
        gstFile: files?.gstFile?.[0]?.path ?? productDetails?.gstFile ?? null,
        shopPhoto:
          files?.shopPhoto?.[0]?.path ?? productDetails?.shopPhoto ?? null,
      },
    };

    const result = await updatePartner(id, body);
    apiResponse(res, result?.statusCode, result?.data, result?.msg);
  } catch (error: any) {
    return res
      .status(500)
      .json({ status: false, statusCode: 500, data: null, msg: error.message });
  }
};

export const getAllPartner = async (req: any, res: Response) => {
  try {
    const params = { ...req.query, userId: req?.user?.userId };
    const result = await findAllPartner(params);
    apiResponse(res, 200, result, "User lists");
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const getPartnerInfo = async (req: any, res: Response) => {
  try {
    const userId = Number(req.params.id);
    const requesterId = Number(req?.user?.userId ?? 0);

    if (!userId || Number.isNaN(userId)) {
      return apiResponse(res, 400, null, "Valid user id is required");
    }

    const canViewAnyUserInfo = hasPermission(req?.user, "View user list");
    const canViewOwnProfile = requesterId > 0 && requesterId === userId;
    if (!canViewAnyUserInfo && !canViewOwnProfile) {
      return apiResponse(
        res,
        403,
        null,
        "You do not have permission to view this profile",
      );
    }

    const profileInclude = {
      role: { select: { id: true, name: true } },
      location: true,
      userDetails: true,
      createdByUser: { select: { id: true, name: true, mobile: true } },
    } as const;

    const user = await prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      include: profileInclude,
    });

    if (!user) {
      return apiResponse(res, 404, null, "User not found");
    }

    const roleName = String(user.role?.name ?? "").toUpperCase();

    const mapMember = (item: any) => ({
      id: item.id,
      name: item.name,
      mobile: item.mobile,
      email: item.email ?? null,
      district: item.location?.district ?? null,
      state: item.location?.state ?? null,
      village: item.location?.village ?? null,
      status: item.status,
      role: item.role,
      roleId: item.role?.id ?? item.roleId ?? null,
      location: item.location ?? null,
      orderCount: 0,
    });

    const findUserById = async (id?: number | null) => {
      if (!id) return null;
      return prisma.user.findFirst({
        where: { id: Number(id), deletedAt: null },
        include: profileInclude,
      });
    };

    const parentBso = await findUserById(user.userDetails?.parentBsoId ?? null);
    const resolvedParentDsoId =
      user.userDetails?.parentDsoId ??
      parentBso?.userDetails?.parentDsoId ??
      null;
    const parentDso = await findUserById(resolvedParentDsoId);

    const directBsos =
      roleName === "DSO"
        ? await prisma.user.findMany({
            where: {
              deletedAt: null,
              role: { name: { in: ["BSO", "BSC"] } },
              userDetails: { is: { parentDsoId: userId } },
            },
            include: {
              role: { select: { id: true, name: true } },
              location: true,
              userDetails: true,
            },
            orderBy: { id: "desc" },
          })
        : [];

    const bsoIds = directBsos.map((item) => item.id);

    const ppsRaw =
      roleName === "DSO"
        ? await prisma.user.findMany({
            where: {
              deletedAt: null,
              role: { name: { in: ["PP"] } },
              OR: [
                { createdByUserId: userId },
                { createdBy: userId },
                { userDetails: { is: { parentDsoId: userId } } },
                {
                  userDetails: {
                    is: { parentBsoId: { in: bsoIds.length ? bsoIds : [-1] } },
                  },
                },
                { createdByUserId: { in: bsoIds.length ? bsoIds : [-1] } },
                { createdBy: { in: bsoIds.length ? bsoIds : [-1] } },
              ],
            },
            include: {
              role: { select: { id: true, name: true } },
              location: true,
              userDetails: true,
            },
            orderBy: { id: "desc" },
          })
        : roleName === "BSO" || roleName === "BSC"
          ? await prisma.user.findMany({
              where: {
                deletedAt: null,
                role: { name: { in: ["PP"] } },
                OR: [
                  { createdByUserId: userId },
                  { createdBy: userId },
                  { userDetails: { is: { parentBsoId: userId } } },
                ],
              },
              include: {
                role: { select: { id: true, name: true } },
                location: true,
                userDetails: true,
              },
              orderBy: { id: "desc" },
            })
          : [];

    const uniquePps = Array.from(
      new Map(ppsRaw.map((item) => [String(item.id), item])).values(),
    );
    const ppIds = uniquePps.map((item) => item.id);

    const farmerOwnerIds = Array.from(
      new Set(
        [
          roleName === "DSO" ? userId : null,
          roleName === "BSO" || roleName === "BSC" ? userId : null,
          roleName === "PP" ? userId : null,
          ...bsoIds,
          ...ppIds,
        ].filter(Boolean),
      ),
    ) as number[];

    const farmers = await prisma.user.findMany({
      where: {
        deletedAt: null,
        role: { name: { equals: "FARMER", mode: "insensitive" } },
        OR: [
          {
            createdByUserId: {
              in: farmerOwnerIds.length ? farmerOwnerIds : [-1],
            },
          },
          { createdBy: { in: farmerOwnerIds.length ? farmerOwnerIds : [-1] } },
        ],
      },
      include: {
        role: { select: { id: true, name: true } },
        location: true,
      },
      take: 100,
      orderBy: { id: "desc" },
    });

    const [meetings, orders, targets] = await Promise.all([
      prisma.meeting.findMany({
        where: { createdById: userId },
        include: {
          meetingType: true,
          _count: { select: { attendances: true } },
        },
        take: 20,
        orderBy: { date: "desc" },
      }),
      prisma.order.findMany({
        where: { OR: [{ userId }, { createdBy: userId }] },
        take: 2000,
        orderBy: { createdAt: "desc" },
        select: {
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
          odooOrderId: true,
          invoiceDownloadUrl: true,
          createdAt: true,
          updatedAt: true,
          confirmedAt: true,
          cancelledAt: true,
          createdBy: true,
          confirmedBy: true,
          source: true,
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
        },
      }),
      prisma.target.findMany({
        where: { userId },
        orderBy: [{ month: "desc" }, { createdAt: "desc" }],
        take: 12,
      }),
    ]);

    const targetIds = targets.map((item) => item.id);
    const commissionLogs = targetIds.length
      ? await prisma.orderCommissionLog.findMany({
          where: { targetId: { in: targetIds } },
          orderBy: { createdAt: "desc" },
          take: 20,
        })
      : [];

    const fixedTarget =
      targets.find(
        (item) =>
          String(item.commissionType ?? item.targetType ?? "").toUpperCase() ===
            "FLAT" || Number(item.fixedReward ?? 0) > 0,
      ) ?? null;
    const percentTarget =
      targets.find(
        (item) =>
          String(item.commissionType ?? item.targetType ?? "").toUpperCase() ===
          "PERCENTAGE",
      ) ?? null;

    const monthlyTarget = {
      fixedTarget: Number(fixedTarget?.target ?? fixedTarget?.orderTarget ?? 0),
      fixedAchieved: Number(fixedTarget?.achievedTarget ?? 0),
      fixedReward: Number(
        fixedTarget?.fixedReward ?? fixedTarget?.incentiveEarned ?? 0,
      ),
      percentTarget: Number(
        percentTarget?.target ?? percentTarget?.orderTarget ?? 0,
      ),
      percentAchieved: Number(percentTarget?.achievedTarget ?? 0),
      commissionRate: Number(percentTarget?.commission ?? 0),
    };

    const totalCommission = commissionLogs.reduce(
      (sum, item) => sum + Number(item.earnedAmount ?? 0),
      Number(fixedTarget?.incentiveEarned ?? 0),
    );

    const allOrderItems = orders.flatMap((order: any) => order.items || []);
    const productIds = Array.from(
      new Set(allOrderItems.map((item: any) => Number(item.productId))),
    ).filter((id) => Number.isFinite(id) && id > 0);
    const variantIds = Array.from(
      new Set(allOrderItems.map((item: any) => Number(item.variantId))),
    ).filter((id) => Number.isFinite(id) && id > 0);
    const orderUserIds = Array.from(
      new Set(
        orders
          .map((order: any) => Number(order.userId))
          .filter((id: number) => Number.isFinite(id) && id > 0),
      ),
    );
    const adminIds = Array.from(
      new Set(
        orders
          .flatMap((order: any) => [order.createdBy, order.confirmedBy])
          .map((id: any) => Number(id))
          .filter((id: number) => Number.isFinite(id) && id > 0),
      ),
    );

    const [products, variants, orderUsers, admins] = await Promise.all([
      productIds.length
        ? prisma.product.findMany({
            where: { id: { in: productIds } },
            select: {
              id: true,
              name: true,
              hsnCode: true,
              brand: { select: { name: true } },
              category: { select: { name: true } },
            },
          })
        : Promise.resolve([]),
      variantIds.length
        ? prisma.productVariant.findMany({
            where: { id: { in: variantIds } },
            select: {
              id: true,
              sku: true,
              variantValues: { select: { attributeValue: true } },
            },
          })
        : Promise.resolve([]),
      orderUserIds.length
        ? prisma.user.findMany({
            where: { id: { in: orderUserIds } },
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
    const orderUserMap = new Map(orderUsers.map((u) => [u.id, u]));
    const adminMap = new Map(admins.map((a) => [a.id, a]));

    const detailedOrders = orders.map((order: any) => ({
      ...order,
      user: order.userId ? (orderUserMap.get(order.userId) ?? null) : null,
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
        const product = productMap.get(item.productId) as any;
        const variant = variantMap.get(item.variantId) as any;
        return {
          ...item,
          productName: product?.name ?? null,
          productBrand: product?.brand?.name ?? null,
          productCategory: product?.category?.name ?? null,
          hsnCode: product?.hsnCode ?? null,
          variantSku: variant?.sku ?? null,
          variantName:
            variant?.variantValues
              ?.map((vv: any) => vv.attributeValue?.name)
              .filter(Boolean)
              .join(", ") || null,
        };
      }),
    }));

    const response = {
      id: user.id,
      name: user.name,
      mobile: user.mobile,
      email: user.email,
      status: user.status,
      source: user.source,
      role: user.role,
      roleName: user.role?.name ?? null,
      employeeId: user.tempUserId ?? user.odooId ?? null,
      reportingManager:
        user.createdByUser?.name ?? parentBso?.name ?? parentDso?.name ?? null,
      zone: user.location?.block ?? null,
      region: user.location?.district ?? null,
      district: user.location?.district ?? null,
      state: user.location?.state ?? null,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
      location: user.location,
      assignedVillages: [user.location?.village].filter(Boolean),
      bankDetails: {
        accountName: user.userDetails?.accountHolder ?? null,
        accountNumber: user.userDetails?.accountNo ?? null,
        ifsc: user.userDetails?.ifsc ?? null,
        bankName: user.userDetails?.bankName ?? null,
        upiId: null,
      },
      parentBso: parentBso ? mapMember(parentBso) : null,
      parentDso: parentDso ? mapMember(parentDso) : null,
      monthlyTarget,
      totalCommission,
      commissions: commissionLogs.map((item) => ({
        id: item.id,
        month:
          targets.find((target) => target.id === item.targetId)?.month ??
          item.createdAt,
        type:
          targets.find((target) => target.id === item.targetId)
            ?.commissionType ?? null,
        orderValue: Number(item.orderAmount ?? 0),
        target: Number(
          targets.find((target) => target.id === item.targetId)?.target ?? 0,
        ),
        earned: Number(item.earnedAmount ?? 0),
        status: "PAID",
        date: item.createdAt,
      })),
      bsos: directBsos.map(mapMember),
      pps: uniquePps.map(mapMember),
      farmers: farmers.map(mapMember),
      meetings: meetings.map((item) => ({
        id: item.id,
        title: item.meetingType?.type ?? `Meeting #${item.id}`,
        type: item.meetingType?.type ?? null,
        attendeeCount: item._count?.attendances ?? 0,
        location:
          [item.village, item.block, item.district]
            .filter(Boolean)
            .join(", ") || null,
        outcome: null,
        date: item.date,
      })),
      productTrials: [],
      orders: detailedOrders,
      hierarchy: {
        showBsos: roleName === "DSO",
        showPps: ["DSO", "BSO", "BSC"].includes(roleName),
        showFarmers: ["DSO", "BSO", "BSC", "PP"].includes(roleName),
        showParentBso: roleName === "PP",
        showParentDso: ["PP", "BSO", "BSC"].includes(roleName),
      },
      orderCount: detailedOrders.length,
      totalOrderValue: detailedOrders.reduce(
        (sum, item) => sum + Number(item.totalAmount ?? 0),
        0,
      ),
      bsoCount: directBsos.length,
      ppCount: uniquePps.length,
      farmerCount: farmers.length,
      meetingCount: meetings.length,
      trialCount: 0,
    };

    return apiResponse(res, 200, response, "User info fetched successfully");
  } catch (error) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};

export const assignTelecaller = async (req: any, res: Response) => {
  try {
    const result = await telecallerAssign(req.body);
    apiResponse(res, result?.statusCode, result?.data, result?.msg);
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const verifyUser = async (req: any, res: Response) => {
  try {
    const userId = Number(req.params.id);

    if (!userId || Number.isNaN(userId)) {
      return apiResponse(res, 400, null, "Valid user id is required");
    }

    const result = await verifyUserAndUpdateOnboardingTarget(userId);
    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};

export const createDeliveryPartnerLmd = async (req: any, res: Response) => {
  try {
    const uploadedFiles = req.uploadedFiles ?? [];
    const uploadedFilesByField = req.uploadedFilesByField ?? {};
    const uploadedPanFile =
      uploadedFilesByField?.panFile?.[0] ??
      uploadedFilesByField?.pan_file?.[0] ??
      null;
    const uploadedAadhaarFile =
      uploadedFilesByField?.aadhaarFile?.[0] ??
      uploadedFilesByField?.adhar_file?.[0] ??
      null;

    const payload = {
      userId: req?.user?.userId,
      name: req.body?.name,
      email: req.body?.email,
      phone: req.body?.phone,
      pincode: req.body?.pincode,
      address: req.body?.address,
      state: req.body?.state,
      district: req.body?.district,
      block: req.body?.block,
      village: req.body?.village,
      lat: req.body?.lat ?? req.body?.latitude,
      long: req.body?.long ?? req.body?.lng ?? req.body?.longitude,
      weather: req.body?.weather,
      panNo: req.body?.pan_no ?? req.body?.panNo,
      aadhaarNo: req.body?.aadhar_no ?? req.body?.aadhaarNo,
      panFile:
        req.body?.pan_file ??
        req.body?.panFile ??
        uploadedPanFile ??
        uploadedFiles[0] ??
        null,
      aadhaarFile:
        req.body?.adhar_file ??
        req.body?.aadhaarFile ??
        uploadedAadhaarFile ??
        uploadedFiles[1] ??
        null,
      bankName: req.body?.bank_name ?? req.body?.bankName,
      accountNo: req.body?.account_no ?? req.body?.accountNo,
      ifscCode: req.body?.ifsc_code ?? req.body?.ifscCode,
      accountHolder: req.body?.account_holder ?? req.body?.accountHolder,
      source: req.body?.source,
    };

    const requiredFields = [
      "name",
      "phone",
      "pincode",
      "address",
      "state",
      "district",
      "panNo",
    ] as const;

    for (const field of requiredFields) {
      const value = (payload as any)[field];
      if (value === undefined || value === null || value === "") {
        return apiResponse(res, 400, null, `${field} is required`);
      }
    }

    const result = await createLmdDeliveryPartner(payload);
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
