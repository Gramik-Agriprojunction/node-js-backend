import axios from "axios";
import { prisma } from "../prisma";

type CreateCampaignPayload = {
  name?: string;
  location_state?: number | string;
  location_district?: Array<number | string> | number | string | null;
  location_pincode?: string | number | null;
  campaign_id?: number | string;
  lead_id?: number | string;
  total_uploaded?: number | string | null;
};

const normalizeDistrictIds = (
  value: CreateCampaignPayload["location_district"],
): number[] => {
  if (Array.isArray(value)) {
    return value
      .map((id) => Number(id))
      .filter((id) => Number.isInteger(id) && id > 0);
  }

  if (value === undefined || value === null || value === "") return [];

  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? [parsed] : [];
};

const normalizePhone = (mobile: string | null | undefined) => {
  const digits = String(mobile ?? "").replace(/\D/g, "");
  const local10 = digits.length > 10 ? digits.slice(-10) : digits;
  return local10.length === 10 ? local10 : null;
};

const getAmeyoConfig = () => ({
  url:
    process.env.AMEYO_UPLOAD_URL?.trim() ||
    "https://app10.ameyoemerge.in:7443/ameyowebaccess/command?command=uploadContactAndAddCallback",
  hashKey:
    process.env.AMEYO_HASH_KEY?.trim() || "41a4fd49dce7107ea2c5d882e0b45a1b",
  host: process.env.AMEYO_HOST?.trim() || "gramikapp10.ameyoemerge.in",
  policyName:
    process.env.AMEYO_POLICY_NAME?.trim() || "token-based-authorization-policy",
  requestingHost:
    process.env.AMEYO_REQUESTING_HOST?.trim() || "gramikapp10.ameyoemerge.in",
});

const getLocationCampaignFilters = async (payload: CreateCampaignPayload) => {
  const stateId = Number(payload.location_state);
  const state = await prisma.state.findUnique({
    where: { id: stateId },
    select: { id: true, name: true },
  });

  if (!state) return null;

  const districtIds = normalizeDistrictIds(payload.location_district);
  const districtDelegate = (prisma as any).district as
    | {
        findMany: (args: {
          where: { id: { in: number[] } };
          select: { name: true };
        }) => Promise<Array<{ name: string }>>;
      }
    | undefined;
  const districtRows: Array<{ name: string }> = districtIds.length
    ? districtDelegate
      ? await districtDelegate.findMany({
          where: { id: { in: districtIds } },
          select: { name: true },
        })
      : await prisma.$queryRawUnsafe<Array<{ name: string }>>(
          `SELECT name FROM districts WHERE id IN (${districtIds.map(() => "?").join(", ")})`,
          ...districtIds,
        )
    : [];
  const districts = districtRows
    .map((row: { name: string }) => String(row.name ?? "").trim())
    .filter(Boolean);

  const pincode =
    payload.location_pincode === undefined ||
    payload.location_pincode === null ||
    String(payload.location_pincode).trim() === ""
      ? null
      : String(payload.location_pincode).trim();

  const userWhere: any = {
    mobile: { not: null },
    location: {
      is: {
        state: {
          contains: state.name,
          mode: "insensitive",
        },
        ...(districts.length ? { district: { in: districts } } : {}),
        ...(pincode
          ? {
              pin: {
                contains: pincode,
                mode: "insensitive",
              },
            }
          : {}),
      },
    },
  };

  return { state, districts, pincode, userWhere };
};

export const createAdminCampaignService = async (
  payload: CreateCampaignPayload,
) => {
  const name = String(payload.name ?? "").trim();
  const campaignId = Number(payload.campaign_id);
  const leadId = Number(payload.lead_id);
  const totalUploaded =
    payload.total_uploaded === undefined ||
    payload.total_uploaded === null ||
    String(payload.total_uploaded).trim() === ""
      ? 0
      : Number(payload.total_uploaded);

  if (!name) {
    return {
      status: false,
      statusCode: 422,
      data: null,
      msg: "name is required",
    };
  }
  if (!Number.isInteger(Number(payload.location_state))) {
    return {
      status: false,
      statusCode: 422,
      data: null,
      msg: "location_state is required",
    };
  }
  if (!Number.isInteger(campaignId) || campaignId <= 0) {
    return {
      status: false,
      statusCode: 422,
      data: null,
      msg: "campaign_id is required",
    };
  }
  if (!Number.isInteger(leadId) || leadId <= 0) {
    return {
      status: false,
      statusCode: 422,
      data: null,
      msg: "lead_id is required",
    };
  }

  try {
    const filters = await getLocationCampaignFilters(payload);
    if (!filters) {
      return {
        status: false,
        statusCode: 404,
        data: null,
        msg: "State not found",
      };
    }

    const userCount = await prisma.user.count({ where: filters.userWhere });

    const inserted = await prisma.exotelCampaignRunning.create({
      data: {
        name,
        state: filters.state.name,
        district: filters.districts.length
          ? JSON.stringify(filters.districts)
          : null,
        pincode: filters.pincode,
        campaignId,
        leadId,
        totalNumbers: userCount ?? 0,
        totalUploaded: Number.isFinite(totalUploaded) ? totalUploaded : 0,
        type: "Location",
      },
      select: { id: true },
    });

    return {
      status: true,
      statusCode: 201,
      data: { campaign_id: inserted.id ?? null },
      msg: "Campaign created successfully",
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      data: null,
      msg: error?.message || "Failed to create campaign",
    };
  }
};

export const getAdminCampaignsService = async (query: any) => {
  const page = Math.max(1, parseInt(String(query?.page ?? "1"), 10) || 1);
  const limit = Math.min(
    100,
    Math.max(1, parseInt(String(query?.limit ?? "10"), 10) || 10),
  );
  const offset = (page - 1) * limit;

  try {
    const [campaignRows, total, campaigns] = await Promise.all([
      prisma.exotelCampaignRunning.findMany({
        orderBy: { id: "desc" },
        skip: offset,
        take: limit,
      }),
      prisma.exotelCampaignRunning.count(),
      prisma.campaign.findMany({
        select: { campaignId: true, name: true },
      }),
    ]);

    const campaignNameMap = new Map(
      campaigns.map((campaign) => [campaign.campaignId, campaign.name]),
    );

    const rows = campaignRows.map((row) => ({
      id: row.id,
      name: row.name,
      state: row.state,
      district: row.district,
      pincode: row.pincode,
      campaign_name: campaignNameMap.get(row.campaignId) ?? null,
      total_numbers: row.totalNumbers,
      created_at: row.createdAt,
      type: row.type,
    }));

    return {
      status: true,
      statusCode: 200,
      data: {
        data: rows,
        meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
      },
      msg: "Campaigns fetched successfully",
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      data: null,
      msg: error?.message || "Failed to fetch campaigns",
    };
  }
};

export const uploadLocationCampaignNumbersService = async (
  campaignRowId: number,
) => {
  try {
    const campaign = await prisma.exotelCampaignRunning.findUnique({
      where: { id: campaignRowId },
      select: {
        id: true,
        state: true,
        district: true,
        pincode: true,
        campaignId: true,
        leadId: true,
      },
    });

    if (!campaign) {
      return {
        status: false,
        statusCode: 404,
        data: null,
        msg: "Campaign not found",
      };
    }

    const districtsRaw = campaign.district
      ? JSON.parse(String(campaign.district))
      : [];
    const districts = Array.isArray(districtsRaw)
      ? districtsRaw.flatMap((value: any) =>
          Array.isArray(value) ? value : [value],
        )
      : [];

    const userWhere: any = {
      mobile: { not: null },
      // location: {
      //   is: {
      //     ...(campaign.state
      //       ? {
      //           state: {
      //             contains: String(campaign.state),
      //             mode: "insensitive",
      //           },
      //         }
      //       : {}),
      //     ...(districts.length ? { district: { in: districts } } : {}),
      //     ...(campaign.pincode
      //       ? {
      //           pin: {
      //             contains: String(campaign.pincode),
      //             mode: "insensitive",
      //           },
      //         }
      //       : {}),
      //   },
      // },
    };

    const users = await prisma.user.findMany({
      where: userWhere,
      select: { mobile: true },
      orderBy: { id: "desc" },
      take: 10000,
    });

    const numbers = [
      ...new Set(
        users
          .map((user) => normalizePhone(user.mobile))
          .filter((value): value is string => Boolean(value)),
      ),
    ];

    if (!numbers.length) {
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: "No valid numbers found to upload",
      };
    }

    const ameyo = getAmeyoConfig();
    const batchSize = 50;
    let uploadedBatches = 0;

    for (let index = 0; index < numbers.length; index += batchSize) {
      const batch = numbers.slice(index, index + batchSize);
      const payload = {
        campaignId: campaign.campaignId,
        customerAndCallbackRecords: batch.map((number) => ({
          customerRecord: { phone1: number },
        })),
        leadId: campaign.leadId,
        properties: {
          "update.customer": true,
          "migrate.customer": true,
        },
        attempts: "0",
        status: "NOT_TRIED",
      };

      const form = new URLSearchParams({
        data: JSON.stringify(payload),
      });

      const response = await axios.post(ameyo.url, form.toString(), {
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "hash-key": ameyo.hashKey,
          host: ameyo.host,
          "policy-name": ameyo.policyName,
          "requesting-host": ameyo.requestingHost,
        },
        timeout: 20000,
        validateStatus: () => true,
      });

      if (response.status < 200 || response.status >= 300) {
        return {
          status: false,
          statusCode: 502,
          data: response.data ?? null,
          msg: `Something went wrong in ${uploadedBatches}`,
        };
      }

      uploadedBatches += 1;
    }

    const totalUploaded = Math.min(uploadedBatches * batchSize, numbers.length);

    await prisma.exotelCampaignRunning.update({
      where: { id: campaignRowId },
      data: { totalUploaded },
    });

    return {
      status: true,
      statusCode: 200,
      data: {
        total: numbers.length,
        uploaded: totalUploaded,
      },
      msg: `Total ${totalUploaded} Numbers uploaded successfully`,
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      data: null,
      msg: error?.message || "Failed to upload campaign numbers",
    };
  }
};
