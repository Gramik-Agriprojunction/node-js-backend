import multer, { FileFilterCallback } from "multer";
import path from "path";
import sharp from "sharp";
import AWS from "aws-sdk";
import { Request, Response, NextFunction } from "express";
import { apiResponse } from "./helper";

declare global {
  namespace Express {
    interface Request {
      uploadedFiles?: string[];
      uploadedFilesByField?: Record<string, string[]>;
    }
  }
}

const s3 = new AWS.S3({
  accessKeyId: process.env.AWS_ACCESS_KEY,
  secretAccessKey: process.env.AWS_SECRET_KEY,
  region: process.env.AWS_REGION,
});

const upload = multer({
  storage: multer.memoryStorage(),
});

const IMAGE_EXT = new Set([
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
  ".gif",
  ".bmp",
  ".heic",
  ".heif",
]);

/** RN/Android often send images as octet-stream; Sharp can fail on some JPEG/HEIC. */
const isProbablyImageFile = (file: Express.Multer.File): boolean => {
  if (file.mimetype.startsWith("image/")) return true;
  if (file.mimetype === "application/octet-stream") {
    const ext = path.extname(file.originalname).toLowerCase();
    return IMAGE_EXT.has(ext);
  }
  return false;
};

const extToContentType = (ext: string): string => {
  const e = ext.toLowerCase();
  if (e === ".png") return "image/png";
  if (e === ".gif") return "image/gif";
  if (e === ".webp") return "image/webp";
  if (e === ".heic" || e === ".heif") return "image/heic";
  return "image/jpeg";
};

interface UploadOptions {
  fileType: string;
  fieldName?: string;
  alternateFieldNames?: string[];
  maxCount?: number;
  isMultiple?: boolean;
  isRequired?: boolean;
  requiredCount?: number;
}

const uploadFiles = ({
  fileType = "media",
  fieldName = "file",
  alternateFieldNames = [],
  maxCount = 10,
  isMultiple = false,
  isRequired = false,
  requiredCount = 0,
}: UploadOptions) => {
  return async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    const acceptedFieldNames = [
      fieldName,
      ...alternateFieldNames.filter((name) => name && name !== fieldName),
    ];
    const fieldsConfig = acceptedFieldNames.map((name) => ({
      name,
      maxCount,
    }));
    const multerUpload = isMultiple
      ? acceptedFieldNames.length > 1
        ? upload.fields(fieldsConfig)
        : upload.array(fieldName, maxCount)
      : acceptedFieldNames.length > 1
        ? upload.fields(fieldsConfig)
        : upload.single(fieldName);

    multerUpload(req, res, async (err: unknown) => {
      if (err) {
        let message = "Upload error";
        if (err instanceof multer.MulterError) {
          if (err.code === "LIMIT_UNEXPECTED_FILE") {
            message = `Invalid file field. Use ${acceptedFieldNames
              .map((name) => `"${name}"`)
              .join(" or ")} for uploads.`;
          } else {
            message = err.message;
          }
        } else if (err instanceof Error) {
          message = err.message;
        }
        apiResponse(res, 400, null, message);
        return;
      }

      const files: Express.Multer.File[] = isMultiple
        ? Array.isArray(req.files)
          ? (req.files as Express.Multer.File[])
          : Object.values(
              (req.files as Record<string, Express.Multer.File[]>) ?? {},
            ).flat()
        : req.file
          ? [req.file]
          : !isMultiple &&
              acceptedFieldNames.length > 1 &&
              req.files &&
              typeof req.files === "object" &&
              !Array.isArray(req.files)
            ? Object.values(
                req.files as Record<string, Express.Multer.File[]>,
              ).flat()
            : [];

      if (isRequired && files.length === 0) {
        const msg =
          requiredCount > 0
            ? `At least ${requiredCount} file(s) are required.`
            : "File upload is required.";
        apiResponse(res, 400, null, msg);
        return;
      }

      try {
        const uploadedFileEntries = await Promise.all(
          files.map(
            async (
              file: Express.Multer.File,
            ): Promise<{ fieldName: string; location: string }> => {
            const folderName = `uploads/${fileType}`;
            const timestamp = Date.now();
            const originalName = path
              .parse(file.originalname)
              .name.replace(/\s+/g, "_");

            let filename: string;
            let fileBuffer: Buffer;
            let contentType: string;

            if (isProbablyImageFile(file)) {
              try {
                filename = `${folderName}/${timestamp}_${originalName}.webp`;
                fileBuffer = await sharp(file.buffer)
                  .webp({ lossless: true })
                  .toBuffer();
                contentType = "image/webp";
              } catch {
                const ext =
                  path.extname(file.originalname).toLowerCase() || ".jpg";
                const safeExt = IMAGE_EXT.has(ext) ? ext : ".jpg";
                filename = `${folderName}/${timestamp}_${originalName}${safeExt}`;
                fileBuffer = file.buffer;
                contentType =
                  file.mimetype.startsWith("image/") && file.mimetype
                    ? file.mimetype
                    : extToContentType(safeExt);
              }
            } else if (file.mimetype.startsWith("video/")) {
              const ext = path.extname(file.originalname);
              filename = `${folderName}/${timestamp}_${originalName}${ext}`;
              fileBuffer = file.buffer;
              contentType = file.mimetype;
            } else if (
              file.mimetype === "application/pdf" ||
              (file.mimetype === "application/octet-stream" &&
                path.extname(file.originalname).toLowerCase() === ".pdf")
            ) {
              filename = `${folderName}/${timestamp}_${originalName}.pdf`;
              fileBuffer = file.buffer;
              contentType = "application/pdf";
            } else {
              throw new Error("Unsupported file type");
            }

            const params: AWS.S3.PutObjectRequest = {
              Bucket: process.env.AWS_BUCKET as string,
              Key: filename,
              Body: fileBuffer,
              ContentType: contentType,
            };

            const response = await s3.upload(params).promise();
            file.path = response?.Key ?? filename;
            file.filename = filename;
              return { fieldName: file.fieldname, location: response.Location };
            },
          ),
        );

        req.uploadedFiles = uploadedFileEntries.map((entry) => entry.location);
        req.uploadedFilesByField = uploadedFileEntries.reduce(
          (acc, entry) => {
            if (!acc[entry.fieldName]) acc[entry.fieldName] = [];
            acc[entry.fieldName].push(entry.location);
            return acc;
          },
          {} as Record<string, string[]>,
        );
        next();
      } catch (error) {
        const detail =
          error instanceof Error ? error.message : String(error ?? "unknown");
        console.error("[uploadFiles] Upload failed", { detail, error });
        const isProd = process.env.NODE_ENV === "production";
        apiResponse(
          res,
          500,
          isProd ? null : { detail },
          isProd
            ? "Failed to upload files to S3"
            : `Failed to upload files to S3: ${detail}`,
        );
      }
    });
  };
};

export { uploadFiles };
