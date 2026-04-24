import { prisma } from "../prisma";
import { ApiResponse } from "../types/loginDto";

export type FarmerTagOutBody = {
  tab?: string;
  callType?: string;
  levelTag?: string;
  cropCattle?: string;
  remark?: string;
};

export const createFarmerTagOutService = async (
  adminUserId: number,
  farmerUserId: number,
  body: FarmerTagOutBody,
): Promise<ApiResponse> => {
  try {
    if (!adminUserId || Number.isNaN(adminUserId)) {
      return {
        status: false,
        statusCode: 401,
        data: null,
        msg: "Unauthorized",
      };
    }

    const farmer = await prisma.user.findFirst({
      where: { id: farmerUserId, deletedAt: null },
      select: { id: true },
    });

    if (!farmer) {
      return {
        status: false,
        statusCode: 404,
        data: null,
        msg: "Farmer not found",
      };
    }

    const log = await prisma.farmerTagLog.create({
      data: {
        farmerId: farmerUserId,
        taggedById: adminUserId,
        tab: body.tab ?? null,
        callType: body.callType ?? null,
        levelTag: body.levelTag ?? null,
        cropCattle: body.cropCattle ?? null,
        remark: body.remark ?? null,
      },
    });

    return {
      status: true,
      statusCode: 201,
      data: { id: log.id },
      msg: "Tag out saved",
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      data: null,
      msg: error?.message || "Failed to save tag out",
    };
  }
};
