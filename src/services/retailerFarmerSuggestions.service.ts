import { Prisma } from "@prisma/client";
import { prisma } from "../prisma";

const normalizeRole = (raw: string) =>
  String(raw ?? "")
    .trim()
    .toUpperCase()
    .replace(/[\s_-]+/g, "");

export const getRetailerFarmerSuggestionsService = async ({
  loginUserId,
  search,
}: {
  loginUserId: number;
  search?: string;
}) => {
  try {
    const loginUser = await prisma.user.findUnique({
      where: { id: loginUserId },
      select: { role: { select: { name: true } } },
    });

    const roleNormalized = normalizeRole(loginUser?.role?.name ?? "");
    const allowedRoles = new Set(["DARKSTORE", "DSO", "BSO"]);
    if (!allowedRoles.has(roleNormalized)) {
      return {
        status: false,
        statusCode: 403,
        data: null,
        msg: "Dark store access denied",
      };
    }

    const q = String(search ?? "").trim();

    const orderFarmerRows = await prisma.order.findMany({
      where: { createdBy: loginUserId, userId: { not: null } },
      distinct: ["userId"],
      select: { userId: true },
    });
    const farmerIdsFromOrders = orderFarmerRows
      .map((r) => r.userId)
      .filter((id): id is number => id != null && Number.isFinite(Number(id)));

    const scopeOr: Prisma.UserWhereInput[] = [{ createdBy: loginUserId }];
    if (farmerIdsFromOrders.length > 0) {
      scopeOr.push({ id: { in: farmerIdsFromOrders } });
    }

    /** Sirf is dark store se judde farmers: inhone create kiye ya inke orders is user ne banaye. */
    const scopedWhere: Prisma.UserWhereInput = {
      deletedAt: null,
      role: {
        name: { equals: "FARMER", mode: Prisma.QueryMode.insensitive },
      },
      OR: scopeOr,
    };

    const userSelect = {
      id: true,
      name: true,
      mobile: true,
      location: {
        select: {
          fullAddress: true,
          state: true,
          district: true,
          village: true,
          pin: true,
        },
      },
    } satisfies Prisma.UserSelect;

    let farmers = await prisma.user.findMany({
      where: q
        ? {
            AND: [
              scopedWhere,
              {
                OR: [
                  {
                    name: { contains: q, mode: Prisma.QueryMode.insensitive },
                  },
                  { mobile: { contains: q } },
                ],
              },
            ],
          }
        : scopedWhere,
      take: 15,
      orderBy: { id: "desc" },
      select: userSelect,
    });

    /** Search par koi match na ho to isi scope me poori list (recent). */
    if (farmers.length === 0 && q) {
      farmers = await prisma.user.findMany({
        where: scopedWhere,
        take: 500,
        orderBy: { id: "desc" },
        select: userSelect,
      });
    }

    const data = farmers.map((f) => {
      const loc = f.location ?? null;
      return {
        id: f.id,
        name: f.name ?? null,
        phone: f.mobile ?? null,
        address: loc?.fullAddress ?? null,
        city: loc?.district ?? null, // `Location` table me city alag field nahi hai; district ko city jaisa map kar rahe hain.
        state: loc?.state ?? null,
        district: loc?.district ?? null,
        village: loc?.village ?? null,
        pin: loc?.pin ?? null,
      };
    });

    const commissionRow = await prisma.darkStoreOrderCommissionConfig.findUnique(
      {
        where: { id: 1 },
        select: { directOrderCommissionPercent: true },
      },
    );
    const dark_store_commission = Number(
      commissionRow?.directOrderCommissionPercent ?? 0,
    );

    return {
      status: true,
      statusCode: 200,
      data,
      dark_store_commission,
      msg: "farmer name fetched successfully",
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

