import { Request, Response } from "express";
import { getAgronomistDashboardStats } from "../../services/agronomistDashboard.service";

export const getAgronomistDashboard = async (req: Request, res: Response) => {
  const startDate =
    typeof req.query.start_date === "string"
      ? req.query.start_date
      : typeof req.query.startDate === "string"
        ? req.query.startDate
        : undefined;
  const endDate =
    typeof req.query.end_date === "string"
      ? req.query.end_date
      : typeof req.query.endDate === "string"
        ? req.query.endDate
        : undefined;
  const state = typeof req.query.state === "string" ? req.query.state : undefined;
  const district =
    typeof req.query.district === "string" ? req.query.district : undefined;
  const teamIdRaw =
    typeof req.query.team_id === "string"
      ? req.query.team_id
      : typeof req.query.teamId === "string"
        ? req.query.teamId
        : undefined;
  const teamId = teamIdRaw ? Number(teamIdRaw) : undefined;

  const result = await getAgronomistDashboardStats({
    startDate,
    endDate,
    state,
    district,
    teamId: Number.isFinite(teamId) && teamId! > 0 ? teamId : undefined,
  });
  return res.status(result.statusCode).json(result);
};
