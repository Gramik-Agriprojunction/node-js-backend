import { Request, Response } from "express";
import {
  calculateOrder,
  placeOrder,
  directCheckout,
  getUserOrdersApp as getUserOrdersService,
  getOrderDetail as getOrderDetailService,
  updateOrderStatusService,
} from "../../services/order.service";
import {
  getDarkStoreOrderListService,
  getDarkStoreOrderDetailService,
  updateDarkStoreOrderStatusService,
} from "../../services/darkStoreOrder.service";
import { createDarkStoreWalkInOrderService } from "../../services/darkStoreWalkInOrder.service";
import { fetchAndUpdateRazorpayPayment } from "../../services/payment.service";
import { apiResponse } from "../../config/helper";

const UPI_OBJECT = {
  PayToName: "AGRIPROJUNCTION VENTURES PRIVATE LIMITED",
  bankingName: "AGRIPROJUNCTION VENTURES PRIVATE LIMITED",
  UPIID: "agriprojunctionventu.62264100@hdfcbank",
};

export const createOrder = async (req: any, res: Response) => {
  try {
    const userId = req?.user?.userId;

    if (!userId) {
      return apiResponse(res, 401, null, "Unauthorized");
    }

    const addressId = req.body.address_id ?? req.body.addressId;
    const paymentMode = req.body.payment_mode ?? req.body.paymentMode;

    if (!addressId || !paymentMode) {
      return apiResponse(res, 400, null, "Address and payment mode required");
    }

    const isOnline = String(paymentMode).toLowerCase() === "online";
    const paymentInfo =
      isOnline
        ? (req.body.paymentInfo ?? req.body.payment_info ?? "").toString().trim()
        : undefined;

    const cartId = req.body.cartId ?? req.body.cart_id ?? undefined;

    const result = await placeOrder({
      userId: Number(userId),
      addressId: Number(addressId),
      paymentMode,
      ...(paymentInfo && { paymentInfo }),
      ...(cartId != null && { cartId: Number(cartId) }),
    });

    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
        return apiResponse(res, 500, null, "Internal Server Error");
  }
};

export const orderCalculate = async (req: any, res: Response) => {
  const userId = req.user.userId;
  const { addressId, couponCode, cartId, items } = req.body;

  const result = await calculateOrder({
    userId,
    cartId,
    items,
    couponCode,
    addressId,
  });

  return apiResponse(res, result.statusCode, result.data, result.msg);
};

export const checkoutDirect = async (req: any, res: Response) => {
  try {
    const userId = req.user.userId;
    const { addressId, paymentMode, items, couponCode } = req.body;

    const result = await directCheckout({
      userId,
      addressId,
      paymentMode,
      items,
      couponCode,
    });
    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
        return apiResponse(res, 500, null, "Internal Server Error");
  }
};

export const getOrders = async (req: any, res: Response) => {
  try {
    const userId = req.user.userId;
    const status =
      (req.query.status ?? req.query.Status ?? req.query.filter ?? "")
        ?.toString()
        ?.trim() || undefined;
    const result = await getUserOrdersService(Number(userId), status);
    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
        return apiResponse(res, 500, null, "Internal Server Error");
  }
};

/** Same response shape as GET /order/list; target user via query `user_id` or `userId`. */
export const getOrdersByUserId = async (req: any, res: Response) => {
  try {
    const raw = req.query?.user_id ?? req.query?.userId;
    const n = Number(String(raw ?? "").trim());
    if (!Number.isFinite(n) || n <= 0) {
      return apiResponse(
        res,
        400,
        null,
        "user_id is required and must be a positive number",
      );
    }
    const status =
      (req.query.status ?? req.query.Status ?? req.query.filter ?? "")
        ?.toString()
        ?.trim() || undefined;
    const result = await getUserOrdersService(n, status);
    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    return apiResponse(res, 500, null, "Internal Server Error");
  }
};

export const getOrderDetails = async (req: any, res: Response) => {
  try {
    const userId = req.user.userId;
    const { id } = req.params;
    const result = await getOrderDetailService(Number(userId), Number(id));
    const nextData =
      result?.data && typeof result.data === "object" ? result.data : {};
    return apiResponse(
      res,
      result.statusCode,
      { ...nextData, upi_object: UPI_OBJECT },
      result.msg,
    );
  } catch (error: any) {
        return apiResponse(res, 500, null, "Internal Server Error");
  }
};

export const updateStatus = async (req: any, res: Response) => {
  try {
    const { order_id, status, reason } = req.body;
    const orderId = order_id || req.body.orderId;

    if (!orderId || !status) {
      return apiResponse(res, 400, null, "Order ID and status are required");
    }

    const result = await updateOrderStatusService(Number(orderId), status, reason);
    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
        return apiResponse(res, 500, null, "Internal Server Error");
  }
};

export const getPaymentInfo = async (req: any, res: Response) => {
  try {
    const userId = req?.user?.userId;
    if (!userId) {
      return apiResponse(res, 401, null, "Unauthorized");
    }

    const { payment_info, order_id } = req.body ?? {};
    const paymentInfo = payment_info ?? req.body?.paymentInfo;
    const orderId = order_id ?? req.body?.orderId;

    if (!paymentInfo) {
      return apiResponse(res, 400, null, "payment_info is required");
    }

    const result = await fetchAndUpdateRazorpayPayment({
      userId: Number(userId),
      paymentId: String(paymentInfo),
      orderId: orderId ? Number(orderId) : undefined,
    });

    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
        return apiResponse(res, 500, null, "Internal Server Error");
  }
};

export const getCancelReasons = async (_req: Request, res: Response) => {
  try {
    const reasons = [
      {  reason: "Ordered by mistake" },
      {  reason: "Found a better price elsewhere" },
      {  reason: "Delivery is taking too long" },
      {  reason: "Shipping address is incorrect" },
      {  reason: "Need to change products in order" },
      {  reason: "Payment issue" },
      {  reason: "Duplicate order placed" },
      {  reason: "No longer needed" },
      {  reason: "Quality concern before delivery" },
      {  reason: "Other" },
    ];

    return apiResponse(res, 200, reasons, "Cancel reasons fetched successfully");
  } catch (error: any) {
        return apiResponse(res, 500, null, "Internal Server Error");
  }
};

export const getDarkStoreOrders = async (req: any, res: Response) => {
  try {
    const userId = req?.user?.userId;
    if (!userId) {
      return apiResponse(res, 401, null, "Unauthorized");
    }
    const page = parseInt(String(req.query?.page ?? "1"), 10);
    const limit = parseInt(String(req.query?.limit ?? "20"), 10);
    const result = await getDarkStoreOrderListService(Number(userId), {
      status: req.query?.status?.toString(),
      search: req.query?.search?.toString(),
      page: Number.isFinite(page) && page > 0 ? page : 1,
      limit: Number.isFinite(limit) && limit > 0 ? limit : 20,
    });
    if (!result.status) {
      return res.status(result.statusCode).json({
        message: result.msg,
        status: false,
        data: result.data,
        count: result.count,
      });
    }
    return res.status(result.statusCode).json({
      message: result.msg,
      status: true,
      data: result.data,
      count: result.count,
    });
  } catch (error: any) {
        return apiResponse(res, 500, null, "Internal Server Error");
  }
};

export const getDarkStoreOrderDetails = async (req: any, res: Response) => {
  try {
    const userId = req?.user?.userId;
    if (!userId) {
      return apiResponse(res, 401, null, "Unauthorized");
    }
    const orderId = Number(req?.params?.id);
    if (!orderId || Number.isNaN(orderId)) {
      return apiResponse(res, 400, null, "Valid order id is required");
    }

    const result = await getDarkStoreOrderDetailService(
      orderId,
      Number(userId),
    );
    if (!result.status) {
      return res.status(result.statusCode).json({
        status: false,
        message: result.msg,
      });
    }
    return res.status(200).json({
      status: true,
      message: result.msg,
      data: result.data,
    });
  } catch (error: any) {
        return apiResponse(res, 500, null, "Internal Server Error");
  }
};

export const updateDarkStoreOrderStatus = async (req: any, res: Response) => {
  try {
    const confirmedByUserId = Number(req?.user?.userId);
    if (!confirmedByUserId || Number.isNaN(confirmedByUserId)) {
      return apiResponse(res, 401, null, "Unauthorized");
    }

    const orderId =
      Number(req?.body?.order_id ?? req?.body?.orderId ?? req?.body?.id);
    const status = req?.body?.status;
    const reason = req?.body?.reason;

    const result = await updateDarkStoreOrderStatusService({
      orderId,
      status,
      reason,
      confirmedByUserId,
    });

    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
        return apiResponse(res, 500, null, "Internal Server Error");
  }
};

export const createDarkStoreWalkInOrder = async (req: any, res: Response) => {
  try {
    const darkStoreUserId = req?.user?.userId;
    if (!darkStoreUserId) {
      return apiResponse(res, 401, null, "Unauthorized");
    }

    const b = req.body ?? {};
    const itemsRaw = b.items ?? b.line_items;
    const items = Array.isArray(itemsRaw)
      ? itemsRaw.map((row: any) => ({
          productId: Number(row.product_id ?? row.productId),
          variantId: Number(row.variant_id ?? row.variantId),
          quantity: Number(row.quantity),
        }))
      : [];
    if (
      items.some(
        (i) =>
          !Number.isFinite(i.productId) ||
          !Number.isFinite(i.variantId) ||
          !Number.isFinite(i.quantity),
      )
    ) {
      return apiResponse(
        res,
        400,
        null,
        "Each item needs valid product_id, variant_id, and quantity",
      );
    }

    const lngRaw = b.lng ?? b.long ?? b.longitude;
    const latRaw = b.lat ?? b.latitude;
    const toCoord = (v: unknown): number | undefined => {
      if (v == null || v === "") return undefined;
      const n = Number(v);
      return Number.isFinite(n) ? n : undefined;
    };

    const result = await createDarkStoreWalkInOrderService({
      darkStoreUserId: Number(darkStoreUserId),
      farmerName: String(b.farmer_name ?? b.farmerName ?? "").trim(),
      farmerMobile: b.farmer_mobile ?? b.farmerMobile,
      address: b.address,
      lat: toCoord(latRaw),
      lng: toCoord(lngRaw),
      long: b.long,
      city: b.city,
      state: b.state,
      stateName: b.state_name ?? b.stateName,
      district: b.district,
      pinCode: b.pin_code ?? b.pinCode,
      pin_code: b.pin_code,
      items,
      paymentMode: b.payment_mode ?? b.paymentMode,
      couponCode: b.coupon_code ?? b.couponCode ?? null,
    });

    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
        return apiResponse(res, 500, null, "Internal Server Error");
  }
};
