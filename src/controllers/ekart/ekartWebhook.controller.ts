import { Request, Response } from "express";
import { apiResponse } from "../../config/helper";
import { processEkartTrackUpdatedWebhook } from "../../services/ekart/ekartWebhook.service";

/** Ekart `track-updated` — no shared-secret gate (URL is public; protect at network/WAF if needed). */
export const ekartTrackUpdatedWebhook = async (req: Request, res: Response) => {
  try {
    const result = await processEkartTrackUpdatedWebhook(req.body ?? {});
    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (_error: any) {
    return apiResponse(res, 500, null, "Internal Server Error");
  }
};
