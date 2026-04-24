import { Request, Response, NextFunction } from "express";
import * as mediaService from "../../services/media.service";
import { apiResponse } from "../../config/helper";

interface MediaListQuery {
  [key: string]: string | undefined;
}

interface StoreRequestBody {
  files?: string[];
  [key: string]: unknown;
}

interface SoftDeleteRequestBody {
  mediaIds: string[] | number[];
}

interface ServiceResponse<T = unknown> {
  status: boolean;
  statusCode: number;
  message: string;
  data: T;
}

export const list = async (
  req: Request<{}, {}, {}, MediaListQuery>,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const media: ServiceResponse = await mediaService.list(req.query);

    if (media.status) {
      apiResponse(res, media.statusCode, media.data, media.message);
    } else {
      apiResponse(res, media.statusCode, media.data, media.message);
    }
  } catch (err) {
    next(err);
  }
};

export const store = async (
  req: Request<{}, {}, StoreRequestBody>,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const payload: any = {
      name: req.body.name || "Test",
      files: req.uploadedFiles ?? [],
    };

    
    const media: ServiceResponse = await mediaService.store(payload);
    apiResponse(res, media.statusCode, media.data, media.message);
  } catch (err) {
        next(err);
  }
};

export const softDeleteMultiple = async (
  req: Request<{}, {}, SoftDeleteRequestBody>,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { mediaIds } = req.body;

    if (!mediaIds || !Array.isArray(mediaIds) || mediaIds.length === 0) {
      apiResponse(res, 400, null, "Please provide an array of media IDs.");
      return;
    }
    const parsedMediaIds: number[] = mediaIds.map((id) => Number(id));

    const result: ServiceResponse =
      await mediaService.softDeleteMultiple(parsedMediaIds);

    apiResponse(res, result.statusCode, result.data, result.message);
  } catch (err) {
        next(err);
  }
};
