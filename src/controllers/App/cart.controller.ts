import { Request, Response } from "express";
import * as cartService from "../../services/cart.service";
import {
  addToCartPeerPartnerService,
  getCartPeerPartnerService,
  isPPUser,
} from "../../services/peerPartner/cart.service";

const UPI_OBJECT = {
  PayToName: "AGRIPROJUNCTION VENTURES PRIVATE LIMITED",
  bankingName: "AGRIPROJUNCTION VENTURES PRIVATE LIMITED",
  UPIID: "agriprojunctionventu.62264100@hdfcbank",
};

export const addToCart = async (req: any, res: Response) => {
  try {
    const userId = req?.user?.userId;
    if (!userId) {
      return res.status(401).json({
        status: false,
        statusCode: 401,
        msg: "Authorization required",
        data: null,
      });
    }
    const { variantId, farmer, quantity } = req.body ?? {};
    const pp = await isPPUser(Number(userId));

    if (pp) {
      if (variantId == null || variantId === "") {
        return res.status(400).json({
          status: false,
          statusCode: 400,
          msg: "variantId is required",
          data: null,
        });
      }
      if (!Array.isArray(farmer) || farmer.length === 0) {
        return res.status(400).json({
          status: false,
          statusCode: 400,
          msg: "farmer is required: send a non-empty array of { farmer_id, quantity }",
          data: null,
        });
      }

      const farmers = farmer.map((f: any) => ({
        farmerId: Number(f?.farmer_id ?? f?.farmerId),
        quantity: Number(f?.quantity),
      }));

      const result = await addToCartPeerPartnerService({
        userId: Number(userId),
        variantId: Number(variantId),
        farmers,
      });

      return res.status(result.statusCode).json(result);
    }

    // Non-PP flow: `variantId` + `quantity` required, otherwise Prisma throws.
    if (variantId == null || variantId === "" || !Number.isFinite(Number(variantId))) {
      return res.status(400).json({
        status: false,
        statusCode: 400,
        msg: "variantId is required",
        data: null,
      });
    }
    if (quantity == null || !Number.isFinite(Number(quantity))) {
      return res.status(400).json({
        status: false,
        statusCode: 400,
        msg: "Invalid quantity",
        data: null,
      });
    }

    if (Array.isArray(farmer) && farmer.length > 0) {
      return res.status(400).json({
        status: false,
        statusCode: 400,
        msg: "farmer array is only allowed for peer partner (PP/BSO/DSO) users",
        data: null,
      });
    }

    const result = await cartService.addToCart({
      userId: Number(userId),
      variantId: Number(variantId),
      quantity: Number(quantity),
    });

    return res.status(result.statusCode).json(result);
  } catch (error) {
        return res.status(500).json({
      status: false,
      statusCode: 500,
      msg: "Internal Server Error",
      data: null,
    });
  }
};

export const getCart = async (req: any, res: Response) => {
  try {
    const userId = req.user?.userId;
    const paymentMethod = String(req.query?.paymentMethod ?? "")
      .trim()
      .toLowerCase();
    const isOnlinePayment = paymentMethod === "online";
    const addressRadioRaw = String(
      req.query?.address_radio ?? req.query?.addressRadio ?? "",
    ).trim();

    if (!userId) {
      return res.status(401).json({
        status: false,
        statusCode: 401,
        msg: "Authorization required",
        data: null,
      });
    }

    const usePpCart = await isPPUser(Number(userId));
    const result = usePpCart
      ? await getCartPeerPartnerService(
          Number(userId),
          isOnlinePayment,
          addressRadioRaw || undefined,
        )
      : await cartService.getCart(userId, { isOnlinePayment });

    const nextData =
      result?.data && typeof result.data === "object" ? result.data : {};
    return res.status(result.statusCode).json({
      ...result,
      data: { ...nextData, upi_object: UPI_OBJECT },
    });
  } catch (error) {
        return res.status(500).json({
      status: false,
      statusCode: 500,
      msg: "Internal Server Error",
      data: null,
    });
  }
};

export const updateCartItem = async (req: any, res: Response) => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      return res.status(401).json({
        status: false,
        statusCode: 401,
        msg: "Unauthorized",
        data: null,
      });
    }
    const { itemId, action } = req.body;
    if (itemId == null || itemId === "") {
      return res.status(400).json({
        status: false,
        statusCode: 400,
        msg: "itemId is required",
        data: null,
      });
    }
    const actionNorm = (action ?? "").toString().toLowerCase();
    if (actionNorm !== "plus" && actionNorm !== "minus") {
      return res.status(400).json({
        status: false,
        statusCode: 400,
        msg: "action must be plus or minus",
        data: null,
      });
    }
    const result = await cartService.updateCartItem(
      Number(itemId),
      actionNorm as "plus" | "minus",
      Number(userId),
    );
    return res.status(result.statusCode).json(result);
  } catch (error) {
        return res.status(500).json({
      status: false,
      statusCode: 500,
      msg: "Internal Server Error",
      data: null,
    });
  }
};

export const removeCartItem = async (req: Request, res: Response) => {
  try {
    const itemId = Number(req.params.id);

    const result = await cartService.removeCartItem(itemId);

    return res.status(result.statusCode).json(result);
  } catch (error) {
        return res.status(500).json({
      status: false,
      statusCode: 500,
      msg: "Internal Server Error",
      data: null,
    });
  }
};
