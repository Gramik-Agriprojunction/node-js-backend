const prisma = require("../../prisma");
import {
  rolesList,
  permissionsList,
  removeAndAddPermissions,
  roleCreate,
  roleUpdate,
  roleDelete,
} from "../../services/roleAndPermission.service";

import { apiResponse } from "../../config/helper";
import { Response, Request } from "express";

export const roleList = async (req: Request, res: Response) => {
  try {
    const listRes = await rolesList({
      ...(req.query as any),
      user: (req as any).user,
    });
    apiResponse(res, 200, listRes, "Role List");
  } catch (error) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};

export const permissionList = async (req: Request, res: Response) => {
  try {
    const listRes = await permissionsList(req.query);
    apiResponse(res, 200, listRes, "Permission List");
  } catch (error) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};

export const removeAndAddPermission = async (req: Request, res: Response) => {
  try {
    const createRes = await removeAndAddPermissions(
      req.body?.roleId,
      req.body?.permissionIds,
    );
    apiResponse(res, 200, createRes, "Permissions Updated");
  } catch (error) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};

export const createRole = async (req: Request, res: Response) => {
  try {
    const createRes = await roleCreate(req.body);
    apiResponse(res, createRes?.statusCode, createRes?.data, createRes?.msg);
  } catch (error) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};

export const updateRole = async (req: Request, res: Response) => {
  try {
    const updateRes = await roleUpdate(req.body, Number(req.params.id));
    apiResponse(res, updateRes?.statusCode, updateRes?.data, updateRes?.msg);
  } catch (error) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};

export const deleteRole = async (req: Request, res: Response) => {
  try {
    const deleteRes = await roleDelete(Number(req.params.id));
    apiResponse(res, deleteRes?.statusCode, deleteRes?.data, deleteRes?.msg);
  } catch (error) {
    return apiResponse(res, 500, null, "Internal server error");
  }
};
