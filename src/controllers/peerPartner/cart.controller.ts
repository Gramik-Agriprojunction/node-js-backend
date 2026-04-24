import { Response } from "express";
import { apiResponse } from "../../config/helper";
import {
  addToCartPeerPartnerService,
  getCartPeerPartnerService,
  updateCartItemPeerPartnerService,
  removeCartItemPeerPartnerService,
} from "../../services/peerPartner/cart.service";

export const addToCart = async (req: any, res: Response): Promise<void> => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      apiResponse(res, 401, null, "Authorization required");
      return;
    }

    const { variantId, farmer } = req.body ?? {};

    if (!variantId) {
      apiResponse(res, 400, null, "variantId is required");
      return;
    }

    if (!Array.isArray(farmer) || farmer.length === 0) {
      apiResponse(res, 400, null, "farmer array is required and must not be empty");
      return;
    }

    const result = await addToCartPeerPartnerService({
      userId: Number(userId),
      variantId: Number(variantId),
      farmers: farmer.map((f: any) => ({
        farmerId: Number(f.farmer_id),
        quantity: Number(f.quantity),
      })),
    });

    apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const getCart = async (req: any, res: Response): Promise<void> => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      apiResponse(res, 401, null, "Authorization required");
      return;
    }

    const paymentMethod = String(req.query?.paymentMethod ?? "")
      .trim()
      .toLowerCase();
    const isOnlinePayment = paymentMethod === "online";
    const addressRadioRaw = String(
      req.query?.address_radio ?? req.query?.addressRadio ?? "",
    ).trim();

    const result = await getCartPeerPartnerService(
      Number(userId),
      isOnlinePayment,
      addressRadioRaw || undefined,
    );
    apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const updateCartItem = async (req: any, res: Response): Promise<void> => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      apiResponse(res, 401, null, "Authorization required");
      return;
    }

    const { itemId, action } = req.body ?? {};
    if (itemId == null || itemId === "") {
      apiResponse(res, 400, null, "itemId is required");
      return;
    }

    const actionNorm = (action ?? "").toString().toLowerCase();
    if (actionNorm !== "plus" && actionNorm !== "minus") {
      apiResponse(res, 400, null, "action must be plus or minus");
      return;
    }

    const result = await updateCartItemPeerPartnerService(
      Number(itemId),
      actionNorm as "plus" | "minus",
      Number(userId),
    );
    apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const removeCartItem = async (req: any, res: Response): Promise<void> => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      apiResponse(res, 401, null, "Authorization required");
      return;
    }

    const itemId = Number(req.params.id);
    if (!itemId) {
      apiResponse(res, 400, null, "Item ID is required");
      return;
    }

    const result = await removeCartItemPeerPartnerService(itemId, Number(userId));
    apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

