import { Request, Response } from "express";
import { apiResponse } from "../../config/helper";
import { createOrUpdatePaymentMethod } from "../../services/paymentMethod.service";

export const upsertPaymentMethod = async (req: Request, res: Response) => {
  try {
    const { id, name, code, description, status, image } = req.body ?? {};

    const result = await createOrUpdatePaymentMethod({
      id: id ? Number(id) : undefined,
      name,
      code,
      description,
      status,
      image: image ? Number(image) : undefined,
    });

    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error) {
        return apiResponse(res, 500, null, "Internal Server Error");
  }
};
