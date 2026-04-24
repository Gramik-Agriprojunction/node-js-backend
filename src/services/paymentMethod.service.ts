import { prisma } from "../prisma";

type UpsertPaymentMethodArgs = {
  id?: number;
  name: string;
  code?: string | null;
  description?: string | null;
  status?: "ACTIVE" | "INACTIVE";
  image?: number | null;
};

export const createOrUpdatePaymentMethod = async ({
  id,
  name,
  code,
  description,
  status,
  image,
}: UpsertPaymentMethodArgs) => {
  if (!name?.trim()) {
    return {
      status: false,
      statusCode: 400,
      msg: "name is required",
      data: null,
    };
  }

  const resolvedCode = (code != null && String(code).trim()) ? String(code).trim() : null;
  const codeForCreate = resolvedCode ?? "ONLINE";

  const payload: any = {
    name: name.trim(),
    description: description ?? null,
    imageId: image ?? undefined,
  };

  if (status) {
    payload.status = status;
  }

  // Check existing by name or code (case-insensitive)
  const existing = await prisma.paymentMethod.findFirst({
    where: {
      OR: [
        {
          name: {
            equals: name.trim(),
            mode: "insensitive",
          },
        },
        ...(resolvedCode
          ? [{ code: { equals: resolvedCode, mode: "insensitive" as const } }]
          : []),
      ],
    },
  });

  let targetId = id;

  if (!targetId && existing) {
    targetId = existing.id;
  }

  if (targetId) {
    if (resolvedCode !== null) {
      const codeUsedByOther = await prisma.paymentMethod.findFirst({
        where: {
          code: { equals: resolvedCode, mode: "insensitive" },
          id: { not: targetId },
        },
      });
      if (codeUsedByOther) {
        return {
          status: false,
          statusCode: 400,
          msg: `Code "${resolvedCode}" is already used by another payment method.`,
          data: null,
        };
      }
      payload.code = resolvedCode;
    }
  } else {
    if (resolvedCode !== null) {
      const codeExists = await prisma.paymentMethod.findFirst({
        where: { code: { equals: resolvedCode, mode: "insensitive" } },
      });
      if (codeExists) {
        return {
          status: false,
          statusCode: 400,
          msg: `Code "${resolvedCode}" is already used.`,
          data: null,
        };
      }
    }
    payload.code = codeForCreate;
  }

  const method = targetId
    ? await prisma.paymentMethod.update({
      where: { id: targetId },
      data: payload,
    })
    : await prisma.paymentMethod.create({
      data: {
        ...payload,
        status: payload.status ?? "ACTIVE",
      },
    });

  return {
    status: true,
    statusCode: 200,
    msg: targetId
      ? "Payment method updated successfully"
      : "Payment method created successfully",
    data: method,
  };
};

