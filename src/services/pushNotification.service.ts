import { prisma } from "../prisma";
import { sendFcmNotification } from "../config/helper";
import { resolveNotificationNav } from "../utils/notificationNav";
import { logger } from "../utils/logger";

export type FcmExtraData = Record<string, string | number | boolean>;
export type NotificationType =
  | "ORDER_PLACED"
  | "ORDER_PICKED"
  | "ORDER_CONFIRMED"
  | "OUT_FOR_DELIVERY"
  | "ORDER_DELIVERED"
  | "ORDER_CANCELLED"
  | "WEATHER_ALERT"
  | "PRODUCT"
  | "POP"
  | "CART_REMINDER"
  | "WISHLIST_REMINDER"
  | "PROMO_CODE"
  | "GENERAL"
  | "FOLLOW"
  | "LIKE"
  | "NEW_POST"
  | "COMMENT"
  | "DPP_APPROVED"
  | "DPP_DISAPPROVED"
  | "ACHIEVED_TARGET"
  | "PAYMENT_FAILED";

/**
 * Generic helper – kahin se bhi safe FCM bhejne ke liye use karo.
 * Error aayega to catch ho jayega, main flow break nahi hoga.
 */
export const sendSafeFcmNotification = async (args: {
  token: string;
  title: string;
  body: string;
  data?: FcmExtraData;
}) => {
  try {
    // eslint-disable-next-line no-console
    
    const res = await sendFcmNotification(args);

    // eslint-disable-next-line no-console
        return { ok: true as const, res };
  } catch (error) {
    // eslint-disable-next-line no-console
        return { ok: false as const, res: null };
  }
};

export type NotificationMeta = Record<string, any>;

const storeNotification = async (args: {
  userId: number;
  title: string;
  message: string;
  type?: NotificationType;
  meta?: NotificationMeta;
}) => {
  try {
    await (prisma as any).notification.create({
      data: {
        userId: args.userId,
        title: args.title,
        message: args.message,
        type: (args.type as any) ?? "GENERAL",
        meta: args.meta ?? null,
      },
    });
  } catch (error) {
    // eslint-disable-next-line no-console
      }
};

/**
 * Common helper – userId se token fetch, push send, and DB notification store.
 * Note: DB me entry send success/failure dono case me store ho jayegi.
 */
export const sendAndStoreNotification = async (args: {
  userId: number;
  title: string;
  message: string;
  type?: NotificationType;
  data?: FcmExtraData; // push redirect payload (screen, ids etc.)
  meta?: NotificationMeta; // DB meta store (same or more)
}) => {
  try {
    const navMeta = resolveNotificationNav({
      type: args.type,
      data: args.data,
      meta: args.meta,
    });

    const fcmData: FcmExtraData = {
      // App deep-linking + optional debugging fields
      nav: navMeta.nav ?? "",
      navId: navMeta.navId ?? "",
      title: args.title,
      message: args.message,
      type: (args.type ?? "GENERAL") as any,
    };

    const payloadToLog = {
      userId: args.userId,
      title: args.title,
      message: args.message,
      type: args.type ?? "GENERAL",
      navMeta,
      fcmData,
    };

    // eslint-disable-next-line no-console
        logger.info({ payloadToLog }, "[NOTIFICATION_PAYLOAD]");

    // Always store in DB first, so even if FCM push fails the notification record remains.
    await storeNotification({
      userId: args.userId,
      title: args.title,
      message: args.message,
      type: args.type ?? "GENERAL",
      // Store only what's needed for frontend deep-linking.
      meta: navMeta,
    });

    const user = await prisma.user.findUnique({
      where: { id: args.userId },
      select: { pnsToken: true },
    });

    const token = (user as any)?.pnsToken;
    if (!token) {
      // eslint-disable-next-line no-console
            return { ok: false as const };
    }

    const sent = await sendSafeFcmNotification({
      token,
      title: args.title,
      body: args.message,
      data: fcmData,
    });

    return { ok: sent.ok as boolean };
  } catch (error) {
    // eslint-disable-next-line no-console
        return { ok: false as const };
  }
};

