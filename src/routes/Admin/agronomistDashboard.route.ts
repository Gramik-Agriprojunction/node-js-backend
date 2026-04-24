import express from "express";
import { getAgronomistDashboard } from "../../controllers/Admin/agronomistDashboard.controller";

const router = express.Router();

router.get("/", getAgronomistDashboard);

export default router;
