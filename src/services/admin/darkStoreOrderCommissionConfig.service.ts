import { prisma } from "../../prisma";

const SINGLETON_ID = 1;

export type DarkStoreOrderCommissionConfigDto = {
  id: number;
  growerCommissionPercent: number;
  directOrderCommissionPercent: number;
  createdAt: Date;
  updatedAt: Date;
};

const toDto = (row: {
  id: number;
  growerCommissionPercent: number;
  directOrderCommissionPercent: number;
  createdAt: Date;
  updatedAt: Date;
}): DarkStoreOrderCommissionConfigDto => ({
  id: row.id,
  growerCommissionPercent: Number(row.growerCommissionPercent),
  directOrderCommissionPercent: Number(row.directOrderCommissionPercent),
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

export const getDarkStoreOrderCommissionConfigService = async () => {
  try {
    const row = await prisma.darkStoreOrderCommissionConfig.findUnique({
      where: { id: SINGLETON_ID },
    });
    if (!row) {
      return {
        status: true as const,
        statusCode: 200,
        msg: "No commission config saved yet — defaults returned",
        data: {
          id: SINGLETON_ID,
          growerCommissionPercent: 0,
          directOrderCommissionPercent: 0,
          createdAt: null as Date | null,
          updatedAt: null as Date | null,
        },
      };
    }
    return {
      status: true as const,
      statusCode: 200,
      msg: "Dark store order commission config fetched",
      data: toDto(row),
    };
  } catch (error: unknown) {
    const msg =
      error instanceof Error ? error.message : "Internal server error";
    return {
      status: false as const,
      statusCode: 500,
      msg,
      data: null,
    };
  }
};

export const upsertDarkStoreOrderCommissionConfigService = async (input: {
  growerCommissionPercent: number;
  directOrderCommissionPercent: number;
}) => {
  try {
    const grower = Math.min(100, Math.max(0, Number(input.growerCommissionPercent)));
    const direct = Math.min(100, Math.max(0, Number(input.directOrderCommissionPercent)));

    const row = await prisma.darkStoreOrderCommissionConfig.upsert({
      where: { id: SINGLETON_ID },
      create: {
        id: SINGLETON_ID,
        growerCommissionPercent: grower,
        directOrderCommissionPercent: direct,
      },
      update: {
        growerCommissionPercent: grower,
        directOrderCommissionPercent: direct,
      },
    });

    return {
      status: true as const,
      statusCode: 200,
      msg: "Dark store order commission config saved",
      data: toDto(row),
    };
  } catch (error: unknown) {
    const msg =
      error instanceof Error ? error.message : "Internal server error";
    return {
      status: false as const,
      statusCode: 500,
      msg,
      data: null,
    };
  }
};
