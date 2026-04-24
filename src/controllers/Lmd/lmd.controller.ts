import { Response } from "express";
import type { Express } from "express";
import {
  getDashboardService,
  getProfileLmd,
  updateProfile,
  getOrders,
  getOrderDetails,
  verifyPickupOtpService,
  updateOrderStatusByLmdService,
  getCashSettlementListService,
  createCashSettlementService,
  uploadSettlementReceiptFromJson,
  getCashSettlementHistoryService,
  getDeliveryBoySettlementListService,
  getLmdCancelReasonLists,
  generateLmdOrderQrService,
  deleteLmdUser,
  checkCashSettlementService,
  getFarmerSurveyService,
  createFarmerSurveyService,
} from "../../services/lmd/lmd.service";
import { apiResponse } from "../../config/helper";
import { prisma } from "../../prisma";
import {
  reverseGeocode,
  upsertUserLocation,
} from "../../services/userProfile.service";

/** `POST /lmd/updatelocation` — same payload as app location update (`body.lat`, `body.long`, `body.address` or flat). */
export const updateLmdLocation = async (req: any, res: Response) => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      return apiResponse(res, 401, null, "Unauthorized");
    }

    const raw =
      req.body?.body != null && typeof req.body.body === "object"
        ? req.body.body
        : req.body;

    const latRaw = raw?.lat;
    const longRaw = raw?.long ?? raw?.lng;

    if (latRaw === undefined || longRaw === undefined) {
      return apiResponse(res, 400, null, "lat and long are required");
    }

    const lat = Number(latRaw);
    const long = Number(longRaw);

    if (!Number.isFinite(lat) || !Number.isFinite(long)) {
      return apiResponse(res, 400, null, "Invalid lat/long");
    }

    const addressStr = String(raw?.address ?? "").trim();

    const geo = await reverseGeocode(lat, long);

    const result = await upsertUserLocation({
      userId: Number(userId),
      lat,
      long,
      fullAddress: addressStr || geo.fullAddress || undefined,
      state: geo.state ?? undefined,
      district: geo.district ?? undefined,
      pin: geo.pin ?? undefined,
    });

    return apiResponse(res, result.statusCode, null, result.msg);
  } catch (_error: unknown) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};

export const getDashboard = async (req: any, res: Response): Promise<void> => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      apiResponse(res, 401, null, "Authorization required");
      return;
    }
    const result = await getDashboardService({
      ...req.query,
      userId: Number(userId),
    });
    if (!result.status) {
      apiResponse(res, result.statusCode, result.data, result.msg);
      return;
    }
    res.status(200).json({
      status: true,
      message: result.msg,
      data: result.data,
    });
    return;
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const getProfile = async (req: any, res: Response) => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      return res.status(401).json({
        status: false,
        statusCode: 401,
        data: null,
        msg: "Unauthorized. Please login again.",
      });
    }
    const result = await getProfileLmd(userId);
    if (result.statusCode >= 200 && result.statusCode < 300) {
      return res.status(result.statusCode).json(result.data);
    }
    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const getOrdersList = async (req: any, res: Response) => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      return res.status(401).json({
        status: false,
        statusCode: 401,
        data: null,
        msg: "Unauthorized. Please login again.",
      });
    }
    const result = await getOrders({
      ...req.query,
      ...(req.body && typeof req.body === "object" ? req.body : {}),
      userId: Number(userId),
    });
    if (result.statusCode >= 200 && result.statusCode < 300) {
      const ok = result.data as {
        list: unknown[];
        live: Record<string, string>;
        meta: {
          total: number;
          page: number;
          limit: number;
          totalPages: number;
        };
      };
      return res.status(result.statusCode).json({
        status: true,
        message: result.msg,
        data: ok.list,
        live: ok.live,
      });
    }
    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const getOrderDetail = async (req: any, res: Response) => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      return res.status(401).json({
        status: false,
        statusCode: 401,
        data: null,
        msg: "Unauthorized. Please login again.",
      });
    }

    const orderId = Number(
      req.body?.order_id ?? req.body?.orderId ?? req.body?.id,
    );

    if (!orderId || Number.isNaN(orderId)) {
      return res.status(400).json({
        status: false,
        statusCode: 400,
        data: null,
        msg: "Valid order_id is required in body",
      });
    }

    const result = await getOrderDetails(Number(userId), orderId);
    if (result.statusCode >= 200 && result.statusCode < 300) {
      return res.status(result.statusCode).json(result.data);
    }
    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const profileUpdate = async (req: any, res: Response) => {
  try {
    const id = req.user?.userId;

    if (!id) {
      return res.status(401).json({
        status: false,
        statusCode: 401,
        data: null,
        msg: "Unauthorized. Please login again.",
      });
    }

    const files = req.files as Record<string, Express.Multer.File[]>;

    let location = req.body.location;
    let productDetails = req.body.productDetails;

    if (typeof location === "string") {
      location = JSON.parse(location);
    }

    if (typeof productDetails === "string") {
      productDetails = JSON.parse(productDetails);
    }

    const body = {
      name: req.body.name,
      email: req.body.email,
      mobile: req.body.mobile,
      source: req.body.source,

      location,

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

      lmd: {
        licenseNo: productDetails?.licenseNo,
        vehicleNo: productDetails?.vehicleNo,
      },
    };

    const result = await updateProfile(id, body);

    apiResponse(res, result?.statusCode, null, result?.msg);
  } catch (error: any) {
    return res.status(500).json({
      status: false,
      statusCode: 500,
      data: null,
      msg: error.message,
    });
  }
};

export const verifyPickupOtp = async (req: any, res: Response) => {
  try {
    const userId = req.user?.userId;
    const orderId = Number(req.body?.orderId);
    const otp = req.body?.otp;

    if (!userId) {
      return res.status(401).json({
        status: false,
        statusCode: 401,
        data: null,
        msg: "Unauthorized. Please login again.",
      });
    }

    const result = await verifyPickupOtpService({
      lmdUserId: Number(userId),
      orderId,
      otp,
    });
    apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const updateOrderStatus = async (req: any, res: Response) => {
  try {
    const userId = req.user?.userId;
    const orderId = Number(req.body?.orderId ?? req.body?.order_id);
    const status = req.body?.status;
    const reason = req.body?.reason;
    const type = req.body?.type;
    const date = req.body?.date;
    const slot = req.body?.slot;

    if (!userId) {
      return res.status(401).json({
        status: false,
        statusCode: 401,
        data: null,
        msg: "Unauthorized. Please login again.",
      });
    }

    const result = await updateOrderStatusByLmdService({
      lmdUserId: Number(userId),
      orderId,
      status,
      reason,
      type,
      date,
      slot,
    });
    return res
      .status(result.statusCode)
      .json(result.data ?? { status: false, message: result.msg });
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

const parseLmdQueryString = (val: unknown): string | undefined => {
  if (val == null) return undefined;
  if (typeof val === "string") {
    const t = val.trim();
    return t === "" ? undefined : t;
  }
  if (Array.isArray(val) && val.length > 0 && typeof val[0] === "string") {
    const t = val[0].trim();
    return t === "" ? undefined : t;
  }
  if (typeof val === "number" && Number.isFinite(val)) {
    return String(val);
  }
  return undefined;
};

export const getCashSettlementList = async (req: any, res: Response) => {
  try {
    const userId = req.user?.userId;

    if (!userId) {
      return res.status(401).json({
        status: false,
        message: "Unauthorized. Please login again.",
      });
    }

    const result = await getCashSettlementListService(Number(userId), {
      status: parseLmdQueryString(req.query?.status),
      search: parseLmdQueryString(req.query?.search),
    });

    if (!result.status || result.statusCode !== 200 || !result.data) {
      return res.status(result.statusCode).json({
        status: false,
        message: result.msg ?? "Request failed",
      });
    }

    return res.status(200).json({
      status: true,
      message: result.msg,
      list_count: result.data.list_count,
      data: result.data.items,
      todays_order: result.data.todays_order,
    });
  } catch (error) {
    return res.status(500).json({
      status: false,
      message: "Internal server error",
    });
  }
};

/** Merge `{ body: { order_ids, type, reciept } }` (RN) with top-level fields. */
const mergeLmdCashSettlementBody = (reqBody: any): any => {
  if (!reqBody || typeof reqBody !== "object") return {};
  const inner = reqBody.body;
  if (inner != null && typeof inner === "object" && !Array.isArray(inner)) {
    return { ...reqBody, ...inner };
  }
  return reqBody;
};

/** Laravel `POST /cash-settlement` — cashSettlementAmount */
export const createCashSettlement = async (req: any, res: Response) => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      return res.status(401).json({
        status: false,
        message: "Unauthorized. Please login again.",
      });
    }

    const effective = mergeLmdCashSettlementBody(req.body);

    const files = req.files as Record<string, Express.Multer.File[]> | undefined;
    const byField = req.uploadedFilesByField;
    const rawOrderIds =
      effective?.order_ids ??
      effective?.orderIds ??
      effective?.["order_ids[]"];

    const proofFieldOrder = ["reciept", "image", "screenshot"] as const;
    let recieptPath: string | null = null;
    for (const name of proofFieldOrder) {
      const fromMulter = files?.[name]?.[0]?.path;
      if (fromMulter && String(fromMulter).trim()) {
        recieptPath = fromMulter;
        break;
      }
      const fromS3 = byField?.[name]?.[0];
      if (fromS3 && String(fromS3).trim()) {
        recieptPath = fromS3;
        break;
      }
    }
    if (!recieptPath?.trim()) {
      const single = req.file as Express.Multer.File | undefined;
      if (single?.path && String(single.path).trim()) recieptPath = single.path;
    }
    if (!recieptPath?.trim()) {
      const fromJson = await uploadSettlementReceiptFromJson(effective?.reciept);
      if (fromJson) recieptPath = fromJson;
    }

    const result = await createCashSettlementService({
      lmdUserId: Number(userId),
      orderIds: rawOrderIds,
      type: effective?.type ?? null,
      reciept: recieptPath,
    });

    return res.status(result.statusCode).json({
      status: result.status,
      message: result.msg,
      data: result.data,
    });
  } catch (error) {
    return res.status(500).json({
      status: false,
      message: "Internal server error",
      data: "",
    });
  }
};

export const getCashSettlementHistory = async (req: any, res: Response) => {
  try {
    const userId = req.user?.userId;

    if (!userId) {
      return res.status(401).json({
        status: false,
        message: "Unauthorized. Please login again.",
      });
    }

    const result = await getCashSettlementHistoryService(Number(userId));

    return res.status(result.statusCode).json({
      status: result.status,
      message: result.msg,
      data: result.data,
    });
  } catch (error) {
    return res.status(500).json({
      status: false,
      message: "Internal server error",
    });
  }
};

/** Laravel `GET /cash-settlement` — `delivery_boy_settlements` */
export const getDeliveryBoyCashSettlement = async (req: any, res: Response) => {
  try {
    const userId = req.user?.userId;

    if (!userId) {
      return res.status(401).json({
        status: false,
        message: "Unauthorized. Please login again.",
      });
    }

    const result = await getDeliveryBoySettlementListService(Number(userId), {
      status:
        typeof req.query?.status === "string" ? req.query.status : undefined,
      search:
        typeof req.query?.search === "string" ? req.query.search : undefined,
    });

    if (!result.status || result.statusCode !== 200 || !result.data) {
      return res.status(result.statusCode).json({
        status: false,
        message: result.msg ?? "Request failed",
      });
    }

    return res.status(200).json({
      status: true,
      message: result.msg,
      list_count: result.data.list_count,
      data: result.data.items,
    });
  } catch (error) {
    return res.status(500).json({
      status: false,
      message: "Internal server error",
    });
  }
};

export const getCancelReason = async (_req: any, res: Response) => {
  try {
    const { cancelReasons, rejectReasons } = getLmdCancelReasonLists();
    return res.status(200).json({
      status: true,
      message: "Cancel Reason list retrieved",
      data: cancelReasons,
      "reject-list": rejectReasons,
    });
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const getRejectList = async (_req: any, res: Response) => {
  try {
    const { rejectReasons } = getLmdCancelReasonLists();
    return res.status(200).json({
      status: true,
      message: "Reject Reason list retrieved",
      data: rejectReasons,
    });
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const generateLmdQr = async (req: any, res: Response) => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      return res.status(401).json({
        status: false,
        statusCode: 401,
        data: null,
        msg: "Unauthorized. Please login again.",
      });
    }

    const orderId = Number(req.params.id);
    if (!orderId || Number.isNaN(orderId)) {
      return res.status(400).json({
        status: false,
        statusCode: 400,
        data: null,
        msg: "Valid order id is required",
      });
    }

    const result = await generateLmdOrderQrService(Number(userId), orderId);
    if (result.status) {
      const ok = result as {
        status: true;
        msg: string;
        data: string;
        qr_image_url: string;
      };
      return res.status(200).json({
        status: true,
        message: ok.msg,
        data: ok.data ?? "",
        qr_image_url: ok.qr_image_url,
      });
    }
    return apiResponse(res, result.statusCode, null, result.msg);
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

/** Laravel `POST /check-settlement` — CheckCashSettlement */
export const checkCashSettlement = async (req: any, res: Response) => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      return res.status(401).json({
        status: false,
        message: "Unauthorized. Please login again.",
      });
    }

    const orderIds = req.body?.order_ids;

    const result = await checkCashSettlementService(
      Number(userId),
      Array.isArray(orderIds) ? orderIds : [],
    );

    if (!result.status) {
      return res.status(result.statusCode).json({
        status: false,
        message: result.msg,
        data: result.data,
      });
    }

    return res.status(200).json({
      status: true,
      message: result.msg,
      data: result.data,
    });
  } catch (error) {
    return res.status(500).json({
      status: false,
      message: "Internal server error",
    });
  }
};

export const deletelmdById = async (req: any, res: Response) => {
  try {
    const loginUserId = req?.user?.userId;

    if (!loginUserId) {
      apiResponse(res, 401, null, "Authorization required");
      return;
    }

    const lmdUser = await prisma.user.findFirst({
      where: {
        id: loginUserId,
        deletedAt: null,
      },
      select: { id: true },
    });

    if (!lmdUser) {
      apiResponse(res, 404, null, "Lmd not found");
      return;
    }

    await deleteLmdUser(loginUserId);
    apiResponse(res, 200, null, "Lmd deleted successfully");
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

/** Laravel `GET /farmer-survey/{id}` — FarmerServey */
export const getFarmerSurvey = async (req: any, res: Response) => {
  try {
    const orderId = Number(req.params?.id);
    if (!Number.isFinite(orderId) || orderId <= 0) {
      return res.status(400).json({
        status: false,
        message: "Valid order id is required",
      });
    }

    const result = await getFarmerSurveyService(orderId);

    return res.status(result.statusCode).json({
      status: result.status,
      message: result.msg,
      data: result.data,
    });
  } catch (error) {
    return res.status(500).json({
      status: false,
      message: "Internal server error",
    });
  }
};

/** Laravel `POST /create-farmer-survey` — FarmerServeyPostData */
export const createFarmerSurvey = async (req: any, res: Response) => {
  try {
    const result = await createFarmerSurveyService(req.body);

    return res.status(result.statusCode).json({
      status: result.status,
      message: result.msg,
      data: result.data,
    });
  } catch (error) {
    return res.status(500).json({
      status: false,
      message: "Internal server error",
      data: null,
    });
  }
};
