import path from "path";
import AWS from "aws-sdk";
import { prisma } from "../prisma";
import { uploadVideoToVimeo } from "./vimeo.service";
import { getImageUrl } from "../config/helper";
import { sendAndStoreNotification } from "./pushNotification.service";

type CreateOrUpdateFeedArgs = {
  userId: number;
  caption?: string;
  description?: string;
  categoryId: string | number[] | string[];
  productId?: number;
  feedId?: number;
  files: Express.Multer.File[];
};

type GetAllFeedsArgs = {
  userId?: number;
  page?: number;
  limit?: number;
  category?: string;
  type?: string | number;
  filter?: string;
  locale?: string;
};

type AddOrUpdateFeedCommentArgs = {
  userId: number;
  feedId: number;
  comment: string;
  commentId?: number;
};

type ToggleFeedLikeArgs = {
  userId: number;
  feedId: number;
};

type DeleteFeedArgs = {
  userId: number;
  feedId: number;
};

type ToggleFeedFollowArgs = {
  currentUserId: number;
  targetUserId: number;
};

type GetFarmerProfileArgs = {
  currentUserId: number;
  targetUserId: number;
};

type GetFeedFollowListArgs = {
  currentUserId: number;
  targetUserId: number;
  page?: number;
  limit?: number;
};

type ToggleFeedBookmarkArgs = {
  userId: number;
  feedId: number;
};

const s3 = new AWS.S3({
  accessKeyId: process.env.AWS_ACCESS_KEY,
  secretAccessKey: process.env.AWS_SECRET_KEY,
  region: process.env.AWS_REGION,
});

const parseCategoryIds = (
  categoryId: string | number[] | string[],
): number[] => {
  let raw: unknown = categoryId;

  // Handle form-data cases like "[1]" or '["1","2"]'
  if (typeof categoryId === "string") {
    const trimmed = categoryId.trim();
    if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
      try {
        raw = JSON.parse(trimmed);
      } catch {
        raw = trimmed;
      }
    }
  }

  const ids = Array.isArray(raw)
    ? raw.map((id) => Number(id))
    : String(raw)
        .split(",")
        .map((id) => Number(id.trim()));

  // Keep all positive integers (including 1)
  return [...new Set(ids.filter((id) => Number.isInteger(id) && id > 0))];
};

const getMediaType = (mimetype: string): string => {
  if (mimetype.startsWith("image/")) return "image";
  if (mimetype.startsWith("video/")) return "video";
  return "file";
};

const isVideoFile = (file: Express.Multer.File): boolean => {
  if (file.mimetype?.startsWith("video/")) return true;
  const ext = (path.extname(file.originalname || "") || "").toLowerCase();
  return [".mp4", ".mov", ".avi", ".mkv", ".webm", ".m4v"].includes(ext);
};

const detectMediaType = (file: Express.Multer.File): string => {
  if (isVideoFile(file)) return "video";
  return getMediaType(file.mimetype || "");
};

const uploadToS3 = async (
  file: Express.Multer.File,
): Promise<{ key: string; url: string }> => {
  const timestamp = Date.now();
  const ext = path.extname(file.originalname);
  const safeBase = path
    .parse(file.originalname)
    .name.replace(/\s+/g, "_")
    .replace(/[^a-zA-Z0-9_-]/g, "");
  const key = `uploads/feed_media/${timestamp}_${safeBase}${ext}`;

  const uploadRes = await s3
    .upload({
      Bucket: process.env.AWS_BUCKET as string,
      Key: key,
      Body: file.buffer,
      ContentType: file.mimetype,
    })
    .promise();

  return {
    key,
    url: uploadRes.Location,
  };
};

export const createOrUpdateFeed = async ({
  userId,
  caption,
  description,
  categoryId,
  productId,
  feedId,
  files,
}: CreateOrUpdateFeedArgs) => {
  try {
    const categoryIds = parseCategoryIds(categoryId);
    if (categoryIds.length === 0) {
      return {
        status: false,
        statusCode: 400,
        msg: "Valid category_id is required",
        data: null,
      };
    }

    // Validate against feed_category_master (NOT product categories)
    const categoryMasters = await prisma.feedCategoryMaster.findMany({
      where: { id: { in: categoryIds } },
      select: { id: true },
    });
    const existingIds = new Set(categoryMasters.map((c) => c.id));
    const invalidIds = categoryIds.filter((id) => !existingIds.has(id));
    if (invalidIds.length > 0) {
      return {
        status: false,
        statusCode: 400,
        msg: `Invalid category_id: ${invalidIds.join(", ")}`,
        data: null,
      };
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { location: true },
    });

    if (!user) {
      return {
        status: false,
        statusCode: 404,
        msg: "User not found",
        data: null,
      };
    }

    if (feedId) {
      const exists = await prisma.feed.findFirst({
        where: { id: feedId, userId },
        select: { id: true },
      });

      if (!exists) {
        return {
          status: false,
          statusCode: 404,
          msg: "Feed not found",
          data: null,
        };
      }
    }

    const feed = await prisma.$transaction(async (tx) => {
      const db = tx as any;
      const resolvedDescription = description ?? caption ?? null;

      const baseFeed = feedId
        ? await db.feed.update({
            where: { id: feedId },
            data: {
              caption: caption ?? null,
              description: resolvedDescription,
              productId: productId ?? null,
              state: user.location?.state ?? null,
              district: user.location?.district ?? null,
            },
          })
        : await db.feed.create({
            data: {
              userId,
              caption: caption ?? null,
              description: resolvedDescription,
              productId: productId ?? null,
              state: user.location?.state ?? null,
              district: user.location?.district ?? null,
            },
          });

      if (feedId) {
        await db.feedMedia.deleteMany({ where: { feedId: baseFeed.id } });
      }

      for (const file of files) {
        const isVideo = isVideoFile(file);

        if (isVideo) {
          const vimeo = await uploadVideoToVimeo(
            file.buffer,
            caption ?? "Untitled",
            description ?? "",
          );

          if (vimeo.success) {
            await db.feedMedia.create({
              data: {
                feedId: baseFeed.id,
                type: "video",
                mediaUrl: vimeo.videoLink ?? null,
                mediaId: vimeo.videoUri ?? null,
                response: vimeo.raw
                  ? JSON.parse(JSON.stringify(vimeo.raw))
                  : null,
              },
            });
          } else {
            // Fallback: keep feed media saved even if Vimeo upload fails.
            const uploaded = await uploadToS3(file);
            await db.feedMedia.create({
              data: {
                feedId: baseFeed.id,
                type: "video",
                mediaPath: uploaded.key,
                mediaUrl: uploaded.url,
                response: {
                  vimeo_error: vimeo.message ?? "Vimeo upload failed",
                },
              },
            });
          }
        } else {
          const uploaded = await uploadToS3(file);
          await db.feedMedia.create({
            data: {
              feedId: baseFeed.id,
              type: detectMediaType(file),
              mediaPath: uploaded.key,
              mediaUrl: uploaded.url,
            },
          });
        }
      }

      await db.feedCategory.deleteMany({ where: { feedId: baseFeed.id } });
      await db.feedCategory.createMany({
        data: categoryIds.map((category) => ({
          feedId: baseFeed.id,
          categoryId: category,
        })),
      });

      return db.feed.findUnique({
        where: { id: baseFeed.id },
        include: {
          media: true,
          categories: {
            include: {
              feedCategory: {
                select: { id: true, nameEn: true, nameHi: true },
              },
            },
          },
        },
      });
    });

    // Push + store notification for feed create/update (self notification)
    await sendAndStoreNotification({
      userId,
      title: feedId ? "Feed updated" : "Feed created",
      message: feedId
        ? "Aapki feed update ho gayi hai"
        : "Aapki feed create ho gayi hai",
      type: "GENERAL",
      data: {
        screen: "FeedDetail",
        feedId: String((feed as any)?.id ?? ""),
      },
      meta: {
        screen: "FeedDetail",
        entityType: "FEED",
        entityId: Number((feed as any)?.id ?? 0) || undefined,
      },
    });

    // Broadcast to followers only on new feed creation
    if (!feedId && (feed as any)?.id) {
      const creator = await prisma.user.findUnique({
        where: { id: userId },
        select: { name: true },
      });
      const creatorName = creator?.name?.toString().trim() || "Someone";

      const followers = await (prisma as any).feedFollow.findMany({
        where: { followingId: userId },
        select: { followerId: true },
      });

      const followerIds: number[] = (followers ?? [])
        .map((f: any) => Number(f.followerId))
        .filter((id: number) => Number.isFinite(id) && id > 0 && id !== userId);

      const chunkSize = 50;
      for (let i = 0; i < followerIds.length; i += chunkSize) {
        const chunk = followerIds.slice(i, i + chunkSize);
        await Promise.allSettled(
          chunk.map((followerId) =>
            sendAndStoreNotification({
              userId: followerId,
              title: "New post",
              message: `${creatorName} ne naya post kiya hai`,
              type: "GENERAL",
              data: {
                screen: "FeedDetail",
                feedId: String((feed as any)?.id ?? ""),
              },
              meta: {
                screen: "FeedDetail",
                entityType: "FEED",
                entityId: Number((feed as any)?.id ?? 0) || undefined,
                creatorId: userId,
              },
            }),
          ),
        );
      }
    }

    return {
      status: true,
      statusCode: 200,
      msg: feedId ? "Feed updated successfully" : "Feed created successfully",
      data: feed,
    };
  } catch (error: any) {
    return {
      status: false,
      statusCode: 500,
      msg: `Operation failed: ${error?.message || "Unknown error"}`,
      data: null,
    };
  }
};

export const getAllFeedsService = async ({
  userId,
  page = 1,
  limit = 20,
  category,
  type,
  filter,
  locale = "en",
}: GetAllFeedsArgs) => {
  const offset = (page - 1) * limit;
  const categoryIds = category
    ? category
        .split(",")
        .map((id) => Number(id.trim()))
        .filter((id) => Number.isInteger(id) && id > 0)
    : [];

  const where: any = {};
  const normalizedFilter = String(filter ?? "").toLowerCase();
  const shouldShowMyFeeds = normalizedFilter === "my" || String(type) === "5";
  const shouldShowBookmarkedFeeds =
    normalizedFilter === "bookmark" || String(type) === "6";

  if (shouldShowMyFeeds && userId) {
    where.userId = userId;
  }
  if (shouldShowBookmarkedFeeds) {
    if (!userId) {
      return {
        status: false,
        statusCode: 401,
        data: null,
        msg: "Unauthorized",
      };
    }
    where.bookmarks = {
      some: { userId },
    };
  }

  if (categoryIds.length > 0) {
    where.categories = {
      some: {
        categoryId: { in: categoryIds },
      },
    };
  }

  const feedInclude: any = {
    media: {
      select: {
        feedId: true,
        type: true,
        mediaUrl: true,
        mediaId: true,
      },
    },
    user: {
      select: {
        id: true,
        name: true,
      },
    },
    categories: {
      include: {
        feedCategory: {
          select: {
            id: true,
            nameEn: true,
            nameHi: true,
          },
        },
      },
    },
    comments: {
      orderBy: { createdAt: "desc" },
      include: {
        user: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    },
    _count: {
      select: {
        comments: true,
        likes: true,
      },
    },
  };

  if (userId) {
    feedInclude.likes = {
      where: { userId },
      select: { id: true },
      take: 1,
    };
    feedInclude.bookmarks = {
      where: { userId },
      select: { id: true },
      take: 1,
    };
  }

  const feeds: any[] = await (prisma.feed.findMany as any)({
    where,
    include: feedInclude,
    orderBy: { createdAt: "desc" },
    skip: offset,
    take: limit,
  });

  const feedUserIds = [
    ...new Set(
      feeds.map((feed: any) => Number(feed?.user?.id)).filter(Boolean),
    ),
  ];
  const [followerCountRows, followingRows] = await Promise.all([
    feedUserIds.length > 0
      ? (prisma as any).feedFollow.groupBy({
          by: ["followingId"],
          where: { followingId: { in: feedUserIds } },
          _count: { followingId: true },
        })
      : Promise.resolve([] as any[]),
    userId && feedUserIds.length > 0
      ? (prisma as any).feedFollow.findMany({
          where: {
            followerId: userId,
            followingId: { in: feedUserIds },
          },
          select: { followingId: true },
        })
      : Promise.resolve([] as any[]),
  ]);

  const productIds = [
    ...new Set(
      feeds
        .map((feed: any) => Number(feed.productId))
        .filter((id: number) => Number.isFinite(id) && id > 0),
    ),
  ];

  const [wishlistRows, viewer] = await Promise.all([
    userId
      ? prisma.wishlist.findMany({
          where: { userId },
          select: { productId: true },
        })
      : Promise.resolve([] as Array<{ productId: number }>),
    userId
      ? prisma.user.findUnique({
          where: { id: userId },
          select: { isUserFormer: true },
        })
      : Promise.resolve(null),
  ]);
  const wishlistSet = new Set(wishlistRows.map((w) => Number(w.productId)));
  const isUserFarmer = viewer?.isUserFormer === true;

  const products = productIds.length
    ? await prisma.product.findMany({
        where: { id: { in: productIds } },
        select: {
          id: true,
          name: true,
          benefits: true,
          formulation: true,
          shortDescription: true,
          thumbnail: { select: { file: true } },
          category: {
            select: {
              id: true,
              name: true,
              bannerImage: { select: { file: true } },
            },
          },
          shipping: { select: { estimatedDays: true } },
          cropStages: {
            take: 1,
            include: { stageMaster: { select: { stageName: true } } },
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
                select: { sellerPrice: true, farmerPrice: true, discount: true },
                take: 1,
                orderBy: { id: "asc" },
              },
            },
          },
        },
      })
    : [];
  const productMap = new Map(products.map((p: any) => [p.id, p]));

  const followersCountMap = new Map<number, number>(
    followerCountRows.map((row: any) => [
      Number(row.followingId),
      Number(row?._count?.followingId ?? 0),
    ]),
  );
  const followingSet = new Set<number>(
    followingRows.map((row: any) => Number(row.followingId)),
  );

  const formattedFeeds = feeds.map((feed: any) => {
    const product =
      feed.productId != null ? productMap.get(Number(feed.productId)) : null;
    return {
    id: feed.id,
    media_url: feed.media.map((m: any) => ({
      feed_id: m.feedId,
      type: m.type,
      media_url: m.mediaUrl,
      media_id: m.mediaId,
    })),
    total_shares: 0,
    views: 0,
    caption: feed.caption,
    is_liked: Boolean(feed?.likes?.length),
    is_bookmarked: Boolean(feed?.bookmarks?.length),
    is_follow: followingSet.has(Number(feed?.user?.id)),
    logged_in_user_id: userId ?? null,
    total_likes: Number(feed?._count?.likes ?? 0),
    total_comments: Number(feed?._count?.comments ?? 0),
    created_at: feed.createdAt,
    category: feed.categories.map((fc: any) => ({
      id: (fc.feedCategory ?? fc.category).id,
      name:
        locale === "hi"
          ? (fc.feedCategory?.nameHi ?? fc.category?.name)
          : (fc.feedCategory?.nameEn ?? fc.category?.name),
    })),
    product: product
      ? (() => {
          const image = getImageUrl(product.thumbnail?.file ?? null, true);
          const variants = (product.variants ?? []).map((v: any) => {
            const loc = v.locationPrices?.[0];
            const unit =
              v.variantValues
                ?.map((vv: any) => vv.attributeValue?.name)
                .filter(Boolean)
                .join(" ") ||
              v.sku ||
              "";
            const baseRaw = isUserFarmer
              ? (loc?.farmerPrice ?? loc?.sellerPrice)
              : (loc?.sellerPrice ?? loc?.farmerPrice);
            const basePrice =
              baseRaw != null && Number.isFinite(Number(baseRaw))
                ? Number(baseRaw)
                : null;
            const discountRaw = Number(loc?.discount ?? 0);
            const discount = Number.isFinite(discountRaw) ? discountRaw : 0;
            return {
              variantId: v.id,
              unit: unit || null,
              sellerPrice: basePrice,
              originalPrice:
                basePrice != null ? Math.max(basePrice - discount, 0) : null,
            };
          });

          const first = variants[0] ?? null;
          const benefitsArr = String(product.benefits ?? "")
            .split(",")
            .map((s: string) => s.trim())
            .filter(Boolean);
          const subtitle =
            product.formulation?.toString?.().trim?.() ||
            product.shortDescription?.toString?.().trim?.() ||
            "";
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
          const price =
            first?.sellerPrice != null
              ? `₹ ${Number(first.sellerPrice).toString()} / ${first?.unit ?? "1 unit"}`
              : null;

          return {
            id: product.id,
            name: product.name ?? "",
            image,
            subtitle,
            badges: benefitsArr.length > 0 ? benefitsArr.slice(0, 2) : [],
            stageTag,
            price,
            note,
            isWishlist: wishlistSet.has(Number(product.id)),
            category: product.category
              ? {
                  id: product.category.id,
                  name: product.category.name,
                  image: getImageUrl(product.category.bannerImage?.file ?? null, true),
                }
              : null,
          };
        })()
      : null,
    user: {
      id: feed.user.id,
      name: feed.user.name,
      location: [feed.district, feed.state].filter(Boolean).join(", "),
      avatar: null,
      total_followers: followersCountMap.get(Number(feed.user.id)) ?? 0,
    },
    comments: (feed.comments ?? []).map((comment: any) => ({
      id: comment.id,
      comment: comment.comment,
      created_at: comment.createdAt,
      user: {
        id: comment.user?.id ?? null,
        name: comment.user?.name ?? "",
        avatar: null,
      },
    })),
  };
  });

  const feedCategories: Array<{ id: number; nameEn: string; nameHi: string }> =
    await (prisma as any).feedCategoryMaster.findMany({
      orderBy: { id: "asc" },
      select: {
        id: true,
        nameEn: true,
        nameHi: true,
      },
    });

  return {
    status: true,
    statusCode: 200,
    data: {
      feed_category: feedCategories.map((cat: any) => ({
        id: cat.id,
        name: locale === "hi" ? cat.nameHi : cat.nameEn,
      })),
      feeds: formattedFeeds,
    },
    msg: "Feeds fetched successfully",
  };
};

export const addOrUpdateFeedCommentService = async ({
  userId,
  feedId,
  comment,
  commentId,
}: AddOrUpdateFeedCommentArgs) => {
  const feed = await prisma.feed.findUnique({
    where: { id: feedId },
    select: { id: true, userId: true },
  });

  if (!feed) {
    return {
      status: false,
      statusCode: 404,
      data: null,
      msg: "Feed not found",
    };
  }

  let savedComment;
  if (commentId) {
    const existing = await (prisma as any).feedComment.findFirst({
      where: {
        id: commentId,
        userId,
      },
    });

    if (!existing) {
      return {
        status: false,
        statusCode: 404,
        data: null,
        msg: "Comment not found",
      };
    }

    savedComment = await (prisma as any).feedComment.update({
      where: { id: commentId },
      data: {
        comment,
        feedId,
      },
      include: {
        user: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    });
  } else {
    savedComment = await (prisma as any).feedComment.create({
      data: {
        userId,
        feedId,
        comment,
      },
      include: {
        user: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    });
  }

  // Notify feed owner only on new comment (not update), and skip self notifications
  if (!commentId && feed.userId && feed.userId !== userId) {
    const actorName = savedComment?.user?.name?.toString().trim() || "Someone";
    await sendAndStoreNotification({
      userId: Number(feed.userId),
      title: "New comment",
      message: `${actorName} ne aapki post par comment kiya`,
      type: "GENERAL",
      data: {
        screen: "FeedDetail",
        feedId: String(feedId),
      },
      meta: {
        screen: "FeedDetail",
        entityType: "FEED",
        entityId: feedId,
        actorId: userId,
        action: "COMMENT",
      },
    });
  }

  return {
    status: true,
    statusCode: 200,
    data: {
      id: savedComment.id,
      feed_id: savedComment.feedId,
      comment: savedComment.comment,
      created_at: savedComment.createdAt,
      user: {
        id: savedComment.user?.id ?? null,
        name: savedComment.user?.name ?? "",
      },
    },
    msg: commentId ? "Comment updated" : "Comment added",
  };
};

export const toggleFeedLikeService = async ({
  userId,
  feedId,
}: ToggleFeedLikeArgs) => {
  const feed = await prisma.feed.findUnique({
    where: { id: feedId },
    select: { id: true, userId: true },
  });

  if (!feed) {
    return {
      status: false,
      statusCode: 404,
      data: null,
      msg: "Feed not found",
    };
  }

  const existing = await (prisma as any).feedLike.findUnique({
    where: {
      feedId_userId: {
        feedId,
        userId,
      },
    },
    select: { id: true },
  });

  let isLiked = false;
  let message = "Feed liked successfully";

  if (existing) {
    await (prisma as any).feedLike.delete({ where: { id: existing.id } });
    isLiked = false;
    message = "Feed unliked successfully";
  } else {
    await (prisma as any).feedLike.create({
      data: {
        feedId,
        userId,
      },
    });
    isLiked = true;
    message = "Feed liked successfully";

    // Notify feed owner on like, skip self
    if (feed.userId && feed.userId !== userId) {
      const actor = await prisma.user.findUnique({
        where: { id: userId },
        select: { name: true },
      });
      const actorName = actor?.name?.toString().trim() || "Someone";
      await sendAndStoreNotification({
        userId: Number(feed.userId),
        title: "New like",
        message: `${actorName} ne aapki post like ki`,
        type: "GENERAL",
        data: {
          screen: "FeedDetail",
          feedId: String(feedId),
        },
        meta: {
          screen: "FeedDetail",
          entityType: "FEED",
          entityId: feedId,
          actorId: userId,
          action: "LIKE",
        },
      });
    }
  }

  const totalLikes = await (prisma as any).feedLike.count({
    where: { feedId },
  });

  return {
    status: true,
    statusCode: 200,
    data: {
      feed_id: feedId,
      is_liked: isLiked,
      total_likes: totalLikes,
    },
    msg: message,
  };
};

export const toggleFeedBookmarkService = async ({
  userId,
  feedId,
}: ToggleFeedBookmarkArgs) => {
  const feed = await prisma.feed.findUnique({
    where: { id: feedId },
    select: { id: true },
  });

  if (!feed) {
    return {
      status: false,
      statusCode: 404,
      data: null,
      msg: "Feed not found",
    };
  }

  const existing = await (prisma as any).feedBookmark.findUnique({
    where: {
      feedId_userId: {
        feedId,
        userId,
      },
    },
    select: { id: true },
  });

  let isBookmarked = false;
  let message = "Bookmark added successfully";

  if (existing) {
    await (prisma as any).feedBookmark.delete({ where: { id: existing.id } });
    isBookmarked = false;
    message = "Bookmark removed successfully";
  } else {
    await (prisma as any).feedBookmark.create({
      data: {
        feedId,
        userId,
      },
    });
    isBookmarked = true;
    message = "Bookmark added successfully";
  }

  const bookmarksCount = await (prisma as any).feedBookmark.count({
    where: { feedId },
  });

  return {
    status: true,
    statusCode: 200,
    data: {
      feed_id: feedId,
      is_bookmarked: isBookmarked,
      bookmarks_count: bookmarksCount,
    },
    msg: message,
  };
};

export const deleteFeedService = async ({ userId, feedId }: DeleteFeedArgs) => {
  const feed = await prisma.feed.findFirst({
    where: { id: feedId, userId },
    select: { id: true },
  });

  if (!feed) {
    return {
      status: false,
      statusCode: 404,
      data: null,
      msg: "Feed not found",
    };
  }

  await prisma.feed.delete({
    where: { id: feedId },
  });

  return {
    status: true,
    statusCode: 200,
    data: null,
    msg: "Deleted successfully.",
  };
};

export const deleteFeedServiceFromAdmin = async (feedId: number) => {
  const feed = await prisma.feed.findFirst({
    where: { id: feedId },
    select: { id: true },
  });

  if (!feed) {
    return {
      status: false,
      statusCode: 404,
      data: null,
      msg: "Feed not found",
    };
  }

  await prisma.feed.delete({
    where: { id: feedId },
  });

  return {
    status: true,
    statusCode: 200,
    data: null,
    msg: "Deleted successfully.",
  };
};

export const toggleFeedFollowService = async ({
  currentUserId,
  targetUserId,
}: ToggleFeedFollowArgs) => {
  if (currentUserId === targetUserId) {
    return {
      status: false,
      statusCode: 400,
      data: null,
      msg: "You cannot follow yourself",
    };
  }

  const targetUser = await prisma.user.findUnique({
    where: { id: targetUserId },
    select: { id: true },
  });

  if (!targetUser) {
    return {
      status: false,
      statusCode: 404,
      data: null,
      msg: "User not found",
    };
  }

  const existingFollow = await (prisma as any).feedFollow.findUnique({
    where: {
      followerId_followingId: {
        followerId: currentUserId,
        followingId: targetUserId,
      },
    },
    select: { id: true },
  });

  let isFollowing = false;
  let message = "User followed";

  if (existingFollow) {
    await (prisma as any).feedFollow.delete({
      where: { id: existingFollow.id },
    });
    isFollowing = false;
    message = "User unfollowed";
  } else {
    await (prisma as any).feedFollow.create({
      data: {
        followerId: currentUserId,
        followingId: targetUserId,
      },
    });
    isFollowing = true;
    message = "User followed";

    // Notify user on follow, skip self (already blocked above)
    const actor = await prisma.user.findUnique({
      where: { id: currentUserId },
      select: { name: true },
    });
    const actorName = actor?.name?.toString().trim() || "Someone";
    await sendAndStoreNotification({
      userId: targetUserId,
      title: "New follower",
      message: `${actorName} ne aapko follow kiya`,
      type: "GENERAL",
      data: {
        screen: "FarmerProfile",
        userId: String(currentUserId),
      },
      meta: {
        screen: "FarmerProfile",
        entityType: "USER",
        entityId: currentUserId,
        actorId: currentUserId,
        action: "FOLLOW",
      },
    });
  }

  const followersCount = await (prisma as any).feedFollow.count({
    where: { followingId: targetUserId },
  });

  return {
    status: true,
    statusCode: 200,
    data: {
      user_id: targetUserId,
      followers_count: followersCount,
      is_following: isFollowing,
    },
    msg: message,
  };
};

export const getFeedFarmerProfileService = async ({
  currentUserId,
  targetUserId,
}: GetFarmerProfileArgs) => {
  const user = await prisma.user.findUnique({
    where: { id: targetUserId },
    select: {
      id: true,
      name: true,
      mobile: true,
      location: {
        select: {
          district: true,
          state: true,
        },
      },
      userDetails: {
        select: {
          photo: true,
        },
      },
      _count: {
        select: {
          feeds: true,
        },
      },
    },
  });

  if (!user) {
    return {
      status: false,
      statusCode: 404,
      data: null,
      msg: "User not found",
    };
  }

  const [followersCount, followingCount, myFollowRow, lastFeedWithLocation] =
    await Promise.all([
      (prisma as any).feedFollow.count({
        where: { followingId: targetUserId },
      }),
      (prisma as any).feedFollow.count({ where: { followerId: targetUserId } }),
      currentUserId
        ? (prisma as any).feedFollow.findUnique({
            where: {
              followerId_followingId: {
                followerId: currentUserId,
                followingId: targetUserId,
              },
            },
            select: { id: true },
          })
        : Promise.resolve(null),
      prisma.feed.findFirst({
        where: { userId: targetUserId },
        orderBy: { createdAt: "desc" },
        select: {
          district: true,
          state: true,
        },
      }),
    ]);

  const district =
    user.location?.district ?? lastFeedWithLocation?.district ?? null;
  const state = user.location?.state ?? lastFeedWithLocation?.state ?? null;

  return {
    status: true,
    statusCode: 200,
    data: {
      id: user.id,
      name: user.name ?? "",
      mobile: user.mobile ?? null,
      avatar: getImageUrl(user.userDetails?.photo ?? null, true),
      location: [district, state].filter(Boolean).join(", "),
      total_followers: Number(followersCount ?? 0),
      total_following: Number(followingCount ?? 0),
      total_feeds: Number(user?._count?.feeds ?? 0),
      is_follow: Boolean(myFollowRow),
    },
    msg: "Farmer profile fetched successfully",
  };
};

export const getFeedFollowersListService = async ({
  currentUserId,
  targetUserId,
  page = 1,
  limit = 20,
}: GetFeedFollowListArgs) => {
  const safePage = Number.isFinite(page) && page > 0 ? page : 1;
  const safeLimit =
    Number.isFinite(limit) && limit > 0 ? Math.min(limit, 100) : 20;
  const skip = (safePage - 1) * safeLimit;

  const targetUser = await prisma.user.findUnique({
    where: { id: targetUserId },
    select: { id: true },
  });

  if (!targetUser) {
    return {
      status: false,
      statusCode: 404,
      data: null,
      msg: "User not found",
    };
  }

  const [total, rows] = await Promise.all([
    (prisma as any).feedFollow.count({
      where: { followingId: targetUserId },
    }),
    (prisma as any).feedFollow.findMany({
      where: { followingId: targetUserId },
      orderBy: { createdAt: "desc" },
      skip,
      take: safeLimit,
      select: {
        followerId: true,
        follower: {
          select: {
            id: true,
            name: true,
            mobile: true,
            location: {
              select: {
                district: true,
                state: true,
              },
            },
            userDetails: {
              select: {
                photo: true,
              },
            },
          },
        },
      },
    }),
  ]);

  const userIds = rows.map((row: any) => Number(row.followerId));
  const [followerCountRows, followingCountRows, myFollowingRows] =
    await Promise.all([
      userIds.length > 0
        ? (prisma as any).feedFollow.groupBy({
            by: ["followingId"],
            where: { followingId: { in: userIds } },
            _count: { _all: true },
          })
        : Promise.resolve([] as any[]),
      userIds.length > 0
        ? (prisma as any).feedFollow.groupBy({
            by: ["followerId"],
            where: { followerId: { in: userIds } },
            _count: { _all: true },
          })
        : Promise.resolve([] as any[]),
      userIds.length > 0
        ? (prisma as any).feedFollow.findMany({
            where: {
              followerId: currentUserId,
              followingId: { in: userIds },
            },
            select: { followingId: true },
          })
        : Promise.resolve([] as any[]),
    ]);

  const groupCount = (row: any) =>
    Number(row?._count?._all ?? row?._count?.followingId ?? row?._count?.followerId ?? 0);

  const followersMap = new Map<number, number>(
    followerCountRows.map((row: any) => [
      Number(row.followingId),
      groupCount(row),
    ]),
  );
  const followingMap = new Map<number, number>(
    followingCountRows.map((row: any) => [
      Number(row.followerId),
      groupCount(row),
    ]),
  );
  const myFollowingSet = new Set<number>(
    myFollowingRows.map((row: any) => Number(row.followingId)),
  );

  return {
    status: true,
    statusCode: 200,
    data: {
      total,
      page: safePage,
      limit: safeLimit,
      followers: rows
        .filter((row: any) => row.follower)
        .map((row: any) => {
        const user = row.follower;
        return {
          id: user.id,
          name: user.name ?? "",
          mobile: user.mobile ?? null,
          avatar: getImageUrl(user.userDetails?.photo ?? null, true),
          location: [user.location?.district, user.location?.state]
            .filter(Boolean)
            .join(", "),
          total_followers: followersMap.get(Number(user.id)) ?? 0,
          total_following: followingMap.get(Number(user.id)) ?? 0,
          is_follow: myFollowingSet.has(Number(user.id)),
        };
      }),
    },
    msg: "Followers fetched successfully",
  };
};

export const getFeedFollowingListService = async ({
  currentUserId,
  targetUserId,
  page = 1,
  limit = 20,
}: GetFeedFollowListArgs) => {
  const safePage = Number.isFinite(page) && page > 0 ? page : 1;
  const safeLimit =
    Number.isFinite(limit) && limit > 0 ? Math.min(limit, 100) : 20;
  const skip = (safePage - 1) * safeLimit;

  const targetUser = await prisma.user.findUnique({
    where: { id: targetUserId },
    select: { id: true },
  });

  if (!targetUser) {
    return {
      status: false,
      statusCode: 404,
      data: null,
      msg: "User not found",
    };
  }

  const [total, rows] = await Promise.all([
    (prisma as any).feedFollow.count({
      where: { followerId: targetUserId },
    }),
    (prisma as any).feedFollow.findMany({
      where: { followerId: targetUserId },
      orderBy: { createdAt: "desc" },
      skip,
      take: safeLimit,
      select: {
        followingId: true,
        following: {
          select: {
            id: true,
            name: true,
            mobile: true,
            location: {
              select: {
                district: true,
                state: true,
              },
            },
            userDetails: {
              select: {
                photo: true,
              },
            },
          },
        },
      },
    }),
  ]);

  const userIds = rows.map((row: any) => Number(row.followingId));
  const [followerCountRows, followingCountRows, myFollowingRows] =
    await Promise.all([
      userIds.length > 0
        ? (prisma as any).feedFollow.groupBy({
            by: ["followingId"],
            where: { followingId: { in: userIds } },
            _count: { _all: true },
          })
        : Promise.resolve([] as any[]),
      userIds.length > 0
        ? (prisma as any).feedFollow.groupBy({
            by: ["followerId"],
            where: { followerId: { in: userIds } },
            _count: { _all: true },
          })
        : Promise.resolve([] as any[]),
      userIds.length > 0
        ? (prisma as any).feedFollow.findMany({
            where: {
              followerId: currentUserId,
              followingId: { in: userIds },
            },
            select: { followingId: true },
          })
        : Promise.resolve([] as any[]),
    ]);

  const groupCountFollowing = (row: any) =>
    Number(row?._count?._all ?? row?._count?.followingId ?? row?._count?.followerId ?? 0);

  const followersMap = new Map<number, number>(
    followerCountRows.map((row: any) => [
      Number(row.followingId),
      groupCountFollowing(row),
    ]),
  );
  const followingMap = new Map<number, number>(
    followingCountRows.map((row: any) => [
      Number(row.followerId),
      groupCountFollowing(row),
    ]),
  );
  const myFollowingSet = new Set<number>(
    myFollowingRows.map((row: any) => Number(row.followingId)),
  );

  return {
    status: true,
    statusCode: 200,
    data: {
      total,
      page: safePage,
      limit: safeLimit,
      following: rows
        .filter((row: any) => row.following)
        .map((row: any) => {
        const user = row.following;
        return {
          id: user.id,
          name: user.name ?? "",
          mobile: user.mobile ?? null,
          avatar: getImageUrl(user.userDetails?.photo ?? null, true),
          location: [user.location?.district, user.location?.state]
            .filter(Boolean)
            .join(", "),
          total_followers: followersMap.get(Number(user.id)) ?? 0,
          total_following: followingMap.get(Number(user.id)) ?? 0,
          is_follow: myFollowingSet.has(Number(user.id)),
        };
      }),
    },
    msg: "Following fetched successfully",
  };
};

export const getFeedCategoriesWithProductsService = async ({
  userId,
  locale = "en",
}: {
  userId?: number;
  locale?: string;
}) => {
  const categories: Array<{ id: number; nameEn: string; nameHi: string }> =
    await (prisma as any).feedCategoryMaster.findMany({
      orderBy: { id: "asc" },
      select: {
        id: true,
        nameEn: true,
        nameHi: true,
      },
    });

  const [wishlistRows, products] = await Promise.all([
    userId
      ? prisma.wishlist.findMany({
          where: { userId },
          select: { productId: true },
        })
      : Promise.resolve([] as Array<{ productId: number }>),
    prisma.product.findMany({
      where: { status: "ACTIVE" },
      select: {
        id: true,
        name: true,
        price: true,
        discount: true,
        dosage: true,
        formulation: true,
        brand: {
          select: {
            name: true,
          },
        },
        thumbnail: {
          select: { file: true },
        },
        variants: {
          select: {
            id: true,
            sku: true,
            variantValues: {
              select: {
                attributeValue: {
                  select: { name: true },
                },
              },
            },
            locationPrices: {
              select: {
                sellerPrice: true,
                farmerPrice: true,
              },
              take: 1,
              orderBy: { id: "asc" },
            },
          },
        },
      },
      orderBy: { id: "desc" },
    }),
  ]);

  const wishlistProductIds = new Set(wishlistRows.map((row) => row.productId));

  const formattedProducts = products.map((product) => {
    const variants = product.variants.map((v: any) => {
      const loc = v.locationPrices?.[0];
      const unit =
        v.variantValues
          ?.map((vv: any) => vv.attributeValue?.name)
          .filter(Boolean)
          .join(" ") ||
        v.sku ||
        "";

      return {
        variantId: v.id,
        unit: unit || null,
        sellerPrice: loc?.sellerPrice ?? null,
        originalPrice: loc?.farmerPrice ?? loc?.sellerPrice ?? null,
      };
    });

    const lowestVariant =
      variants.reduce((min: any, current: any) => {
        const minPrice = Number(
          min?.sellerPrice ?? min?.originalPrice ?? Number.POSITIVE_INFINITY,
        );
        const currentPrice = Number(
          current?.sellerPrice ??
            current?.originalPrice ??
            Number.POSITIVE_INFINITY,
        );
        return currentPrice < minPrice ? current : min;
      }, variants[0]) ?? null;

    const sellingPrice =
      lowestVariant?.sellerPrice ??
      lowestVariant?.originalPrice ??
      Math.max(0, Number(product.price ?? 0) - Number(product.discount ?? 0));

    return {
      id: product.id,
      name: product.name,
      dosage: product.dosage ?? "Not specified",
      application_method: product.formulation ?? "Not specified",
      selling_price: sellingPrice,
      image: getImageUrl(product.thumbnail?.file ?? null, true),
      wishlist: wishlistProductIds.has(product.id),
      brand_name: product.brand?.name ?? "Not specified",
      variant_id: lowestVariant?.variantId ?? null,
      variant_name: lowestVariant?.unit ?? null,
      variant: lowestVariant,
      variants,
      priority: 1,
    };
  });

  return {
    status: true,
    statusCode: 200,
    data: {
      feed_category: categories.map((cat: any) => ({
        id: cat.id,
        name: locale === "hi" ? cat.nameHi : cat.nameEn,
      })),
      products: formattedProducts,
    },
    msg: "Categories fetched successfully",
  };
};

export const getAllFeedsServiceForAdmin = async ({
  userId,
  page = 1,
  limit = 20,
  category,
  locale = "en",
}: GetAllFeedsArgs) => {
  const offset = (page - 1) * limit;

  const categoryIds = category
    ? category
        .split(",")
        .map((id) => Number(id.trim()))
        .filter((id) => Number.isInteger(id) && id > 0)
    : [];
  const where: any = {};

  if (categoryIds.length > 0) {
    where.categories = {
      some: {
        categoryId: { in: categoryIds },
      },
    };
  }

  const feedInclude: any = {
    media: {
      select: {
        feedId: true,
        type: true,
        mediaUrl: true,
        mediaId: true,
      },
    },
    user: {
      select: {
        id: true,
        name: true,
      },
    },
    categories: {
      include: {
        feedCategory: {
          select: {
            id: true,
            nameEn: true,
            nameHi: true,
          },
        },
      },
    },
    comments: {
      orderBy: { createdAt: "desc" },
      include: {
        user: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    },
    _count: {
      select: {
        comments: true,
        likes: true,
      },
    },
  };

  if (userId) {
    feedInclude.likes = {
      where: { userId },
      select: { id: true },
      take: 1,
    };

    feedInclude.bookmarks = {
      where: { userId },
      select: { id: true },
      take: 1,
    };
  }

  const feeds: any[] = await prisma.feed.findMany({
    where,
    include: feedInclude,
    orderBy: { createdAt: "desc" },
    skip: offset,
    take: limit,
  });

  const feedUserIds = [
    ...new Set(feeds.map((f: any) => Number(f?.user?.id)).filter(Boolean)),
  ];

  const [followerCountRows, followingRows] = await Promise.all([
    feedUserIds.length > 0
      ? prisma.feedFollow.groupBy({
          by: ["followingId"],
          where: { followingId: { in: feedUserIds } },
          _count: { followingId: true },
        })
      : [],

    userId && feedUserIds.length > 0
      ? prisma.feedFollow.findMany({
          where: {
            followerId: userId,
            followingId: { in: feedUserIds },
          },
          select: { followingId: true },
        })
      : [],
  ]);

  const followersCountMap = new Map<number, number>(
    followerCountRows.map((row: any) => [
      Number(row.followingId),
      Number(row?._count?.followingId ?? 0),
    ]),
  );

  const followingSet = new Set<number>(
    followingRows.map((row: any) => Number(row.followingId)),
  );

  const formattedFeeds = feeds.map((feed: any) => ({
    id: feed.id,
    media_url: feed.media.map((m: any) => ({
      feed_id: m.feedId,
      type: m.type,
      media_url: m.mediaUrl,
      media_id: m.mediaId,
    })),
    total_shares: 0,
    views: 0,
    caption: feed.caption,
    is_liked: Boolean(feed?.likes?.length),
    is_bookmarked: Boolean(feed?.bookmarks?.length),
    is_follow: followingSet.has(Number(feed?.user?.id)),
    logged_in_user_id: userId ?? null,
    total_likes: Number(feed?._count?.likes ?? 0),
    total_comments: Number(feed?._count?.comments ?? 0),
    created_at: feed.createdAt,
    category: feed.categories.map((fc: any) => ({
      id: fc.feedCategory.id,
      name: locale === "hi" ? fc.feedCategory.nameHi : fc.feedCategory.nameEn,
    })),
    product: null,
    user: {
      id: feed.user.id,
      name: feed.user.name,
      location: [feed.district, feed.state].filter(Boolean).join(", "),
      avatar: null,
      total_followers: followersCountMap.get(Number(feed.user.id)) ?? 0,
    },
    comments: (feed.comments ?? []).map((c: any) => ({
      id: c.id,
      comment: c.comment,
      created_at: c.createdAt,
      user: {
        id: c.user?.id ?? null,
        name: c.user?.name ?? "",
        avatar: null,
      },
    })),
  }));

  const feedCategories = await prisma.feedCategoryMaster.findMany({
    orderBy: { id: "asc" },
    select: {
      id: true,
      nameEn: true,
      nameHi: true,
    },
  });

  return {
    status: true,
    statusCode: 200,
    data: {
      feed_category: feedCategories.map((cat) => ({
        id: cat.id,
        name: locale === "hi" ? cat.nameHi : cat.nameEn,
      })),
      feeds: formattedFeeds,
    },
    msg: "All feeds fetched successfully",
  };
};
