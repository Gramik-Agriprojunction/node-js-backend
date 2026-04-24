import pLimit from "p-limit";
import { sendFcmNotification } from "../config/helper";
import { prisma } from "../prisma";

type BroadcastType = "individual" | "all_users" | "state_wise" | "state";

type BroadcastPayload = {
  ids?: Array<string | number>;
  title?: string;
  description?: string;
  desctiption?: string;
  product_id?: string | number;
  type?: BroadcastType;
};

type BroadcastRunStats = {
  totalUsers: number;
  notificationStored: number;
  pushAttempted: number;
  pushSent: number;
  pushFailed: number;
  batches: number;
};

const USER_BATCH_SIZE = 1000;
const FCM_CONCURRENCY = 20;

let isBroadcastInProgress = false;

const normalizeStateNames = (ids: Array<string | number>) =>
  ids
    .map((value) => String(value ?? "").trim())
    .filter(Boolean);

const buildStateWhereFilter = (stateNames: string[]) => {
  if (!stateNames.length) {
    return { locationId: -1 };
  }

  return {
    location: {
      is: {
        OR: stateNames.map((stateName) => ({
          state: { equals: stateName, mode: "insensitive" as const },
        })),
      },
    },
  };
};

const processBroadcast = async (
  whereBase: any,
  title: string,
  message: string,
  productId: number | null,
) => {
  const stats: BroadcastRunStats = {
    totalUsers: 0,
    notificationStored: 0,
    pushAttempted: 0,
    pushSent: 0,
    pushFailed: 0,
    batches: 0,
  };

  // App deep-linking payload:
  // - FCM `data` me sirf title/message/type/nav/navId
  // - DB `meta` me sirf nav/navId
  const nav = "ProductDetail";
  const navId = productId ? String(productId) : null;
  const notificationType = "GENERAL";

  const fcmDataPayload = {
    title,
    message,
    type: notificationType,
    nav,
    navId: navId ?? "",
  };

  const metaPayload = {
    nav,
    navId,
  };

  let lastId = 0;
  const limiter = pLimit(FCM_CONCURRENCY);

  while (true) {
    const users = await prisma.user.findMany({
      where: {
        AND: [whereBase, { id: { gt: lastId } }],
      },
      orderBy: { id: "asc" },
      take: USER_BATCH_SIZE,
      select: { id: true, pnsToken: true },
    });

    if (!users.length) break;

    stats.batches += 1;
    stats.totalUsers += users.length;
    lastId = users[users.length - 1].id;

    await (prisma as any).notification.createMany({
      data: users.map((user) => ({
        userId: user.id,
        title,
        message,
        type: "GENERAL",
        meta: metaPayload,
      })),
    });
    stats.notificationStored += users.length;

    const usersWithToken = users.filter((user) => Boolean(user.pnsToken));
    stats.pushAttempted += usersWithToken.length;

    const pushResults = await Promise.all(
      usersWithToken.map((user) =>
        limiter(async () => {
          try {
            await sendFcmNotification({
              token: String(user.pnsToken),
              title,
              body: message,
              data: fcmDataPayload,
            });
            return true;
          } catch {
            return false;
          }
        }),
      ),
    );

    for (const ok of pushResults) {
      if (ok) stats.pushSent += 1;
      else stats.pushFailed += 1;
    }
  }

  return stats;
};

export const createBroadcastNotification = async (payload: BroadcastPayload) => {
  try {
    const title = String(payload.title ?? "").trim();
    const message = String(payload.desctiption ?? payload.description ?? "").trim();
    const type = String(payload.type ?? "").trim().toLowerCase() as BroadcastType;
    const ids = Array.isArray(payload.ids) ? payload.ids : [];
    const productIdRaw = Number(payload.product_id);
    const productId = Number.isFinite(productIdRaw) && productIdRaw > 0 ? productIdRaw : null;

    if (!title) {
      return { status: false, statusCode: 400, data: null, msg: "title is required" };
    }
    if (!message) {
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: "desctiption is required",
      };
    }
    if (!["individual", "all_users", "state_wise", "state"].includes(type)) {
      return {
        status: false,
        statusCode: 400,
        data: null,
        msg: "type must be one of individual, all_users, state_wise",
      };
    }

    const farmerRole = await prisma.role.findFirst({
      where: { name: "FARMER" },
      select: { id: true },
    });
    if (!farmerRole?.id) {
      return {
        status: false,
        statusCode: 404,
        data: null,
        msg: "FARMER role not found",
      };
    }

    let whereBase: any = {
      deletedAt: null,
      roleId: farmerRole.id,
    };

    if (type === "individual") {
      const userIds = ids
        .map((id) => Number(id))
        .filter((id) => Number.isFinite(id) && id > 0);

      if (!userIds.length) {
        return {
          status: false,
          statusCode: 400,
          data: null,
          msg: "ids is required for individual type",
        };
      }

      whereBase = {
        ...whereBase,
        id: { in: userIds },
      };
    } else if (type === "state_wise" || type === "state") {
      const stateNames = normalizeStateNames(ids);
      if (!stateNames.length) {
        return {
          status: false,
          statusCode: 400,
          data: null,
          msg: "ids must contain state names for state_wise type",
        };
      }
      whereBase = {
        ...whereBase,
        ...buildStateWhereFilter(stateNames),
      };
    }

    if (isBroadcastInProgress && type !== "individual") {
      return {
        status: false,
        statusCode: 409,
        data: null,
        msg: "Another broadcast is already in progress. Please try again later.",
      };
    }

    if (type === "individual") {
      const stats = await processBroadcast(whereBase, title, message, productId);
      return {
        status: true,
        statusCode: 200,
        msg: "Broadcast notification sent",
        data: stats,
      };
    }

    isBroadcastInProgress = true;
    void (async () => {
      try {
        const stats = await processBroadcast(whereBase, title, message, productId);
              } catch (error: any) {
              } finally {
        isBroadcastInProgress = false;
      }
    })();

    return {
      status: true,
      statusCode: 202,
      msg: "Broadcast started in background",
      data: {
        type,
        runningInBackground: true,
      },
    };
  } catch (error: any) {
        return {
      status: false,
      statusCode: 500,
      data: null,
      msg: "Internal server error",
    };
  }
};

