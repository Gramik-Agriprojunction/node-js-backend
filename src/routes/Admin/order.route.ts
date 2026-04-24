import fs from "fs";
import path from "path";
import multer from "multer";
import { Router, Request, Response, NextFunction } from "express";
import {
  bulkCreateOrderFile,
  createDirectOrder,
  exportOrders,
  ekartCancelShipment,
  ekartCreateShipment,
  ekartDownloadLabel,
  ekartLogin,
  ekartTrackShipment,
  listOrders,
  lookupOrder,
  downloadOrderInvoice,
  orderCalculate,
  orderDetails,
  farmerOrderDetails,
  syncOrderToOdooController,
  updateOrderStatus,
  markOrderPaidWithProof,
  updateOrderBusinessLocation,
  orderCancel,
  orderConfirm,
  testOrderCommission,
  previewOrderCsvController,
  importRetailerOrderCsvController,
  importPpOrderCsvController,
  importFarmerOrderCsvController,
  uploadCSVMemory,
} from "../../controllers/Admin/order.controller";

import { createPaymentLink } from "../../controllers/Admin/razorpayQR.controller";
import { validateRoutePermission } from "../../middleware/auth.middleware";
import { uploadFiles } from "../../config/uploadFile";

const router = Router();
const bulkImportMaxFileSizeMb = Math.max(
  700,
  Number(process.env.BULK_IMPORT_MAX_FILE_SIZE_MB) || 700,
);

const bulkImportUploadDir =
  process.env.BULK_IMPORT_UPLOAD_DIR ||
  path.join(process.cwd(), "tmp", "bulk-imports");

fs.mkdirSync(bulkImportUploadDir, { recursive: true });

const uploadBulkOrderFile = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      cb(null, bulkImportUploadDir);
    },
    filename: (_req, file, cb) => {
      const extension = path.extname(String(file.originalname ?? "")) || ".tmp";
      const safeBaseName = path
        .basename(String(file.originalname ?? "bulk-order-import"), extension)
        .replace(/[^a-zA-Z0-9-_]+/g, "_")
        .slice(0, 80);

      cb(null, `${Date.now()}-${safeBaseName}${extension.toLowerCase()}`);
    },
  }),
  limits: {
    fileSize: bulkImportMaxFileSizeMb * 1024 * 1024,
    files: 2,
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

const memoryUploadMaxMb =
  Number(process.env.ADDRESS_UPLOAD_MAX_FILE_SIZE_MB) || 50;

const memoryUpload = multer({
  storage: multer.memoryStorage(),
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ext === ".csv" || file.mimetype === "text/csv") {
      cb(null, true);
    } else {
      cb(new Error("Only CSV files are allowed"));
    }
  },
  limits: { fileSize: memoryUploadMaxMb * 1024 * 1024 },
});

function cleanupUploadedFile(req: Request) {
  const uploadedFiles = req.files as
    | Record<string, Express.Multer.File[]>
    | Express.Multer.File[]
    | undefined;
  const singleFile = req.file as Express.Multer.File | undefined;

  const paths = new Set<string>();
  if (singleFile?.path) paths.add(singleFile.path);

  if (Array.isArray(uploadedFiles)) {
    uploadedFiles.forEach((file) => {
      if (file?.path) paths.add(file.path);
    });
  } else if (uploadedFiles && typeof uploadedFiles === "object") {
    Object.values(uploadedFiles)
      .flat()
      .forEach((file) => {
        if (file?.path) paths.add(file.path);
      });
  }

  paths.forEach((filePath) => {
    fs.promises.unlink(filePath).catch(() => undefined);
  });
}

function handleBulkUpload(req: Request, res: Response, next: NextFunction) {
  req.on("aborted", () => {
    cleanupUploadedFile(req);
  });

  uploadBulkOrderFile.fields([
    { name: "ordersFile", maxCount: 1 },
    { name: "orderDetailsFile", maxCount: 1 },
    { name: "file", maxCount: 1 },
    { name: "detailsFile", maxCount: 1 },
  ])(req, res, (err: unknown) => {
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

router.get("/list", listOrders);
router.get("/lookup", lookupOrder);
router.get("/invoice/download/:id", downloadOrderInvoice);
router.get("/export", exportOrders);
router.get("/details/:id", orderDetails);
router.get("/farmer/:userId/details", farmerOrderDetails);
router.post("/direct-create", createDirectOrder);
router.post("/:id/sync-to-odoo", syncOrderToOdooController);
router.post("/bulk-create-file", handleBulkUpload, bulkCreateOrderFile);
router.post("/upload-address", memoryUpload.single("file"), uploadCSVMemory);
router.post(
  "/preview-csv",
  memoryUpload.single("file"),
  previewOrderCsvController,
);
router.post(
  "/import-retailer-csv",
  memoryUpload.single("file"),
  importRetailerOrderCsvController,
);
router.post(
  "/import-pp-orders-csv",
  memoryUpload.single("file"),
  importPpOrderCsvController,
);
router.post(
  "/import-farmer-orders-csv",
  memoryUpload.single("file"),
  importFarmerOrderCsvController,
);
router.post("/ekart/login", ekartLogin);
router.post(
  "/ekart/create-shipment",
  validateRoutePermission({
    description: "Create order manifest",
    resource: "ORDER_MANIFEST",
    action: "CREATE",
  }),
  ekartCreateShipment,
);
router.post("/ekart/cancel-shipment", ekartCancelShipment);
router.post(
  "/ekart/download-label",
  validateRoutePermission({
    description: "View order manifest",
    resource: "ORDER_MANIFEST",
    action: "VIEW",
  }),
  ekartDownloadLabel,
);
router.post(
  "/ekart/track-shipment",
  validateRoutePermission({
    description: "View order manifest",
    resource: "ORDER_MANIFEST",
    action: "VIEW",
  }),
  ekartTrackShipment,
);
router.get(
  "/ekart/track/:trackingId",
  validateRoutePermission({
    description: "View order manifest",
    resource: "ORDER_MANIFEST",
    action: "VIEW",
  }),
  ekartTrackShipment,
);
router.post("/calculate", orderCalculate);
router.post("/update-status", updateOrderStatus);
router.post(
  "/mark-paid-with-proof",
  validateRoutePermission({
    description: "Mark order delivered",
    resource: "ORDER_DELIVERY",
    action: "CREATE",
  }),
  uploadFiles({
    fileType: "media",
    fieldName: "file",
    maxCount: 1,
    isMultiple: false,
  }),
  markOrderPaidWithProof,
);
router.post("/update-business-location", updateOrderBusinessLocation);
router.post("/test-commission", testOrderCommission);
router.post("/refresh-qr-code", createPaymentLink);
router.put(
  "/confirm/:id",
  validateRoutePermission({
    description: "Confirm order",
    resource: "ORDER_CONFIRM",
    action: "CREATE",
  }),
  orderConfirm,
);
router.put(
  "/cancel/:id",
  validateRoutePermission({
    description: "Cancel order",
    resource: "ORDER_CANCEL",
    action: "CREATE",
  }),
  orderCancel,
);
export default router;
