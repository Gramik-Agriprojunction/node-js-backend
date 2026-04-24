import fs from "fs";
import path from "path";
import { prisma } from "../../prisma";

import { adminTrackEkartShipmentService } from "../adminOrder.service";

type AllowedOrderStatus = "IN_TRANSIT" | "OUT_FOR_DELIVERY" | "DELIVERED";

const ekartLogFilePath = path.join(
  process.cwd(),
  "src",
  "logs",
  "ekart",
  "log.json",
);

const ensureLogFile = async () => {
  await fs.promises.mkdir(path.dirname(ekartLogFilePath), { recursive: true });
  try {
    await fs.promises.access(ekartLogFilePath, fs.constants.F_OK);
  } catch {
    await fs.promises.writeFile(ekartLogFilePath, "[]", "utf8");
  }
};

const appendEkartWebhookLog = async (payload: any) => {
  try {
    await ensureLogFile();
    const current = await fs.promises.readFile(ekartLogFilePath, "utf8");
    const parsed = JSON.parse(current || "[]");
    const logs = Array.isArray(parsed) ? parsed : [];

    logs.push({
      timestamp: new Date().toISOString(),
      payload,
    });

    await fs.promises.writeFile(
      ekartLogFilePath,
      JSON.stringify(logs, null, 2),
      "utf8",
    );
  } catch {
    // Logging failures should not break webhook processing.
  }
};

const normalizeEkartStatus = (
  rawStatus: unknown,
): AllowedOrderStatus | null => {
  const status = String(rawStatus ?? "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "_");

  if (status === "IN_TRANSIT") return "IN_TRANSIT";
  if (status === "OUT_FOR_DELIVERY") return "OUT_FOR_DELIVERY";
  if (status === "DELIVERED") return "DELIVERED";
  return null;
};

const extractTrackingIdFromPayload = (payload: any): string => {
  const pick = (v: unknown) => String(v ?? "").trim();

  /** Ekart track-updated body uses `wbn` / `id` (waybill), not always `tracking_id`. */
  for (const v of [
    payload?.tracking_id,
    payload?.trackingId,
    payload?.wbn,
    payload?.WBN,
    payload?.waybill,
    payload?.waybillNo,
    payload?.waybill_number,
    payload?.waybillNumber,
    payload?.awb,
    payload?.AWB,
  ]) {
    const s = pick(v);
    if (s) return s;
  }

  const idStr = pick(payload?.id);
  /** Skip Mongo-style 24-hex `orderId`-like ids; Ekart waybill ids are typically alphanumeric (e.g. LUAC…). */
  if (idStr && !/^[a-f0-9]{24}$/i.test(idStr)) return idStr;

  return pick(
    payload?.data?.tracking_id ??
      payload?.data?.trackingId ??
      payload?.shipment?.tracking_id ??
      payload?.shipment?.trackingId ??
      payload?.track?.tracking_id ??
      payload?.track?.trackingId ??
      "",
  );
};

const extractLastStatusFromPayload = (
  payload: any,
): { status: string; location: string; description: string } => {
  const details = Array.isArray(payload?.track?.details)
    ? payload.track.details
    : Array.isArray(payload?.data?.track?.details)
      ? payload.data.track.details
      : Array.isArray(payload?.details)
        ? payload.details
        : [];

  const lastDetail = details.length > 0 ? details[details.length - 1] : null;

  if (lastDetail) {
    return {
      status: String(lastDetail?.status ?? "")
        .trim()
        .toUpperCase()
        .replace(/\s+/g, "_"),
      location: String(lastDetail?.location ?? "India"),
      description: String(
        lastDetail?.description ?? "Status synced from Ekart",
      ),
    };
  }

  /** Flat Ekart webhook: `status`, `location`, `desc` on root. */
  const flatStatus = String(payload?.status ?? "").trim();
  const flatLocation = String(payload?.location ?? "").trim();
  const flatDesc = String(payload?.desc ?? payload?.description ?? "").trim();

  return {
    status: flatStatus.toUpperCase().replace(/\s+/g, "_"),
    location: flatLocation || "India",
    description: flatDesc || "Status synced from Ekart",
  };
};

const syncTransitDetailsToAPI = async (data: any) => {
  try {
    // Your API call implementation here
    // This is a placeholder - replace with actual API call
    console.log("Syncing transit details:", data);
    return { success: true, message: "Synced successfully" };
  } catch (error: any) {
    console.error("Sync failed:", error);
    return { success: false, message: error?.message || "Sync failed" };
  }
};

export const processEkartTrackUpdatedWebhook = async (payload: any) => {
  try {
    //await appendEkartWebhookLog(payload);

    const trackingId = extractTrackingIdFromPayload(payload);
    if (!trackingId) {
      return {
        status: false,
        statusCode: 422,
        msg: "tracking_id (or waybill / wbn in payload) is required",
        data: null,
      };
    }

    const shipmentSelect = {
      id: true,
      trackingId: true,
      orderId: true,
      status: true,
    } as const;

    let shipment: {
      id: number;
      trackingId: string | null;
      orderId: number;
      status: string;
    } | null = null;

    shipment = await (prisma as any).ekartShipment.findUnique({
      where: { trackingId },
      select: shipmentSelect,
    });

    if (!shipment) {
      return {
        status: false,
        statusCode: 404,
        msg: "Shipment not found",
        data: null,
      };
    }
    const result = await adminTrackEkartShipmentService({
      trackingId,
    });

    // const {
    //   status: lastEkartStatus,
    //   location,
    //   description,
    // } = extractLastStatusFromPayload(payload);
    // let mappedOrderStatus: AllowedOrderStatus | null =
    //   normalizeEkartStatus(lastEkartStatus);
    // let formattedStatusForAPI: string = "";

    // if (mappedOrderStatus) {
    //   if (mappedOrderStatus === "IN_TRANSIT") {
    //     formattedStatusForAPI = "in_transit";
    //   } else if (mappedOrderStatus === "OUT_FOR_DELIVERY") {
    //     formattedStatusForAPI = "out_for_delivery";
    //   } else if (mappedOrderStatus === "DELIVERED") {
    //     formattedStatusForAPI = "Delivered";
    //   }

    //   const order = await prisma.order.findUnique({
    //     where: { id: shipment.orderId },
    //     select: {
    //       id: true,
    //       code: true,
    //       status: true,
    //       odooOrderId: true,
    //     },
    //   });

    //   await prisma.order.update({
    //     where: { id: shipment.orderId },
    //     data: { status: mappedOrderStatus },
    //   });

    //   const transitResult = await syncTransitDetailsToAPI({
    //     delivery_order_id: order?.odooOrderId ?? 0,
    //     transit_details: [
    //       {
    //         datetime: new Date().toISOString().split("T")[0],
    //         location: location,
    //         note: description,
    //         status: formattedStatusForAPI,
    //       },
    //     ],
    //   });

    //   if (!transitResult.success) {
    //     console.error("Transit sync failed:", transitResult.message);
    //   }
    // }

    await (prisma as any).ekartShipment.update({
      where: { id: shipment.id },
      data: { shipmentResponse: payload },
    });

    return {
      status: true,
      statusCode: 200,
      msg: "Ekart webhook processed",
      data: {
        tracking_id: trackingId,
        result,
        // last_ekart_status: lastEkartStatus || null,
        // order_status_updated_to: mappedOrderStatus,
      },
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      msg: error?.message || "Failed to process Ekart webhook",
      data: null,
    };
  }
};
