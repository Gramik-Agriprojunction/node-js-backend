import { Router } from "express";
import {
  addressGet,
  addressCreate,
  addressUpdate,
  addressDelete,
  getStateList,
} from "../../controllers/Admin/address.controller";

const router = Router();

router.get("/state", getStateList);
router.get("/", addressGet);
router.post("/", addressCreate);
router.put("/", addressUpdate);
router.delete("/:id", addressDelete);

export default router;
