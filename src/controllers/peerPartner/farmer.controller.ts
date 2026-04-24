import { Response } from "express";
import { apiResponse } from "../../config/helper";
import {
  getPeerPartnerFarmersService,
  getAllPeerPartnerPPService,
  getFarmersList,
  getPeerPartnerConnectionsService,
  getPeerPartnerConnectionDetailService,
  deletePeerPartnerConnectionService,
} from "../../services/peerPartner/farmer.service";

export const getFarmerList = async (req: any, res: Response): Promise<void> => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      apiResponse(res, 401, null, "Authorization required");
      return;
    }

    const { page, limit, search } = req.query;
    const result = await getPeerPartnerFarmersService(Number(userId), {
      page: Number(page),
      limit: Number(limit),
      search: search as string | undefined,
    });

    apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const getAllPPList = async (req: any, res: Response): Promise<void> => {
  try {
    const { page, limit, search } = req.query;
    const result = await getAllPeerPartnerPPService({
      page: Number(page),
      limit: Number(limit),
      search: search as string | undefined,
    });

    apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const getFarmersListForAdmin = async (
  req: any,
  res: Response,
): Promise<void> => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      apiResponse(res, 401, null, "Authorization required");
      return;
    }

    const { page, limit, search } = req.query;
    const result = await getFarmersList({
      page: Number(page),
      limit: Number(limit),
      search: search as string | undefined,
    });

    apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const getConnections = async (req: any, res: Response): Promise<void> => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      apiResponse(res, 401, null, "Authorization required");
      return;
    }

    const userType = req.query?.user_type as string | undefined;
    const result = await getPeerPartnerConnectionsService(
      Number(userId),
      userType,
    );
    apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (_error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const getConnectionDetail = async (req: any, res: Response): Promise<void> => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      apiResponse(res, 401, null, "Authorization required");
      return;
    }

    const connectionId = Number(req.query?.connection_id);

    const result = await getPeerPartnerConnectionDetailService(
      Number(userId),
      connectionId,
    );
    apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (_error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const deleteConnection = async (
  req: any,
  res: Response,
): Promise<void> => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      apiResponse(res, 401, null, "Authorization required");
      return;
    }

    const id = Number(req.params?.id);
    if (!Number.isFinite(id) || id <= 0) {
      apiResponse(res, 400, null, "Valid connection id is required");
      return;
    }

    const result = await deletePeerPartnerConnectionService(Number(userId), id);
    apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (_error) {
    apiResponse(res, 500, null, "Internal server error");
  }
};
