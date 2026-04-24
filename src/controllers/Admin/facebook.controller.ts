import { Request, Response } from "express";
import { apiResponse } from "../../config/helper";
import {
  assignFacebookLeads,
  getLatestFacebookToken,
  listFacebookAds,
  listFacebookLeads,
  setFacebookLeadsClosed,
} from "../../services/facebook.service";
import {
  getFacebookSyncStatus,
  graphErr,
  syncFacebookAdsFromGraph,
  syncFacebookAdsThenAllLeads,
  syncFacebookLeadsFromDbForms,
  syncFacebookTokenFromEnv,
} from "../../services/facebookSync.service";

export const listFacebookAdsController = async (
  req: Request,
  res: Response,
) => {
  try {
    const data = await listFacebookAds(req.query as Record<string, unknown>);
    return apiResponse(res, 200, data, "Facebook ads list");
  } catch {
    return apiResponse(res, 500, null, "Internal server error");
  }
};

export const listFacebookLeadsController = async (
  req: Request,
  res: Response,
) => {
  try {
    const data = await listFacebookLeads({
      ...(req.query as Record<string, unknown>),
      viewerUserId: (req as any)?.user?.userId ?? null,
      viewerPermissions: Array.isArray((req as any)?.user?.permissions)
        ? (req as any).user.permissions
        : [],
    });
    return apiResponse(res, 200, data, "Facebook leads list");
  } catch (e) {
    console.error("[facebook/leads] listFacebookLeads error:", e);
    return apiResponse(
      res,
      500,
      null,
      e instanceof Error ? e.message : "Internal server error",
    );
  }
};

type AssignFacebookLeadsBody = {
  lead_ids?: unknown;
  leadIds?: unknown;
  facebook_lead_ids?: unknown;
  facebookLeadIds?: unknown;
  agent_id?: unknown;
  agent?: unknown;
  agentId?: unknown;
  /** When true, clears agent and assigned_date (same endpoint as assign). */
  unassign?: unknown;
};

const parsePositiveIntArray = (raw: unknown): number[] => {
  if (!Array.isArray(raw)) return [];
  const out: number[] = [];
  for (const x of raw) {
    const n = typeof x === "number" ? x : Number(x);
    if (Number.isInteger(n) && n > 0) out.push(n);
  }
  return out;
};

const parseStringArray = (raw: unknown): string[] => {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((x) => (typeof x === "string" ? x.trim() : String(x).trim()))
    .filter((s) => s.length > 0);
};

/** Prefer agent_id, then agent, then agentId — keeps explicit `null` (do not use ?? which skips null). */
const resolveAgentFieldFromBody = (body: AssignFacebookLeadsBody): unknown => {
  if ("agent_id" in body) return body.agent_id;
  if ("agent" in body) return body.agent;
  if ("agentId" in body) return body.agentId;
  return undefined;
};

export const assignFacebookLeadsController = async (
  req: Request,
  res: Response,
) => {
  try {
    const body = (req.body || {}) as AssignFacebookLeadsBody;
    const agentRaw = resolveAgentFieldFromBody(body);
    const unassign =
      body.unassign === true || body.unassign === "true" || agentRaw === null;
    const agentId = Number(agentRaw);
    const leadIds = parsePositiveIntArray(body.lead_ids ?? body.leadIds);
    const facebookLeadIds = parseStringArray(
      body.facebook_lead_ids ?? body.facebookLeadIds,
    );
    const data = await assignFacebookLeads({
      leadIds,
      facebookLeadIds,
      agentId: unassign ? undefined : agentId,
      unassign,
    });
    return apiResponse(
      res,
      200,
      data,
      unassign ? "Facebook leads unassigned" : "Facebook leads assigned",
    );
  } catch (e) {
    return apiResponse(
      res,
      400,
      null,
      e instanceof Error ? e.message : "Assign failed",
    );
  }
};

type SetFacebookLeadsClosedBody = {
  lead_ids?: unknown;
  leadIds?: unknown;
  facebook_lead_ids?: unknown;
  facebookLeadIds?: unknown;
  is_lead_closed?: unknown;
  isLeadClosed?: unknown;
};

const parseStrictBoolean = (raw: unknown): boolean | undefined => {
  if (raw === true || raw === false) return raw;
  if (raw === "true" || raw === 1) return true;
  if (raw === "false" || raw === 0) return false;
  return undefined;
};

export const setFacebookLeadsClosedController = async (
  req: Request,
  res: Response,
) => {
  try {
    const body = (req.body || {}) as SetFacebookLeadsClosedBody;
    const isLeadClosed = parseStrictBoolean(
      body.is_lead_closed ?? body.isLeadClosed,
    );
    if (isLeadClosed === undefined) {
      return apiResponse(
        res,
        400,
        null,
        "is_lead_closed must be true or false",
      );
    }
    const leadIds = parsePositiveIntArray(body.lead_ids ?? body.leadIds);
    const facebookLeadIds = parseStringArray(
      body.facebook_lead_ids ?? body.facebookLeadIds,
    );
    const data = await setFacebookLeadsClosed({
      leadIds,
      facebookLeadIds,
      isLeadClosed,
    });
    return apiResponse(res, 200, data, "Facebook leads closure updated");
  } catch (e) {
    return apiResponse(
      res,
      400,
      null,
      e instanceof Error ? e.message : "Update failed",
    );
  }
};

export const latestFacebookTokenController = async (
  _req: Request,
  res: Response,
) => {
  try {
    const data = await getLatestFacebookToken();
    return apiResponse(res, 200, data, "Latest Facebook token metadata");
  } catch {
    return apiResponse(res, 500, null, "Internal server error");
  }
};

export const facebookSyncStatusController = async (
  _req: Request,
  res: Response,
) => {
  try {
    const data = await getFacebookSyncStatus();
    return apiResponse(res, 200, data, "Facebook sync status");
  } catch (e) {
    return apiResponse(res, 500, null, graphErr(e));
  }
};

export const facebookSyncTokenController = async (
  _req: Request,
  res: Response,
) => {
  try {
    const data = await syncFacebookTokenFromEnv();
    return apiResponse(res, 200, data, data.message);
  } catch (e) {
    return apiResponse(res, 400, null, graphErr(e));
  }
};

export const facebookSyncAdsController = async (
  _req: Request,
  res: Response,
) => {
  try {
    const data = await syncFacebookAdsFromGraph();
    const msg = [
      `${data.inserted} new, ${data.updated} updated with a lead form`,
      `${data.graphAdsFetched} ad(s) returned from Facebook (active, last 30d, ${data.pages} page(s))`,
      `${data.skippedNoForm} skipped (no lead form in creative)`,
      `${data.totalInDb} total stored in CRM (list count)`,
    ].join(". ");
    return apiResponse(res, 200, data, `Ads synced. ${msg}`);
  } catch (e) {
    return apiResponse(res, 400, null, graphErr(e));
  }
};

type SyncLeadsBody = { formId?: string; syncAll?: boolean };

export const facebookSyncLeadsController = async (
  req: Request,
  res: Response,
) => {
  try {
    const body = (req.body || {}) as SyncLeadsBody;
    const data = await syncFacebookLeadsFromDbForms({
      formId: typeof body.formId === "string" ? body.formId : undefined,
      syncAll: body.syncAll === true,
    });
    const errN = data.formErrors ? Object.keys(data.formErrors).length : 0;
    const msg =
      errN > 0
        ? `Leads: ${data.leadsImported} row(s), ${errN} form(s) error (data.formErrors).`
        : `Leads synced for ${data.forms.length} form(s), total ${data.leadsImported} row(s) processed`;
    return apiResponse(res, 200, data, msg);
  } catch (e) {
    return apiResponse(res, 400, null, graphErr(e));
  }
};

/** Sync ads then all lead forms (long-lived token must be in DB). */
export const facebookSyncPipelineController = async (
  _req: Request,
  res: Response,
) => {
  try {
    const data = await syncFacebookAdsThenAllLeads();
    const feN =
      data.leads?.formErrors != null
        ? Object.keys(data.leads.formErrors).length
        : 0;
    const leadMsg =
      data.leads != null
        ? `Leads: ${data.leads.leadsImported} row(s), ${data.leads.forms.length} form(s)${
            feN > 0 ? `, ${feN} form error(s) — data.leads.formErrors` : ""
          }.`
        : data.leadsSkippedReason || "Leads skipped.";
    const a = data.ads;
    const adsMsg = [
      `${a.inserted} new, ${a.updated} updated with lead form`,
      `${a.graphAdsFetched} from Graph`,
      `${a.skippedNoForm} skipped (no form)`,
      `${a.totalInDb} total in CRM`,
    ].join("; ");
    return apiResponse(res, 200, data, `Ads: ${adsMsg}. ${leadMsg}`);
  } catch (e) {
    return apiResponse(res, 400, null, graphErr(e));
  }
};
