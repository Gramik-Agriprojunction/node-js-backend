import Razorpay from "razorpay";
import { prisma } from "../prisma";

type FetchAndUpdateRazorpayPaymentArgs = {
  userId: number;
  paymentId: string;
  orderId?: number;
};

const getRazorpayClient = () => {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;

  if (!keyId || !keySecret) {
    throw new Error("Razorpay keys are missing in environment variables");
  }

  return new Razorpay({
    key_id: keyId,
    key_secret: keySecret,
  });
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * UPI often returns `authorized` + captured:false for a short window after the user sees success.
 * We poll, then try payments.capture() for manual-capture accounts.
 */
const resolvePaymentFromRazorpay = async (
  razorpay: ReturnType<typeof getRazorpayClient>,
  paymentId: string,
): Promise<{ payment: any; razorStatus: string; isPaid: boolean }> => {
  const maxAttempts = 6;
  const delayMs = 500;
  let payment: any = null;

  for (let i = 0; i < maxAttempts; i++) {
    payment = await razorpay.payments.fetch(paymentId);
    const st = String(payment.status ?? "").toLowerCase();
    if (st === "captured" || payment.captured === true) break;
    if (st === "failed") break;
    if (i < maxAttempts - 1) await sleep(delayMs);
  }

  let razorStatus = String(payment.status ?? "").toLowerCase();
  if (razorStatus === "authorized" && !payment.captured) {
    try {
      const amtPaise = Number(payment.amount);
      const curr = String(payment.currency ?? "INR");
      if (Number.isFinite(amtPaise) && amtPaise > 0) {
        await razorpay.payments.capture(paymentId, amtPaise, curr);
        payment = await razorpay.payments.fetch(paymentId);
        razorStatus = String(payment.status ?? "").toLowerCase();
      }
    } catch {
      payment = await razorpay.payments.fetch(paymentId);
      razorStatus = String(payment.status ?? "").toLowerCase();
    }
  }

  const isPaid = razorStatus === "captured" || payment.captured === true;
  return { payment, razorStatus, isPaid };
};

const mapRazorpayToDbStatus = (
  isPaid: boolean,
  razorStatus: string,
): "PAID" | "PENDING" | "FAILED" => {
  if (isPaid) return "PAID";
  if (razorStatus === "authorized") return "PENDING";
  return "FAILED";
};

export const fetchAndUpdateRazorpayPayment = async ({
  userId,
  paymentId,
  orderId,
}: FetchAndUpdateRazorpayPaymentArgs) => {
  try {
    const razorpay = getRazorpayClient();
    const { payment, razorStatus, isPaid } = await resolvePaymentFromRazorpay(
      razorpay,
      paymentId,
    );

    const amount = Number(payment.amount ?? 0) / 100;
    const rowStatus = mapRazorpayToDbStatus(isPaid, razorStatus);

    if (orderId) {
      const actingUser = await prisma.user.findUnique({
        where: { id: userId },
        select: {
          source: true,
          role: { select: { name: true } },
        },
      });
      const roleName = (actingUser?.role?.name ?? "")
        .toString()
        .trim()
        .toUpperCase();
      const allowedPeerRoles = ["PP", "BSO", "DSO"];
      const isPeerPartner =
        allowedPeerRoles.includes(roleName) || actingUser?.source === "PP";

      const order = await prisma.order.findFirst({
        where: {
          id: orderId,
          ...(isPeerPartner ? { createdBy: userId } : { userId }),
        },
      });

      if (!order) {
        return {
          status: false,
          statusCode: 404,
          msg: "Order not found",
          data: null,
        };
      }

      const alreadyPaid =
        String(order.paymentStatus ?? "").toUpperCase() === "PAID";
      const orderPaymentStatus = alreadyPaid
        ? "PAID"
        : rowStatus === "PENDING"
          ? "PENDING"
          : rowStatus;

      const pid = String(payment.id ?? paymentId);

      const updated = await prisma.$transaction(async (tx) => {
        const updatedOrder = await tx.order.update({
          where: { id: orderId },
          data: {
            paymentStatus: orderPaymentStatus,
            ...(orderPaymentStatus === "PAID"
              ? { paymentMode: "online" }
              : {}),
          },
        });

        const existing = await tx.payment.findFirst({
          where: { orderId, paymentId: pid },
        });

        const paymentPayload = {
          orderId,
          userId,
          paymentId: pid,
          txnId:
            (payment.acquirer_data as any)?.bank_transaction_id?.toString?.() ??
            (payment.acquirer_data as any)?.upi_transaction_id?.toString?.() ??
            null,
          amount: Number.isFinite(amount) ? amount : 0,
          status: alreadyPaid ? "PAID" : rowStatus,
          response: JSON.parse(JSON.stringify(payment)),
        };

        const createdPayment = existing
          ? await tx.payment.update({
              where: { id: existing.id },
              data: paymentPayload,
            })
          : await tx.payment.create({ data: paymentPayload });

        return { updatedOrder, createdPayment };
      });

      const success = isPaid || alreadyPaid;
      const msg = success
        ? "Payment completed"
        : rowStatus === "PENDING"
          ? "Payment authorized; awaiting capture confirmation — try again in a moment or rely on webhook"
          : "Payment not completed";

      return {
        status: success,
        statusCode: success ? 200 : rowStatus === "PENDING" ? 202 : 400,
        msg,
        data: {
          razorpayPayment: payment,
          order: updated.updatedOrder,
          payment: updated.createdPayment,
        },
      };
    }

    const success = isPaid;
    return {
      status: success,
      statusCode: success ? 200 : rowStatus === "PENDING" ? 202 : 400,
      msg: success
        ? "Payment completed"
        : rowStatus === "PENDING"
          ? "Payment authorized; awaiting capture confirmation"
          : "Payment not completed",
      data: {
        razorpayPayment: payment,
      },
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      msg: `Error fetching payment details: ${error?.message ?? "Unknown error"}`,
      data: null,
    };
  }
};
