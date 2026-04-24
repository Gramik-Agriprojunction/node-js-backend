import axios from "axios";
import { prisma } from "../prisma";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Yield to the event loop to smooth CPU / I/O during long syncs. */
const yieldEventLoop = () =>
  new Promise<void>((resolve) => {
    setImmediate(resolve);
  });

function intEnv(key: string, fallback: number, min: number, max: number): number {
  const v = Number.parseInt(process.env[key] ?? "", 10);
  if (!Number.isFinite(v)) return fallback;
  return Math.min(max, Math.max(min, v));
}

/** Yield after this many DB writes (default 25). */
function syncDbChunkSize(): number {
  return intEnv("FACEBOOK_SYNC_DB_CHUNK_SIZE", 25, 5, 150);
}

function syncAdsPageLimit(): number {
  return intEnv("FACEBOOK_SYNC_ADS_PAGE_LIMIT", 25, 10, 100);
}

function syncLeadsPageLimit(): number {
  return intEnv("FACEBOOK_SYNC_LEADS_PAGE_LIMIT", 25, 10, 100);
}

/** Delay between lead forms in ms (default 0); use e.g. 200–500 to reduce burst traffic. */
function syncBetweenFormsMs(): number {
  return intEnv("FACEBOOK_SYNC_BETWEEN_FORMS_MS", 0, 0, 60_000);
}

const graphVersion = () =>
  (process.env.FACEBOOK_GRAPH_API_VERSION || "v23.0").replace(/^v?/, "v");

const baseGraphUrl = () => `https://graph.facebook.com/${graphVersion()}`;

const appId = () => process.env.FACEBOOK_APP_ID?.trim() || "";
const appSecret = () => process.env.FACEBOOK_APP_SECRET?.trim() || "";
const adAccountId = () => process.env.FACEBOOK_AD_ACCOUNT_ID?.trim() || "";

export function graphErr(e: unknown): string {
  if (
    typeof e === "object" &&
    e !== null &&
    "isAxiosError" in e &&
    (e as { isAxiosError?: boolean }).isAxiosError
  ) {
    const ax = e as {
      message?: string;
      response?: {
        data?: { error?: { message?: string; code?: number } };
      };
    };
    const msg = ax.response?.data?.error?.message;
    if (msg) return msg;
    return ax.message || "Graph request failed";
  }
  if (e instanceof Error) return e.message;
  return String(e);
}

type Sig = { field_data?: Array<{ name?: string; values?: string[] }> };

function pickFullName(fieldData?: Sig["field_data"]): string | null {
  if (!fieldData?.length) return null;
  const row = fieldData.find((x) => x.name === "full_name");
  const v = row?.values?.[0];
  return v ? String(v).trim() || null : null;
}

function pickPhone(fieldData?: Sig["field_data"]): string | null {
  if (!fieldData?.length) return null;
  const names = new Set([
    "phone_number",
    "phone",
    "mobile_number",
    "फ़ोन_नंबर",
  ]);
  const row = fieldData.find((x) => x.name && names.has(String(x.name)));
  const v = row?.values?.[0];
  return v ? String(v).trim() || null : null;
}

/** Exchange short-lived token from env for long-lived and store in DB. */
export async function syncFacebookTokenFromEnv(): Promise<{
  id: number;
  expiresAt: Date | null;
  message: string;
}> {
  const id = appId();
  const secret = appSecret();
  const short = process.env.FACEBOOK_SHORT_LIVED_USER_TOKEN?.trim();
  if (!id || !secret) {
    throw new Error("FACEBOOK_APP_ID and FACEBOOK_APP_SECRET are required");
  }
  if (!short) {
    throw new Error("FACEBOOK_SHORT_LIVED_USER_TOKEN is required for initial sync");
  }

  const url = `${baseGraphUrl()}/oauth/access_token`;
  let data: {
    access_token?: string;
    expires_in?: number;
    error?: { message?: string };
  };
  try {
    const res = await axios.get<typeof data>(url, {
      params: {
        grant_type: "fb_exchange_token",
        client_id: id,
        client_secret: secret,
        fb_exchange_token: short,
      },
      timeout: 60_000,
    });
    data = res.data;
  } catch (e) {
    throw new Error(graphErr(e));
  }

  if (data.error?.message) {
    throw new Error(data.error.message);
  }
  if (!data.access_token) {
    throw new Error("No access_token in Graph response");
  }

  const expiresAt =
    data.expires_in && Number.isFinite(data.expires_in)
      ? new Date(Date.now() + data.expires_in * 1000)
      : null;

  const prev = await prisma.facebookToken.findFirst({
    orderBy: { id: "desc" },
  });

  const row = prev
    ? await prisma.facebookToken.update({
        where: { id: prev.id },
        data: {
          accessToken: data.access_token,
          expiresAt,
        },
      })
    : await prisma.facebookToken.create({
        data: {
          accessToken: data.access_token,
          expiresAt,
        },
      });

  return {
    id: row.id,
    expiresAt: row.expiresAt,
    message: prev
      ? "Long-lived token updated in facebook_tokens"
      : "Long-lived token saved to facebook_tokens",
  };
}

export async function getValidFacebookAccessToken(): Promise<string> {
  const id = appId();
  const secret = appSecret();
  if (!id || !secret) {
    throw new Error("FACEBOOK_APP_ID and FACEBOOK_APP_SECRET are required");
  }

  const latest = await prisma.facebookToken.findFirst({
    orderBy: { id: "desc" },
  });
  if (!latest) {
    throw new Error(
      "No token in DB. Call POST /admin/facebook/sync/token first (short-lived in .env).",
    );
  }

  const debug = await axios.get<{
    data?: { is_valid?: boolean };
    error?: { message?: string };
  }>("https://graph.facebook.com/debug_token", {
    params: {
      input_token: latest.accessToken,
      access_token: `${id}|${secret}`,
    },
    timeout: 30_000,
  });

  if (debug.data?.data?.is_valid === true) {
    return latest.accessToken;
  }

  const url = `${baseGraphUrl()}/oauth/access_token`;
  const { data: ref } = await axios.get<{
    access_token?: string;
    expires_in?: number;
    error?: { message?: string };
  }>(url, {
    params: {
      grant_type: "fb_exchange_token",
      client_id: id,
      client_secret: secret,
      fb_exchange_token: latest.accessToken,
    },
    timeout: 60_000,
  });

  if (!ref.access_token) {
    throw new Error(
      ref.error?.message ||
        "Token invalid and refresh failed. Run POST /admin/facebook/sync/token with a new short-lived token.",
    );
  }

  const expiresAt =
    ref.expires_in && Number.isFinite(ref.expires_in)
      ? new Date(Date.now() + ref.expires_in * 1000)
      : null;

  await prisma.facebookToken.update({
    where: { id: latest.id },
    data: {
      accessToken: ref.access_token,
      expiresAt,
    },
  });

  return ref.access_token;
}

type AdUpsertRow = {
  adId: string;
  payload: {
    campaignId: string | null;
    campaignName: string | null;
    leadGenFormId: string;
    message: string | null;
  };
};

/** Pull lead_gen_form_id from object_story_spec (link, video, or carousel child). */
function extractLeadGenFormIdFromObjectStorySpec(
  spec: Record<string, unknown> | undefined,
): string | null {
  if (!spec || typeof spec !== "object") return null;

  const fromCtaBlock = (block: Record<string, unknown> | undefined): string | null => {
    if (!block) return null;
    const cta = block.call_to_action as
      | { value?: { lead_gen_form_id?: string } }
      | undefined;
    const id = cta?.value?.lead_gen_form_id;
    return typeof id === "string" && id.trim() ? id.trim() : null;
  };

  const linkData = spec.link_data as Record<string, unknown> | undefined;
  const fromLink = fromCtaBlock(linkData);
  if (fromLink) return fromLink;

  const videoData = spec.video_data as Record<string, unknown> | undefined;
  const fromVideo = fromCtaBlock(videoData);
  if (fromVideo) return fromVideo;

  const children = spec.child_attachments as { data?: unknown[] } | undefined;
  const rows = Array.isArray(children?.data) ? children.data : [];
  for (const ch of rows) {
    if (!ch || typeof ch !== "object") continue;
    const chObj = ch as Record<string, unknown>;
    const subLink = chObj.link_data as Record<string, unknown> | undefined;
    const subVideo = chObj.video_data as Record<string, unknown> | undefined;
    const hit = fromCtaBlock(subLink) || fromCtaBlock(subVideo);
    if (hit) return hit;
  }

  return null;
}

function pickCreativeMessageFromSpec(
  spec: Record<string, unknown> | undefined,
): string | null {
  if (!spec) return null;
  const linkData = (spec.link_data || {}) as Record<string, unknown>;
  if (typeof linkData.message === "string") return linkData.message;
  const videoData = (spec.video_data || {}) as Record<string, unknown>;
  if (typeof videoData.message === "string") return videoData.message;
  return null;
}

/** Active ads (last_30d) → lead_gen_form_id → facebook_ads upsert (chunked DB + batched exists) */
export async function syncFacebookAdsFromGraph(options?: {
  pageDelayMs?: number;
  graphPageLimit?: number;
}): Promise<{
  inserted: number;
  updated: number;
  pages: number;
  skippedNoForm: number;
  /** Ads returned by Graph across all pages (before form filter). */
  graphAdsFetched: number;
  /** inserted + updated (rows actually written this run). */
  savedWithLeadForm: number;
  /** Total rows in facebook_ads after sync (matches CRM list total). */
  totalInDb: number;
}> {
  const token = await getValidFacebookAccessToken();
  const act = adAccountId();
  if (!act) {
    throw new Error("FACEBOOK_AD_ACCOUNT_ID is required (e.g. act_123...)");
  }

  const fields =
    "id,name,campaign{id,name},adcreatives{object_story_spec}";
  let after: string | undefined;
  let pages = 0;
  let inserted = 0;
  let updated = 0;
  let skippedNoForm = 0;
  let graphAdsFetched = 0;
  let retryDelay = 10_000;
  const pageDelay = options?.pageDelayMs ?? 3000;
  const graphLimit = options?.graphPageLimit ?? syncAdsPageLimit();
  const chunk = syncDbChunkSize();

  do {
    const { data: res } = await axios.get<{
      data?: Array<Record<string, unknown>>;
      paging?: { cursors?: { after?: string } };
      error?: { code?: number; message?: string };
    }>(`${baseGraphUrl()}/${act}/ads`, {
      params: {
        access_token: token,
        fields,
        "effective_status[0]": "ACTIVE",
        date_preset: "last_30d",
        limit: graphLimit,
        ...(after ? { after } : {}),
      },
      timeout: 120_000,
    });

    if (res.error) {
      const code = res.error.code;
      if ([80004, 4, 17].includes(Number(code))) {
        await sleep(retryDelay);
        retryDelay = Math.min(retryDelay * 2, 120_000);
        continue;
      }
      throw new Error(res.error.message || "Facebook ads API error");
    }

    retryDelay = 10_000;
    const ads = res.data || [];
    if (ads.length === 0) break;

    graphAdsFetched += ads.length;

    const toWrite: AdUpsertRow[] = [];
    for (const ad of ads) {
      const creatives = (ad as { adcreatives?: { data?: unknown[] } })
        .adcreatives?.data;
      const spec = Array.isArray(creatives)
        ? (creatives[0] as { object_story_spec?: Record<string, unknown> })
            ?.object_story_spec
        : undefined;
      const specObj =
        spec && typeof spec === "object"
          ? (spec as Record<string, unknown>)
          : undefined;
      const formId = extractLeadGenFormIdFromObjectStorySpec(specObj);
      const message = pickCreativeMessageFromSpec(specObj);
      const campaign = ad.campaign as
        | { id?: string; name?: string }
        | undefined;

      if (!formId) {
        skippedNoForm += 1;
        continue;
      }

      const adId = String((ad as { id?: string }).id || "");
      if (!adId) continue;

      toWrite.push({
        adId,
        payload: {
          campaignId: campaign?.id ?? null,
          campaignName: campaign?.name ?? null,
          leadGenFormId: formId,
          message,
        },
      });
    }

    if (toWrite.length > 0) {
      const ids = toWrite.map((r) => r.adId);
      const existingRows = await prisma.facebookAd.findMany({
        where: { adId: { in: ids } },
        select: { adId: true },
      });
      const existingSet = new Set(existingRows.map((e) => e.adId));

      for (let i = 0; i < toWrite.length; i++) {
        const row = toWrite[i];
        const { adId, payload } = row;
        if (existingSet.has(adId)) {
          await prisma.facebookAd.update({
            where: { adId },
            data: payload,
          });
          updated += 1;
        } else {
          await prisma.facebookAd.create({
            data: {
              adId,
              ...payload,
            },
          });
          inserted += 1;
        }
        if ((i + 1) % chunk === 0) await yieldEventLoop();
      }
    }

    pages += 1;
    after = res.paging?.cursors?.after;
    await yieldEventLoop();
    if (after) await sleep(pageDelay);
  } while (after);

  const totalInDb = await prisma.facebookAd.count();
  const savedWithLeadForm = inserted + updated;

  return {
    inserted,
    updated,
    pages,
    skippedNoForm,
    graphAdsFetched,
    savedWithLeadForm,
    totalInDb,
  };
}

/** Fetch leads for one form from Graph; upsert into DB (one Graph page at a time). */
export async function syncFacebookLeadsForForm(
  formId: string,
  accessToken: string,
  options?: { pageDelayMs?: number; graphPageLimit?: number },
): Promise<number> {
  const fields =
    "created_time,ad_id,ad_name,campaign_id,campaign_name,field_data";
  let after: string | undefined;
  let count = 0;
  let retryDelay = 10_000;
  const pageDelay = options?.pageDelayMs ?? 3000;
  const graphLimit = options?.graphPageLimit ?? syncLeadsPageLimit();
  const chunk = syncDbChunkSize();

  do {
    const { data: res } = await axios.get<{
      data?: Array<{
        id?: string;
        created_time?: string;
        ad_id?: string;
        ad_name?: string;
        campaign_id?: string;
        campaign_name?: string;
        field_data?: Sig["field_data"];
      }>;
      paging?: { cursors?: { after?: string } };
      error?: { code?: number; message?: string };
    }>(`${baseGraphUrl()}/${formId}/leads`, {
      params: {
        access_token: accessToken,
        fields,
        limit: graphLimit,
        ...(after ? { after } : {}),
      },
      timeout: 120_000,
    });

    if (res.error) {
      const code = res.error.code;
      if ([4, 17, 80004].includes(Number(code))) {
        await sleep(retryDelay);
        retryDelay = Math.min(retryDelay * 2, 120_000);
        continue;
      }
      throw new Error(res.error.message || "Facebook leads API error");
    }

    retryDelay = 10_000;
    const rows = res.data || [];
    if (rows.length === 0) break;

    for (let i = 0; i < rows.length; i++) {
      const lead = rows[i];
      const leadId = lead.id ? String(lead.id) : "";
      if (!leadId) continue;

      const fd = lead.field_data;
      const fullName = pickFullName(fd);
      const phoneNumber = pickPhone(fd);
      let createdTime: Date | null = null;
      if (lead.created_time) {
        const d = new Date(lead.created_time);
        createdTime = Number.isNaN(d.getTime()) ? null : d;
      }

      await prisma.facebookAdsLead.upsert({
        where: { leadId },
        create: {
          leadId,
          adId: lead.ad_id ? String(lead.ad_id) : null,
          adName: lead.ad_name ?? null,
          campaignId: lead.campaign_id ? String(lead.campaign_id) : null,
          campaignName: lead.campaign_name ?? null,
          fieldData: fd ? (fd as object) : undefined,
          fullName,
          phoneNumber,
          createdTime,
        },
        update: {
          adId: lead.ad_id ? String(lead.ad_id) : null,
          adName: lead.ad_name ?? null,
          campaignId: lead.campaign_id ? String(lead.campaign_id) : null,
          campaignName: lead.campaign_name ?? null,
          fieldData: fd ? (fd as object) : undefined,
          fullName,
          phoneNumber,
          createdTime,
        },
      });
      count += 1;
      if (count % chunk === 0) await yieldEventLoop();
    }

    after = res.paging?.cursors?.after;
    await yieldEventLoop();
    if (after) await sleep(pageDelay);
  } while (after);

  return count;
}

export async function syncFacebookLeadsFromDbForms(options?: {
  formId?: string;
  syncAll?: boolean;
}): Promise<{
  forms: string[];
  leadsImported: number;
  perForm: Record<string, number>;
  /** When syncing multiple forms: per-form Graph errors (other forms still sync). */
  formErrors?: Record<string, string>;
}> {
  const token = await getValidFacebookAccessToken();
  const perForm: Record<string, number> = {};
  const formErrors: Record<string, string> = {};
  let forms: string[] = [];
  const singleFormId = options?.formId?.trim();

  if (singleFormId) {
    forms = [singleFormId];
  } else if (options?.syncAll) {
    const grouped = await prisma.facebookAd.groupBy({
      by: ["leadGenFormId"],
      where: { leadGenFormId: { not: null } },
    });
    forms = grouped
      .map((g) => g.leadGenFormId)
      .filter((id): id is string => id != null && id.length > 0);
  }

  if (forms.length === 0) {
    throw new Error(
      "No form id: pass { \"formId\": \"...\" } or { \"syncAll\": true } (requires rows in facebook_ads from sync/ads).",
    );
  }

  let leadsImported = 0;
  const betweenForms = syncBetweenFormsMs();
  for (let fi = 0; fi < forms.length; fi++) {
    const fid = forms[fi];
    try {
      const n = await syncFacebookLeadsForForm(fid, token);
      perForm[fid] = n;
      leadsImported += n;
    } catch (e) {
      const msg = graphErr(e);
      formErrors[fid] = msg;
      perForm[fid] = 0;
      if (singleFormId) {
        throw new Error(
          `Lead form ${fid}: ${msg}. Check token scopes (e.g. leads_retrieval, page permissions) and that the form id exists for this ad account.`,
        );
      }
    }
    if (fi < forms.length - 1) {
      await yieldEventLoop();
      if (betweenForms > 0) await sleep(betweenForms);
    }
  }

  return {
    forms,
    leadsImported,
    perForm,
    ...(Object.keys(formErrors).length > 0 ? { formErrors } : {}),
  };
}

/** Sync ads from Graph, then leads for every distinct lead_gen_form_id in DB. */
export async function syncFacebookAdsThenAllLeads(): Promise<{
  ads: Awaited<ReturnType<typeof syncFacebookAdsFromGraph>>;
  leads: Awaited<ReturnType<typeof syncFacebookLeadsFromDbForms>> | null;
  leadsSkippedReason?: string;
}> {
  const ads = await syncFacebookAdsFromGraph();
  try {
    const leads = await syncFacebookLeadsFromDbForms({ syncAll: true });
    return { ads, leads };
  } catch (e) {
    const msg = graphErr(e);
    if (msg.includes("No form id")) {
      return {
        ads,
        leads: null,
        leadsSkippedReason:
          "No lead-gen form ids in DB yet (run sync/ads and ensure ads have forms).",
      };
    }
    throw e;
  }
}

export async function getFacebookSyncStatus() {
  const [tokenRow, adsCount, leadsCount] = await Promise.all([
    prisma.facebookToken.findFirst({
      orderBy: { id: "desc" },
      select: { id: true, expiresAt: true, createdAt: true },
    }),
    prisma.facebookAd.count(),
    prisma.facebookAdsLead.count(),
  ]);

  return {
    hasToken: !!tokenRow,
    tokenExpiresAt: tokenRow?.expiresAt ?? null,
    tokenRowId: tokenRow?.id ?? null,
    adsCount,
    leadsCount,
    adAccountConfigured: !!adAccountId(),
    graphVersion: graphVersion(),
  };
}