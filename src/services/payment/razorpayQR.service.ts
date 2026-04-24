// src/services/payment/razorpayQR.service.ts
import axios from "axios";
import { prisma } from "../../prisma";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";

// ✅ AWS SDK v3
const s3 = new S3Client({
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY as string,
    secretAccessKey: process.env.AWS_SECRET_KEY as string,
  },
  region: process.env.AWS_REGION as string,
});

// ✅ Razorpay QR response type
interface RazorpayQRResponse {
  id: string;
  image_url: string;
  amount?: number;
  status?: string;
}

// ✅ Direct Razorpay REST client — fixes the 404 caused by SDK routing bug
const razorpayAPI = axios.create({
  baseURL: "https://api.razorpay.com/v1",
  auth: {
    username: process.env.RAZORPAY_KEY_ID as string,
    password: process.env.RAZORPAY_KEY_SECRET as string,
  },
  headers: { "Content-Type": "application/json" },
});

/** Laravel `Api::qrCode->fetch($id)` — GET /v1/payments/qr_codes/:id */
export type RazorpayQrCodeEntity = {
  id?: string;
  payments_amount_received?: number;
  payments_count_received?: number;
  close_reason?: string | null;
  status?: string;
};

export const fetchRazorpayQrCodeEntity = async (
  qrId: string,
): Promise<RazorpayQrCodeEntity> => {
  const { data } = await razorpayAPI.get<RazorpayQrCodeEntity>(
    `/payments/qr_codes/${encodeURIComponent(qrId)}`,
  );
  return data;
};

const downloadAndUploadQRToS3 = async (
  imageUrl: string,
  orderCode: string,
): Promise<string> => {
  const response = await axios.get<ArrayBuffer>(imageUrl, {
    responseType: "arraybuffer",
  });

  const imageData = Buffer.from(response.data as ArrayBuffer);
  const fileName = `uploads/qr_images/${orderCode}_qr.jpeg`;

  await s3.send(
    new PutObjectCommand({
      Bucket: process.env.AWS_BUCKET as string,
      Key: fileName,
      Body: imageData,
      ContentType: "image/jpeg",
    }),
  );

  return `https://${process.env.AWS_BUCKET}.s3.${process.env.AWS_REGION}.amazonaws.com/${fileName}`;
};

export const createQRCode = async (payload: {
  orderId: number;
  expiryMinutes?: number;
}) => {
  try {
    const { orderId } = payload;
    const expiryMinutes = Math.max(payload.expiryMinutes ?? 10, 2);

    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: { items: true },
    });

    if (!order) {
      return {
        status: false,
        statusCode: 404,
        msg: "Order not found",
        data: null,
      };
    }
    if (order.paymentStatus === "PAID") {
      return {
        status: false,
        statusCode: 400,
        msg: "Order is already paid",
        data: null,
      };
    }

    const amount = Number(order.totalAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      return {
        status: false,
        statusCode: 400,
        msg: "Amount cannot be zero or less than zero",
        data: null,
      };
    }
    const closeBy = Math.floor(Date.now() / 1000) + expiryMinutes * 60;

    // ✅ Close any existing active QRs on Razorpay + mark expired in DB
    const activeQRs = await prisma.razorpayQRCode.findMany({
      where: { orderId, status: "active" },
    });
        for (const qr of activeQRs) {
      try {
        await razorpayAPI.post(`/payments/qr_codes/${qr.qrId}/close`);
      } catch (e: any) {
              }
    }
    if (activeQRs.length > 0) {
      await prisma.razorpayQRCode.updateMany({
        where: { orderId, status: "active" },
        data: { status: "expired" },
      });
    }

    // ✅ Typed generic fixes TS18046
    const { data: qrResponse } = await razorpayAPI.post<RazorpayQRResponse>(
      "/payments/qr_codes",
      {
        type: "upi_qr",
        name: "Store Front Display",
        usage: "single_use",
        fixed_amount: true,
        payment_amount: Math.round(amount * 100),
        description: order.code,
        close_by: closeBy,
        notes: { order_id: order.code },
      },
    );

    const qrS3Url = await downloadAndUploadQRToS3(
      qrResponse.image_url,
      order.code ?? String(orderId),
    );

    await prisma.razorpayQRCode.create({
      data: {
        qrId: qrResponse.id,
        orderId,
        amount,
        imageUrl: qrS3Url,
        status: "active",
        usage: "single_use",
        expiresAt: new Date(closeBy * 1000),
      },
    });

    await (prisma as any).order.update({
      where: { id: orderId },
      data: {
        paymentQrId: qrResponse.id,
        paymentQrImage: qrS3Url,
        paymentQrStatus: "active",
        paymentQrExpiresAt: new Date(closeBy * 1000),
      },
    });

    return {
      status: true,
      statusCode: 201,
      msg: "QR code successfully created",
      data: {
        qrId: qrResponse.id,
        qrImage: qrS3Url,
        amount,
        expiresAt: new Date(closeBy * 1000),
        orderCode: order.code,
      },
    };
  } catch (error: any) {
    const providerError =
      error?.response?.data?.error?.description ||
      error?.response?.data?.description ||
      error?.response?.data?.message ||
      error?.response?.data?.error ||
      error?.message ||
      "Error in creating payment QR";
        return {
      status: false,
      statusCode: 500,
      msg: String(providerError),
      data: null,
    };
  }
};

export const regenerateQRCode = async (payload: {
  orderId: number;
  expiryMinutes?: number;
}) => {
  try {
    const { orderId } = payload;
    const expiryMinutes = Math.max(payload.expiryMinutes ?? 10, 2);

    const order = await prisma.order.findUnique({ where: { id: orderId } });

    if (!order) {
      return {
        status: false,
        statusCode: 404,
        msg: "Order not found",
        data: null,
      };
    }
    if (order.paymentStatus === "PAID") {
      return {
        status: false,
        statusCode: 400,
        msg: "Order is already paid",
        data: null,
      };
    }
    if (Number(order.totalAmount) <= 0) {
      return {
        status: false,
        statusCode: 400,
        msg: "Amount cannot be zero or less than zero",
        data: null,
      };
    }

    const amount = Number(order.totalAmount);
    const closeBy = Math.floor(Date.now() / 1000) + expiryMinutes * 60;

    // ✅ Actually close old QRs on Razorpay before regenerating
    const activeQRs = await prisma.razorpayQRCode.findMany({
      where: { orderId, status: "active" },
    });
    for (const qr of activeQRs) {
      try {
        await razorpayAPI.post(`/payments/qr_codes/${qr.qrId}/close`);
      } catch (e: any) {
              }
    }
    await prisma.razorpayQRCode.updateMany({
      where: { orderId, status: "active" },
      data: { status: "expired" },
    });

    // ✅ Typed generic fixes TS18046
    const { data: qrResponse } = await razorpayAPI.post<RazorpayQRResponse>(
      "/payments/qr_codes",
      {
        type: "upi_qr",
        name: "Store Front Display",
        usage: "single_use",
        fixed_amount: true,
        payment_amount: Math.round(amount * 100),
        description: order.code,
        close_by: closeBy,
        notes: { order_id: order.code },
      },
    );

    const qrS3Url = await downloadAndUploadQRToS3(
      qrResponse.image_url,
      order.code ?? String(orderId),
    );

    await prisma.razorpayQRCode.create({
      data: {
        qrId: qrResponse.id,
        orderId,
        amount,
        imageUrl: qrS3Url,
        status: "active",
        usage: "single_use",
        expiresAt: new Date(closeBy * 1000),
      },
    });

    await (prisma as any).order.update({
      where: { id: orderId },
      data: {
        paymentQrId: qrResponse.id,
        paymentQrImage: qrS3Url,
        paymentQrStatus: "active",
        paymentQrExpiresAt: new Date(closeBy * 1000),
      },
    });

    return {
      status: true,
      statusCode: 200,
      msg: "QR code successfully created",
      data: {
        qrId: qrResponse.id,
        qrImage: qrS3Url,
        amount,
        expiresAt: new Date(closeBy * 1000),
        orderCode: order.code,
      },
    };
  } catch (error: any) {
    const providerError =
      error?.response?.data?.error?.description ||
      error?.response?.data?.description ||
      error?.response?.data?.message ||
      error?.response?.data?.error ||
      error?.message ||
      "Error in regenerating payment QR";
        return {
      status: false,
      statusCode: 500,
      msg: String(providerError),
      data: null,
    };
  }
};

export const handleQRPaymentWebhook = async (payload: any) => {
  try {
    const event = payload?.event;

    if (event === "qr_code.credited") {
      const qrId = payload?.payload?.qr_code?.entity?.id;
      const payment = payload?.payload?.payment?.entity;
      const amountPaid = payment?.amount / 100;

      const qrRecord = await prisma.razorpayQRCode.findFirst({
        where: { qrId },
      });

      if (qrRecord) {
        await prisma.$transaction([
          (prisma as any).order.update({
            where: { id: qrRecord.orderId },
            data: {
              paymentStatus: "PAID",
              status: "CONFIRMED",
              confirmedAt: new Date(),
              paymentQrStatus: "paid",
            },
          }),
          prisma.razorpayQRCode.updateMany({
            where: { qrId },
            data: {
              status: "closed",
              paymentId: payment?.id,
              paidAt: new Date(),
              paidAmount: amountPaid,
            },
          }),
        ]);
      }
    }

    if (event === "qr_code.closed") {
      const qrId = payload?.payload?.qr_code?.entity?.id;
      const closeReason = payload?.payload?.qr_code?.entity?.close_reason;

      if (closeReason === "on_expiry") {
        await prisma.razorpayQRCode.updateMany({
          where: { qrId },
          data: { status: "expired" },
        });

        const qrRecord = await prisma.razorpayQRCode.findFirst({
          where: { qrId },
          select: { orderId: true },
        });
        if (qrRecord?.orderId) {
          await (prisma as any).order.update({
            where: { id: qrRecord.orderId },
            data: { paymentQrStatus: "expired" },
          });
        }
      }
    }

    return {
      status: true,
      statusCode: 200,
      msg: "Webhook processed",
      data: null,
    };
  } catch (error: any) {
        return {
      status: false,
      statusCode: 500,
      msg: "Webhook processing failed",
      data: null,
    };
  }
};

/**
 * Create UPI QR on Razorpay and upload image to S3.
 * Does not update `Order` / `RazorpayQRCode` (used by LMD → `delivery_boy_ledger`).
 */
export const createUpiQrImageForAmount = async (payload: {
  orderId: number;
  orderCode: string | null;
  amountRupees: number;
  expiryMinutes?: number;
}): Promise<
  | { ok: true; qrId: string; qrImageUrl: string }
  | { ok: false; statusCode: number; msg: string }
> => {
  try {
    const expiryMinutes = Math.max(payload.expiryMinutes ?? 10, 2);
    const closeBy = Math.floor(Date.now() / 1000) + expiryMinutes * 60;
    const paise = Math.round(payload.amountRupees * 100);
    if (!Number.isFinite(paise) || paise <= 0) {
      return { ok: false, statusCode: 400, msg: "Invalid payment amount" };
    }

    const { data: qrResponse } = await razorpayAPI.post<RazorpayQRResponse>(
      "/payments/qr_codes",
      {
        type: "upi_qr",
        name: "Store Front Display",
        usage: "single_use",
        fixed_amount: true,
        payment_amount: paise,
        description: payload.orderCode ?? String(payload.orderId),
        close_by: closeBy,
        notes: { order_id: payload.orderCode ?? String(payload.orderId) },
      },
    );

    const qrS3Url = await downloadAndUploadQRToS3(
      qrResponse.image_url,
      payload.orderCode ?? String(payload.orderId),
    );

    return { ok: true, qrId: qrResponse.id, qrImageUrl: qrS3Url };
  } catch (error: any) {
    const providerError =
      error?.response?.data?.error?.description ||
      error?.response?.data?.description ||
      error?.response?.data?.message ||
      error?.response?.data?.error ||
      error?.message ||
      "Error creating payment QR";
        return {
      ok: false,
      statusCode: 500,
      msg: String(providerError),
    };
  }
};

const QR_LIST_SYNC_PAID_STATUSES = new Set(["PAID", "SUCCESS", "CAPTURED"]);

const QR_LIST_SYNC_ORDER_STATUSES = new Set([
  "PENDING",
  "CONFIRMED",
  "MANIFESTED",
]);

/**
 * Razorpay UPI QR: if money received (`payments_amount_received`) but webhook missed,
 * mark order paid (same as `qr_code.credited` webhook).
 */
async function maybeApplyQrPaymentReceivedFromFetch<
  T extends {
    id: number;
    paymentQrId: string | null | undefined;
    paymentStatus: string | null | undefined;
    status?: string | null;
  },
>(row: T): Promise<Partial<T> | null> {
  const qs = String(row.paymentStatus ?? "")
    .toUpperCase()
    .trim();
  if (QR_LIST_SYNC_PAID_STATUSES.has(qs)) return null;

  const qrId = row.paymentQrId;
  if (!qrId || !String(qrId).trim()) return null;

  const orderSt = String(row.status ?? "")
    .trim()
    .toUpperCase();
  if (orderSt === "CANCELLED") return null;
  if (!QR_LIST_SYNC_ORDER_STATUSES.has(orderSt)) return null;

  if (!process.env.RAZORPAY_KEY_ID?.trim() || !process.env.RAZORPAY_KEY_SECRET?.trim()) {
    return null;
  }

  let entity: RazorpayQrCodeEntity;
  try {
    entity = await fetchRazorpayQrCodeEntity(String(qrId).trim());
  } catch {
    return null;
  }

  const receivedPaise = Number(entity.payments_amount_received ?? 0);
  if (!Number.isFinite(receivedPaise) || receivedPaise <= 0) return null;

  const fresh = await prisma.order.findUnique({
    where: { id: row.id },
    select: { paymentStatus: true, status: true },
  });
  if (!fresh) return null;
  const freshOrderSt = String(fresh.status ?? "")
    .trim()
    .toUpperCase();
  if (freshOrderSt === "CANCELLED" || !QR_LIST_SYNC_ORDER_STATUSES.has(freshOrderSt)) {
    return null;
  }
  if (
    QR_LIST_SYNC_PAID_STATUSES.has(
      String(fresh.paymentStatus ?? "")
        .toUpperCase()
        .trim(),
    )
  ) {
    return null;
  }

  const amountPaid = receivedPaise / 100;

  await prisma.$transaction([
    prisma.order.update({
      where: { id: row.id },
      data: {
        paymentStatus: "PAID",
        status: "CONFIRMED",
        confirmedAt: new Date(),
        paymentQrStatus: "paid",
      },
    }),
    prisma.razorpayQRCode.updateMany({
      where: { qrId: String(qrId).trim() },
      data: {
        status: "closed",
        paidAt: new Date(),
        paidAmount: amountPaid,
      },
    }),
  ]);

  return {
    paymentStatus: "PAID",
    status: "CONFIRMED",
    paymentQrStatus: "paid",
  } as unknown as Partial<T>;
}

/** Call from GET /admin/order/list — updates DB when Razorpay shows QR payment received. */
export async function syncQrPaidStatusForOrderListRows<
  T extends {
    id: number;
    paymentQrId: string | null | undefined;
    paymentStatus: string | null | undefined;
    status?: string | null;
  },
>(rows: T[]): Promise<T[]> {
  const out: T[] = [];
  for (const row of rows) {
    let next = row;
    try {
      const patch = await maybeApplyQrPaymentReceivedFromFetch(row);
      if (patch && Object.keys(patch).length > 0) {
        next = { ...row, ...patch } as T;
      }
    } catch {
      /* ignore */
    }
    out.push(next);
  }
  return out;
}
