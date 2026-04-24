import { Router } from "express";
import multer from "multer";
import {
  darkStoreLoginUser,
  darkStoreVerifyOtp,
  loginUser,
  verifyOtp,
  loginUserLmd,
  verifyOtpLmd,
} from "../../controllers/auth.controller";
import { validate } from "../../middleware/validations/validate.middleware";
import {
  darkStoreLoginSchema,
  darkStoreVerifyOtpSchema,
  verifyOtpSchema,
} from "../../middleware/validations/auth.validation";

const router = Router();
/** Parses multipart/form-data fields into req.body (no file uploads). */
const parseFormData = multer().none();

router.post("/login", loginUser);

router.post("/verify-otp", validate(verifyOtpSchema), verifyOtp);

router.post(
  "/dark-store/login",
  parseFormData,
  validate(darkStoreLoginSchema),
  darkStoreLoginUser,
);
router.post(
  "/dark-store/verify-otp",
  parseFormData,
  validate(darkStoreVerifyOtpSchema),
  darkStoreVerifyOtp,
);

router.post("/lmd/login", loginUserLmd);
router.post(
  "/lmd/verify-otp",
  //validate(verifyOtpSchema),
  verifyOtpLmd,
);
export default router;
