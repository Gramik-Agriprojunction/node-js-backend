import axios from "axios";
import AWS from "aws-sdk";

type EkartTokenResult = {
  success: boolean;
  token?: string;
  message?: string;
};

let cachedEkartToken: string | null = null;
let tokenFetchedAtMs = 0;

const TOKEN_TTL_MS = 50 * 60 * 1000;

const s3 = new AWS.S3({
  accessKeyId: process.env.AWS_ACCESS_KEY,
  secretAccessKey: process.env.AWS_SECRET_KEY,
  region: process.env.AWS_REGION,
});

const getEkartBaseUrl = () =>
  (process.env.EKART_BASE_URL || "https://app.elite.ekartlogistics.in").replace(
    /\/+$/,
    "",
  );

export const loginEkart = async (): Promise<EkartTokenResult> => {
  const now = Date.now();
  if (cachedEkartToken && now - tokenFetchedAtMs < TOKEN_TTL_MS) {
    return { success: true, token: cachedEkartToken };
  }

  const integrationKey = process.env.EKART_INTEGRATION_KEY?.trim();
  const username = process.env.EKART_USERNAME?.trim();
  const password = process.env.EKART_PASSWORD?.trim();

  if (!integrationKey || !username || !password) {
    return {
      success: false,
      message:
        "EKART_INTEGRATION_KEY, EKART_USERNAME and EKART_PASSWORD are required",
    };
  }

  try {
    const url = `${getEkartBaseUrl()}/integrations/v2/auth/token/${integrationKey}`;
    const response = await axios.post<any>(
      url,
      { username, password },
      {
        headers: { "Content-Type": "application/json" },
        timeout: 30000,
      },
    );

    const token = String(response?.data?.access_token ?? "").trim();
    if (!token) {
      return { success: false, message: "Invalid Ekart auth response" };
    }

    cachedEkartToken = token;
    tokenFetchedAtMs = now;
    return { success: true, token };
  } catch (error: any) {
    return {
      success: false,
      message:
        error?.response?.data?.message ||
        error?.response?.data?.error ||
        error?.message ||
        "Ekart login failed",
    };
  }
};

export const createEkartPackage = async (payload: Record<string, unknown>) => {
  const login = await loginEkart();
  if (!login.success || !login.token) {
    return {
      success: false,
      message: login.message || "Failed to login with Ekart",
      data: null,
    };
  }

  console.log(payload, ">>>>>>>>>>>>>>>>>>>>>>>>>>>");

  try {
    const response = await axios.put<any>(
      `${getEkartBaseUrl()}/api/v1/package/create`,
      payload,
      {
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${login.token}`,
        },
        timeout: 45000,
      },
    );
    console.log(
      "[adminCreateEkartShipmentService] business location",
      response,
    );
    return { success: true, data: response.data, message: "Shipment created" };
  } catch (error: any) {
    return {
      success: false,
      message:
        error?.response?.data?.message ||
        error?.response?.data?.description ||
        error?.response?.data?.error ||
        error?.message ||
        "Ekart create shipment failed",
      data: error?.response?.data ?? null,
    };
  }
};

export const cancelEkartPackage = async (trackingId: string) => {
  const login = await loginEkart();
  if (!login.success || !login.token) {
    return {
      success: false,
      message: login.message || "Failed to login with Ekart",
      data: null,
    };
  }

  try {
    const response = await axios.delete<any>(
      `${getEkartBaseUrl()}/api/v1/package/cancel`,
      {
        params: { tracking_id: trackingId },
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${login.token}`,
        },
        timeout: 30000,
      },
    );
    return {
      success: true,
      data: response.data,
      message: "Shipment cancelled",
    };
  } catch (error: any) {
    return {
      success: false,
      message:
        error?.response?.data?.message ||
        error?.response?.data?.description ||
        error?.response?.data?.error ||
        error?.message ||
        "Ekart cancel shipment failed",
      data: error?.response?.data ?? null,
    };
  }
};

export const downloadEkartLabel = async (trackingId: string) => {
  const login = await loginEkart();
  if (!login.success || !login.token) {
    return {
      success: false,
      message: login.message || "Failed to login with Ekart",
      data: null as any,
      contentType: "",
    };
  }

  try {
    const response = await axios.post<ArrayBuffer>(
      `${getEkartBaseUrl()}/api/v1/package/label`,
      { ids: [trackingId] },
      {
        responseType: "arraybuffer",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${login.token}`,
        },
        timeout: 45000,
      },
    );

    const contentType = String(response.headers?.["content-type"] || "");
    return {
      success: true,
      message: "Label downloaded",
      data: Buffer.from(response.data),
      contentType,
    };
  } catch (error: any) {
    return {
      success: false,
      message:
        error?.response?.data?.message ||
        error?.response?.data?.description ||
        error?.response?.data?.error ||
        error?.message ||
        "Ekart label download failed",
      data: null as any,
      contentType: "",
    };
  }
};

/** Unwrap `{ success, data }`, nested `{ data: { track } }`, etc. from proxies / API variants. */
const unwrapEkartTrackPayload = (raw: unknown): unknown => {
  if (raw == null || typeof raw !== "object") return raw;
  let cur: any = raw;
  for (let depth = 0; depth < 4; depth += 1) {
    if (cur == null || typeof cur !== "object") break;
    if (
      typeof cur.success === "boolean" &&
      cur.data &&
      typeof cur.data === "object"
    ) {
      cur = cur.data;
      continue;
    }
    if (
      !cur.track &&
      cur.data &&
      typeof cur.data === "object" &&
      cur.data.track
    ) {
      cur = cur.data;
      continue;
    }
    break;
  }
  return cur;
};

/** Prefer row with largest `ctime` — Ekart does not always sort `details` by time. */
const pickLatestDetailByCtime = (
  details: unknown[],
): Record<string, unknown> | null => {
  if (!Array.isArray(details) || details.length === 0) return null;
  let best: Record<string, unknown> | null = null;
  let bestCtime = Number.NEGATIVE_INFINITY;
  for (const row of details) {
    if (row == null || typeof row !== "object") continue;
    const o = row as Record<string, unknown>;
    const t = Number(o.ctime);
    const ctime = Number.isFinite(t) ? t : Number.NaN;
    if (!Number.isFinite(ctime)) {
      if (best == null) best = o;
      continue;
    }
    if (ctime > bestCtime) {
      bestCtime = ctime;
      best = o;
    } else if (ctime === bestCtime && best != null) {
      const ns = String((o as { status?: unknown }).status ?? "").toUpperCase();
      const bs = String(
        (best as { status?: unknown }).status ?? "",
      ).toUpperCase();
      const newRto = ns.includes("RTO") || ns.includes("RETURN_TO_ORIGIN");
      const oldRto = bs.includes("RTO") || bs.includes("RETURN_TO_ORIGIN");
      if (newRto && !oldRto) {
        best = o;
      } else if (!newRto && !oldRto) {
        const newIt = ns.includes("IN_TRANSIT") && !ns.includes("RTO");
        const oldIt = bs.includes("IN_TRANSIT") && !bs.includes("RTO");
        if (newIt && !oldIt) {
          best = o;
        }
      }
    }
  }
  if (best != null) return best;
  const last = details[details.length - 1];
  return last != null && typeof last === "object"
    ? (last as Record<string, unknown>)
    : null;
};

export const resolveEkartTrackNode = (rawBody: unknown) => {
  const unwrapped = unwrapEkartTrackPayload(rawBody);
  const d = unwrapped as Record<string, unknown> | null | undefined;
  if (!d || typeof d !== "object") {
    return {
      details: [] as unknown[],
      trackStatus: "",
      lastDetail: null as Record<string, unknown> | null,
    };
  }

  let track = (d as { track?: { details?: unknown[]; status?: unknown } })
    .track;
  const inner = (
    d as { data?: { track?: { details?: unknown[]; status?: unknown } } }
  ).data?.track;
  if (track == null && inner != null) {
    track = inner;
  } else if (
    (!Array.isArray(track?.details) || (track?.details?.length ?? 0) === 0) &&
    inner != null &&
    Array.isArray(inner.details) &&
    inner.details.length > 0
  ) {
    track = inner;
  }

  const details = Array.isArray(track?.details) ? track.details : [];
  const trackStatus = String(track?.status ?? "").trim();
  const lastDetail = pickLatestDetailByCtime(details);

  return { details, trackStatus, lastDetail };
};

export const trackEkartPackage = async (trackingId: string) => {
  const login = await loginEkart();
  if (!login.success || !login.token) {
    return {
      success: false,
      message: login.message || "Failed to login with Ekart",
      data: null,
    };
  }

  try {
    const response = await axios.get<any>(
      `${getEkartBaseUrl()}/api/v1/track/${encodeURIComponent(trackingId)}`,
      {
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${login.token}`,
        },
        timeout: 30000,
      },
    );
    console.log(
      response,
      "3434534",
      getEkartBaseUrl(),
      encodeURIComponent(trackingId),
    );

    return {
      success: true,
      data: response.data,
      message: "Tracking details fetched",
    };
  } catch (error: any) {
    return {
      success: false,
      message:
        error?.response?.data?.message ||
        error?.response?.data?.description ||
        error?.response?.data?.error ||
        error?.message ||
        "Ekart tracking failed",
      data: error?.response?.data ?? null,
    };
  }
};

export const uploadEkartLabelToS3 = async (
  labelBuffer: Buffer,
  trackingId: string,
) => {
  const bucket = process.env.AWS_BUCKET;
  if (!bucket) return null;

  const key = `uploads/ekart_labels/ekart-shipping-label-${trackingId}.pdf`;
  const uploadRes = await s3
    .upload({
      Bucket: bucket,
      Key: key,
      Body: labelBuffer,
      ContentType: "application/pdf",
      ACL: "public-read",
    })
    .promise();

  return uploadRes.Location;
};
