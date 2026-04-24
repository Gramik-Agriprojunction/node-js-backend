import { Response, Router, Express } from "express";
import axios from "axios";
import * as fs from "fs";
import * as path from "path";
import nodemailer from "nodemailer";
const API_URL = process.env.API_URL;
const VERSION = process.env.VERSION;
const PHONE_NUMBER_ID = process.env.PHONE_NUMBER_ID;
const ACCESS_TOKEN = process.env.ACCESS_TOKEN;

/** Call / general support & Dr. Kranti contact (non-WhatsApp). */
export const APP_SUPPORT_PHONE = "7388821222";
/** WhatsApp business / chat line only. */
export const APP_SUPPORT_WHATSAPP_PHONE = "9151222825";
export const DR_KRANTI_NAME = "Dr. Kranti";

/** Binary payment in APIs — no partial; treat everything else as unpaid. */
export const isOrderPaymentPaidStatus = (
  raw: string | null | undefined,
): boolean => {
  const u = String(raw ?? "").trim().toUpperCase();
  return ["PAID", "SUCCESS", "CAPTURED", "COMPLETED"].includes(u);
};

export const orderPaymentStatusLabelUpper = (
  raw: string | null | undefined,
): "PAID" | "UNPAID" =>
  isOrderPaymentPaidStatus(raw) ? "PAID" : "UNPAID";

export const orderPaymentStatusLabelLower = (
  raw: string | null | undefined,
): "paid" | "unpaid" =>
  isOrderPaymentPaidStatus(raw) ? "paid" : "unpaid";

import pLimit from "p-limit";

export const apiResponse = (
  res: Response,
  status: number,
  data: any = null,
  message: string = "",
) => {
  const response: any = {
    success: status >= 200 && status < 300,
    message,
    data,
  };

  return res.status(status).json(response);
};

export const group = (
  app: Express,
  prefix: string,
  callback: (router: Router) => void,
) => {
  const router = Router();
  callback(router);
  app.use(prefix, router);
};

const transporter = nodemailer.createTransport({
  service: "gmail",
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS,
  },
});

export const sendPasswordResetEmail = async (
  to: string,
  resetLink: string,
  userName?: string,
) => {
  const htmlContent = getPasswordResetTemplate(resetLink, userName);

  await transporter.sendMail({
    from: process.env.EMAIL_USER,
    to,
    subject: "🔒 Reset Your Password",
    text: `Hello${userName ? " " + userName : ""
      },\n\nWe received a request to reset the password for your account.\n\nClick the link below to choose a new password:\n${resetLink}\n\n⏰ Important: This link will expire in 1 hour for security reasons.\n\n🛡️ Didn't request this?\nIf you didn't ask to reset your password, you can safely ignore this email. Your password will remain unchanged and your account is secure.\n\nBest regards,\nThe Security Team 🔐\n\n---\nThis is an automated security email. Please do not reply to this message.\nNeed help? Contact us at support@yourcompany.com`,
    html: htmlContent,
  });
};

const getPasswordResetTemplate = (
  resetLink: string,
  userName?: string,
): string => {
  const templatePath = path.join(
    __dirname,
    "password-reset-template-premium.html",
  );
  let template = fs.readFileSync(templatePath, "utf-8");

  // Replace placeholders
  template = template.replace(/{{RESET_LINK}}/g, resetLink);

  if (userName) {
    template = template.replace("Hello there! 👋", `Hello ${userName}! 👋`);
  }

  return template;
};

const truthyEnvFlag = (v: string | undefined): boolean => {
  const s = String(v ?? "")
    .trim()
    .toLowerCase();
  return s === "1" || s === "true" || s === "yes";
};

const envLower = (v: string | undefined) =>
  String(v ?? "")
    .trim()
    .toLowerCase();

/**
 * When true, MSG91 OTP SMS is not sent (UAT / explicit disable).
 * OTP is still saved in DB where applicable; login APIs often return `otp` in JSON for testing.
 */
export const isOtpSmsSendSkipped = (): boolean => {
  if (truthyEnvFlag(process.env.SKIP_OTP_SMS_SEND)) return true;
  if (truthyEnvFlag(process.env.DISABLE_OTP_SMS)) return true;
  if (envLower(process.env.APP_ENV) === "uat") return true;
  if (envLower(process.env.NODE_ENV) === "uat") return true;
  if (envLower(process.env.DEPLOY_ENV) === "uat") return true;
  return false;
};

export const sendOtpSms = async (
  mobile: string,
  otp: string,
): Promise<string> => {
  if (isOtpSmsSendSkipped()) {
    return otp;
  }

  const authKey = process.env.MSG91_AUTH_KEY?.trim();
  const templateId = process.env.MSG91_TEMPLATE_ID?.trim();
  const senderApi = process.env.MSG91_OTP_API_URL?.trim()
    || "https://control.msg91.com/api/v5/otp";

  const digits = String(mobile ?? "").replace(/\D/g, "");
  const local10 = digits.length > 10 ? digits.slice(-10) : digits;
  const msg91Mobile = `91${local10}`;

  // If MSG91 creds are missing, avoid breaking login flow in non-prod setups.
  if (!authKey || !templateId || local10.length !== 10) {
    return otp;
  }

  try {
    const url = `${senderApi}?template_id=${encodeURIComponent(
      templateId,
    )}&mobile=${encodeURIComponent(msg91Mobile)}&otp=${encodeURIComponent(otp)}`;

    await axios.post(
      url,
      { Param1: "z3BwsZlloOe", Param2: "value2", Param3: "value3" },
      {
        headers: {
          accept: "application/json",
          authkey: authKey,
          "content-type": "application/json",
        },
        timeout: 10000,
      },
    );
  } catch (error: any) {
      }

  return otp;
};

export const getImageUrl = (
  imageName: string | null | undefined,
  returnNull: boolean = false,
): string | null => {
  const baseUrl = process.env.AWS_URL ?? "";

  if (!imageName && returnNull) {
    return null;
  }

  if (!imageName) {
    return `${baseUrl}/uploads/placeholder.svg`;
  }

  return `${imageName}`;
};

type FcmMessagePayload = {
  token: string;
  title: string;
  body: string;
  data?: Record<string, string | number | boolean>;
};

/**
 * Send a push notification to a single FCM token (Android or iOS).
 * The app should send FCM registration token; same API works for both platforms.
 */
export const sendFcmNotification = async (payload: FcmMessagePayload) => {
  const projectId = process.env.FCM_PROJECT_ID;
  const clientEmail = process.env.FCM_CLIENT_EMAIL;
  const privateKeyRaw = process.env.FCM_PRIVATE_KEY;

  if (!projectId || !clientEmail || !privateKeyRaw) {
    const missing: string[] = [];
    if (!projectId) missing.push("FCM_PROJECT_ID");
    if (!clientEmail) missing.push("FCM_CLIENT_EMAIL");
    if (!privateKeyRaw) missing.push("FCM_PRIVATE_KEY");
    // eslint-disable-next-line no-console
        throw new Error(
      `FCM v1 is not configured. Missing: ${missing.join(", ")}. Set them in .env and restart the server.`,
    );
  }

  const buildCommonPayload = () => ({
    notification: {
      title: payload.title,
      body: payload.body,
    },
    data: {
      click_action: "FLUTTER_NOTIFICATION_CLICK",
      ...(payload.data || {}),
    },
    android: {
      priority: "high",
      notification: {
        click_action: "FLUTTER_NOTIFICATION_CLICK",
      },
    },
    apns: {
      headers: {
        "apns-priority": "10",
      },
      payload: {
        aps: {
          alert: {
            title: payload.title,
            body: payload.body,
          },
          sound: "default",
        },
      },
    },
  });

  const toBase64Url = (input: Buffer | string) => {
    const b64 = Buffer.isBuffer(input)
      ? input.toString("base64")
      : Buffer.from(input).toString("base64");
    return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  };

  const getV1AccessToken = async (): Promise<string> => {
    const crypto = await import("crypto");

    const privateKey = String(privateKeyRaw).replace(/\\n/g, "\n");
    const nowSec = Math.floor(Date.now() / 1000);

    const header = { alg: "RS256", typ: "JWT" };
    const claimSet = {
      iss: clientEmail,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: "https://oauth2.googleapis.com/token",
      iat: nowSec,
      exp: nowSec + 60 * 55, // 55 min
    };

    const unsigned = `${toBase64Url(JSON.stringify(header))}.${toBase64Url(
      JSON.stringify(claimSet),
    )}`;

    const signature = crypto
      .createSign("RSA-SHA256")
      .update(unsigned)
      .sign(privateKey);

    const jwt = `${unsigned}.${toBase64Url(signature)}`;

    const tokenRes = await axios.post(
      "https://oauth2.googleapis.com/token",
      new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion: jwt,
      }),
      {
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
        },
      },
    );

    const accessToken = (tokenRes.data as any)?.access_token;
    if (!accessToken) {
      throw new Error("Failed to obtain FCM v1 access token");
    }
    return String(accessToken);
  };

  try {
    const accessToken = await getV1AccessToken();
    const url = `https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`;

    const body = {
      message: {
        token: payload.token,
        ...buildCommonPayload(),
      },
    };

    const res = await axios.post(url, body, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
    });

    return res.data;
  } catch (error: any) {
    // eslint-disable-next-line no-console
        throw error;
  }
};
export const getWeatherData = async (lat: string | number, lon: string | number): Promise<any> => {
  const apiKey = process.env.OPENWEATHER_API_KEY;
  if (!apiKey) return null;

  const url = `https://api.openweathermap.org/data/2.5/weather?lat=${lat}&lon=${lon}&appid=${apiKey}&units=metric&lang=en`;

  try {
    const response = await axios.get(url);

    return response.data;
  } catch (error) {
    return null;
  }
};
