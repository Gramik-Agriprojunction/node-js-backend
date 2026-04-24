import { prisma } from "../prisma";

export const getUserNotifications = async (
  userId: number,
  query: { page?: number | string; limit?: number | string } = {},
) => {
  if (!userId) {
    return {
      status: false,
      statusCode: 401,
      msg: "Authorization required",
      data: null,
    };
  }

  await prisma.notification.updateMany({
    where: { userId, isRead: false },
    data: { isRead: true },
  });

  const page = Number(query.page) || 1;
  const limit = Number(query.limit) || 50;
  const skip = (page - 1) * limit;

  const [items, total] = await Promise.all([
    prisma.notification.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      skip,
      take: limit,
    }),
    prisma.notification.count({ where: { userId } }),
  ]);

  const existingAdmin = await prisma.user.findFirst({
    where: { id: userId },
  });

  return {
    status: true,
    statusCode: 200,
    msg: "Notifications fetched successfully",
    data: {
      dppStatus: existingAdmin?.isDpp,
      data: items.map((item) => ({
        id: item.id,
        title: item.title,
        message: item.message,
        type: item.type,
        isRead: item.isRead,
        createdAt: item.createdAt,
        navId:
          (item as any).meta?.navId ??
          (item as any).meta?.entityId ??
          null,
        nav: (item as any).meta?.nav ?? (item as any).meta?.screen ?? null,
      })),
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    },
  };
};
