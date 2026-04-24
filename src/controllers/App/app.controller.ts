import { Request, Response } from "express";
import path from "path";
import * as productService from "../../services/products.service";
import * as categoryService from "../../services/category.service";
import * as brandService from "../../services/brand.service";
import * as cropService from "../../services/crop.service";
import { getOdooProductsStateWisePrices } from "../../services/odooCrm.service";
import {
  apiResponse,
  APP_SUPPORT_PHONE,
  APP_SUPPORT_WHATSAPP_PHONE,
  DR_KRANTI_NAME,
} from "../../config/helper";

const withBaseUrl = (req: Request, assetPath: string): string => {
  if (/^https?:\/\//i.test(assetPath)) {
    return assetPath;
  }
  const baseUrl = `${req.protocol}://${req.get("host")}`;
  return `${baseUrl}${assetPath}`;
};
const farmerIconApiPath =
  "https://agrijunction.s3.ap-south-1.amazonaws.com/uploads/categories/banner/PQcnLYpTMvohVFuNaCEfnD4PKpRlwsHkhEtF8MJQ.jpg";
const headingIconUrl =
  "https://agrijunction.s3.ap-south-1.amazonaws.com/uploads/categories/icon/sJLweL8LSRvlgM2qXfPhpcUxw3ZtSfBSsn5km2c7.png";
const farmerIconSourcePath = path.resolve(
  "/home/asus/.cursor/projects/var-www-html-Gramik-CRM-Backend/assets/image-c027f57a-1d6f-4533-a7ba-9d477e18768f.png",
);

export const getAll = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = (req as any)?.user?.userId as number | undefined;
    const result = await productService.getAllforApp(req.query, userId);
    apiResponse(res, 200, result, "Product lists");
  } catch (error: any) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const getOdooStateWiseProductPrices = async (
  _req: Request,
  res: Response,
): Promise<void> => {
  try {
    const result = await getOdooProductsStateWisePrices();
    apiResponse(
      res,
      result.success ? 200 : 502,
      result.success
        ? {
            products: result.data ?? [],
            total: Array.isArray(result.data) ? result.data.length : 0,
          }
        : result.raw ?? null,
      result.message,
    );
  } catch (error: any) {
    apiResponse(res, 500, null, error?.message || "Internal server error");
  }
};

export const getProductSuggestions = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const userId = (req as any)?.user?.userId as number | undefined;
    const result = await productService.getProductSuggestions(
      req.query as any,
      userId,
    );
    apiResponse(res, 200, result, "Product suggestions");
  } catch (_error: any) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const getOneApp = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const userId = (req as any)?.user?.userId as number | undefined;
    const result = await productService.getOneApp(Number(req.params.id), userId);
    const dataWithKrishiSaathi =
      result?.data && typeof result.data === "object"
        ? {
            ...result.data,
            krishiSaathi: {
              name: DR_KRANTI_NAME,
              contact: APP_SUPPORT_PHONE,
              whatsapp: APP_SUPPORT_WHATSAPP_PHONE,
            },
          }
        : result?.data;
    apiResponse(
      res,
      result.statusCode ?? 200,
      dataWithKrishiSaathi,
      result.msg ?? "Product fetched successfully",
    );
  } catch (error: any) {
        apiResponse(res, 500, null, "Internal server error");
  }
};

/** Product review: like, dislike, reaction, comment — single engagement API (auth). */
export const updateProductReviewEngagement = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const userId = (req as any)?.user?.userId as number | undefined;
    if (!userId) {
      apiResponse(res, 401, null, "Unauthorized");
      return;
    }

    const reviewId = Number(req.params.id);
    if (!reviewId || !Number.isFinite(reviewId)) {
      apiResponse(res, 422, null, "Invalid review id");
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const actionRaw = body.action;
    const actionStr =
      typeof actionRaw === "string" ? actionRaw.trim().toLowerCase() : undefined;
    const action =
      actionStr &&
      [
        "like",
        "unlike",
        "dislike",
        "undislike",
        "reaction",
        "comment",
      ].includes(actionStr)
        ? (actionStr as productService.ProductReviewEngagementAction)
        : undefined;

    const likeRaw = body.likeDelta ?? body.like_delta;
    const likeDelta =
      likeRaw === undefined || likeRaw === null || likeRaw === ""
        ? undefined
        : Number(likeRaw);

    const reactionBody = body.reaction as
      | { key?: unknown; delta?: unknown }
      | undefined;
    const reaction =
      reactionBody?.key != null && String(reactionBody.key).trim() !== ""
        ? {
            key: String(reactionBody.key),
            delta:
              reactionBody.delta === undefined || reactionBody.delta === null
                ? undefined
                : Number(reactionBody.delta),
          }
        : undefined;

    const rk = body.reactionKey ?? body.reaction_key;
    const reactionKeyRaw =
      rk !== undefined && rk !== null && String(rk).trim() !== ""
        ? String(rk).trim()
        : reactionBody?.key != null && String(reactionBody.key).trim() !== ""
          ? String(reactionBody.key)
          : undefined;

    const ct =
      body.commentText ?? body.comment_text ?? body.text ?? body.comment;
    const commentText =
      ct !== undefined && ct !== null ? String(ct) : undefined;

    const result = await productService.updateProductReviewEngagement(
      reviewId,
      userId,
      {
        action,
        reactionKey: reactionKeyRaw,
        commentText,
        likeDelta,
        reaction,
      },
    );

    apiResponse(
      res,
      result.statusCode ?? 200,
      result.data,
      result.msg ?? "Review updated",
    );
  } catch (_error: unknown) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const getAllCategory = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const result = await categoryService.findAll(req.query);
    apiResponse(res, 200, result, "Category lists");
  } catch (error: any) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const getAllBrand = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const result = await brandService.findAll(req.query);
    apiResponse(res, 200, result, "Brand lists");
  } catch (error: any) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const getAllCrop = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const result = await cropService.findAllForApp(req.query);
    apiResponse(res, 200, result, "Crop lists");
  } catch (error: any) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

const sawalJawabMeta = {
  heading: "Sawal Jawab",
  subHeading: "Aapke aam prashnon ke seedhe jawaab",
  headingBg: "#6D28D9",
  icon: headingIconUrl,
};

const sawalJawabItems = [
  {
    id: 1,
    iconUrl: farmerIconApiPath,
    bgColor: "#F3E8FF",
    support: APP_SUPPORT_PHONE,
    question: "Gramik par order kaise karein?",
    answer:
      "App me Saman tab par jaayein, product chunein, cart me daalen aur checkout par address aur payment poora karein. Order confirm hone par aapko SMS/app notification milega.",
  },
  {
    id: 2,
    iconUrl: farmerIconApiPath,
    bgColor: "#E0F2FE",
    support: APP_SUPPORT_PHONE,
    question: "Order ki delivery kitne din me hoti hai?",
    answer:
      "Delivery samay pin code aur product par nirbhar karta hai. Zyadaatar orders 3-7 din ke andar deliver ho jaate hain; exact tithi order detail page par dikhai deti hai.",
  },
  {
    id: 3,
    iconUrl: farmerIconApiPath,
    bgColor: "#DCFCE7",
    support: APP_SUPPORT_PHONE,
    question: "Meri Fasal me agla kaam kya dikhta hai?",
    answer:
      "Yeh aapki chuni hui fasal ke hisaab se suggested agla kadam dikhata hai - jaise poshan spray, kharpatwar niyantran, ya kisan prashikshan ke links.",
  },
  {
    id: 4,
    iconUrl: farmerIconApiPath,
    bgColor: "#FEF3C7",
    support: APP_SUPPORT_PHONE,
    question: "Return ya refund ka process kya hai?",
    answer:
      "Kharaab ya galat product milne par app ke Support / order section se request raise karein. Hamari team policy ke anusaar replacement ya refund guide karegi.",
  },
  {
    id: 5,
    iconUrl: farmerIconApiPath,
    bgColor: "#FCE7F3",
    support: APP_SUPPORT_PHONE,
    question: "Payment safe hai?",
    answer:
      "Online payment trusted payment gateway ke through hota hai. Aapka card/UPI data hamare server par store nahi hota.",
  },
];

const farmTrainingMeta = {
  heading: "Farm Training",
  subHeading: "Fasal ke liye practical training guidance",
  headingBg: "#2563EB",
  icon: headingIconUrl,
};

const farmTrainingItems = [
  {
    id: 1,
    iconUrl: farmerIconApiPath,
    bgColor: "#DCFCE7",
    support: APP_SUPPORT_PHONE,
    question: "Beejai se pehle kya taiyari karein?",
    answer:
      "Khet ki gahri jotai karke maidan banayein, zaroorat ho to pani ki vyavastha aur bij ka shuddhikaran / zinc wale bij ka upyog karein. Mitti test karke urea-DAP ka santulan rakhein.",
  },
  {
    id: 2,
    iconUrl: farmerIconApiPath,
    bgColor: "#E0F2FE",
    support: APP_SUPPORT_PHONE,
    question: "Poshan spray kab aur kaise karein?",
    answer:
      "Zinc, boron, micronutrient mix jaise poshak tatv adhikansh faslon me tillering ya phool aane se pehle spray kiye jaate hain. Subah ya shaam me, halki hawa me aur sahi ghulne wale matra ka dhyan rakhein.",
  },
  {
    id: 3,
    iconUrl: farmerIconApiPath,
    bgColor: "#FEF3C7",
    support: APP_SUPPORT_PHONE,
    question: "Kharpatwar niyantran ke mukhya tareeke",
    answer:
      "Samay par nindai-gudai, multiklor / recommended herbicide ka upyog, aur pani ke sath beej ko kharpatwar se bachane ke liye saaf khet - teenon milakar prabhav badhate hain.",
  },
  {
    id: 4,
    iconUrl: farmerIconApiPath,
    bgColor: "#DBEAFE",
    support: APP_SUPPORT_PHONE,
    question: "Sichai ka sahi samay kaise pata karein?",
    answer:
      "Mitti me ungli daal kar nami check karein; gehu jaise faslon me zaroorat par hi pani dein taaki foot sadaav na ho. Meri Fasal jaisi suvidha me agle kadam ke hisaab se bhi reminder mil sakta hai.",
  },
  {
    id: 5,
    iconUrl: farmerIconApiPath,
    bgColor: "#FCE7F3",
    support: APP_SUPPORT_PHONE,
    question: "Keet niyantran me suraksha",
    answer:
      "Hamesha recommended dose aur suraksha kapde (mask, gloves) ka upyog karein. Spray ke baad 24-48 ghante tak khet me na jaayein jab tak label par likha samay poora na ho.",
  },
];

export const getSawalJawab = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const sawalJawabMetaResponse = {
      ...sawalJawabMeta,
      icon: withBaseUrl(req, sawalJawabMeta.icon),
    };
    const sawalJawab = sawalJawabItems.map((item) => ({
      ...item,
      iconUrl: withBaseUrl(req, item.iconUrl),
    }));
    apiResponse(
      res,
      200,
      {
        sawalJawabMeta: sawalJawabMetaResponse,
        sawalJawab,
        krishiSaathi: {
          name: DR_KRANTI_NAME,
          contact: APP_SUPPORT_PHONE,
          whatsapp: APP_SUPPORT_WHATSAPP_PHONE,
        },
      },
      "Sawal jawab list",
    );
  } catch (_error: any) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const getFarmTraining = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const farmTrainingMetaResponse = {
      ...farmTrainingMeta,
      icon: withBaseUrl(req, farmTrainingMeta.icon),
    };
    const farmTraining = farmTrainingItems.map((item) => ({
      ...item,
      iconUrl: withBaseUrl(req, item.iconUrl),
    }));
    apiResponse(
      res,
      200,
      {
        farmTrainingMeta: farmTrainingMetaResponse,
        farmTraining,
        krishiSaathi: {
          name: DR_KRANTI_NAME,
          contact: APP_SUPPORT_PHONE,
          whatsapp: APP_SUPPORT_WHATSAPP_PHONE,
        },
      },
      "Farm training list",
    );
  } catch (_error: any) {
    apiResponse(res, 500, null, "Internal server error");
  }
};

export const getFarmerIcon = async (_req: Request, res: Response): Promise<void> => {
  try {
    res.sendFile(farmerIconSourcePath);
  } catch (_error: any) {
    apiResponse(res, 500, null, "Icon file not found");
  }
};
