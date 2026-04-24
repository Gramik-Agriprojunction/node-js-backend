import { Response } from "express";
import { apiResponse } from "../../config/helper";
import {
  addOrUpdateFeedCommentService,
  createOrUpdateFeed,
  deleteFeedService,
  getFeedFarmerProfileService,
  getAllFeedsService,
  getAllFeedsServiceForAdmin,
  getFeedFollowersListService,
  getFeedFollowingListService,
  getFeedCategoriesWithProductsService,
  toggleFeedBookmarkService,
  toggleFeedFollowService,
  toggleFeedLikeService,
  deleteFeedServiceFromAdmin,
} from "../../services/feed.service";
import { fetchVimeoVideos } from "../../services/vimeo.service";

export const createAndUpdateFeed = async (req: any, res: Response) => {
  try {
    const userId = req?.user?.userId;
    if (!userId) {
      return apiResponse(res, 401, null, "Unauthorized");
    }

    const { caption, description, category_id, feed_id, product_id } =
      req.body ?? {};
    const filesFromReqFiles: Express.Multer.File[] = Array.isArray(req.files)
      ? (req.files as Express.Multer.File[])
      : req.files && typeof req.files === "object"
        ? Object.values(
            req.files as Record<
              string,
              Express.Multer.File | Express.Multer.File[]
            >,
          ).flatMap((val) => (Array.isArray(val) ? val : [val]))
        : [];

    const files: Express.Multer.File[] = [
      ...(req.file ? [req.file as Express.Multer.File] : []),
      ...filesFromReqFiles,
    ].filter((file) => Boolean(file?.buffer));

    if (!category_id) {
      return apiResponse(res, 422, null, "category_id is required");
    }

    if (!feed_id && files.length === 0) {
      return apiResponse(res, 422, null, "At least one media file is required");
    }

    const result = await createOrUpdateFeed({
      userId: Number(userId),
      caption: caption ?? null,
      description: description ?? null,
      categoryId: category_id,
      productId: product_id ? Number(product_id) : undefined,
      feedId: feed_id ? Number(feed_id) : undefined,
      files,
    });

    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    return apiResponse(res, 500, null, "Internal Server Error");
  }
};

export const fetchVimeoUploadedVideos = async (req: any, res: Response) => {
  try {
    const userId = Number(req?.query?.user_id ?? req?.user?.userId);
    const page = req?.query?.page ? Number(req.query.page) : 1;
    const category = req?.query?.category
      ? String(req.query.category)
      : undefined;
    const type = req?.query?.type;
    const filter = req?.query?.filter ? String(req.query.filter) : undefined;
    const locale = String(
      req?.query?.lang ?? req?.query?.locale ?? "en",
    ).toLowerCase();
    const perPage = req?.query?.per_page ? Number(req.query.per_page) : 15;

    const [feedsResult, vimeoResult] = await Promise.all([
      getAllFeedsService({
        userId: Number.isFinite(userId) ? userId : undefined,
        page,
        limit: 70,
        category,
        type,
        filter,
        locale,
      }),
      fetchVimeoVideos(perPage),
    ]);

    if (!vimeoResult.success) {
      return apiResponse(
        res,
        400,
        null,
        vimeoResult.message || "Failed to fetch Vimeo videos",
      );
    }

    return apiResponse(
      res,
      200,
      {
        feed_category: feedsResult.data?.feed_category ?? [],
        feeds: feedsResult.data?.feeds ?? [],
        vimeo_shorts: vimeoResult.data ?? { shorts: [], feed: [] },
      },
      "Feeds fetched successfully",
    );
  } catch (error: any) {
    return apiResponse(res, 500, null, "Internal Server Error");
  }
};

export const feedCategory = async (req: any, res: Response) => {
  try {
    const locale = String(
      req?.query?.lang ?? req?.query?.locale ?? "en",
    ).toLowerCase();
    const userId = Number(req?.user?.userId);
    const result = await getFeedCategoriesWithProductsService({
      userId: Number.isFinite(userId) ? userId : undefined,
      locale,
    });
    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    return apiResponse(res, 500, null, "Internal Server Error");
  }
};

export const addOrUpdateComment = async (req: any, res: Response) => {
  try {
    const userId = Number(req?.user?.userId);
    if (!userId) {
      return apiResponse(res, 401, null, "Unauthorized");
    }

    const feedId = Number(req?.body?.feed_id);
    const comment = String(req?.body?.comment ?? "").trim();
    const commentIdRaw = req?.body?.comment_id;
    const commentId =
      commentIdRaw !== undefined && commentIdRaw !== null && commentIdRaw !== ""
        ? Number(commentIdRaw)
        : undefined;

    if (!feedId || !Number.isFinite(feedId)) {
      return apiResponse(res, 422, null, "feed_id is required");
    }

    if (!comment) {
      return apiResponse(res, 422, null, "comment is required");
    }

    const result = await addOrUpdateFeedCommentService({
      userId,
      feedId,
      comment,
      commentId,
    });

    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    return apiResponse(res, 500, null, "Internal Server Error");
  }
};

export const toggleLike = async (req: any, res: Response) => {
  try {
    const userId = Number(req?.user?.userId);
    if (!userId) {
      return apiResponse(res, 401, null, "Unauthorized");
    }

    const feedId = Number(req?.body?.feed_id);
    if (!feedId || !Number.isFinite(feedId)) {
      return apiResponse(res, 422, null, "feed_id is required");
    }

    const result = await toggleFeedLikeService({
      userId,
      feedId,
    });

    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    return apiResponse(res, 500, null, "Internal Server Error");
  }
};

export const deleteFeed = async (req: any, res: Response) => {
  try {
    const userId = Number(req?.user?.userId);
    if (!userId) {
      return apiResponse(res, 401, null, "Unauthorized");
    }

    const feedId = Number(req?.params?.id);
    if (!feedId || !Number.isFinite(feedId)) {
      return apiResponse(res, 422, null, "feed id is required");
    }

    const result = await deleteFeedService({
      userId,
      feedId,
    });

    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    return apiResponse(res, 500, null, "Internal Server Error");
  }
};

export const followToggle = async (req: any, res: Response) => {
  try {
    const currentUserId = Number(req?.user?.userId);
    if (!currentUserId) {
      return apiResponse(res, 401, null, "Unauthorized");
    }

    const targetUserId = Number(req?.body?.user_id);
    if (!targetUserId || !Number.isFinite(targetUserId)) {
      return apiResponse(res, 422, null, "user_id is required");
    }

    const result = await toggleFeedFollowService({
      currentUserId,
      targetUserId,
    });

    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    return apiResponse(res, 500, null, "Internal Server Error");
  }
};

export const farmerProfile = async (req: any, res: Response) => {
  try {
    const currentUserId = Number(req?.user?.userId);
    if (!currentUserId) {
      return apiResponse(res, 401, null, "Unauthorized");
    }

    const targetUserId = Number(req?.body?.user_id ?? req?.query?.user_id);
    if (!targetUserId || !Number.isFinite(targetUserId)) {
      return apiResponse(res, 422, null, "user_id is required");
    }

    const result = await getFeedFarmerProfileService({
      currentUserId,
      targetUserId,
    });

    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    return apiResponse(res, 500, null, "Internal Server Error");
  }
};

export const followersList = async (req: any, res: Response) => {
  try {
    const currentUserId = Number(req?.user?.userId);
    if (!currentUserId) {
      return apiResponse(res, 401, null, "Unauthorized");
    }

    const rawTarget = Number(req?.query?.user_id ?? req?.body?.user_id);
    const targetUserId =
      Number.isFinite(rawTarget) && rawTarget > 0
        ? rawTarget
        : currentUserId;
    const page = req?.query?.page ? Number(req.query.page) : 1;
    const limit = req?.query?.limit ? Number(req.query.limit) : 20;

    const result = await getFeedFollowersListService({
      currentUserId,
      targetUserId,
      page,
      limit,
    });

    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    return apiResponse(res, 500, null, "Internal Server Error");
  }
};

export const followingList = async (req: any, res: Response) => {
  try {
    const currentUserId = Number(req?.user?.userId);
    if (!currentUserId) {
      return apiResponse(res, 401, null, "Unauthorized");
    }

    const rawTarget = Number(req?.query?.user_id ?? req?.body?.user_id);
    const targetUserId =
      Number.isFinite(rawTarget) && rawTarget > 0
        ? rawTarget
        : currentUserId;
    const page = req?.query?.page ? Number(req.query.page) : 1;
    const limit = req?.query?.limit ? Number(req.query.limit) : 20;

    const result = await getFeedFollowingListService({
      currentUserId,
      targetUserId,
      page,
      limit,
    });

    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    return apiResponse(res, 500, null, "Internal Server Error");
  }
};

export const toggleBookmark = async (req: any, res: Response) => {
  try {
    const userId = Number(req?.user?.userId);
    if (!userId) {
      return apiResponse(res, 401, null, "Unauthorized");
    }

    const feedId = Number(req?.body?.feed_id);
    if (!feedId || !Number.isFinite(feedId)) {
      return apiResponse(res, 422, null, "feed_id is required");
    }

    const result = await toggleFeedBookmarkService({
      userId,
      feedId,
    });

    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    return apiResponse(res, 500, null, "Internal Server Error");
  }
};

export const fetchAllFeedForAdmin = async (req: any, res: Response) => {
  try {
    const userId = Number(req?.query?.userId) ?? undefined;
    const page = req?.query?.page ? Number(req.query.page) : 1;
    const category = req?.query?.category
      ? String(req.query.category)
      : undefined;
    const type = req?.query?.type;
    const filter = req?.query?.filter ? String(req.query.filter) : undefined;
    const locale = String(
      req?.query?.lang ?? req?.query?.locale ?? "en",
    ).toLowerCase();
    const perPage = req?.query?.per_page ? Number(req.query.per_page) : 15;

    const [feedsResult, vimeoResult] = await Promise.all([
      getAllFeedsServiceForAdmin({
        userId: Number.isFinite(userId) ? userId : undefined,
        page,
        limit: 20,
        category,
        type,
        filter,
        locale,
      }),
      fetchVimeoVideos(perPage),
    ]);

    if (!vimeoResult.success) {
      return apiResponse(
        res,
        400,
        null,
        vimeoResult.message || "Failed to fetch Vimeo videos",
      );
    }

    return apiResponse(
      res,
      200,
      {
        feed_category: feedsResult.data?.feed_category ?? [],
        feeds: feedsResult.data?.feeds ?? [],
        vimeo_shorts: vimeoResult.data ?? { shorts: [], feed: [] },
      },
      "Feeds fetched successfully",
    );
  } catch (error: any) {
    return apiResponse(res, 500, null, "Internal Server Error");
  }
};

export const deleteFeedFromAdmin = async (req: any, res: Response) => {
  try {
    const feedId = Number(req?.params?.id);
    if (!feedId || !Number.isFinite(feedId)) {
      return apiResponse(res, 422, null, "feed id is required");
    }

    const result = await deleteFeedServiceFromAdmin(feedId);

    return apiResponse(res, result.statusCode, result.data, result.msg);
  } catch (error: any) {
    return apiResponse(res, 500, null, "Internal Server Error");
  }
};
