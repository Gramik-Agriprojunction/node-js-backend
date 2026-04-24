import fs from "fs";
import path from "path";
import { Router, Request, Response, NextFunction } from "express";
import multer from "multer";
import * as userController from "../../controllers/Admin/user.controller";
import {
  addressGet,
  addressCreate,
  addressUpdate,
  addressDelete,
} from "../../controllers/Admin/address.controller";
import { authenticate } from "../../middleware/auth.middleware";
import { validate } from "../../middleware/validations/validate.middleware";
import {
  createFarmerBulkSchema,
  createFarmerSchema,
  updateFarmerSchema,
} from "../../middleware/validations/user.validation";
import { uploadFiles } from "../../config/uploadFile";

const uploadPartnerImages = uploadFiles({
  fileType: "media",
  fieldName: "file",
  alternateFieldNames: [
    "profilePhoto",
    "panPhoto",
    "aadhaarPhoto",
    "seedLicense",
    "pesticideLicense",
    "fertilizerLicense",
    "panFile",
    "gstFile",
    "shopPhoto",
  ],
  maxCount: 9,
  isMultiple: true,
});

const uploadDeliveryPartnerImages = uploadFiles({
  fileType: "media",
  fieldName: "file",
  alternateFieldNames: ["panFile", "pan_file", "aadhaarFile", "adhar_file"],
  maxCount: 2,
  isMultiple: true,
});

const bulkImportMaxFileSizeMb = Math.max(
  700,
  Number(process.env.BULK_IMPORT_MAX_FILE_SIZE_MB) || 700,
);

const bulkImportUploadDir =
  process.env.BULK_IMPORT_UPLOAD_DIR ||
  path.join(process.cwd(), "tmp", "bulk-imports");

fs.mkdirSync(bulkImportUploadDir, { recursive: true });

const uploadBulkFarmerFile = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      cb(null, bulkImportUploadDir);
    },
    filename: (_req, file, cb) => {
      const extension = path.extname(String(file.originalname ?? "")) || ".tmp";
      const safeBaseName = path
        .basename(String(file.originalname ?? "bulk-import"), extension)
        .replace(/[^a-zA-Z0-9-_]+/g, "_")
        .slice(0, 80);

      cb(null, `${Date.now()}-${safeBaseName}${extension.toLowerCase()}`);
    },
  }),
  limits: {
    fileSize: bulkImportMaxFileSizeMb * 1024 * 1024,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const name = String(file.originalname ?? "").toLowerCase();
    if (name.endsWith(".csv") || name.endsWith(".xlsx")) {
      cb(null, true);
    } else {
      cb(new Error("Only .csv and .xlsx files are allowed"));
    }
  },
});

const uploadJsonFile = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const name = String(file.originalname ?? "").toLowerCase();
    if (name.endsWith(".json") || file.mimetype === "application/json") {
      cb(null, true);
    } else {
      cb(new Error("Only .json files are allowed"));
    }
  },
});

function cleanupUploadedFile(req: Request) {
  const uploadedFile = req.file as Express.Multer.File | undefined;
  const filePath = uploadedFile?.path;

  if (!filePath) return;

  fs.promises.unlink(filePath).catch(() => undefined);
}

function handleBulkUpload(req: Request, res: Response, next: NextFunction) {
  req.on("aborted", () => {
    cleanupUploadedFile(req);
  });

  uploadBulkFarmerFile.single("file")(req, res, (err: unknown) => {
    if (!err) return next();

    cleanupUploadedFile(req);

    if (err instanceof multer.MulterError) {
      if (err.code === "LIMIT_FILE_SIZE") {
        return res.status(413).json({
          success: false,
          message: `File too large. Maximum allowed size is ${bulkImportMaxFileSizeMb} MB.`,
        });
      }
      if (err.code === "LIMIT_FILE_COUNT") {
        return res.status(400).json({
          success: false,
          message: "Only one file can be uploaded at a time.",
        });
      }
      return res.status(400).json({
        success: false,
        message: `Upload error: ${err.message}`,
      });
    }

    if (err instanceof Error) {
      if ((err as NodeJS.ErrnoException).code === "ENOSPC") {
        return res.status(507).json({
          success: false,
          message: `No space left in bulk upload storage: ${bulkImportUploadDir}. Set BULK_IMPORT_UPLOAD_DIR to a larger disk path.`,
        });
      }
      if (err.message === "Request aborted") {
        return res.status(400).json({
          success: false,
          message: "Upload was cancelled. Please try again.",
        });
      }
      return res.status(400).json({
        success: false,
        message: err.message,
      });
    }

    return next(err);
  });
}

const router = Router();

router.use(authenticate);

router.post(
  "/bulk-create-file",
  handleBulkUpload,
  userController.bulkCreateFarmerFileController,
);
router.post(
  "/bulk-create",
  validate(createFarmerBulkSchema),
  userController.bulkCreateFarmerController,
);

router.post(
  "/",
  validate(createFarmerSchema),
  userController.createFarmerController,
);
router.get("/", userController.findAll);
router.get("/top-farmers", userController.topFarmers);
router.get("/:id/recent-log", userController.getRecentCallLogsController);
router.get(
  "/:id/recent-log-exotel",
  userController.getRecentExotelCallLogsController,
);
router.get("/farmer/:id", userController.farmerDetails);
router.post("/farmer/:id/tag-out", userController.farmerTagOut);
router.put("/:id", userController.updateFarmer);

router.get("/dpp-list", userController.getDppList);
router.patch("/dpp/:id/approve", userController.approveDpp);
router.patch("/dpp/:id/disapprove", userController.disapproveDpp);

router.post("/assign-telecaller", userController.assignTelecaller);
router.patch("/verify/:id", userController.verifyUser);

router.get("/address", addressGet);
router.post("/address", addressCreate);
router.put("/address/:id", addressUpdate);
router.delete("/address/delete/:id", addressDelete);

router.post("/partner", uploadPartnerImages, userController.partnerCreate);
router.post("/partner/import-pp-json", userController.importPpJsonController);
router.post(
  "/partner/import-pp-json-file",
  uploadJsonFile.single("file"),
  userController.importPpJsonFileController,
);
router.post(
  "/employee/import-json",
  userController.importEmployeeIdsJsonController,
);
router.post(
  "/employee/import-json-file",
  uploadJsonFile.single("file"),
  userController.importEmployeeIdsJsonFileController,
);
router.put("/partner/:id", uploadPartnerImages, userController.partnerUpdate);
router.get("/partner", userController.getAllPartner);
router.get("/partner/:id/info", userController.getPartnerInfo);

router.post(
  "/delivery-partner",
  uploadDeliveryPartnerImages,
  userController.createDeliveryPartnerLmd,
);

export default router;
