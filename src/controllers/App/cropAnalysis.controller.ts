import { Response } from "express";
import { z } from "zod";
import { apiResponse } from "../../config/helper";
import {
  getAllCropAnalysisConversation,
  getCropAnalysisProductsOfDisease,
  storeCropAnalysisMessages,
  uploadCropAnalysisImageToS3,
} from "../../services/cropAnalysis.service";

const singleMessageSchema = z.object({
  id: z
    .string({ message: "messages.*.id is required" })
    .min(1, "messages.*.id is required"),
  sender: z.enum(["user", "bot"], {
    message: "messages.*.sender must be user or bot",
  }),
  text: z.string().nullable().optional(),
  type: z.string().nullable().optional(),
  uri: z.string().nullable().optional(),
}).passthrough();

const messagesSchema = z.array(singleMessageSchema).min(1);

export const storeCropAnalysisMessage = async (req: any, res: Response) => {
  try {
    const userId = Number(req?.user?.userId);
    if (!userId) {
      return apiResponse(res, 401, null, "Authorization required");
    }

    const parseMaybeJson = (value: any) => {
      if (typeof value !== "string") return value;
      try {
        return JSON.parse(value);
      } catch {
        return value;
      }
    };

    const rawMessagesInput = Array.isArray(req.body)
      ? req.body
      : req.body?.messages;

    let parsedMessages = parseMaybeJson(rawMessagesInput);

    // Fallback for form-data style payload.
    // For crop analysis we persist:
    // - prompt -> text
    // - response -> response column
    // Other extra keys are ignored in DB response payload.
    if (!Array.isArray(parsedMessages)) {
      const { id, sender, text, type, uri, response, prompt } = req.body ?? {};
      const hasAnalysisPayload =
        prompt !== undefined || response !== undefined || id !== undefined;

      if (hasAnalysisPayload) {
        parsedMessages = [{
          id: String(id ?? `crop_analysis_${Date.now()}`),
          sender: sender === "bot" ? "bot" : "user",
          text: prompt ?? text ?? null,
          type: type ?? "text",
          uri: uri ?? null,
          response: parseMaybeJson(response),
        }];
      } else {
        parsedMessages = [];
      }
    }

    const validatedMessages = messagesSchema.parse(parsedMessages);

    const imageFile = req?.file as Express.Multer.File | undefined;
    let finalMessages = [...validatedMessages];

    if (imageFile) {
      const imageUrl = await uploadCropAnalysisImageToS3(imageFile);
      const imageMessageIndex = finalMessages.findIndex(
        (msg) =>
          !msg.uri &&
          (String(msg.type ?? "").toLowerCase() === "image" || msg.sender === "user"),
      );

      if (imageMessageIndex >= 0) {
        finalMessages[imageMessageIndex] = {
          ...finalMessages[imageMessageIndex],
          uri: imageUrl,
        };
      } else if (finalMessages.length > 0) {
        finalMessages[0] = {
          ...finalMessages[0],
          uri: imageUrl,
        };
      }
    }

    const result = await storeCropAnalysisMessages(userId, finalMessages);
    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    if (error instanceof z.ZodError) {
      return apiResponse(res, 400, error.flatten(), "Invalid messages payload");
    }

        return apiResponse(res, 500, null, "Internal Server Error");
  }
};

export const listCropAnalysisConversation = async (req: any, res: Response) => {
  try {
    const userId = Number(req?.user?.userId);
    if (!userId) {
      return apiResponse(res, 401, null, "Authorization required");
    }

    const result = await getAllCropAnalysisConversation(userId);
    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error) {
        return apiResponse(res, 500, null, "Failed to retrieve conversations");
  }
};

export const listCropAnalysisProductsOfDisease = async (
  req: any,
  res: Response,
) => {
  try {
    const userId = Number(req?.user?.userId);
    if (!userId) {
      return apiResponse(res, 401, null, "Authorization required");
    }

    const result = await getCropAnalysisProductsOfDisease(userId);
    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error) {
        return apiResponse(res, 500, null, "Failed to retrieve disease products");
  }
};
