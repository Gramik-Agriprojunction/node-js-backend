import { Request, Response } from "express";
import { apiResponse } from "../config/helper";
import { prisma } from "../prisma";

/**
 * Public webhook-style endpoint (Laravel: POST /api/ivr-call-log).
 * Static → new row in ivr_marketing_calls; dynamic → upsert ivr_ofd_calls by order_id.
 */
export const ivrCallLogController = async (req: Request, res: Response) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const type = String(body.type ?? "");

    if (type === "dynamic") {
      const orderId = String(body.order_id ?? "").trim();
      const phone = String(body.phone ?? "").trim();
      const leadid = body.leadid != null ? String(body.leadid).trim() : "";
      if (!orderId || !phone || !leadid) {
        return apiResponse(res, 400, null, "order_id, phone, and leadid are required");
      }
      const dtmf =
        body.dtmf === null || body.dtmf === undefined || body.dtmf === ""
          ? null
          : String(body.dtmf);

      await prisma.ivrOfdCall.upsert({
        where: { orderId },
        create: { orderId, phone, dtmf, leadid },
        update: { phone, dtmf, leadid },
      });
      return apiResponse(res, 200, null, "IVR call log saved successfully");
    }

    if (type === "static") {
      const phone = String(body.phone ?? "").trim();
      const leadid = body.leadid != null ? String(body.leadid).trim() : "";
      if (!phone || !leadid) {
        return apiResponse(res, 400, null, "phone and leadid are required");
      }
      const dtmf =
        body.dtmf === null || body.dtmf === undefined || body.dtmf === ""
          ? null
          : String(body.dtmf);
      const callDurationRaw = body.call_duration;
      const callDurationParsed =
        callDurationRaw === null || callDurationRaw === undefined || callDurationRaw === ""
          ? null
          : Number(callDurationRaw);
      const campaignName =
        body.campaign_name != null && String(body.campaign_name).trim() !== ""
          ? String(body.campaign_name).trim()
          : null;

      await prisma.ivrMarketingCall.create({
        data: {
          phone,
          leadid,
          dtmf,
          callDuration:
            typeof callDurationParsed === "number" && Number.isFinite(callDurationParsed)
              ? callDurationParsed
              : null,
          campaignName,
        },
      });
      return apiResponse(res, 200, null, "IVR call log saved successfully");
    }

    return apiResponse(res, 400, null, 'type must be "static" or "dynamic"');
  } catch (e) {
    return apiResponse(
      res,
      500,
      null,
      e instanceof Error ? e.message : "IVR call log failed",
    );
  }
};
