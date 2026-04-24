import { prisma } from "../prisma";

const DEFAULT_BATCH = 500;

type MsisdnRecord = {
  phoneno: string;
  Audio_file: string;
  campaign_name: string;
};

type ObdResponse = {
  [key: string]: unknown;
  status?: string;
  leadid?: string;
  Value?: string;
};

/** Indian mobile: 10 digits starting 6–9 (matches Laravel MarketingController::isValidPhone). */
export function isValidINMobile10(digits: string): boolean {
  const d = digits.replace(/\D/g, "");
  const ten = d.length >= 10 ? d.slice(-10) : d;
  return /^[6-9]\d{9}$/.test(ten);
}

export function rawPhoneToMsisdnRecord(
  raw: string,
  audioFile: string,
  campaignName: string,
): MsisdnRecord | null {
  const cleaned = raw.replace(/\D/g, "");
  const ten = cleaned.length >= 10 ? cleaned.slice(-10) : cleaned;
  if (!isValidINMobile10(ten)) return null;
  return {
    phoneno: ten,
    Audio_file: audioFile,
    campaign_name: campaignName,
  };
}

export function buildMsisdnList(
  phones: Iterable<string>,
  audioFile: string,
  campaignName: string,
): MsisdnRecord[] {
  const seen = new Set<string>();
  const out: MsisdnRecord[] = [];
  for (const p of phones) {
    const rec = rawPhoneToMsisdnRecord(p, audioFile, campaignName);
    if (!rec || seen.has(rec.phoneno)) continue;
    seen.add(rec.phoneno);
    out.push(rec);
  }
  return out;
}

export function getExotelObdConfig() {
  return {
    url:
      process.env.EXOTEL_OBD_URL?.trim() ||
      "https://api.voicensms.in/OBDAPI/webresources/CreateOBDCampaignPost",
    ukey: process.env.EXOTEL_OBD_UKEY?.trim() || "IusaJv03iIlHtOLcqRCO4LHjC",
    serviceno: process.env.EXOTEL_OBD_SERVICENO?.trim() || "7317956570",
    ivrtemplateid: process.env.EXOTEL_IVR_TEMPLATE_ID?.trim() || "1458",
  };
}

export async function postExotelObdCampaign(msisdnlist: MsisdnRecord[]): Promise<ObdResponse> {
  if (msisdnlist.length === 0) {
    return { status: "noop" };
  }
  const cfg = getExotelObdConfig();
  const payload = {
    sourcetype: "0",
    customivr: true,
    campaigntype: "4",
    filetype: "2",
    ukey: cfg.ukey,
    serviceno: cfg.serviceno,
    ivrtemplateid: cfg.ivrtemplateid,
    retryatmpt: 1,
    retryduration: 5,
    msisdnlist,
  };
  const res = await fetch(cfg.url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  console.log("[IVR][Exotel] CreateOBDCampaignPost response", {
    statusCode: res.status,
    body: text,
  });
  let json: ObdResponse;
  try {
    json = JSON.parse(text) as ObdResponse;
  } catch {
    throw new Error(`Exotel OBD non-JSON response (${res.status}): ${text.slice(0, 240)}`);
  }
  return json;
}

/** Laravel: updateOrInsert on ['leadid','campaign_name','audio_file']. */
export async function upsertIvrCampaignRow(params: {
  leadid: string;
  campaignName: string;
  audioFile: string | null;
  state: string | null;
}) {
  const audioKey = params.audioFile && params.audioFile.length > 0 ? params.audioFile : null;
  const existing = await prisma.ivrCampaign.findFirst({
    where: {
      leadid: params.leadid,
      campaignName: params.campaignName,
      audioFile: audioKey,
    },
  });
  if (existing) {
    return prisma.ivrCampaign.update({
      where: { id: existing.id },
      data: {
        state: params.state,
        campaignName: params.campaignName,
        audioFile: audioKey,
      },
    });
  }
  return prisma.ivrCampaign.create({
    data: {
      leadid: params.leadid,
      campaignName: params.campaignName,
      audioFile: audioKey,
      state: params.state,
    },
  });
}

export async function pushPhonesToExotelInBatches(
  phones: string[],
  opts: {
    campaignName: string;
    audioFile: string;
    stateForDb: string | null;
    batchSize?: number;
  },
): Promise<{
  batchesSent: number;
  numbersSent: number;
  exotelResponses: Array<{
    batchNo: number;
    numbersSent: number;
    response: ObdResponse;
  }>;
}> {
  const batchSize = opts.batchSize ?? DEFAULT_BATCH;
  let batchesSent = 0;
  let numbersSent = 0;
  const exotelResponses: Array<{
    batchNo: number;
    numbersSent: number;
    response: ObdResponse;
  }> = [];
  for (let i = 0; i < phones.length; i += batchSize) {
    const slice = phones.slice(i, i + batchSize);
    const msisdn = buildMsisdnList(slice, opts.audioFile, opts.campaignName);
    if (msisdn.length === 0) continue;
    console.log("[IVR][Exotel] Numbers being uploaded", {
      batchNo: Math.floor(i / batchSize) + 1,
      count: msisdn.length,
      numbers: msisdn.map((x) => x.phoneno),
    });
    const resp = await postExotelObdCampaign(msisdn);
    if (resp.status !== "success" || resp.leadid == null || String(resp.leadid).length === 0) {
      throw new Error(String(resp.Value ?? resp.status ?? "Exotel OBD failed"));
    }
    await upsertIvrCampaignRow({
      leadid: String(resp.leadid),
      campaignName: opts.campaignName,
      audioFile: opts.audioFile,
      state: opts.stateForDb,
    });
    batchesSent += 1;
    numbersSent += msisdn.length;
    exotelResponses.push({
      batchNo: batchesSent,
      numbersSent: msisdn.length,
      response: resp,
    });
  }
  return { batchesSent, numbersSent, exotelResponses };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Ameyo branch from Laravel uploadTopFarmersIVRCalls when audio_file is empty. */
export async function pushPhonesToAmeyoInBatches(
  phones: string[],
  opts: {
    campaignId: string;
    leadId: string;
    batchSize?: number;
    delayMsBetweenBatches?: number;
  },
): Promise<{ batchesSent: number }> {
  const batchSize = opts.batchSize ?? DEFAULT_BATCH;
  const url =
    process.env.AMEYO_IVR_UPLOAD_URL?.trim() ||
    "https://app10.ameyoemerge.in:7443/ameyowebaccess/command?command=uploadContactAndAddCallback";
  const hashKey =
    process.env.AMEYO_IVR_HASH_KEY?.trim() || "41a4fd49dce7107ea2c5d882e0b45a1b";

  let batchesSent = 0;
  for (let i = 0; i < phones.length; i += batchSize) {
    const slice = phones.slice(i, i + batchSize);
    const records = slice.map((number) => {
      const phone = number.replace("+91", "").trim().split("/")[0]?.trim() ?? "";
      return {
        customerRecord: {
          phone1: phone.replace(/\D/g, "").slice(-10),
        },
      };
    });
    const payload = {
      campaignId: opts.campaignId,
      customerAndCallbackRecords: records,
      leadId: opts.leadId,
      properties: {
        "update.customer": true,
        "migrate.customer": true,
      },
      attempts: "0",
      status: "NOT_TRIED",
    };
    const postData = new URLSearchParams();
    postData.set("data", JSON.stringify(payload));

    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "hash-key": hashKey,
        host: "gramikapp10.ameyoemerge.in",
        "policy-name": "token-based-authorization-policy",
        "requesting-host": "gramikapp10.ameyoemerge.in",
      },
      body: postData.toString(),
    });
    if (res.status !== 200) {
      const t = await res.text();
      throw new Error(`Ameyo upload HTTP ${res.status}: ${t.slice(0, 200)}`);
    }
    batchesSent += 1;
    const delay = opts.delayMsBetweenBatches ?? 1000;
    if (i + batchSize < phones.length && delay > 0) {
      await sleep(delay);
    }
  }
  return { batchesSent };
}
