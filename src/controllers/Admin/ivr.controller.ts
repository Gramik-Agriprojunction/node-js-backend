import { Request, Response } from "express";
import { apiResponse } from "../../config/helper";
import {
  assignIvrLead,
  bulkAssignIvrLeads,
  getIvrOrderReport,
  getIvrOrdersSummary,
  isIvrAdminRole,
  listIvrCampaigns,
  listStaticIvrLeads,
  parseDateRange,
  setIvrLeadClosed,
} from "../../services/ivr.service";
import {
  uploadAppFarmersIvr,
  uploadDppOnBoardIvr,
  uploadFacebookIvr,
  uploadNotBoardedFarmersIvr,
  uploadStaticIvrFromUsers,
  uploadTopFarmersIvr,
} from "../../services/ivrUpload.service";

export const listStaticIvrLeadsController = async (req: Request, res: Response) => {
  try {
    const data = await listStaticIvrLeads({
      query: {
        ...(req.query as Record<string, unknown>),
        viewerUserId: (req as any)?.user?.userId ?? null,
        viewerPermissions: Array.isArray((req as any)?.user?.permissions)
          ? (req as any).user.permissions
          : [],
      },
    });
    return apiResponse(res, 200, data, "IVR static leads");
  } catch (e) {
    return apiResponse(
      res,
      400,
      null,
      e instanceof Error ? e.message : "Failed to list IVR leads",
    );
  }
};

export const getIvrOrderReportController = async (req: Request, res: Response) => {
  try {
    const data = await getIvrOrderReport(req.query as Record<string, unknown>);
    return apiResponse(res, 200, data, "IVR attributed orders report");
  } catch (e) {
    return apiResponse(
      res,
      400,
      null,
      e instanceof Error ? e.message : "Failed to build report",
    );
  }
};

export const getIvrOrdersSummaryController = async (req: Request, res: Response) => {
  try {
    const data = await getIvrOrdersSummary(req.query as Record<string, unknown>);
    return apiResponse(res, 200, data, "IVR orders summary");
  } catch (e) {
    return apiResponse(
      res,
      400,
      null,
      e instanceof Error ? e.message : "Failed to summarize",
    );
  }
};

export const listIvrCampaignsController = async (req: Request, res: Response) => {
  try {
    const data = await listIvrCampaigns(req.query as Record<string, unknown>);
    return apiResponse(res, 200, data, "IVR campaigns");
  } catch (e) {
    return apiResponse(
      res,
      400,
      null,
      e instanceof Error ? e.message : "Failed to list campaigns",
    );
  }
};

type AssignBody
 = { ivr_marketing_id?: number; ivrMarketingId?: number; agent?: number; agent_id?: number };

type SetLeadClosureBody = {
  ivr_marketing_id?: unknown;
  ivrMarketingId?: unknown;
  is_lead_closed?: unknown;
  isLeadClosed?: unknown;
};

const parseStrictBoolean = (raw: unknown): boolean | undefined => {
  if (raw === true || raw === false) return raw;
  if (raw === "true" || raw === 1) return true;
  if (raw === "false" || raw === 0) return false;
  return undefined;
};

export const assignIvrLeadController = async (req: Request, res: Response) => {
  try {
    const body = (req.body || {}) as AssignBody;
    const id = Number(body.ivr_marketing_id ?? body.ivrMarketingId);
    const agentId = Number(body.agent ?? body.agent_id);
    if (!Number.isFinite(id) || !Number.isFinite(agentId)) {
      return apiResponse(res, 400, null, "ivr_marketing_id and agent are required");
    }
    const data = await assignIvrLead(id, agentId);
    return apiResponse(res, 200, data, "Agent assigned");
  } catch (e) {
    return apiResponse(
      res,
      400,
      null,
      e instanceof Error ? e.message : "Assign failed",
    );
  }
};

export const setIvrLeadClosedController = async (req: Request, res: Response) => {
  try {
    const body = (req.body || {}) as SetLeadClosureBody;
    const id = Number(body.ivr_marketing_id ?? body.ivrMarketingId);
    const isLeadClosed = parseStrictBoolean(
      body.is_lead_closed ?? body.isLeadClosed,
    );
    if (!Number.isFinite(id) || isLeadClosed === undefined) {
      return apiResponse(
        res,
        400,
        null,
        "ivr_marketing_id and is_lead_closed (true/false) are required",
      );
    }
    const data = await setIvrLeadClosed(id, isLeadClosed);
    return apiResponse(res, 200, data, "IVR lead closure updated");
  } catch (e) {
    return apiResponse(
      res,
      400,
      null,
      e instanceof Error ? e.message : "Closure update failed",
    );
  }
};

type BulkBody = {
  agent?: number;
  agent_id?: number;
  bulk?: number;
  start?: string;
  end?: string;
};

export const bulkAssignIvrLeadController = async (req: Request, res: Response) => {
  try {
    const body = (req.body || {}) as BulkBody;
    const agentId = Number(body.agent ?? body.agent_id);
    const bulk = Number(body.bulk);
    if (!Number.isFinite(agentId) || !Number.isFinite(bulk) || bulk < 1) {
      return apiResponse(res, 400, null, "agent and bulk (>=1) are required");
    }
    const { start, end } = parseDateRange(body as Record<string, unknown>);
    const data = await bulkAssignIvrLeads({ start, end, agentId, bulk });
    return apiResponse(res, 200, data, "Bulk assign completed");
  } catch (e) {
    return apiResponse(
      res,
      400,
      null,
      e instanceof Error ? e.message : "Bulk assign failed",
    );
  }
};

const adminOnly = (req: Request, res: Response): boolean => {
  const u = req.user;
  if (!u) {
    apiResponse(res, 401, null, "Unauthorized");
    return false;
  }
  if (!isIvrAdminRole(u.role?.name)) {
    apiResponse(res, 403, null, "Admin access required");
    return false;
  }
  return true;
};

export const uploadStaticIvrController = async (req: Request, res: Response) => {
  if (!req.user) return apiResponse(res, 401, null, "Unauthorized");
  try {
    const data = await uploadStaticIvrFromUsers((req.body || {}) as Record<string, unknown>);
    return apiResponse(res, 200, data, data.message);
  } catch (e) {
    return apiResponse(
      res,
      400,
      null,
      e instanceof Error ? e.message : "Upload failed",
    );
  }
};

export const uploadFacebookIvrController = async (req: Request, res: Response) => {
  if (!adminOnly(req, res)) return;
  try {
    const data = await uploadFacebookIvr((req.body || {}) as Record<string, unknown>);
    return apiResponse(res, 200, data, data.message);
  } catch (e) {
    return apiResponse(
      res,
      400,
      null,
      e instanceof Error ? e.message : "Upload failed",
    );
  }
};

export const uploadAppFarmersIvrController = async (req: Request, res: Response) => {
  if (!adminOnly(req, res)) return;
  try {
    const data = await uploadAppFarmersIvr((req.body || {}) as Record<string, unknown>);
    return apiResponse(res, 200, data, data.message);
  } catch (e) {
    return apiResponse(
      res,
      400,
      null,
      e instanceof Error ? e.message : "Upload failed",
    );
  }
};

export const uploadNotBoardedIvrController = async (req: Request, res: Response) => {
  if (!adminOnly(req, res)) return;
  try {
    const data = await uploadNotBoardedFarmersIvr((req.body || {}) as Record<string, unknown>);
    return apiResponse(res, 200, data, data.message);
  } catch (e) {
    return apiResponse(
      res,
      400,
      null,
      e instanceof Error ? e.message : "Upload failed",
    );
  }
};

export const uploadTopFarmersIvrController = async (req: Request, res: Response) => {
  if (!adminOnly(req, res)) return;
  try {
    const data = await uploadTopFarmersIvr((req.body || {}) as Record<string, unknown>);
    return apiResponse(res, 200, data, data.message);
  } catch (e) {
    return apiResponse(
      res,
      400,
      null,
      e instanceof Error ? e.message : "Upload failed",
    );
  }
};

export const uploadDppIvrController = async (req: Request, res: Response) => {
  if (!adminOnly(req, res)) return;
  try {
    const data = await uploadDppOnBoardIvr((req.body || {}) as Record<string, unknown>);
    return apiResponse(res, 200, data, data.message);
  } catch (e) {
    return apiResponse(
      res,
      400,
      null,
      e instanceof Error ? e.message : "Upload failed",
    );
  }
};
