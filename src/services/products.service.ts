import { Prisma, InventoryAction, ProductStatus, Season } from "@prisma/client";
import { prisma } from "../prisma";
import {
  getImageUrl,
  APP_SUPPORT_PHONE,
  APP_SUPPORT_WHATSAPP_PHONE,
} from "../config/helper";
import { getWishlistedProductIdSet } from "./wishlist.service";
import {
  getOdooProductStockByLocation,
  syncProductVariantMappingsToOdoo,
} from "./odooCrm.service";

type AttributeOption = {
  id: number;
  name: string;
  values: { id: number; name: string }[];
};

import {
  CreateProductBody,
  UpdateProductBody,
  VariantBody,
} from "../types/productDto";
import slugify from "slugify";

const normalizeBenefits = (benefits?: string | string[]) => {
  if (Array.isArray(benefits)) {
    return benefits.filter(Boolean).join(", ");
  }
  return benefits;
};

/** Express `?search=` can be `string | string[]`; normalize to one trimmed string. */
const normalizeProductListSearch = (search: unknown): string => {
  if (Array.isArray(search)) {
    return search
      .map((s) => String(s).trim())
      .filter(Boolean)
      .join(" ");
  }
  return String(search ?? "").trim();
};

/** Each word matches `Product.name` OR `ProductTag.tag_name` (ProductTag rows). */
const productNameOrTagWhereClauses = (
  searchRaw: string,
): Prisma.ProductWhereInput[] => {
  const words = searchRaw.split(/\s+/).filter((w) => w.length > 0);
  return words.flatMap((word) => [
    { name: { contains: word, mode: "insensitive" as const } },
    {
      tags: {
        some: {
          tagName: { contains: word, mode: "insensitive" as const },
        },
      },
    },
  ]);
};

const productAdminInclude = {
  category: true,
  subCategory: true,
  brand: true,
  crops: { include: { crop: true } },
  diseases: { include: { disease: true } },
  tags: true,
  gallery: { orderBy: { sortOrder: "asc" as const } },
  howToUse: { orderBy: { sortOrder: "asc" as const } },
  reviews: true,
  translations: true,
  shipping: true,
  variants: {
    include: {
      variantValues: {
        include: { attributeValue: { include: { attribute: true } } },
      },
      locationPrices: { include: { state: true } },
    },
  },
} as const;

const productScalarSelect = {
  id: true,
  name: true,
  slug: true,
  status: true,
  odooProductId: true,
  odooSku: true,
  odooPrice: true,
  gstTax: true,
  discount: true,
  discountType: true,
  sku: true,
  hsnCode: true,
  length: true,
  weight: true,
  width: true,
  height: true,
  thumbnailId: true,
  videoProvider: true,
  videoLink: true,
  description: true,
  shortDescription: true,
  tagline: true,
  benefits: true,
  formulation: true,
  dosage: true,
  observationDays: true,
  packSize: true,
  packPrice: true,
  price: true,
  isAvailableForBulkSelling: true,
  categoryId: true,
  subCategoryId: true,
  brandId: true,
  createdBy: true,
  updatedBy: true,
  createdAt: true,
  updatedAt: true,
} as const;

const productAdminIncludeWithoutReviews = {
  ...productAdminInclude,
  reviews: false,
} as const;

const productAdminSelect = {
  ...productScalarSelect,
  ...productAdminInclude,
} as const;

const productAdminSelectWithoutReviews = {
  ...productScalarSelect,
  ...productAdminIncludeWithoutReviews,
} as const;

const productListBaseInclude = {
  thumbnail: { select: { file: true } },
  category: true,
  subCategory: true,
  brand: true,
  crops: { include: { crop: { include: { seasons: true } } } },
  diseases: { include: { disease: true } },
  tags: true,
  gallery: {
    orderBy: { sortOrder: "asc" as const },
    include: { image: { select: { file: true } } },
  },
  howToUse: { orderBy: { sortOrder: "asc" as const } },
  shipping: true,
} as const;

let productReviewExtendedColumnsCache: boolean | null = null;
let productTaglineColumnCache: boolean | null = null;
let productVariantLocationOdooStateColumnCache: boolean | null = null;
let productOdooUpdatedColumnCache: boolean | null = null;
let productMinimumBulkSellingCountColumnCache: boolean | null = null;

const hasExtendedProductReviewColumns = async (): Promise<boolean> => {
  if (productReviewExtendedColumnsCache !== null) {
    return productReviewExtendedColumnsCache;
  }

  try {
    const rows = await prisma.$queryRaw<Array<{ column_name: string }>>`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'product_reviews'
        AND column_name IN ('dislikes', 'reactions', 'user_engagement', 'engagement_comments')
    `;

    const names = new Set(rows.map((row) => row.column_name));
    productReviewExtendedColumnsCache =
      names.has("dislikes") &&
      names.has("reactions") &&
      names.has("user_engagement") &&
      names.has("engagement_comments");
  } catch {
    productReviewExtendedColumnsCache = false;
  }

  return productReviewExtendedColumnsCache;
};

const hasProductTaglineColumn = async (): Promise<boolean> => {
  if (productTaglineColumnCache !== null) return productTaglineColumnCache;

  try {
    const rows = await prisma.$queryRaw<Array<{ column_name: string }>>`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'Product'
        AND column_name = 'tagline'
    `;
    productTaglineColumnCache = rows.length > 0;
  } catch {
    productTaglineColumnCache = false;
  }

  return productTaglineColumnCache;
};

const hasProductOdooUpdatedColumn = async (): Promise<boolean> => {
  if (productOdooUpdatedColumnCache !== null) {
    return productOdooUpdatedColumnCache;
  }

  try {
    const rows = await prisma.$queryRaw<Array<{ column_name: string }>>`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'Product'
        AND column_name = 'odoo_updated'
    `;
    productOdooUpdatedColumnCache = rows.length > 0;
  } catch {
    productOdooUpdatedColumnCache = false;
  }

  return productOdooUpdatedColumnCache;
};

const hasProductMinimumBulkSellingCountColumn = async (): Promise<boolean> => {
  if (productMinimumBulkSellingCountColumnCache !== null) {
    return productMinimumBulkSellingCountColumnCache;
  }

  try {
    const rows = await prisma.$queryRaw<Array<{ column_name: string }>>`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'Product'
        AND column_name = 'minimum_bulk_selling_count'
    `;
    productMinimumBulkSellingCountColumnCache = rows.length > 0;
  } catch {
    productMinimumBulkSellingCountColumnCache = false;
  }

  return productMinimumBulkSellingCountColumnCache;
};

const setProductTaglineCompat = async (
  db: Prisma.TransactionClient | typeof prisma,
  productId: number,
  tagline: string | null | undefined,
  hasTaglineColumn: boolean,
) => {
  if (!hasTaglineColumn) return;
  await db.$executeRaw`
    UPDATE "Product"
    SET "tagline" = ${tagline ?? null}
    WHERE "id" = ${productId}
  `;
};

const setProductOdooUpdatedCompat = async (
  db: Prisma.TransactionClient | typeof prisma,
  productId: number,
  odooUpdated: boolean,
  hasOdooUpdatedColumn: boolean,
) => {
  if (!hasOdooUpdatedColumn) return;
  await db.$executeRaw`
    UPDATE "Product"
    SET "odoo_updated" = ${odooUpdated}
    WHERE "id" = ${productId}
  `;
};

const setProductMinimumBulkSellingCountCompat = async (
  db: Prisma.TransactionClient | typeof prisma,
  productId: number,
  minimumBulkSellingCount: number | null | undefined,
  hasMinimumBulkSellingCountColumn: boolean,
) => {
  if (!hasMinimumBulkSellingCountColumn) return;
  await db.$executeRaw`
    UPDATE "Product"
    SET "minimum_bulk_selling_count" = ${minimumBulkSellingCount ?? null}
    WHERE "id" = ${productId}
  `;
};

const getProductOdooUpdatedCompat = async (
  db: Prisma.TransactionClient | typeof prisma,
  productId: number,
  hasOdooUpdatedColumn: boolean,
) => {
  if (!hasOdooUpdatedColumn) return false;

  const rows = await db.$queryRaw<Array<{ odooUpdated: boolean | null }>>`
    SELECT "odoo_updated" AS "odooUpdated"
    FROM "Product"
    WHERE "id" = ${productId}
    LIMIT 1
  `;

  return Boolean(rows[0]?.odooUpdated);
};

const getProductMinimumBulkSellingCountCompat = async (
  db: Prisma.TransactionClient | typeof prisma,
  productIds: number[],
  hasMinimumBulkSellingCountColumn: boolean,
) => {
  if (!hasMinimumBulkSellingCountColumn || !productIds.length) {
    return new Map<number, number | null>();
  }

  const rows = await db.$queryRaw<
    Array<{ id: number; minimumBulkSellingCount: number | null }>
  >`
    SELECT "id", "minimum_bulk_selling_count" AS "minimumBulkSellingCount"
    FROM "Product"
    WHERE "id" IN (${Prisma.join(productIds)})
  `;

  return new Map(
    rows.map((row) => [row.id, row.minimumBulkSellingCount ?? null]),
  );
};

const hasProductVariantLocationOdooStateColumn = async (): Promise<boolean> => {
  if (productVariantLocationOdooStateColumnCache !== null) {
    return productVariantLocationOdooStateColumnCache;
  }

  try {
    const rows = await prisma.$queryRaw<Array<{ column_name: string }>>`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'product_variant_location_prices'
        AND column_name = 'odoo_state_id'
    `;
    productVariantLocationOdooStateColumnCache = rows.length > 0;
  } catch {
    productVariantLocationOdooStateColumnCache = false;
  }

  return productVariantLocationOdooStateColumnCache;
};

const setVariantLocationOdooStateIdCompat = async (
  db: Prisma.TransactionClient | typeof prisma,
  variantId: number,
  stateId: number,
  odooStateId: number | null | undefined,
  hasOdooStateColumn: boolean,
) => {
  if (!hasOdooStateColumn || odooStateId == null) return;
  await db.$executeRaw`
    UPDATE "product_variant_location_prices"
    SET "odoo_state_id" = ${odooStateId}
    WHERE "variant_id" = ${variantId}
      AND "state_id" = ${stateId}
  `;
};

const getProductTaglinesCompat = async (
  db: Prisma.TransactionClient | typeof prisma,
  productIds: number[],
  hasTaglineColumn: boolean,
) => {
  if (!hasTaglineColumn || !productIds.length) {
    return new Map<number, string | null>();
  }

  const rows = await db.$queryRaw<
    Array<{ id: number; tagline: string | null }>
  >`
    SELECT "id", "tagline"
    FROM "Product"
    WHERE "id" IN (${Prisma.join(productIds)})
  `;

  return new Map(rows.map((row) => [row.id, row.tagline ?? null]));
};

const mapReviewWriteData = (productId: number, review: any) => ({
  productId,
  name: review?.name ?? null,
  rating:
    review?.rating !== undefined && review?.rating !== null
      ? Number(review.rating)
      : null,
  division: review?.division ?? null,
  postLink: review?.postLink ?? null,
  reviewText: review?.reviewText ?? null,
  likes:
    review?.likes !== undefined && review?.likes !== null
      ? Number(review.likes)
      : 0,
});

const createProductReviewsCompat = async (
  tx: Prisma.TransactionClient | typeof prisma,
  productId: number,
  reviews: any[],
  hasExtendedColumns: boolean,
) => {
  if (!reviews.length) return;

  const reviewData = reviews.map((review) =>
    mapReviewWriteData(productId, review),
  );

  if (hasExtendedColumns) {
    await tx.productReview.createMany({ data: reviewData });
    return;
  }

  for (const review of reviewData) {
    await tx.$executeRaw`
      INSERT INTO "product_reviews"
        ("product_id", "name", "rating", "division", "post_link", "review_text", "likes", "created_at", "updated_at")
      VALUES
        (${review.productId}, ${review.name}, ${review.rating}, ${review.division}, ${review.postLink}, ${review.reviewText}, ${review.likes}, NOW(), NOW())
    `;
  }
};

const findProductReviewsCompat = async (
  tx: Prisma.TransactionClient | typeof prisma,
  productId: number,
  hasExtendedColumns: boolean,
) => {
  if (hasExtendedColumns) {
    return await tx.productReview.findMany({
      where: { productId },
      orderBy: { id: "asc" },
    });
  }

  return tx.$queryRaw<
    Array<{
      id: number;
      productId: number;
      name: string | null;
      rating: number | null;
      division: string | null;
      postLink: string | null;
      reviewText: string | null;
      likes: number;
      dislikes: number;
      reactions: Prisma.JsonValue;
      userEngagement: Prisma.JsonValue;
      engagementComments: Prisma.JsonValue;
      createdAt: Date;
      updatedAt: Date;
    }>
  >`
    SELECT
      "id",
      "product_id" AS "productId",
      "name",
      "rating",
      "division",
      "post_link" AS "postLink",
      "review_text" AS "reviewText",
      "likes",
      0 AS "dislikes",
      '{}'::jsonb AS "reactions",
      '{}'::jsonb AS "userEngagement",
      '[]'::jsonb AS "engagementComments",
      "created_at" AS "createdAt",
      "updated_at" AS "updatedAt"
    FROM "product_reviews"
    WHERE "product_id" = ${productId}
    ORDER BY "id" ASC
  `;
};

const findManyProductReviewsCompat = async (
  tx: Prisma.TransactionClient | typeof prisma,
  productIds: number[],
  hasExtendedColumns: boolean,
) => {
  if (!productIds.length) return [] as any[];

  if (hasExtendedColumns) {
    return tx.productReview.findMany({
      where: { productId: { in: productIds } },
      orderBy: { id: "asc" },
    });
  }

  return tx.$queryRaw<
    Array<{
      id: number;
      productId: number;
      name: string | null;
      rating: number | null;
      division: string | null;
      postLink: string | null;
      reviewText: string | null;
      likes: number;
      dislikes: number;
      reactions: Prisma.JsonValue;
      userEngagement: Prisma.JsonValue;
      engagementComments: Prisma.JsonValue;
      createdAt: Date;
      updatedAt: Date;
    }>
  >`
    SELECT
      "id",
      "product_id" AS "productId",
      "name",
      "rating",
      "division",
      "post_link" AS "postLink",
      "review_text" AS "reviewText",
      "likes",
      0 AS "dislikes",
      '{}'::jsonb AS "reactions",
      '{}'::jsonb AS "userEngagement",
      '[]'::jsonb AS "engagementComments",
      "created_at" AS "createdAt",
      "updated_at" AS "updatedAt"
    FROM "product_reviews"
    WHERE "product_id" IN (${Prisma.join(productIds)})
    ORDER BY "id" ASC
  `;
};

const findProductWithAdminIncludesCompat = async (
  tx: Prisma.TransactionClient,
  productId: number,
  hasExtendedColumns: boolean,
) => {
  if (hasExtendedColumns) {
    return await tx.product.findUnique({
      where: { id: productId },
      select: productAdminSelect,
    });
  }

  const product = await tx.product.findUnique({
    where: { id: productId },
    select: productAdminSelectWithoutReviews,
  });

  if (!product) return null;

  const reviews = await findProductReviewsCompat(
    tx,
    productId,
    hasExtendedColumns,
  );
  return {
    ...product,
    reviews,
  };
};

const parseReviewReactions = (raw: unknown): Record<string, number> => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const n = Number(v);
    if (Number.isFinite(n) && n >= 0) out[k] = Math.floor(n);
  }
  return out;
};

type ReviewUserEngagementRecord = {
  vote?: "like" | "dislike";
  reaction?: string | null;
};

const parseUserEngagement = (
  raw: unknown,
): Record<string, ReviewUserEngagementRecord> => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, ReviewUserEngagementRecord> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!v || typeof v !== "object" || Array.isArray(v)) continue;
    const o = v as Record<string, unknown>;
    const voteRaw = o.vote;
    const vote =
      voteRaw === "like" || voteRaw === "dislike" ? voteRaw : undefined;
    let reaction: string | null | undefined;
    if (o.reaction === null) reaction = null;
    else if (typeof o.reaction === "string" && o.reaction.trim()) {
      reaction = o.reaction.trim().slice(0, 32);
    } else if (o.reaction === undefined) reaction = undefined;
    else reaction = null;
    const entry: ReviewUserEngagementRecord = {};
    if (vote) entry.vote = vote;
    if (reaction !== undefined && reaction !== null && reaction !== "")
      entry.reaction = reaction;
    if (entry.vote || entry.reaction) out[k] = entry;
  }
  return out;
};

type StoredEngagementComment = {
  id: number;
  user_id: number;
  text: string;
  created_at: string;
  user_name?: string | null;
  user_photo?: string | null;
};

const parseEngagementComments = (raw: unknown): StoredEngagementComment[] => {
  if (!Array.isArray(raw)) return [];
  const out: StoredEngagementComment[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const id = Number(o.id);
    const user_id = Number(o.user_id);
    const text = typeof o.text === "string" ? o.text : "";
    const created_at = typeof o.created_at === "string" ? o.created_at : "";
    if (!Number.isFinite(id) || !Number.isFinite(user_id) || !text.trim())
      continue;
    out.push({
      id,
      user_id,
      text: text.trim(),
      created_at,
      user_name: typeof o.user_name === "string" ? o.user_name : null,
      user_photo: typeof o.user_photo === "string" ? o.user_photo : null,
    });
  }
  return out;
};

type CommentUserProfile = {
  user_name: string | null;
  profile_photo: string | null;
};

const buildCommentUserProfileMap = async (
  comments: StoredEngagementComment[],
): Promise<Map<number, CommentUserProfile>> => {
  const userIds = [
    ...new Set(
      comments
        .map((c) => Number(c.user_id))
        .filter((id) => Number.isFinite(id) && id > 0),
    ),
  ];

  if (userIds.length === 0) return new Map();

  const users = await prisma.user.findMany({
    where: { id: { in: userIds } },
    select: {
      id: true,
      name: true,
      userDetails: { select: { photo: true } },
    },
  });

  return new Map(
    users.map((u) => [
      u.id,
      {
        user_name: u.name ?? null,
        profile_photo: getImageUrl(u.userDetails?.photo ?? null),
      },
    ]),
  );
};

const normalizeReactionKeyInput = (key: string): string | null => {
  const n = String(key).trim().slice(0, 32);
  return n || null;
};

const nextEngagementCommentId = (
  existing: StoredEngagementComment[],
): number => {
  let max = 0;
  for (const c of existing) if (c.id > max) max = c.id;
  return max + 1;
};

export type ProductReviewEngagementAction =
  | "like"
  | "unlike"
  | "dislike"
  | "undislike"
  | "reaction"
  | "comment";

export type ProductReviewEngagementInput = {
  action?: ProductReviewEngagementAction;
  reactionKey?: string;
  commentText?: string;
  likeDelta?: number;
  reaction?: { key: string; delta?: number };
};

const buildEngagementResponse = (
  reviewId: number,
  likes: number,
  dislikes: number,
  reactions: Record<string, number>,
  userKey: string,
  userEngagement: Record<string, ReviewUserEngagementRecord>,
  comments: StoredEngagementComment[],
) => {
  const mine = userEngagement[userKey];
  const is_like = mine?.vote === "like";
  const is_dislike = mine?.vote === "dislike";
  const my_reaction =
    mine?.reaction && String(mine.reaction).length > 0 ? mine.reaction : null;
  return {
    review_id: reviewId,
    likes,
    dislikes,
    reactions,
    is_like,
    is_dislike,
    my_reaction,
    comments: comments.map((c) => ({
      id: c.id,
      user_id: c.user_id,
      user_name: c.user_name ?? null,
      profile_photo: c.user_photo ?? null,
      text: c.text,
      created_at: c.created_at,
    })),
    comment_count: comments.length,
  };
};

/** Single API: like / dislike / reaction / comment; aggregates + per-user flags (JSON on review row). */
export const updateProductReviewEngagement = async (
  reviewId: number,
  userId: number,
  body: ProductReviewEngagementInput,
) => {
  const userKey = String(userId);
  let action = body.action;
  let reactionKeyNorm: string | null =
    body.reactionKey != null && String(body.reactionKey).trim() !== ""
      ? normalizeReactionKeyInput(String(body.reactionKey))
      : null;
  let commentText =
    body.commentText != null ? String(body.commentText).trim() : "";

  const { likeDelta, reaction } = body;
  const hasLegacyLike =
    likeDelta !== undefined && likeDelta !== 0 && Number.isFinite(likeDelta);
  const hasLegacyReaction =
    reaction?.key && String(reaction.key).trim().length > 0;

  if (!action && hasLegacyLike) {
    if (likeDelta !== 1 && likeDelta !== -1) {
      return {
        status: false,
        statusCode: 422,
        data: null,
        msg: "likeDelta must be 1 or -1",
      };
    }
    action = likeDelta === 1 ? "like" : "unlike";
  }

  if (!action && hasLegacyReaction) {
    action = "reaction";
    reactionKeyNorm = normalizeReactionKeyInput(String(reaction!.key));
    const rd = reaction!.delta ?? 1;
    if (rd !== 1 && rd !== -1) {
      return {
        status: false,
        statusCode: 422,
        data: null,
        msg: "reaction.delta must be 1 or -1",
      };
    }
    if (!reactionKeyNorm) {
      return {
        status: false,
        statusCode: 422,
        data: null,
        msg: "reaction.key must contain letters, digits, or underscore",
      };
    }
    if (rd === -1) {
      const reviewOnly = await prisma.productReview.findUnique({
        where: { id: reviewId },
        select: {
          id: true,
          likes: true,
          dislikes: true,
          reactions: true,
          userEngagement: true,
          engagementComments: true,
        },
      });
      if (!reviewOnly) {
        return {
          status: false,
          statusCode: 404,
          data: null,
          msg: "Review not found",
        };
      }
      let ue = parseUserEngagement(reviewOnly.userEngagement);
      const rec = { ...(ue[userKey] ?? {}) };
      const prevR = rec.reaction;
      const ag = parseReviewReactions(reviewOnly.reactions);
      if (prevR === reactionKeyNorm) {
        if (ag[reactionKeyNorm] != null)
          ag[reactionKeyNorm] = Math.max(0, (ag[reactionKeyNorm] ?? 0) - 1);
        if (ag[reactionKeyNorm] === 0) delete ag[reactionKeyNorm];
        rec.reaction = null;
      }
      if (!rec.vote && !rec.reaction) delete ue[userKey];
      else ue[userKey] = rec;
      const updated = await prisma.productReview.update({
        where: { id: reviewId },
        data: {
          reactions: ag as Prisma.InputJsonValue,
          userEngagement: ue as Prisma.InputJsonValue,
        },
        select: {
          id: true,
          likes: true,
          dislikes: true,
          reactions: true,
          userEngagement: true,
          engagementComments: true,
        },
      });
      const comments = parseEngagementComments(updated.engagementComments);
      const ue2 = parseUserEngagement(updated.userEngagement);
      return {
        status: true,
        statusCode: 200,
        data: buildEngagementResponse(
          updated.id,
          updated.likes ?? 0,
          updated.dislikes ?? 0,
          parseReviewReactions(updated.reactions),
          userKey,
          ue2,
          comments,
        ),
        msg: "Review updated",
      };
    }
  }

  if (
    !action ||
    (action !== "like" &&
      action !== "unlike" &&
      action !== "dislike" &&
      action !== "undislike" &&
      action !== "reaction" &&
      action !== "comment")
  ) {
    return {
      status: false,
      statusCode: 400,
      data: null,
      msg: "Provide action: like | unlike | dislike | undislike | reaction | comment (or legacy likeDelta / reaction)",
    };
  }

  if (action === "reaction" && !reactionKeyNorm) {
    return {
      status: false,
      statusCode: 422,
      data: null,
      msg: "reactionKey is required for action=reaction",
    };
  }

  if (action === "comment" && !commentText) {
    return {
      status: false,
      statusCode: 422,
      data: null,
      msg: "commentText is required for action=comment",
    };
  }

  if (commentText.length > 4000) {
    return {
      status: false,
      statusCode: 422,
      data: null,
      msg: "commentText is too long (max 4000)",
    };
  }

  const review = await prisma.productReview.findUnique({
    where: { id: reviewId },
    select: {
      id: true,
      likes: true,
      dislikes: true,
      reactions: true,
      userEngagement: true,
      engagementComments: true,
    },
  });

  if (!review) {
    return {
      status: false,
      statusCode: 404,
      data: null,
      msg: "Review not found",
    };
  }

  let likes = review.likes ?? 0;
  let dislikes = review.dislikes ?? 0;
  const ag = parseReviewReactions(review.reactions);
  let ue = parseUserEngagement(review.userEngagement);
  let comments = parseEngagementComments(review.engagementComments);
  const rec: ReviewUserEngagementRecord = { ...(ue[userKey] ?? {}) };

  if (action === "like" || action === "unlike") {
    const wantLike = action === "like";
    if (wantLike) {
      if (rec.vote === "dislike") {
        dislikes = Math.max(0, dislikes - 1);
        likes += 1;
        rec.vote = "like";
      } else if (rec.vote !== "like") {
        likes += 1;
        rec.vote = "like";
      }
    } else {
      if (rec.vote === "like") {
        likes = Math.max(0, likes - 1);
        delete rec.vote;
      }
    }
  }

  if (action === "dislike" || action === "undislike") {
    const wantDislike = action === "dislike";
    if (wantDislike) {
      if (rec.vote === "like") {
        likes = Math.max(0, likes - 1);
        dislikes += 1;
        rec.vote = "dislike";
      } else if (rec.vote !== "dislike") {
        dislikes += 1;
        rec.vote = "dislike";
      }
    } else {
      if (rec.vote === "dislike") {
        dislikes = Math.max(0, dislikes - 1);
        delete rec.vote;
      }
    }
  }

  if (action === "reaction" && reactionKeyNorm) {
    const prev = rec.reaction ?? null;
    if (prev === reactionKeyNorm) {
      ag[reactionKeyNorm] = Math.max(0, (ag[reactionKeyNorm] ?? 0) - 1);
      if (ag[reactionKeyNorm] === 0) delete ag[reactionKeyNorm];
      rec.reaction = null;
    } else {
      if (prev) {
        ag[prev] = Math.max(0, (ag[prev] ?? 0) - 1);
        if (ag[prev] === 0) delete ag[prev];
      }
      ag[reactionKeyNorm] = (ag[reactionKeyNorm] ?? 0) + 1;
      rec.reaction = reactionKeyNorm;
    }
  }

  if (action === "comment") {
    const u = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        name: true,
        userDetails: { select: { photo: true } },
      },
    });
    const now = new Date().toISOString();
    comments = [
      ...comments,
      {
        id: nextEngagementCommentId(comments),
        user_id: userId,
        text: commentText,
        created_at: now,
        user_name: u?.name ?? null,
        user_photo: getImageUrl(u?.userDetails?.photo ?? null),
      },
    ];
  }

  if (!rec.vote && !rec.reaction) delete ue[userKey];
  else ue[userKey] = rec;

  const updated = await prisma.productReview.update({
    where: { id: reviewId },
    data: {
      likes,
      dislikes,
      reactions: ag as Prisma.InputJsonValue,
      userEngagement: ue as Prisma.InputJsonValue,
      ...(action === "comment"
        ? { engagementComments: comments as unknown as Prisma.InputJsonValue }
        : {}),
    },
    select: {
      id: true,
      likes: true,
      dislikes: true,
      reactions: true,
      userEngagement: true,
      engagementComments: true,
    },
  });

  const commentsOut = parseEngagementComments(updated.engagementComments);
  const ueOut = parseUserEngagement(updated.userEngagement);

  return {
    status: true,
    statusCode: 200,
    data: buildEngagementResponse(
      updated.id,
      updated.likes ?? 0,
      updated.dislikes ?? 0,
      parseReviewReactions(updated.reactions),
      userKey,
      ueOut,
      commentsOut,
    ),
    msg: "Review updated",
  };
};

const getVariantComboKey = (attributeValueIds?: number[]) =>
  [...(attributeValueIds ?? [])]
    .map((id) => Number(id))
    .filter((id) => Number.isInteger(id) && id > 0)
    .sort((a, b) => a - b)
    .join("-");

const resolveProductOdooIdFromPayload = (productData: CreateProductBody) => {
  const rootValue = productData.odooProductId;
  if (
    rootValue !== undefined &&
    rootValue !== null &&
    String(rootValue).trim() !== ""
  ) {
    return String(rootValue).trim();
  }

  const nestedValue = productData.variants?.find(
    (variant) =>
      variant?.odooProductId !== undefined &&
      variant?.odooProductId !== null &&
      String(variant.odooProductId).trim() !== "",
  )?.odooProductId;

  return nestedValue !== undefined && nestedValue !== null
    ? String(nestedValue).trim()
    : undefined;
};

const resolveVariantOdooIdFromPayload = (variant: VariantBody) => {
  const rawValue =
    variant.odooProductId ??
    variant.odooVariantId ??
    (variant as any).oddoVarientId ??
    (variant as any).odoo_variant_id;

  if (rawValue === undefined || rawValue === null) return undefined;

  const normalized = String(rawValue).trim();
  return normalized || undefined;
};

const buildOdooVariantMappingsPayload = (
  payloadVariants: VariantBody[] | undefined,
  fallbackOdooProductId: string | undefined,
  persistedVariants:
    | Array<{
        id: number;
        sku: string;
      }>
    | undefined,
) => {
  if (!payloadVariants?.length || !persistedVariants?.length) {
    return {
      mappings: [] as Array<{ product_id: string; crm_product_id: number }>,
    };
  }

  const persistedVariantBySku = new Map(
    persistedVariants.map((variant) => [String(variant.sku).trim(), variant]),
  );

  const mappings = payloadVariants
    .map((variant) => {
      const odooVariantId =
        resolveVariantOdooIdFromPayload(variant) ?? fallbackOdooProductId;
      const persistedVariant = persistedVariantBySku.get(
        String(variant.sku).trim(),
      );

      if (!odooVariantId || !persistedVariant?.id) return null;

      return {
        product_id: odooVariantId,
        crm_product_id: persistedVariant.id,
      };
    })
    .filter(
      (mapping): mapping is { product_id: string; crm_product_id: number } =>
        Boolean(mapping),
    );

  return { mappings };
};

/** Farmers (`isUserFormer`): farmer price; others: seller price. `originalPrice` = base minus discount. */
export const resolveAppVariantDisplayPrices = (
  loc:
    | {
        sellerPrice?: number | null;
        farmerPrice?: number | null;
        discount?: number | null;
      }
    | null
    | undefined,
  isUserFarmer: boolean,
): { sellerPrice: number | null; originalPrice: number | null } => {
  if (!loc) return { sellerPrice: null, originalPrice: null };
  const baseRaw = isUserFarmer
    ? (loc.farmerPrice ?? loc.sellerPrice)
    : (loc.sellerPrice ?? loc.farmerPrice);
  if (baseRaw == null) return { sellerPrice: null, originalPrice: null };
  const base = Number(baseRaw);
  const disc = Number(loc.discount ?? 0);
  return {
    sellerPrice: base,
    originalPrice: Math.max(base - disc, 0),
  };
};

const formatInrLabel = (n: number) =>
  Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 });

/**
 * Product detail variants (no `sellerPrice`).
 * - `originalPrice`: DB `original_price` when set, else role-based base (farmer/seller line).
 * - `discountedPrice`: always `originalPrice` minus DB `discount` on `ProductVariantLocationPrice`.
 * - `discountText`: e.g. `Save ₹50` when `discount` > 0 (short label only).
 */
export const resolveAppVariantDetailPricing = (
  loc:
    | {
        sellerPrice?: number | null;
        farmerPrice?: number | null;
        discount?: number | null;
        originalPrice?: number | null;
      }
    | null
    | undefined,
  isUserFarmer: boolean,
): {
  originalPrice: number | null;
  discountedPrice: number | null;
  discountText: string;
} => {
  if (!loc) {
    return { originalPrice: null, discountedPrice: null, discountText: "" };
  }
  const baseRaw = isUserFarmer
    ? (loc.farmerPrice ?? loc.sellerPrice)
    : (loc.sellerPrice ?? loc.farmerPrice);
  if (baseRaw == null) {
    return { originalPrice: null, discountedPrice: null, discountText: "" };
  }
  const base = Number(baseRaw);
  const disc = Number(loc.discount ?? 0);
  const listRaw = loc.originalPrice;
  const listPrice =
    listRaw != null && Number.isFinite(Number(listRaw))
      ? Number(listRaw)
      : base;
  const originalPrice = listPrice;
  const discountedPrice = Math.max(listPrice - disc, 0);
  const discountText =
    disc > 0 ? `Save ₹${formatInrLabel(disc)}` : "";
  return { originalPrice, discountedPrice, discountText };
};

export const create = async (body: CreateProductBody) => {
  const {
    tags,
    galleryImages,
    translations,
    shipping,
    variants,
    attributes,
    howToUse: _howToUse,
    cropIds,
    diseaseIds,
    dimensions,
    reviews,
    isAvailableForBulkSelling,
    ...productData
  } = body;

  const howToUse = _howToUse ?? (body as any).howtoUse;
  const normalizedBenefits = normalizeBenefits(productData.benefits);
  const resolvedProductOdooId = resolveProductOdooIdFromPayload(body);
  const shouldUseVariantAttributes = Boolean(attributes?.length);
  const resolvedDimensions = {
    length: dimensions?.length ?? productData.length,
    width: dimensions?.width ?? productData.width,
    height: dimensions?.height ?? productData.height,
    weight: dimensions?.weight ?? productData.weight,
  };

  const slug = slugify(productData.name, { lower: true, strict: true });
  const slugExists = await prisma.product.findUnique({
    where: { slug },
    select: { id: true },
  });
  if (slugExists) {
    return {
      status: false,
      statusCode: 409,
      data: null,
      msg: `Slug "${slug}" already exists`,
    };
  }

  if (productData.categoryId) {
    const category = await prisma.category.findUnique({
      where: { id: productData.categoryId },
    });
    if (!category)
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: "Invalid categoryId",
      };
  }

  if (productData.subCategoryId) {
    const subCategory = await prisma.subCategory.findUnique({
      where: { id: productData.subCategoryId },
    });
    if (!subCategory)
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: "Invalid subCategoryId",
      };
  }

  if (productData.brandId) {
    const brand = await prisma.brand.findUnique({
      where: { id: productData.brandId },
    });
    if (!brand)
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: "Invalid brandId",
      };
  }

  if (cropIds?.length) {
    const crops = await prisma.crop.findMany({
      where: { id: { in: cropIds } },
    });
    if (crops.length !== cropIds.length)
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: "One or more cropIds are invalid",
      };
  }

  if (diseaseIds?.length) {
    const diseases = await prisma.disease.findMany({
      where: { id: { in: diseaseIds } },
    });
    if (diseases.length !== diseaseIds.length)
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: "One or more diseaseIds are invalid",
      };
  }

  if (galleryImages?.length) {
    const mediaItems = await prisma.media.findMany({
      where: { id: { in: galleryImages } },
    });
    if (mediaItems.length !== galleryImages.length)
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: "One or more galleryImages IDs are invalid",
      };
  }

  if (attributes?.length) {
    for (const attr of attributes) {
      const attributeExists = await prisma.attribute.findUnique({
        where: { id: attr.attributeId },
      });
      if (!attributeExists)
        return {
          status: false,
          statusCode: 400,
          data: null,
          msg: `Invalid attributeId: ${attr.attributeId}`,
        };

      if (attr.attributeValueIds?.length) {
        const values = await prisma.attributeValue.findMany({
          where: {
            id: { in: attr.attributeValueIds },
            attributeId: attr.attributeId,
          },
        });
        if (values.length !== attr.attributeValueIds.length)
          return {
            status: false,
            statusCode: 400,
            data: null,
            msg: `Some attributeValueIds do not belong to attributeId ${attr.attributeId}`,
          };
      }
    }
  }

  if (variants?.length) {
    const allowedValueIds = new Set<number>(
      attributes?.flatMap((a) => a.attributeValueIds ?? []) ?? [],
    );
    const skus = variants.map((v) => v.sku);
    if (new Set(skus).size !== skus.length)
      return {
        status: false,
        statusCode: 409,
        data: null,
        msg: `Duplicate SKUs in request: [${skus.filter((s, i) => skus.indexOf(s) !== i).join(", ")}]`,
      };

    for (const v of variants) {
      if (shouldUseVariantAttributes && v.attributeValueIds?.length) {
        const found = await prisma.attributeValue.findMany({
          where: { id: { in: v.attributeValueIds } },
        });
        if (found.length !== v.attributeValueIds.length)
          return {
            status: false,
            statusCode: 400,
            data: null,
            msg: `Invalid attributeValueIds in variant SKU "${v.sku}"`,
          };

        if (allowedValueIds.size > 0) {
          const invalid = v.attributeValueIds.filter(
            (id: number) => !allowedValueIds.has(id),
          );
          if (invalid.length)
            return {
              status: false,
              statusCode: 400,
              data: null,
              msg: `Variant SKU "${v.sku}" uses undeclared attributeValueIds: [${invalid.join(", ")}]`,
            };
        }
      }

      if (v.locationPrices?.length) {
        const stateIds = v.locationPrices.map(
          (lp: { stateId: number }) => lp.stateId,
        );
        if (new Set(stateIds).size !== stateIds.length)
          return {
            status: false,
            statusCode: 409,
            data: null,
            msg: `Duplicate stateId in variant SKU "${v.sku}"`,
          };

        const states = await prisma.state.findMany({
          where: { id: { in: stateIds } },
        });
        if (states.length !== stateIds.length)
          return {
            status: false,
            statusCode: 400,
            data: null,
            msg: `Invalid stateId in variant SKU "${v.sku}"`,
          };
      }
    }

    if (shouldUseVariantAttributes) {
      const seen = new Set<string>();
      for (const v of variants) {
        const combo = [...(v.attributeValueIds ?? [])].sort().join("-");
        if (seen.has(combo))
          return {
            status: false,
            statusCode: 409,
            data: null,
            msg: `Duplicate variant combination: [${v.attributeValueIds?.join(", ")}]`,
          };
        seen.add(combo);
      }
    }
  }

  const hasExtendedReviewColumns = await hasExtendedProductReviewColumns();
  const hasMinimumBulkSellingCountColumn =
    await hasProductMinimumBulkSellingCountColumn();
  const hasTaglineColumn = await hasProductTaglineColumn();
  const hasOdooStateColumn = await hasProductVariantLocationOdooStateColumn();

  try {
    const transactionResult = await prisma.$transaction(async (tx) => {
      const product = await tx.product.create({
        data: {
          name: productData.name,
          slug,
          status: productData.status ?? "ACTIVE",
          discount: productData.discount ?? 0,
          discountType: productData.discountType ?? "FLAT",
          sku: productData.sku,
          hsnCode: productData.hsnCode,
          description: productData.description,
          shortDescription: productData.shortDescription,
          benefits: normalizedBenefits,
          formulation: productData.formulation,
          dosage: productData.dosage,
          packSize: productData.packSize,
          packPrice: productData.packPrice ?? 0,
          price: productData.price ?? 0,
          isAvailableForBulkSelling: isAvailableForBulkSelling ?? true,
          thumbnailId: productData.thumbnail,
          videoProvider: productData.videoProvider,
          videoLink: productData.videoLink,
          length: resolvedDimensions.length,
          weight: resolvedDimensions.weight,
          width: resolvedDimensions.width,
          height: resolvedDimensions.height,
          odooProductId: resolvedProductOdooId,
          odooSku: productData.odooSku,
          odooPrice: productData.odooPrice,
          categoryId: productData.categoryId,
          subCategoryId: productData.subCategoryId,
          brandId: productData.brandId,
          crops: cropIds?.length
            ? { create: cropIds.map((cropId: number) => ({ cropId })) }
            : undefined,
          diseases: diseaseIds?.length
            ? { create: diseaseIds.map((diseaseId: number) => ({ diseaseId })) }
            : undefined,
          tags: tags?.length
            ? { create: tags.map((tagName: string) => ({ tagName })) }
            : undefined,
          gallery: galleryImages?.length
            ? {
                create: galleryImages.map((imageId: number, i: number) => ({
                  imageId,
                  sortOrder: i,
                })),
              }
            : undefined,
          howToUse: howToUse?.length
            ? {
                create: howToUse.map(
                  (
                    h: { heading: string; description?: string },
                    i: number,
                  ) => ({
                    heading: h.heading,
                    description: h.description,
                    sortOrder: i,
                  }),
                ),
              }
            : undefined,
          translations: translations?.length
            ? {
                create: translations.map((t) => ({
                  language: t.language,
                  name: t.name,
                  description: t.description,
                })),
              }
            : undefined,
          shipping: shipping
            ? {
                create: {
                  shippingType: shipping.shippingType,
                  shippingCost: shipping.shippingCost ?? 0,
                  freeAbove: shipping.freeAbove,
                  isCOD: shipping.isCOD ?? true,
                  estimatedDays: shipping.estimatedDays,
                },
              }
            : undefined,
        } as any,
        select: { id: true },
      });

      await setProductTaglineCompat(
        tx,
        product.id,
        productData.tagline ?? null,
        hasTaglineColumn,
      );
      await setProductMinimumBulkSellingCountCompat(
        tx,
        product.id,
        body.minimumBulkSellingCount ?? 1,
        hasMinimumBulkSellingCountColumn,
      );

      if (variants?.length) {
        for (const v of variants) {
          const createdVariant = await tx.productVariant.create({
            data: {
              sku: v.sku,
              status: v.status ?? "ACTIVE",
              odooVariantId: resolveVariantOdooIdFromPayload(v),
              productId: product.id,
              variantValues:
                shouldUseVariantAttributes && v.attributeValueIds?.length
                  ? {
                      create: v.attributeValueIds.map(
                        (attributeValueId: number) => ({ attributeValueId }),
                      ),
                    }
                  : undefined,
            },
          });

          if (v.locationPrices?.length) {
            await tx.productVariantLocationPrice.createMany({
              data: v.locationPrices.map(
                (lp: {
                  stateId: number;
                  odooStateId?: number;
                  farmerPrice?: number;
                  sellerPrice?: number;
                  discount?: number;
                  stock?: number;
                  isAvailable?: boolean;
                  status?: any;
                  quantityPerBox?: number;
                }) => ({
                  variantId: createdVariant.id,
                  stateId: lp.stateId,
                  farmerPrice: lp.farmerPrice,
                  sellerPrice: lp.sellerPrice,
                  discount: lp.discount ?? 0,
                  stock: lp.stock ?? 0,
                  isAvailable: lp.isAvailable ?? true,
                  status: lp.status ?? "ACTIVE",
                  quantityPerBox: lp.quantityPerBox ?? null,
                }),
              ),
            });
            for (const lp of v.locationPrices) {
              await setVariantLocationOdooStateIdCompat(
                tx,
                createdVariant.id,
                lp.stateId,
                lp.odooStateId,
                hasOdooStateColumn,
              );
            }
          }
        }
      }

      if (reviews !== undefined) {
        await tx.productReview.deleteMany({ where: { productId: product.id } });
        if (reviews.length) {
          await createProductReviewsCompat(
            tx,
            product.id,
            reviews,
            hasExtendedReviewColumns,
          );
        }
      }

      const fullProduct = await findProductWithAdminIncludesCompat(
        tx,
        product.id,
        hasExtendedReviewColumns,
      );

      const persistedVariants =
        variants !== undefined
          ? await tx.productVariant.findMany({
              where: { productId: product.id },
              select: { id: true, sku: true },
            })
          : [];

      return {
        productId: product.id,
        fullProduct,
        mappingPayload: buildOdooVariantMappingsPayload(
          variants,
          resolvedProductOdooId,
          persistedVariants,
        ),
      };
    });

    let responseMessage = "Product created successfully";

    if (transactionResult.mappingPayload.mappings.length) {
      const mappingSyncResult = await syncProductVariantMappingsToOdoo(
        transactionResult.mappingPayload,
      );
      if (!mappingSyncResult.success) {
        responseMessage = `Product created successfully but Odoo mapping failed: ${mappingSyncResult.message}`;
      }
    } else if (!transactionResult.mappingPayload.mappings.length) {
      responseMessage =
        "Product created successfully but Odoo mapping skipped: missing odooProductId in payload/product";
    }
    const minimumBulkSellingCountMap =
      await getProductMinimumBulkSellingCountCompat(
        prisma,
        [transactionResult.productId],
        hasMinimumBulkSellingCountColumn,
      );

    return {
      status: true,
      statusCode: 201,
      data: {
        ...transactionResult.fullProduct,
        minimumBulkSellingCount:
          minimumBulkSellingCountMap.get(transactionResult.productId) ?? 1,
      },
      msg: responseMessage,
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      data: null,
      msg: error?.message || "Product create failed",
    };
  }
};

export const update = async (id: number, body: UpdateProductBody) => {
  const existingProduct = await prisma.product.findUnique({
    where: { id },
    select: productScalarSelect,
  });
  if (!existingProduct)
    return {
      status: false,
      statusCode: 404,
      data: null,
      msg: "Product not found",
    };

  const {
    tags,
    galleryImages,
    translations,
    shipping,
    variants,
    attributes,
    howToUse: _howToUse,
    cropIds,
    diseaseIds,
    dimensions,
    reviews,
    isAvailableForBulkSelling,
    ...productData
  } = body;

  const howToUse = _howToUse ?? (body as any).howtoUse;
  const normalizedBenefits = normalizeBenefits(productData.benefits);
  const resolvedProductOdooId =
    resolveProductOdooIdFromPayload(body as CreateProductBody) ??
    existingProduct.odooProductId ??
    undefined;
  const shouldUseVariantAttributes = Boolean(attributes?.length);
  const resolvedDimensions = {
    length: dimensions?.length ?? productData.length,
    width: dimensions?.width ?? productData.width,
    height: dimensions?.height ?? productData.height,
    weight: dimensions?.weight ?? productData.weight,
  };

  const slug = productData.name
    ? slugify(productData.name, { lower: true, strict: true })
    : existingProduct.slug;

  if (productData.name) {
    const slugExists = await prisma.product.findFirst({
      where: { slug, NOT: { id } },
      select: { id: true },
    });
    if (slugExists)
      return {
        status: false,
        statusCode: 409,
        data: null,
        msg: `Slug "${slug}" already exists`,
      };
  }

  if (productData.categoryId) {
    const category = await prisma.category.findUnique({
      where: { id: productData.categoryId },
    });
    if (!category)
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: "Invalid categoryId",
      };
  }

  if (productData.subCategoryId) {
    const subCategory = await prisma.subCategory.findUnique({
      where: { id: productData.subCategoryId },
    });
    if (!subCategory)
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: "Invalid subCategoryId",
      };
  }

  if (productData.brandId) {
    const brand = await prisma.brand.findUnique({
      where: { id: productData.brandId },
    });
    if (!brand)
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: "Invalid brandId",
      };
  }

  if (cropIds?.length) {
    const crops = await prisma.crop.findMany({
      where: { id: { in: cropIds } },
    });
    if (crops.length !== cropIds.length)
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: "One or more cropIds are invalid",
      };
  }

  if (diseaseIds?.length) {
    const diseases = await prisma.disease.findMany({
      where: { id: { in: diseaseIds } },
    });
    if (diseases.length !== diseaseIds.length)
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: "One or more diseaseIds are invalid",
      };
  }

  if (galleryImages?.length) {
    const mediaItems = await prisma.media.findMany({
      where: { id: { in: galleryImages } },
    });
    if (mediaItems.length !== galleryImages.length)
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: "One or more galleryImages IDs are invalid",
      };
  }

  if (attributes?.length) {
    for (const attr of attributes) {
      const attributeExists = await prisma.attribute.findUnique({
        where: { id: attr.attributeId },
      });
      if (!attributeExists)
        return {
          status: false,
          statusCode: 400,
          data: null,
          msg: `Invalid attributeId: ${attr.attributeId}`,
        };

      if (attr.attributeValueIds?.length) {
        const values = await prisma.attributeValue.findMany({
          where: {
            id: { in: attr.attributeValueIds },
            attributeId: attr.attributeId,
          },
        });
        if (values.length !== attr.attributeValueIds.length)
          return {
            status: false,
            statusCode: 400,
            data: null,
            msg: `Some attributeValueIds do not belong to attributeId ${attr.attributeId}`,
          };
      }
    }
  }

  if (variants?.length) {
    const allowedValueIds = new Set<number>(
      attributes?.flatMap((a) => a.attributeValueIds ?? []) ?? [],
    );
    const skus = variants.map((v) => v.sku);
    if (new Set(skus).size !== skus.length)
      return {
        status: false,
        statusCode: 409,
        data: null,
        msg: `Duplicate SKUs in request: [${skus.filter((s, i) => skus.indexOf(s) !== i).join(", ")}]`,
      };

    for (const v of variants) {
      if (shouldUseVariantAttributes && v.attributeValueIds?.length) {
        const found = await prisma.attributeValue.findMany({
          where: { id: { in: v.attributeValueIds } },
        });
        if (found.length !== v.attributeValueIds.length)
          return {
            status: false,
            statusCode: 400,
            data: null,
            msg: `Invalid attributeValueIds in variant SKU "${v.sku}"`,
          };

        if (allowedValueIds.size > 0) {
          const invalid = v.attributeValueIds.filter(
            (id: number) => !allowedValueIds.has(id),
          );
          if (invalid.length)
            return {
              status: false,
              statusCode: 400,
              data: null,
              msg: `Variant SKU "${v.sku}" uses undeclared attributeValueIds: [${invalid.join(", ")}]`,
            };
        }
      }

      if (v.locationPrices?.length) {
        const stateIds = v.locationPrices.map(
          (lp: { stateId: number }) => lp.stateId,
        );
        if (new Set(stateIds).size !== stateIds.length)
          return {
            status: false,
            statusCode: 409,
            data: null,
            msg: `Duplicate stateId in variant SKU "${v.sku}"`,
          };

        const states = await prisma.state.findMany({
          where: { id: { in: stateIds } },
        });
        if (states.length !== stateIds.length)
          return {
            status: false,
            statusCode: 400,
            data: null,
            msg: `Invalid stateId in variant SKU "${v.sku}"`,
          };
      }
    }

    if (shouldUseVariantAttributes) {
      const seen = new Set<string>();
      for (const v of variants) {
        const combo = [...(v.attributeValueIds ?? [])].sort().join("-");
        if (seen.has(combo))
          return {
            status: false,
            statusCode: 409,
            data: null,
            msg: `Duplicate variant combination: [${v.attributeValueIds?.join(", ")}]`,
          };
        seen.add(combo);
      }
    }
  }

  const hasExtendedReviewColumns = await hasExtendedProductReviewColumns();
  const hasMinimumBulkSellingCountColumn =
    await hasProductMinimumBulkSellingCountColumn();
  const hasTaglineColumn = await hasProductTaglineColumn();
  const hasOdooStateColumn = await hasProductVariantLocationOdooStateColumn();
  try {
    const transactionResult = await prisma.$transaction(async (tx) => {
      await tx.product.update({
        where: { id },
        data: {
          name: productData.name,
          slug,
          status: productData.status ?? "ACTIVE",
          discount: productData.discount ?? 0,
          discountType: productData.discountType ?? "FLAT",
          sku: productData.sku,
          hsnCode: productData.hsnCode,
          description: productData.description,
          shortDescription: productData.shortDescription,
          benefits: normalizedBenefits,
          formulation: productData.formulation,
          dosage: productData.dosage,
          packSize: productData.packSize,
          packPrice: productData.packPrice ?? 0,
          price: productData.price ?? 0,
          isAvailableForBulkSelling: isAvailableForBulkSelling ?? true,
          thumbnailId: productData.thumbnail,
          videoProvider: productData.videoProvider,
          videoLink: productData.videoLink,
          length: resolvedDimensions.length,
          weight: resolvedDimensions.weight,
          width: resolvedDimensions.width,
          height: resolvedDimensions.height,
          odooProductId: resolvedProductOdooId,
          odooSku: productData.odooSku,
          odooPrice: productData.odooPrice,
          categoryId: productData.categoryId,
          subCategoryId: productData.subCategoryId,
          brandId: productData.brandId,
        } as any,
        select: { id: true },
      });

      if (productData.tagline !== undefined) {
        await setProductTaglineCompat(
          tx,
          id,
          productData.tagline ?? null,
          hasTaglineColumn,
        );
      }
      if (body.minimumBulkSellingCount !== undefined) {
        await setProductMinimumBulkSellingCountCompat(
          tx,
          id,
          body.minimumBulkSellingCount,
          hasMinimumBulkSellingCountColumn,
        );
      }

      if (cropIds !== undefined) {
        const productCrops = await tx.productCrop.findMany({
          where: { productId: id },
          select: { id: true },
        });
        const productCropIds = productCrops.map((c) => c.id);
        if (productCropIds.length) {
          await tx.cropStageProduct.deleteMany({
            where: { productCropId: { in: productCropIds } },
          });
        }
        await tx.productCrop.deleteMany({ where: { productId: id } });
        if (cropIds.length) {
          await tx.productCrop.createMany({
            data: cropIds.map((cropId: number) => ({ cropId, productId: id })),
          });
        }
      }

      if (diseaseIds !== undefined) {
        await tx.productDisease.deleteMany({ where: { productId: id } });
        if (diseaseIds.length) {
          await tx.productDisease.createMany({
            data: diseaseIds.map((diseaseId: number) => ({
              diseaseId,
              productId: id,
            })),
          });
        }
      }

      if (tags !== undefined) {
        await tx.productTag.deleteMany({ where: { productId: id } });
        if (tags.length) {
          await tx.productTag.createMany({
            data: tags.map((tagName: string) => ({ tagName, productId: id })),
          });
        }
      }

      if (galleryImages !== undefined) {
        await tx.productGallery.deleteMany({ where: { productId: id } });
        if (galleryImages.length) {
          await tx.productGallery.createMany({
            data: galleryImages.map((imageId: number, i: number) => ({
              imageId,
              sortOrder: i,
              productId: id,
            })),
          });
        }
      }

      if (howToUse !== undefined) {
        await tx.productHowToUse.deleteMany({ where: { productId: id } });
        if (howToUse.length) {
          await tx.productHowToUse.createMany({
            data: howToUse.map(
              (h: { heading: string; description?: string }, i: number) => ({
                heading: h.heading,
                description: h.description,
                sortOrder: i,
                productId: id,
              }),
            ),
          });
        }
      }

      if (translations !== undefined) {
        await tx.productTranslation.deleteMany({ where: { productId: id } });
        if (translations.length) {
          await tx.productTranslation.createMany({
            data: translations.map((t) => ({
              language: t.language,
              name: t.name,
              description: t.description,
              productId: id,
            })),
          });
        }
      }

      if (shipping !== undefined) {
        await tx.productShipping.deleteMany({ where: { productId: id } });
        await tx.productShipping.create({
          data: {
            shippingType: shipping.shippingType,
            shippingCost: shipping.shippingCost ?? 0,
            freeAbove: shipping.freeAbove,
            isCOD: shipping.isCOD ?? true,
            estimatedDays: shipping.estimatedDays,
            productId: id,
          },
        });
      }

      if (variants !== undefined) {
        const existingVariants = await tx.productVariant.findMany({
          where: { productId: id },
          include: {
            variantValues: {
              select: { attributeValueId: true },
            },
          },
        });

        const existingBySku = new Map(
          existingVariants.map((variant) => [variant.sku, variant]),
        );
        const existingByCombo = new Map(
          existingVariants.map((variant) => [
            getVariantComboKey(
              variant.variantValues.map((value) => value.attributeValueId),
            ),
            variant,
          ]),
        );

        for (const v of variants) {
          const comboKey = shouldUseVariantAttributes
            ? getVariantComboKey(v.attributeValueIds)
            : "";
          console.log(comboKey, "??????????????????????????/");
          const matchedVariant =
            existingBySku.get(v.sku) ??
            (comboKey ? existingByCombo.get(comboKey) : undefined);

          if (matchedVariant) {
            await tx.productVariant.update({
              where: { id: matchedVariant.id },
              data: {
                sku: v.sku,
                status: v.status ?? "ACTIVE",
                odooVariantId: resolveVariantOdooIdFromPayload(v),
              },
            });

            await tx.productVariantValue.deleteMany({
              where: { variantId: matchedVariant.id },
            });

            if (shouldUseVariantAttributes && v.attributeValueIds?.length) {
              await tx.productVariantValue.createMany({
                data: v.attributeValueIds.map((attributeValueId: number) => ({
                  variantId: matchedVariant.id,
                  attributeValueId,
                })),
              });
            }

            if (v.locationPrices !== undefined) {
              if (v.locationPrices.length) {
                for (const lp of v.locationPrices as Array<{
                  stateId: number;
                  odooStateId?: number;
                  farmerPrice?: number;
                  sellerPrice?: number;
                  discount?: number;
                  stock?: number;
                  isAvailable?: boolean;
                  status?: any;
                  quantityPerBox?: number;
                }>) {
                  await tx.productVariantLocationPrice.upsert({
                    where: {
                      variantId_stateId: {
                        variantId: matchedVariant.id,
                        stateId: lp.stateId,
                      },
                    },
                    update: {
                      farmerPrice: lp.farmerPrice,
                      sellerPrice: lp.sellerPrice,
                      discount: lp.discount ?? 0,
                      stock: lp.stock ?? 0,
                      isAvailable: lp.isAvailable ?? true,
                      status: lp.status ?? "ACTIVE",
                      quantityPerBox: lp.quantityPerBox ?? null,
                    },
                    create: {
                      variantId: matchedVariant.id,
                      stateId: lp.stateId,
                      farmerPrice: lp.farmerPrice,
                      sellerPrice: lp.sellerPrice,
                      discount: lp.discount ?? 0,
                      stock: lp.stock ?? 0,
                      isAvailable: lp.isAvailable ?? true,
                      status: lp.status ?? "ACTIVE",
                      quantityPerBox: lp.quantityPerBox ?? null,
                    },
                  });
                  await setVariantLocationOdooStateIdCompat(
                    tx,
                    matchedVariant.id,
                    lp.stateId,
                    lp.odooStateId,
                    hasOdooStateColumn,
                  );
                }
              }
            }

            existingBySku.set(v.sku, { ...matchedVariant, sku: v.sku });
            if (comboKey) {
              existingByCombo.set(comboKey, matchedVariant);
            }
            continue;
          }

          const createdVariant = await tx.productVariant.create({
            data: {
              sku: v.sku,
              status: v.status ?? "ACTIVE",
              odooVariantId: resolveVariantOdooIdFromPayload(v),
              productId: id,
              variantValues:
                shouldUseVariantAttributes && v.attributeValueIds?.length
                  ? {
                      create: v.attributeValueIds.map(
                        (attributeValueId: number) => ({ attributeValueId }),
                      ),
                    }
                  : undefined,
            },
          });

          if (v.locationPrices?.length) {
            await tx.productVariantLocationPrice.createMany({
              data: v.locationPrices.map(
                (lp: {
                  stateId: number;
                  odooStateId?: number;
                  farmerPrice?: number;
                  sellerPrice?: number;
                  discount?: number;
                  stock?: number;
                  isAvailable?: boolean;
                  status?: any;
                  quantityPerBox?: number;
                }) => ({
                  variantId: createdVariant.id,
                  stateId: lp.stateId,
                  farmerPrice: lp.farmerPrice,
                  sellerPrice: lp.sellerPrice,
                  discount: lp.discount ?? 0,
                  stock: lp.stock ?? 0,
                  isAvailable: lp.isAvailable ?? true,
                  status: lp.status ?? "ACTIVE",
                  quantityPerBox: lp.quantityPerBox ?? null,
                }),
              ),
            });
            for (const lp of v.locationPrices) {
              await setVariantLocationOdooStateIdCompat(
                tx,
                createdVariant.id,
                lp.stateId,
                lp.odooStateId,
                hasOdooStateColumn,
              );
            }
          }
        }
      }

      if (reviews !== undefined) {
        await tx.productReview.deleteMany({ where: { productId: id } });
        if (reviews.length) {
          await createProductReviewsCompat(
            tx,
            id,
            reviews,
            hasExtendedReviewColumns,
          );
        }
      }

      const fullProduct = await findProductWithAdminIncludesCompat(
        tx,
        id,
        hasExtendedReviewColumns,
      );

      const persistedVariants =
        variants !== undefined
          ? await tx.productVariant.findMany({
              where: { productId: id },
              select: { id: true, sku: true },
            })
          : [];

      return {
        productId: id,
        fullProduct,
        mappingPayload: buildOdooVariantMappingsPayload(
          variants,
          resolvedProductOdooId,
          persistedVariants,
        ),
      };
    });

    let responseMessage = "Product updated successfully";

    if (transactionResult.mappingPayload.mappings.length) {
      const mappingSyncResult = await syncProductVariantMappingsToOdoo(
        transactionResult.mappingPayload,
      );
      if (!mappingSyncResult.success) {
        responseMessage = `Product updated successfully but Odoo mapping failed: ${mappingSyncResult.message}`;
      }
    } else if (!transactionResult.mappingPayload.mappings.length) {
      responseMessage =
        "Product updated successfully but Odoo mapping skipped: missing odooProductId in payload/product";
    }
    const minimumBulkSellingCountMap =
      await getProductMinimumBulkSellingCountCompat(
        prisma,
        [transactionResult.productId],
        hasMinimumBulkSellingCountColumn,
      );

    return {
      status: true,
      statusCode: 200,
      data: {
        ...transactionResult.fullProduct,
        minimumBulkSellingCount:
          minimumBulkSellingCountMap.get(transactionResult.productId) ?? 1,
      },
      msg: responseMessage,
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      data: null,
      msg: error?.message || "Product update failed",
    };
  }
};

export const getAll = async (query: {
  page?: number | string;
  limit?: number | string;
  search?: string;
  categoryId?: number | string | number[];
  subCategoryId?: number | string;
  brandId?: number | string;
  cropId?: number | string;
  status?: string;
  stateId?: number | string;
  state?: string;
  priceSort?: "asc" | "desc";
}) => {
  const page = Number(query.page) || 1;
  const limit = Number(query.limit) || 10;
  const skip = (page - 1) * limit;
  const where: Prisma.ProductWhereInput = {};

  const rawStatus = query.status != null ? String(query.status).trim() : "";
  const statusLower = rawStatus.toLowerCase();
  if (rawStatus !== "" && statusLower !== "all") {
    where.status = rawStatus as ProductStatus;
  } else if (limit > 10 && statusLower !== "all") {
    /** Large admin lists (e.g. limit=500): only ACTIVE unless `status` or `status=all` is used. */
    where.status = "ACTIVE";
  }

  console.log(where, ">>>>>>>>>>>>>>>>>>>>>>>...........................");

  if (
    query.categoryId !== undefined &&
    query.categoryId !== "" &&
    query.categoryId !== null
  ) {
    if (Array.isArray(query.categoryId)) {
      if (query.categoryId.length > 0)
        where.categoryId = { in: query.categoryId.map(Number) };
    } else if (
      typeof query.categoryId === "string" &&
      query.categoryId.trim() !== ""
    ) {
      if (query.categoryId.includes(",")) {
        where.categoryId = { in: query.categoryId.split(",").map(Number) };
      } else {
        where.categoryId = Number(query.categoryId);
      }
    } else if (typeof query.categoryId === "number") {
      where.categoryId = query.categoryId;
    }
  }

  if (
    query.subCategoryId !== undefined &&
    query.subCategoryId !== "" &&
    Number(query.subCategoryId)
  )
    where.subCategoryId = Number(query.subCategoryId);
  if (
    query.brandId !== undefined &&
    query.brandId !== "" &&
    Number(query.brandId)
  )
    where.brandId = Number(query.brandId);
  if (query.cropId !== undefined && query.cropId !== "" && Number(query.cropId))
    where.crops = { some: { cropId: Number(query.cropId) } };

  const hasLocationFilter =
    (query.stateId !== undefined &&
      query.stateId !== "" &&
      Number(query.stateId)) ||
    (!!query.state && query.state.trim() !== "");

  if (hasLocationFilter) {
    where.variants = {
      some: {
        locationPrices: {
          some: {
            ...(query.stateId !== undefined &&
              query.stateId !== "" &&
              Number(query.stateId) && {
                stateId: Number(query.stateId),
              }),
            ...(query.state &&
              query.state.trim() !== "" && {
                state: { name: { contains: query.state, mode: "insensitive" } },
              }),
          },
        },
      },
    };
  }

  const adminSearchRaw = normalizeProductListSearch(query.search);

  if (adminSearchRaw !== "") {
    where.OR = [
      ...productNameOrTagWhereClauses(adminSearchRaw),
      { sku: { contains: adminSearchRaw, mode: "insensitive" } },
      { hsnCode: { contains: adminSearchRaw, mode: "insensitive" } },
      { category: { name: { contains: adminSearchRaw, mode: "insensitive" } } },
      {
        subCategory: { name: { contains: adminSearchRaw, mode: "insensitive" } },
      },
      { brand: { name: { contains: adminSearchRaw, mode: "insensitive" } } },
      {
        crops: {
          some: {
            crop: { name: { contains: adminSearchRaw, mode: "insensitive" } },
          },
        },
      },
      ...(Object.values(Season).includes(
        adminSearchRaw.toUpperCase() as Season,
      )
        ? [
            {
              crops: {
                some: {
                  crop: {
                    seasons: {
                      some: {
                        season: adminSearchRaw.toUpperCase() as Season,
                      },
                    },
                  },
                },
              },
            },
          ]
        : []),
      {
        variants: {
          some: {
            variantValues: {
              some: {
                attributeValue: {
                  attribute: {
                    name: { contains: adminSearchRaw, mode: "insensitive" },
                  },
                },
              },
            },
          },
        },
      },
      {
        variants: {
          some: {
            variantValues: {
              some: {
                attributeValue: {
                  name: { contains: adminSearchRaw, mode: "insensitive" },
                },
              },
            },
          },
        },
      },
    ];
  }

  let orderBy: any = { createdAt: "desc" };
  if (query.priceSort) orderBy = { odooPrice: query.priceSort };

  const locationPricesWhere:
    | Prisma.ProductVariantLocationPriceWhereInput
    | undefined = hasLocationFilter
    ? {
        ...(query.stateId !== undefined && { stateId: Number(query.stateId) }),
        ...(query.state && {
          state: { name: { contains: query.state, mode: "insensitive" } },
        }),
      }
    : undefined;

  const hasExtendedReviewColumns = await hasExtendedProductReviewColumns();
  const hasMinimumBulkSellingCountColumn =
    await hasProductMinimumBulkSellingCountColumn();

  const productListInclude = {
    ...productListBaseInclude,
    ...(hasExtendedReviewColumns ? { reviews: true as const } : {}),
    variants: {
      include: {
        variantValues: {
          include: { attributeValue: { include: { attribute: true } } },
        },
        locationPrices: {
          where: locationPricesWhere,
          include: { state: true },
        },
        // ✅ Add inventory tracking
        inventory: {
          select: {
            action: true,
            quantity: true,
            businessLocationId: true,
          },
        },
      },
    },
  };

  const [rawData, total] = await Promise.all([
    prisma.product.findMany({
      where,
      skip,
      take: limit,
      orderBy,
      select: {
        ...productScalarSelect,
        ...productListInclude,
      },
    }) as Promise<any[]>,
    prisma.product.count({ where }),
  ]);

  let productsWithReviews = rawData;
  if (!hasExtendedReviewColumns) {
    const reviews = await findManyProductReviewsCompat(
      prisma,
      rawData.map((product) => product.id),
      hasExtendedReviewColumns,
    );
    const reviewsByProductId = new Map<number, any[]>();
    for (const review of reviews) {
      const existing = reviewsByProductId.get(review.productId) ?? [];
      existing.push(review);
      reviewsByProductId.set(review.productId, existing);
    }
    productsWithReviews = rawData.map((product) => ({
      ...product,
      reviews: reviewsByProductId.get(product.id) ?? [],
    }));
  }

  const minimumBulkSellingCountMap =
    await getProductMinimumBulkSellingCountCompat(
      prisma,
      productsWithReviews.map((product) => product.id),
      hasMinimumBulkSellingCountColumn,
    );

  const data = productsWithReviews.map((product) => {
    const attributeMap = new Map<number, AttributeOption>();

    for (const variant of product.variants) {
      for (const vv of variant.variantValues) {
        const attr = vv.attributeValue.attribute;
        const val = vv.attributeValue;
        if (!attributeMap.has(attr.id)) {
          attributeMap.set(attr.id, {
            id: attr.id,
            name: attr.name,
            values: [],
          });
        }
        const attrEntry = attributeMap.get(attr.id)!;
        if (!attrEntry.values.some((v: { id: number }) => v.id === val.id)) {
          attrEntry.values.push({ id: val.id, name: val.name });
        }
      }
    }

    // ✅ Calculate totalStock from VariantInventory instead of locationPrices
    const variantsWithStock = product.variants.map((variant: any) => {
      // Calculate stock from inventory transactions
      const totalStock = variant.inventory.reduce((sum: number, inv: any) => {
        switch (inv.action) {
          case "STOCK_IN":
          case "RELEASED":
          case "RETURNED":
            return sum + inv.quantity;
          case "STOCK_OUT":
            return sum - inv.quantity;
          case "RESERVED":
            return sum; // Reserved doesn't affect available stock
          case "ADJUSTED":
            return sum + inv.quantity; // Adjustments can be positive or negative
          default:
            return sum;
        }
      }, 0);

      // Optional: Also get stock by business location
      const stockByLocation = variant.inventory.reduce((acc: any, inv: any) => {
        const locationId = inv.businessLocationId || "unassigned";
        if (!acc[locationId]) {
          acc[locationId] = 0;
        }

        switch (inv.action) {
          case "STOCK_IN":
          case "RELEASED":
          case "RETURNED":
            acc[locationId] += inv.quantity;
            break;
          case "STOCK_OUT":
            acc[locationId] -= inv.quantity;
            break;
        }
        return acc;
      }, {});

      return {
        ...variant,
        totalStock, // ✅ From VariantInventory
        stockByLocation, // ✅ Optional: breakdown by business location
        // Keep locationPrices stock for reference (state-specific stock if needed)
        locationStock: variant.locationPrices.reduce(
          (sum: number, lp: any) => sum + (lp.stock ?? 0),
          0,
        ),
      };
    });

    return {
      ...product,
      thumbnail: getImageUrl(product.thumbnail?.file),
      minimumBulkSellingCount: minimumBulkSellingCountMap.get(product.id) ?? 1,
      attributes: Array.from(attributeMap.values()),
      variants: variantsWithStock,
    };
  });

  // Debug log to verify stock calculation
  if (data[0]?.variants) {
    console.log(
      "Variant Stock Details:",
      data[0].variants.map((v: any) => ({
        sku: v,
      })),
    );
  }

  return {
    status: true,
    statusCode: 200,
    data: {
      data,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    },
    msg: "Products fetched successfully",
  };
};

/** Fuzzy-match saved location.state to a State row (same idea as app product listing). */
export function matchStateIdFromLocationString(
  stateFromLocationRaw: string,
  states: { id: number; name: string }[],
): number | null {
  const trimmed = (stateFromLocationRaw ?? "").trim();
  if (!trimmed) return null;
  const candidateStates = [trimmed, trimmed.split(",")[0]?.trim()].filter(
    (v): v is string => !!v,
  );
  const normalize = (v: string) => v.toLowerCase().replace(/\s+/g, " ").trim();
  const matchedState = states.find((s) => {
    const db = normalize(s.name);
    return candidateStates.some((c) => {
      const q = normalize(c);
      return db === q || db.includes(q) || q.includes(db);
    });
  });
  return matchedState?.id ?? null;
}

/** Cart-aligned: active location price row for state and available to sell. */
export const listingLocationPriceWhere = (
  stateId: number,
): Prisma.ProductVariantLocationPriceWhereInput => ({
  stateId,
  status: "ACTIVE",
  isAvailable: true,
});

export const productWhereHasVariantInState = (
  stateId: number,
): Prisma.ProductWhereInput => ({
  variants: {
    some: {
      status: "ACTIVE",
      locationPrices: {
        some: listingLocationPriceWhere(stateId),
      },
    },
  },
});

export async function resolveAppUserStateId(
  userId: number,
): Promise<number | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { location: { select: { state: true } } },
  });
  const raw = user?.location?.state?.trim?.() ?? "";
  if (!raw) return null;
  const states = await prisma.state.findMany({
    select: { id: true, name: true },
  });
  return matchStateIdFromLocationString(raw, states);
}

/** Same rules as user product-list: gallery/thumbnail URLs only, no video files. */
const isVideoMediaUrlForAppProductCard = (file: string): boolean =>
  /\.(mp4|webm|mov|m4v|avi|mkv)(?:$|[?#&/])/i.test(String(file).trim());

function productListImagesAppProductCard(p: {
  gallery?: { sortOrder?: number; image?: { file: string | null } | null }[];
  thumbnail?: { file: string | null } | null;
}): string[] {
  const fromGallery = (p.gallery ?? [])
    .map((g) => g.image?.file)
    .filter((f): f is string => typeof f === "string" && f.trim() !== "")
    .filter((f) => !isVideoMediaUrlForAppProductCard(f));
  if (fromGallery.length > 0) return fromGallery;
  const ts = p.thumbnail?.file != null ? String(p.thumbnail.file).trim() : "";
  if (ts !== "" && !isVideoMediaUrlForAppProductCard(ts)) return [ts];
  return [];
}

export type AppProductListCardMapperOptions = {
  isUserFarmer: boolean;
  wishlistHas: (productId: number) => boolean;
  cartItemByProductId: Map<number, any>;
  userId: number;
  userName?: string | null;
};

/** Same product card shape as `GET /user/product-list` / `GET /product` list rows. */
export function mapProductRowToAppProductListCard(
  product: any,
  opts: AppProductListCardMapperOptions,
): Record<string, unknown> {
  const images = productListImagesAppProductCard(product);
  const primaryImage = images[0] ?? null;

  const benefitsArr = String(product.benefits ?? "")
    .split(",")
    .map((s: string) => s.trim())
    .filter(Boolean);

  const subtitle =
    product.formulation?.toString?.().trim?.() ||
    product.shortDescription?.toString?.().trim?.() ||
    "";

  const badges = benefitsArr.length > 0 ? benefitsArr.slice(0, 2) : [];

  const stageName = product.cropStages?.[0]?.stageMaster?.stageName ?? null;
  const stageTag =
    stageName && !String(stageName).toLowerCase().includes("avastha")
      ? `${stageName} avastha`
      : (stageName ?? "Tillering avastha");

  const estimatedDays = product.shipping?.estimatedDays ?? null;
  const note =
    estimatedDays != null
      ? `Delivery in ${estimatedDays} days`
      : "Delivery in 24 hours";

  const variants = (product.variants ?? []).map((v: any) => {
    const loc = v?.locationPrices?.[0];
    const priceNumber = opts.isUserFarmer
      ? (loc?.farmerPrice ?? loc?.sellerPrice ?? null)
      : (loc?.sellerPrice ?? loc?.farmerPrice ?? null);
    const unitLabel =
      v?.variantValues
        ?.map((vv: any) => vv?.attributeValue?.name)
        .filter(Boolean)
        .join(" ") ||
      v?.sku ||
      "1 unit";
    return {
      variantId: v?.id ?? null,
      variantName: unitLabel,
      price: priceNumber != null ? Number(priceNumber) : null,
    };
  });

  const firstVariant: any = variants?.[0];
  const unitLabel = firstVariant?.variantName ?? "1 unit";
  const priceNumber = firstVariant?.price ?? null;

  const price =
    priceNumber != null ? `₹ ${priceNumber.toString()} / ${unitLabel}` : null;

  const cartItem = opts.cartItemByProductId.get(Number(product.id)) ?? null;
  const cartPackSize =
    cartItem?.variant?.variantValues
      ?.map((vv: any) => vv?.attributeValue?.name)
      .filter(Boolean)
      .join(" ") ||
    cartItem?.variant?.sku ||
    null;
  const cartUnitPrice = Number(
    cartItem?.sellerPrice ?? cartItem?.farmerPrice ?? 0,
  );
  const cartProduct = cartItem?.product;
  const cartImages = cartProduct
    ? productListImagesAppProductCard(cartProduct)
    : images;
  const cartPrimaryImage = cartImages[0] ?? primaryImage;

  const wishHit = opts.wishlistHas(Number(product.id));

  const inCart = cartItem
    ? {
        id: cartItem.id,
        productId: cartItem.productId,
        variantId: cartItem.variantId,
        productName: cartItem.product?.name ?? product.name,
        image: cartPrimaryImage,
        images: cartImages,
        variant_name: cartPackSize,
        quantity: Number(cartItem.quantity ?? 0),
        price: cartUnitPrice,
        total: cartUnitPrice * Number(cartItem.quantity ?? 0),
        farmerId: Number(opts.userId ?? 0),
        farmerName: opts.userName ?? null,
        isWishlist: wishHit,
      }
    : null;

  return {
    id: product.id,
    name: product.name,
    image: primaryImage,
    images,
    subtitle,
    badges,
    stageTag,
    price,
    note,
    variant_id: firstVariant?.variantId ?? null,
    variant_name: firstVariant?.variantName ?? null,
    variants,
    isWishlist: wishHit,
    isCartAdded: !!cartItem,
    inCart,
    category: product.category
      ? {
          id: product.category.id,
          name: product.category.name,
          image: product.category.bannerImage?.file ?? null,
        }
      : null,
  };
}

export async function getCartItemByProductId(
  userId?: number,
): Promise<{ map: Map<number, any>; totalLineCount: number }> {
  const map = new Map<number, any>();
  if (!userId) return { map, totalLineCount: 0 };
  const carts = await prisma.cart.findMany({
    where: {
      OR: [{ userId }, { createdBy: userId } as any],
    },
    include: {
      items: {
        include: {
          product: {
            include: {
              thumbnail: { select: { file: true } },
              gallery: {
                orderBy: { sortOrder: "asc" },
                select: {
                  sortOrder: true,
                  image: { select: { file: true } },
                },
              },
            },
          },
          variant: {
            include: {
              variantValues: { include: { attributeValue: true } },
            },
          },
        },
      },
    },
  });
  let totalLineCount = 0;
  for (const cart of carts) {
    for (const item of cart.items ?? []) {
      totalLineCount++;
      const pid = Number(item.productId);
      if (!map.has(pid)) map.set(pid, item);
    }
  }
  return { map, totalLineCount };
}

export const getAllforApp = async (
  query: {
    page?: number | string;
    limit?: number | string;
    search?: string;
    categoryId?: number | string | number[];
    subCategoryId?: number | string;
    brandId?: number | string;
    cropId?: number | string;
    status?: string;
    stateId?: number | string;
    state?: string;
    priceSort?: "asc" | "desc";
  },
  userId?: number,
) => {
  const queryData = { ...query };
  const page = Number(queryData.page) || 1;
  const limit = Number(queryData.limit) || 20;

  if (!userId) {
    return {
      status: true,
      statusCode: 200,
      data: { data: [], meta: { total: 0, page, limit, totalPages: 0 } },
      msg: "Products fetched successfully",
    };
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      isUserFormer: true,
      location: true,
      name: true,
    },
  });
  const isUserFarmer = user?.isUserFormer === true;
  const stateFromLocationRaw = user?.location?.state?.trim?.() ?? "";

  if (!stateFromLocationRaw) {
    return {
      status: true,
      statusCode: 200,
      data: { data: [], meta: { total: 0, page, limit, totalPages: 0 } },
      msg: "Products fetched successfully",
    };
  }

  const states = await prisma.state.findMany({
    select: { id: true, name: true },
  });

  const matchedStateId = matchStateIdFromLocationString(
    stateFromLocationRaw,
    states,
  );

  if (matchedStateId == null) {
    return {
      status: true,
      statusCode: 200,
      data: { data: [], meta: { total: 0, page, limit, totalPages: 0 } },
      msg: "Products fetched successfully",
    };
  }

  queryData.stateId = matchedStateId;
  queryData.state = undefined;

  const skip = (page - 1) * limit;
  const where: Prisma.ProductWhereInput = {};

  // App product listing must only show active products.
  where.status = "ACTIVE";

  if (
    queryData.categoryId !== undefined &&
    queryData.categoryId !== "" &&
    queryData.categoryId !== null &&
    String(queryData.categoryId).trim().toLowerCase() !== "all"
  ) {
    if (Array.isArray(queryData.categoryId)) {
      const validIds = queryData.categoryId
        .map(Number)
        .filter((n) => !isNaN(n) && n > 0);
      if (validIds.length > 0) where.categoryId = { in: validIds };
    } else if (
      typeof queryData.categoryId === "string" &&
      queryData.categoryId.trim() !== ""
    ) {
      if (queryData.categoryId.includes(",")) {
        const validIds = queryData.categoryId
          .split(",")
          .map(Number)
          .filter((n) => !isNaN(n) && n > 0);
        if (validIds.length > 0) where.categoryId = { in: validIds };
      } else {
        where.categoryId = Number(queryData.categoryId);
      }
    } else if (typeof queryData.categoryId === "number") {
      where.categoryId = queryData.categoryId;
    }
  }

  if (
    queryData.subCategoryId !== undefined &&
    queryData.subCategoryId !== "" &&
    Number(queryData.subCategoryId)
  )
    where.subCategoryId = Number(queryData.subCategoryId);
  if (
    queryData.brandId !== undefined &&
    queryData.brandId !== "" &&
    Number(queryData.brandId)
  )
    where.brandId = Number(queryData.brandId);
  if (
    queryData.cropId !== undefined &&
    queryData.cropId !== "" &&
    Number(queryData.cropId)
  )
    where.crops = { some: { cropId: Number(queryData.cropId) } };

  const resolvedStateId = Number(queryData.stateId);
  const hasLocationFilter =
    Number.isFinite(resolvedStateId) && resolvedStateId > 0;

  if (hasLocationFilter) {
    Object.assign(where, productWhereHasVariantInState(resolvedStateId));
  }

  const searchRaw = normalizeProductListSearch(queryData.search);

  if (searchRaw !== "") {
    where.OR = [
      ...productNameOrTagWhereClauses(searchRaw),
      { sku: { contains: searchRaw, mode: "insensitive" } },
      { hsnCode: { contains: searchRaw, mode: "insensitive" } },
      {
        category: { name: { contains: searchRaw, mode: "insensitive" } },
      },
      {
        subCategory: {
          name: { contains: searchRaw, mode: "insensitive" },
        },
      },
      { brand: { name: { contains: searchRaw, mode: "insensitive" } } },
      {
        crops: {
          some: {
            crop: { name: { contains: searchRaw, mode: "insensitive" } },
          },
        },
      },
      ...(Object.values(Season).includes(searchRaw.toUpperCase() as Season)
        ? [
            {
              crops: {
                some: {
                  crop: {
                    seasons: {
                      some: {
                        season: searchRaw.toUpperCase() as Season,
                      },
                    },
                  },
                },
              },
            },
          ]
        : []),
      {
        variants: {
          some: {
            variantValues: {
              some: {
                attributeValue: {
                  attribute: {
                    name: { contains: searchRaw, mode: "insensitive" },
                  },
                },
              },
            },
          },
        },
      },
      {
        variants: {
          some: {
            variantValues: {
              some: {
                attributeValue: {
                  name: { contains: searchRaw, mode: "insensitive" },
                },
              },
            },
          },
        },
      },
    ];
  }

  let orderBy: any = { createdAt: "desc" };
  if (queryData.priceSort) orderBy = { odooPrice: queryData.priceSort };

  const locationPricesWhere:
    | Prisma.ProductVariantLocationPriceWhereInput
    | undefined = hasLocationFilter
    ? listingLocationPriceWhere(resolvedStateId)
    : undefined;

  const productSelect = {
    id: true,
    name: true,
    minimumBulkSellingCount: true,
    categoryId: true,
    formulation: true,
    shortDescription: true,
    benefits: true,
    thumbnail: { select: { file: true } },
    gallery: {
      orderBy: { sortOrder: "asc" },
      select: {
        sortOrder: true,
        image: { select: { file: true } },
      },
    },
    category: {
      select: {
        id: true,
        name: true,
        bannerImage: { select: { file: true } },
      },
    },
    shipping: {
      select: { estimatedDays: true },
    },
    cropStages: {
      take: 1,
      include: {
        stageMaster: {
          select: { stageName: true },
        },
      },
    },
    variants: {
      where: { status: "ACTIVE" },
      select: {
        id: true,
        sku: true,
        variantValues: {
          select: { attributeValue: { select: { name: true } } },
        },
        locationPrices: {
          where: locationPricesWhere,
          select: { sellerPrice: true, farmerPrice: true, discount: true },
          take: 1,
          orderBy: { id: "asc" },
        },
      },
    },
  } as any;

  const gramikBrandWhere: Prisma.ProductWhereInput = {
    brand: { name: { equals: "Gramik", mode: "insensitive" } },
  };
  const gramikFirstWhere: Prisma.ProductWhereInput = {
    AND: [where, gramikBrandWhere],
  };
  const nonGramikWhere: Prisma.ProductWhereInput = {
    AND: [where, { NOT: gramikBrandWhere }],
  };

  const [total, gramikCount, allCategoriesRaw] = await Promise.all([
    prisma.product.count({ where }),
    prisma.product.count({ where: gramikFirstWhere }),
    prisma.category.findMany({
      where: { status: "ACTIVE" },
      select: { id: true, name: true, bannerImage: { select: { file: true } } },
      orderBy: { id: "asc" },
    }),
  ]);

  const takeFromGramik = Math.max(0, Math.min(limit, gramikCount - skip));
  const skipFromNonGramik = Math.max(0, skip - gramikCount);
  const takeFromNonGramik = Math.max(0, limit - takeFromGramik);

  const [gramikRows, nonGramikRows] = await Promise.all([
    takeFromGramik > 0
      ? (prisma.product.findMany({
          where: gramikFirstWhere,
          skip,
          take: takeFromGramik,
          orderBy,
          select: productSelect,
        }) as Promise<any[]>)
      : Promise.resolve([] as any[]),
    takeFromNonGramik > 0
      ? (prisma.product.findMany({
          where: nonGramikWhere,
          skip: skipFromNonGramik,
          take: takeFromNonGramik,
          orderBy,
          select: productSelect,
        }) as Promise<any[]>)
      : Promise.resolve([] as any[]),
  ]);

  const rawData = [...gramikRows, ...nonGramikRows];

  const wishlistSet = await getWishlistedProductIdSet(userId);
  const { map: cartItemByProductId } = await getCartItemByProductId(userId);

  const data = rawData.map((product: any) => {
    const benefitsArr = String(product.benefits ?? "")
      .split(",")
      .map((s: string) => s.trim())
      .filter(Boolean);

    const variants = (product.variants ?? []).map((v: any) => {
      const loc = v?.locationPrices?.[0];
      const sellerPrice = isUserFarmer
        ? Number(loc?.farmerPrice ?? loc?.sellerPrice ?? 0)
        : Number(loc?.sellerPrice ?? loc?.farmerPrice ?? 0);
      const originalPrice = Number(loc?.sellerPrice ?? 0);
      const packSize =
        v?.variantValues
          ?.map((vv: any) => vv?.attributeValue?.name)
          .filter(Boolean)
          .join(" ") ||
        v?.sku ||
        "";
      return {
        variantId: v?.id ?? null,
        packSize,
        sellerPrice,
        originalPrice,
      };
    });

    const cartItem = cartItemByProductId.get(Number(product.id)) ?? null;

    return {
      id: product.id,
      name: product.name,
      minimumBulkSellingCount: product.minimumBulkSellingCount ?? 1,
      benefits: benefitsArr,
      price: variants[0]?.sellerPrice ?? 0,
      image: getImageUrl(product.thumbnail?.file),
      variants,
      isCartAdded: !!cartItem,
      cartAddedQty: Number(cartItem?.quantity ?? 0),
      isWishlist: wishlistSet.has(Number(product.id)),
    };
  });

  const allCategory = allCategoriesRaw.map((c: any) => ({
    id: c.id,
    name: c.name,
    image: getImageUrl(c.bannerImage?.file),
  }));

  return {
    status: true,
    statusCode: 200,
    data: {
      data,
      allCategory,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    },
    msg: "Products fetched successfully",
  };
};

export const getProductSuggestions = async (
  query: {
    q?: string;
    search?: string;
    limit?: number | string;
  },
  userId?: number,
) => {
  const qRaw = (query.q ?? query.search ?? "").toString().trim();
  if (!qRaw) return [];

  let isUserFarmer = false;
  let appStateId: number | null = null;
  if (userId) {
    const u = await prisma.user.findUnique({
      where: { id: userId },
      select: { isUserFormer: true },
    });
    isUserFarmer = u?.isUserFormer === true;
    appStateId = await resolveAppUserStateId(userId);
    if (appStateId == null) {
      return [];
    }
  }

  const limitNum = Math.min(20, Math.max(1, Number(query.limit) || 10));
  const nameOrTagConditions = productNameOrTagWhereClauses(qRaw);

  const stateAvailabilityWhere =
    appStateId != null ? productWhereHasVariantInState(appStateId) : {};

  const suggestions = await prisma.product.findMany({
    where: {
      status: "ACTIVE",
      OR: nameOrTagConditions,
      ...stateAvailabilityWhere,
    },
    orderBy: { name: "asc" },
    take: limitNum,
    select: {
      id: true,
      name: true,
      thumbnail: { select: { file: true } },
      variants: {
        where: { status: "ACTIVE" },
        take: 1,
        orderBy: { id: "asc" },
        select: {
          id: true,
          sku: true,
          variantValues: {
            select: { attributeValue: { select: { name: true } } },
          },
          locationPrices: {
            where:
              appStateId != null
                ? listingLocationPriceWhere(appStateId)
                : undefined,
            take: 1,
            select: {
              sellerPrice: true,
              farmerPrice: true,
              discount: true,
            },
          },
        },
      },
    },
  });

  return suggestions.map((p) => {
    const first = p.variants?.[0];
    const variantName =
      first?.variantValues
        ?.map((vv) => vv.attributeValue?.name)
        .filter(Boolean)
        .join(" x ") ||
      first?.sku ||
      null;
    const loc = first?.locationPrices?.[0];
    const { sellerPrice: displayPrice } = resolveAppVariantDisplayPrices(
      loc,
      isUserFarmer,
    );
    const price = displayPrice;
    return {
      id: p.id,
      name: p.name,
      image: p.thumbnail?.file ? getImageUrl(p.thumbnail.file) : null,
      variant_id: first?.id ?? null,
      variant_name: variantName,
      price: price != null ? Number(price) : null,
      description: "Jad majboot kre. peela pan khatam kare",
    };
  });
};

const reviewEngagementExtras = (
  review: any,
  uid?: number,
  opts?: {
    includeCommentProfiles?: boolean;
    commentProfileMap?: Map<number, CommentUserProfile>;
  },
) => {
  const userKey = uid != null ? String(uid) : "";
  const ue = parseUserEngagement(review.userEngagement);
  const mine = userKey ? ue[userKey] : undefined;
  const comments = parseEngagementComments(review.engagementComments);
  const includeProfiles = opts?.includeCommentProfiles === true;
  const commentProfileMap = opts?.commentProfileMap;
  return {
    dislikes: Number(review.dislikes ?? 0),
    is_like: mine?.vote === "like",
    is_dislike: mine?.vote === "dislike",
    my_reaction:
      mine?.reaction && String(mine.reaction).length > 0 ? mine.reaction : null,
    comments: comments.map((c) => ({
      id: c.id,
      user_id: c.user_id,
      user_name:
        c.user_name ??
        (includeProfiles
          ? (commentProfileMap?.get(c.user_id)?.user_name ?? null)
          : null),
      ...(includeProfiles
        ? {
            profile_photo:
              commentProfileMap?.get(c.user_id)?.profile_photo ??
              c.user_photo ??
              null,
          }
        : {}),
      text: c.text,
      created_at: c.created_at,
    })),
    comment_count: comments.length,
  };
};

export const getOneApp = async (
  id: number,
  userId?: number,
  opts?: { forApp?: boolean },
) => {
  const forApp = opts?.forApp !== false;

  const variantInclude = {
    include: {
      variantValues: {
        include: { attributeValue: { include: { attribute: true } } },
      },
      locationPrices: { include: { state: true } },
      inventory: { orderBy: { createdAt: "desc" as const }, take: 5 },
    },
    ...(forApp ? { where: { status: "ACTIVE" } } : {}),
  };

  const includeBase: any = {
    brand: {
      select: { id: true, name: true, logoImage: { select: { file: true } } },
    },
    thumbnail: { select: { file: true } },
    crops: { include: { crop: { include: { seasons: true } } } },
    diseases: { include: { disease: true } },
    gallery: { include: { image: true }, orderBy: { sortOrder: "asc" } },
    howToUse: { orderBy: { sortOrder: "asc" } },
    variants: variantInclude,
  };

  let product: any = null;
  try {
    product = await prisma.product.findUnique({
      where: { id },
      select: {
        ...productScalarSelect,
        ...includeBase,
        reviews: { orderBy: { id: "desc" } },
      },
    });
  } catch (error: any) {
    const message = String(error?.message ?? "");
    const reviewsTableMissing =
      message.includes("product_reviews") || message.includes("ProductReview");
    if (!reviewsTableMissing) throw error;
    product = await prisma.product.findUnique({
      where: { id },
      select: {
        ...productScalarSelect,
        ...includeBase,
      },
    });
  }

  if (!product)
    return {
      status: false,
      statusCode: 404,
      data: null,
      msg: "Product not found",
    };

  if (forApp && product.status !== ProductStatus.ACTIVE) {
    return {
      status: false,
      statusCode: 404,
      data: null,
      msg: "Product not found",
    };
  }

  const attributeMap = new Map<number, AttributeOption>();
  for (const variant of product.variants) {
    for (const vv of variant.variantValues) {
      if (!vv.attributeValue || !vv.attributeValue.attribute) continue;
      const attr = vv.attributeValue.attribute;
      const val = vv.attributeValue;
      if (!attributeMap.has(attr.id)) {
        attributeMap.set(attr.id, { id: attr.id, name: attr.name, values: [] });
      }
      const attrEntry = attributeMap.get(attr.id)!;
      if (!attrEntry.values.some((v: { id: number }) => v.id === val.id)) {
        attrEntry.values.push({ id: val.id, name: val.name });
      }
    }
  }

  const usedIn =
    product.crops?.map((pc: any) => pc.crop?.name).filter((n: any) => !!n) ??
    [];
  const applicableDiseases =
    product.diseases
      ?.map((pd: any) => pd.disease?.diseaseName)
      .filter((n: any) => !!n) ?? [];

  const howToUse =
    product.howToUse?.map((h: any) => ({
      id: h.id,
      heading: h.heading,
      description: h.description,
      sortOrder: h.sortOrder,
    })) ?? [];

  const benefits = (product.benefits ?? "")
    .split(",")
    .map((item: string) => item.trim())
    .filter(Boolean);

  const reviewItems = Array.isArray(product.reviews) ? product.reviews : [];
  const commentProfileMap = forApp
    ? await buildCommentUserProfileMap(
        reviewItems.flatMap((review: any) =>
          parseEngagementComments(review.engagementComments),
        ),
      )
    : undefined;
  const ratingValues = reviewItems
    .map((r: any) => Number(r?.rating))
    .filter((val: number) => Number.isFinite(val) && val > 0);
  const rating = {
    value: ratingValues.length
      ? Number(
          (
            ratingValues.reduce(
              (sum: number, value: number) => sum + value,
              0,
            ) / ratingValues.length
          ).toFixed(1),
        )
      : 0,
    count: reviewItems.length,
  };

  const image = getImageUrl(product.thumbnail?.file);
  const gallery =
    product.gallery
      ?.map((item: any) => getImageUrl(item?.image?.file ?? null, true))
      .filter((url: string | null) => !!url) ?? [];

  const video = reviewItems
    .filter((review: any) => !!review?.postLink)
    .map((review: any) => ({
      id: review.id,
      name: review.name ?? "",
      location: review.division ?? "",
      image,
      description: review.reviewText ?? "",
      rating: review.rating ?? 0,
      video_count: null,
      like_count: String(review.likes ?? 0),
      reactions: parseReviewReactions(review.reactions),
      ...reviewEngagementExtras(review, userId, {
        includeCommentProfiles: forApp,
        commentProfileMap,
      }),
      url: review.postLink,
    }));

  const reviews = reviewItems.map((review: any) => ({
    id: review.id,
    name: review.name ?? null,
    rating: review.rating ?? null,
    division: review.division ?? null,
    postLink: review.postLink ?? null,
    reviewText: review.reviewText ?? null,
    likes: review.likes ?? 0,
    reactions: parseReviewReactions(review.reactions),
    ...reviewEngagementExtras(review, userId, {
      includeCommentProfiles: forApp,
      commentProfileMap,
    }),
  }));

  let isUserFarmer = false;
  if (userId) {
    const u = await prisma.user.findUnique({
      where: { id: userId },
      select: { isUserFormer: true },
    });
    isUserFarmer = u?.isUserFormer === true;
  }

  const variants = product.variants.map((v: any) => {
    const loc = v.locationPrices[0];
    const packSize =
      v.variantValues
        ?.map((vv: any) => vv.attributeValue?.name)
        .filter(Boolean)
        .join(" ") ||
      v.sku ||
      "";
    const { originalPrice, discountedPrice, discountText } =
      resolveAppVariantDetailPricing(loc, isUserFarmer);
    return {
      variantId: v.id,
      unit: packSize || null,
      originalPrice,
      discountedPrice,
      discountText,
    };
  });

  const firstVariant = variants[0] ?? null;
  const taglineParts = [benefits[0], benefits[1]].filter(Boolean);
  const dynamicTagline =
    taglineParts.length > 0
      ? taglineParts.join(" • ")
      : "Jad majboot kare • peela pan khatam kare";
  const usedInText = usedIn.length > 0 ? usedIn.join(", ") : "Gehu, Dhan, Aloo";
  const howToUseTexts = howToUse
    .map((step: any) => String(step?.heading ?? step?.description ?? "").trim())
    .filter(Boolean);
  const fallbackHowToUse = [
    "खुराक: 250 ग्राम/एकड़",
    "शाम को स्प्रे करें",
    "10 दिन में स्प्रे रिपीट करें",
  ];
  const effectiveHowToUse =
    howToUseTexts.length > 0 ? howToUseTexts : fallbackHowToUse;
  const farmerReviews = reviewItems.slice(0, 10).map((review: any) => ({
    id: review.id,
    reviewerName: review.name ?? "Kisan",
    reviewerLocation: review.division ?? "",
    testimonial: review.reviewText ?? "",
    likesCount: Number(review.likes ?? 0),
    reactions: parseReviewReactions(review.reactions),
    ...reviewEngagementExtras(review, userId, {
      includeCommentProfiles: forApp,
      commentProfileMap,
    }),
    avatar: image,
    videoUrl: review.postLink ?? "",
  }));

  const wishlistSet = await getWishlistedProductIdSet(userId);
  const hasTaglineColumn = await hasProductTaglineColumn();
  const hasMinimumBulkSellingCountColumn =
    await hasProductMinimumBulkSellingCountColumn();
  const taglineMap = await getProductTaglinesCompat(
    prisma,
    [product.id],
    hasTaglineColumn,
  );
  const minimumBulkSellingCountMap =
    await getProductMinimumBulkSellingCountCompat(
      prisma,
      [product.id],
      hasMinimumBulkSellingCountColumn,
    );
  const { map: cartItemByProductId } = await getCartItemByProductId(userId);
  const cartItem = cartItemByProductId.get(Number(product.id)) ?? null;
  const cartPackSize =
    cartItem?.variant?.variantValues
      ?.map((vv: any) => vv?.attributeValue?.name)
      .filter(Boolean)
      .join(" ") ||
    cartItem?.variant?.sku ||
    null;
  const cartUnitPrice = Number(
    cartItem?.sellerPrice ?? cartItem?.farmerPrice ?? 0,
  );
  const inCart = cartItem
    ? {
        id: cartItem.id,
        productId: cartItem.productId,
        variantId: cartItem.variantId,
        productName: cartItem.product?.name ?? product.name,
        image: getImageUrl(cartItem.product?.thumbnail?.file ?? null),
        variant_name: cartPackSize,
        quantity: Number(cartItem.quantity ?? 0),
        price: cartUnitPrice,
        total: cartUnitPrice * Number(cartItem.quantity ?? 0),
        farmerId: Number(userId ?? 0),
        farmerName: null,
        isWishlist: wishlistSet.has(product.id),
      }
    : null;

  return {
    status: true,
    statusCode: 200,
    data: {
      id: product.id,
      name: product.name,
      isWishlist: wishlistSet.has(product.id),
      isCartAdded: !!cartItem,
      inCart,
      description: product.description,
      formula: product.formulation ?? null,
      tagline: taglineMap.get(product.id) ?? null,
      minimumBulkSellingCount: minimumBulkSellingCountMap.get(product.id) ?? 1,
      isAvailableForBulkSelling: product.isAvailableForBulkSelling,
      brand: product.brand
        ? {
            id: product.brand.id,
            name: product.brand.name,
            logo: getImageUrl(product.brand.logoImage?.file ?? null),
          }
        : null,
      image,
      variant_id: firstVariant?.variantId ?? null,
      variant_name: firstVariant?.unit ?? null,
      video,
      rating,
      usedIn,
      applicableDiseases,
      benefits,
      howToUse,
      variants,
      gallery,
      reviews,
      attributes: Array.from(attributeMap.values()),
      dynamicUi: {
        tagline: taglineMap.get(product.id) ?? dynamicTagline,
        usedIn: usedInText,
        benefits:
          benefits.length > 0
            ? benefits
            : [
                "पत्तों का पीलापन खत्म करें",
                "बाली मोटी करें",
                "फसल की पैदावार बढ़ाएँ",
              ],
        howToUse: effectiveHowToUse,
        usageCards: {
          dosageLabel: effectiveHowToUse[0] ?? "खुराक: 250 ग्राम/एकड़",
          timingLabel: effectiveHowToUse[1] ?? "शाम को स्प्रे करें",
          repeatLabel: effectiveHowToUse[2] ?? "10 दिन में स्प्रे रिपीट करें",
        },
        videoSummary: {
          title: "Video में देखें",
          countLabel: `${video.length > 0 ? video.length : 1000}+`,
        },
        farmerReviews,
        cta: {
          label: "Gaon tak Mangayein",
          subLabel: "Fast delivery available",
          action: "buy_now",
        },
        support: {
          phone: APP_SUPPORT_PHONE,
          whatsapp: APP_SUPPORT_WHATSAPP_PHONE,
          enabled: true,
        },
        labels: {
          usedInPrefix: "Used in:",
          benefitsHeading: "फायदे",
          howToUseHeading: "कैसे लगाएं?",
          videosHeading: "Video में देखें",
          reviewsHeading: "किसानों की राय",
          ratingCountSuffix: "kisan",
          cartButton: "Add to Cart",
          buyNowButton: "Buy Now",
          shareButton: "Share",
          wishlistButton: "Wishlist",
        },
        icons: {
          usedIn: "leaf-outline",
          benefits: "checkmark-circle",
          howToUse: "clipboard-text-outline",
          dosage: "beaker-outline",
          timing: "weather-sunset",
          repeat: "refresh",
          videos: "play-circle-outline",
          reviews: "account-voice",
          cart: "cart-outline",
          buyNow: "flash-outline",
          share: "share-social-outline",
          wishlist: "heart-outline",
        },
        theme: {
          primaryColor: "#0D7A4C",
          secondaryColor: "#F5F0E6",
          accentColor: "#EAB308",
          pageBackground: "#F4F7F5",
          cardBackground: "#FFFFFF",
          chipBackground: "#EEF7F1",
          chipTextColor: "#0D7A4C",
          priceColor: "#0D7A4C",
          mutedTextColor: "#607168",
          borderColor: "#D9E5DE",
          ratingStarColor: "#EAB308",
          ctaBackground: "#0D7A4C",
          ctaTextColor: "#FFFFFF",
        },
        sectionVisibility: {
          showTagline: true,
          showUsedIn: true,
          showBenefits: true,
          showHowToUse: true,
          showVideos: true,
          showFarmerReviews: true,
          showSupport: true,
        },
        sectionBackgrounds: {
          heroCard: "#FFFFFF",
          usedInChip: "#EEF7F1",
          benefitsCard: "#FFFFFF",
          howToUseCard: "#FFFFFF",
          videoCard: "#FFFFFF",
          reviewCard: "#FFFFFF",
        },
      },
    },
    msg: "Product fetched successfully",
  };
};

export const getOne = async (id: number, userId?: number) => {
  const product = (await prisma.product.findUnique({
    where: { id },
    select: {
      ...productScalarSelect,
      category: true,
      subCategory: true,
      brand: true,
      crops: { include: { crop: { include: { seasons: true } } } },
      diseases: { include: { disease: true } },
      tags: true,
      gallery: { orderBy: { sortOrder: "asc" } },
      howToUse: { orderBy: { sortOrder: "asc" } },
      translations: true,
      shipping: true,
      variants: {
        include: {
          variantValues: {
            include: { attributeValue: { include: { attribute: true } } },
          },
          locationPrices: { include: { state: true } },
          inventory: { orderBy: { createdAt: "desc" }, take: 5 },
        },
      },
    },
  })) as any;

  if (!product)
    return {
      status: false,
      statusCode: 404,
      data: null,
      msg: "Product not found",
    };

  const attributeMap = new Map<number, AttributeOption>();
  for (const variant of product.variants) {
    for (const vv of variant.variantValues) {
      const attr = vv.attributeValue.attribute;
      const val = vv.attributeValue;
      if (!attributeMap.has(attr.id)) {
        attributeMap.set(attr.id, { id: attr.id, name: attr.name, values: [] });
      }
      const attrEntry = attributeMap.get(attr.id)!;
      if (!attrEntry.values.some((v: { id: number }) => v.id === val.id)) {
        attrEntry.values.push({ id: val.id, name: val.name });
      }
    }
  }

  return {
    status: true,
    statusCode: 200,
    data: {
      ...product,
      attributes: Array.from(attributeMap.values()),
    },
    msg: "Product fetched successfully",
  };
};

export const toggleStatus = async (id: number) => {
  const existing = await prisma.product.findUnique({
    where: { id },
    select: { id: true, status: true },
  });
  if (!existing)
    return {
      status: false,
      statusCode: 404,
      data: null,
      msg: "Product not found",
    };

  const updated = await prisma.product.update({
    where: { id },
    data: { status: existing.status === "ACTIVE" ? "INACTIVE" : "ACTIVE" },
    select: { id: true, status: true },
  });

  return {
    status: true,
    statusCode: 200,
    data: updated,
    msg: `Product status changed to ${updated.status}`,
  };
};

export const updateProductStatus = async (
  id: number,
  status: "ACTIVE" | "INACTIVE",
) => {
  try {
    const existing = await prisma.product.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!existing) {
      return {
        status: false,
        statusCode: 404,
        data: null,
        msg: "Product not found",
      };
    }

    const updated = await prisma.product.update({
      where: { id },
      data: { status: status as ProductStatus },
      select: { id: true, status: true },
    });

    return {
      status: true,
      statusCode: 200,
      data: updated,
      msg: `Product status changed to ${updated.status}`,
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      data: null,
      msg: error?.message || "Internal server error",
    };
  }
};

// Actions jo stock BADHATE hain
const STOCK_IN_ACTIONS = new Set([
  "ADD",
  "STOCK_IN",
  "RECEIVED",
  "PURCHASE",
  "RETURN",
  "TRANSFER_IN",
]);

// Actions jo stock GHATATE hain
const STOCK_OUT_ACTIONS = new Set([
  "REMOVE",
  "STOCK_OUT",
  "SOLD",
  "DAMAGED",
  "EXPIRED",
  "WASTE",
  "TRANSFER_OUT",
]);

// Actions jo stock SEEDHA SET karte hain
const STOCK_SET_ACTIONS = new Set(["SET", "ADJUST", "RESET"]);

/**
 * Action ke basis par Prisma stock update object return karta hai.
 * null return karna matlab: yeh action stock ko touch nahi karta.
 */
function resolveStockUpdate(
  action: string,
  quantity: number,
): { stock: number | { increment: number } | { decrement: number } } | null {
  if (STOCK_SET_ACTIONS.has(action)) return { stock: quantity };
  if (STOCK_IN_ACTIONS.has(action)) return { stock: { increment: quantity } };
  if (STOCK_OUT_ACTIONS.has(action)) return { stock: { decrement: quantity } };
  return null;
}

export const createVariantInventory = async (
  payload:
    | {
        variantId: number;
        action: string;
        quantity: number;
        note?: string | null;
        businessLocationId?: number | null;
        companyId?: number | null;
        odooBusinessLocationId?: number | string | null;
      }
    | {
        variantId: number;
        action: string;
        quantity: number;
        note?: string | null;
        businessLocationId?: number | null;
        companyId?: number | null;
        odooBusinessLocationId?: number | string | null;
      }[],
) => {
  const inputItems = Array.isArray(payload) ? payload : [payload];

  if (inputItems.length === 0) {
    return {
      status: false,
      statusCode: 400,
      data: null,
      msg: "At least one inventory item is required",
    };
  }

  const allowedActions = Object.values(InventoryAction);

  const normalizedItems = inputItems.map((item) => {
    return {
      variantId: Number(item.variantId),
      quantity: Number(item.quantity),
      action: String(item.action ?? "")
        .trim()
        .toUpperCase()
        .replace(/\s+/g, "_"),
      note: item.note ?? null,
      businessLocationId:
        item.businessLocationId !== undefined &&
        item.businessLocationId !== null
          ? Number(item.businessLocationId)
          : null,
      companyId:
        item.companyId !== undefined && item.companyId !== null
          ? Number(item.companyId)
          : null,
      odooBusinessLocationId:
        item.odooBusinessLocationId !== undefined &&
        item.odooBusinessLocationId !== null &&
        String(item.odooBusinessLocationId).trim() !== ""
          ? String(item.odooBusinessLocationId).trim()
          : null,
    };
  });

  // ---------- Validation ----------
  for (const [index, item] of normalizedItems.entries()) {
    if (!item.variantId || !Number.isFinite(item.variantId)) {
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: `variantId is required at index ${index}`,
      };
    }

    if (!allowedActions.includes(item.action as InventoryAction)) {
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: `Invalid action "${item.action}" at index ${index}. Allowed values: ${allowedActions.join(", ")}`,
      };
    }

    if (
      item.businessLocationId !== null &&
      !Number.isFinite(item.businessLocationId)
    ) {
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: `businessLocationId must be valid at index ${index}`,
      };
    }

    if (item.companyId !== null && !Number.isFinite(item.companyId)) {
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: `companyId must be valid at index ${index}`,
      };
    }
  }

  console.log(normalizedItems, "Normalized Payload AAAAAAAA");

  // ---------- Variant lookup ----------
  const variantIds = [
    ...new Set(normalizedItems.map((item) => item.variantId)),
  ];

  const variants = await prisma.productVariant.findMany({
    where: { id: { in: variantIds } },
    select: { id: true, sku: true, productId: true, odooVariantId: true },
  });

  const variantMap = new Map(variants.map((v) => [v.id, v]));

  const missingVariantIds = variantIds.filter((id) => !variantMap.has(id));
  if (missingVariantIds.length) {
    return {
      status: false,
      statusCode: 404,
      data: null,
      msg: `Variant not found: ${missingVariantIds.join(", ")}`,
    };
  }

  // ---------- BusinessLocation lookup ----------
  const businessLocationIds = [
    ...new Set(
      normalizedItems
        .map((item) => item.businessLocationId)
        .filter((id): id is number => id !== null),
    ),
  ];

  const businessLocations = businessLocationIds.length
    ? await prisma.businessLocation.findMany({
        where: { id: { in: businessLocationIds } },
        select: {
          id: true,
          name: true,
          odooLocationId: true,
          state: true,
          city: true,
          pincode: true,
        },
      })
    : [];

  const businessLocationMap = new Map(
    businessLocations.map((loc) => [loc.id, loc]),
  );

  const missingBusinessLocationIds = businessLocationIds.filter(
    (id) => !businessLocationMap.has(id),
  );
  if (missingBusinessLocationIds.length) {
    return {
      status: false,
      statusCode: 404,
      data: null,
      msg: `Business location not found: ${missingBusinessLocationIds.join(", ")}`,
    };
  }

  // ---------- State name → stateId lookup ----------
  const stateNames = [
    ...new Set(
      businessLocations
        .map((loc) => loc.state)
        .filter((s): s is string => typeof s === "string" && s.trim() !== ""),
    ),
  ];

  const stateRecords = stateNames.length
    ? await prisma.state.findMany({
        where: { name: { in: stateNames } },
        select: { id: true, name: true },
      })
    : [];

  const stateNameToIdMap = new Map(
    stateRecords.map((s) => [s.name.trim(), s.id]),
  );

  // ---------- Product lookup ----------
  const productIds = [...new Set(variants.map((v) => Number(v.productId)))];

  const products = await prisma.product.findMany({
    where: { id: { in: productIds } },
    select: { id: true, odooProductId: true, name: true },
  });

  const productMap = new Map(products.map((p) => [p.id, p]));

  // ---------- Transaction ----------
  try {
    const rows = await prisma.$transaction(async (tx) => {
      const outputRows: any[] = [];

      for (const item of normalizedItems) {
        console.log(item, "variantId and businessLocationId");

        // ── 1. VariantInventory upsert ──────────────────────────────────────
        const existing = await (tx as any).variantInventory.findFirst({
          where: {
            variantId: item.variantId,
            businessLocationId: item.businessLocationId,
          },
        });

        const payloadData: any = {
          action: item.action,
          quantity: item.quantity,
          note: item.note,
          companyId: item.companyId,
          odooVariantId: variantMap.get(item.variantId)?.odooVariantId ?? null,
          odooBusinessLocationId: item.odooBusinessLocationId,
          variant: { connect: { id: item.variantId } },
        };

        if (item.businessLocationId !== null) {
          payloadData.businessLocation = {
            connect: { id: item.businessLocationId },
          };
        }

        console.log(payloadData, existing, "payloadDatapayloadDatapayloadData");

        let inventoryRow: any;
        if (existing) {
          inventoryRow = await (tx as any).variantInventory.update({
            where: { id: existing.id },
            data: {
              action: item.action,
              quantity: item.quantity,
              note: item.note,
              companyId: item.companyId,
              odooVariantId:
                variantMap.get(item.variantId)?.odooVariantId ?? null,
              odooBusinessLocationId: item.odooBusinessLocationId,
              ...(item.businessLocationId !== null
                ? { businessLocationId: item.businessLocationId }
                : {}),
            },
          });
          outputRows.push({ ...inventoryRow, operation: "updated" });
        } else {
          inventoryRow = await (tx as any).variantInventory.create({
            data: payloadData,
          });
          outputRows.push({ ...inventoryRow, operation: "created" });
        }

        // ── 2. ProductVariantLocationPrice — state-wise stock update ────────
        const location =
          item.businessLocationId !== null
            ? businessLocationMap.get(item.businessLocationId)
            : null;

        const stateId =
          location?.state != null
            ? (stateNameToIdMap.get(location.state.trim()) ?? null)
            : null;

        if (stateId !== null) {
          const stockUpdate = resolveStockUpdate(item.action, item.quantity);

          if (stockUpdate) {
            // ✅ FIX: Isolated try/catch so stock update errors don't roll back
            // the variantInventory upsert above
            try {
              const locationPrice = await (
                tx as any
              ).productVariantLocationPrice.findUnique({
                where: {
                  variantId_stateId: {
                    variantId: item.variantId,
                    stateId,
                  },
                },
              });

              if (locationPrice) {
                const updatedPrice = await (
                  tx as any
                ).productVariantLocationPrice.update({
                  where: { id: locationPrice.id },
                  data: stockUpdate,
                });

                const last = outputRows[outputRows.length - 1];
                last.locationPriceUpdate = {
                  id: updatedPrice.id,
                  stateId: updatedPrice.stateId,
                  stockBefore: locationPrice.stock,
                  stockAfter: updatedPrice.stock,
                  action: item.action,
                };
              } else {
                console.warn(
                  `ProductVariantLocationPrice not found for variantId=${item.variantId}, stateId=${stateId}. Stock update skipped.`,
                );
                const last = outputRows[outputRows.length - 1];
                last.locationPriceUpdate = null;
              }
            } catch (stockErr: any) {
              // ✅ FIX: Log the error but don't rethrow — inventory save must still commit
              console.error(
                `Stock update failed for variantId=${item.variantId}, stateId=${stateId}:`,
                stockErr?.message,
              );
              const last = outputRows[outputRows.length - 1];
              last.locationPriceUpdate = {
                error: stockErr?.message ?? "Stock update failed",
              };
            }
          }
        }
      }

      return outputRows;
    });

    // ---------- Response enrichment ----------
    const data = rows.map((row: any) => {
      const productId = variantMap.get(row.variantId)?.productId;
      return {
        ...row,
        variant: variantMap.get(row.variantId) ?? null,
        businessLocation:
          row.businessLocationId !== null
            ? (businessLocationMap.get(row.businessLocationId) ?? null)
            : null,
        product:
          productId != null
            ? (productMap.get(Number(productId)) ?? null)
            : null,
      };
    });

    return {
      status: true,
      statusCode: 200,
      data,
      msg: "Variant inventory upsert completed successfully",
    };
  } catch (error: any) {
    console.error(
      "TRANSACTION FAILED:",
      error?.message,
      error?.code,
      error?.meta,
    );
    const errMsg = String(error?.message || "");
    return {
      status: false,
      statusCode: 500,
      data: error?.meta ?? null,
      msg: errMsg || error?.code || "Failed to upsert variant inventory",
    };
  }
};
/** Odoo sync: row must already exist (matched by odoo ids); only then quantity/action update. No insert. */
export const updateVariantInventoryQuantityByOdooIds = async (body: {
  odooVariantId: string;
  odooBusinessLocationId: string;
  quantity: number;
  action?: string | null;
}) => {
  const ov = String(body.odooVariantId ?? "").trim();
  const obl = String(body.odooBusinessLocationId ?? "").trim();
  if (!ov || !obl) {
    return {
      status: false,
      statusCode: 400,
      data: null,
      msg: "odoo_variant_id and odoo_business_location_id are required",
    };
  }

  const quantity = Number(body.quantity);
  if (!Number.isFinite(quantity) || quantity < 0) {
    return {
      status: false,
      statusCode: 400,
      data: null,
      msg: "quantity must be a non-negative number",
    };
  }

  let actionUpdate: InventoryAction | undefined;
  if (
    body.action !== undefined &&
    body.action !== null &&
    String(body.action).trim() !== ""
  ) {
    const a = String(body.action).trim().toUpperCase();
    if (!Object.values(InventoryAction).includes(a as InventoryAction)) {
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: `Invalid action. Allowed: ${Object.values(InventoryAction).join(", ")}`,
      };
    }
    actionUpdate = a as InventoryAction;
  }

  const existing = await prisma.variantInventory.findFirst({
    where: {
      odooVariantId: ov,
      odooBusinessLocationId: obl,
    },
  });

  if (!existing) {
    return {
      status: true,
      statusCode: 200,
      data: { updated: false },
      msg: "No matching inventory row; nothing updated",
    };
  }

  const updated = await prisma.variantInventory.update({
    where: { id: existing.id },
    data: {
      quantity,
      ...(actionUpdate !== undefined ? { action: actionUpdate } : {}),
    },
  });

  return {
    status: true,
    statusCode: 200,
    data: { updated: true, inventory: updated },
    msg: "Quantity updated",
  };
};

export const getVariantInventoryList = async (params: any = {}) => {
  const {
    page = "1",
    limit = "10",
    variantId,
    businessLocationId,
    companyId,
    odooBusinessLocationId,
    odooLocationId,
    search,
  } = params;

  const pageNum = Math.max(1, parseInt(String(page), 10) || 1);
  const limitNum = Math.min(
    100,
    Math.max(1, parseInt(String(limit), 10) || 10),
  );
  const skip = (pageNum - 1) * limitNum;

  const where: any = {};

  if (
    variantId !== undefined &&
    variantId !== null &&
    String(variantId) !== ""
  ) {
    where.variantId = Number(variantId);
  }

  if (
    businessLocationId !== undefined &&
    businessLocationId !== null &&
    String(businessLocationId) !== ""
  ) {
    where.businessLocationId = Number(businessLocationId);
  }

  if (
    companyId !== undefined &&
    companyId !== null &&
    String(companyId) !== ""
  ) {
    where.companyId = Number(companyId);
  }

  const resolvedOdooBusinessLocationId =
    odooBusinessLocationId ?? odooLocationId;

  if (
    resolvedOdooBusinessLocationId !== undefined &&
    resolvedOdooBusinessLocationId !== null &&
    String(resolvedOdooBusinessLocationId) !== ""
  ) {
    where.odooBusinessLocationId = String(
      resolvedOdooBusinessLocationId,
    ).trim();
  }

  if (search && String(search).trim() !== "") {
    const keyword = String(search).trim();
    where.OR = [
      {
        variant: {
          sku: {
            contains: keyword,
            mode: "insensitive",
          },
        },
      },
      {
        variant: {
          product: {
            name: {
              contains: keyword,
              mode: "insensitive",
            },
          },
        },
      },
      {
        businessLocation: {
          name: {
            contains: keyword,
            mode: "insensitive",
          },
        },
      },
    ];
  }

  const [rows, total] = await Promise.all([
    (prisma as any).variantInventory.findMany({
      where,
      skip,
      take: limitNum,
      orderBy: { createdAt: "desc" },
      include: {
        variant: {
          include: {
            product: {
              select: {
                id: true,
                name: true,
              },
            },
          },
        },
        businessLocation: {
          select: {
            id: true,
            name: true,
            state: true,
            city: true,
            pincode: true,
          },
        },
      },
    }),
    (prisma as any).variantInventory.count({ where }),
  ]);

  return {
    data: rows,
    meta: {
      total,
      page: pageNum,
      limit: limitNum,
      totalPages: Math.ceil(total / limitNum),
    },
  };
};
