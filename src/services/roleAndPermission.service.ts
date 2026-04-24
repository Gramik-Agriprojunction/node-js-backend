import { prisma } from "../prisma";
import { buildUserRoleAccess, getUserMenuRoles } from "../utils/userRoleAccess";

interface PaginationParams {
  page?: number | string;
  limit?: number | string;
  include?: any;
  orderBy?: any;
  where?: any;
  groupBy?: string;
}

interface CreateRoleBody {
  name: string;
  description: string;
  permissionIds?: Array<number>;
}

interface PaginationResult<T> {
  data: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  grouped?: Record<string, T[]>;
}

const getPaginatedData = async <T>(
  model: any,
  params: PaginationParams = {},
): Promise<PaginationResult<T>> => {
  const page = Math.max(1, Number(params.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(params.limit) || 10));
  const skip = (page - 1) * limit;

  const include = params.include || {};
  const where = params.where || {};
  const orderBy = params.orderBy || { id: "desc" };

  const [data, total] = await Promise.all([
    model.findMany({
      include,
      where,
      skip,
      take: limit,
      orderBy,
    }),
    model.count({ where }),
  ]);

  const result: PaginationResult<T> = {
    data,
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
  };

  if (params.groupBy) {
    result.grouped = data.reduce((acc: Record<string, T[]>, item: any) => {
      const key = item[params.groupBy!];
      if (!acc[key]) {
        acc[key] = [];
      }
      acc[key].push(item);
      return acc;
    }, {});
  }

  return result;
};

interface Role {
  id: number;
  name: string;
  description?: string | null;
  createdAt: Date;
  updatedAt: Date;
  permissions?: any[];
}

export const rolesList = async (
  params?: PaginationParams & { scope?: string; user?: any },
): Promise<PaginationResult<Role>> => {
  const scope = String(params?.scope ?? "")
    .trim()
    .toLowerCase();

  const result = await getPaginatedData<Role>(prisma.role, {
    include: {
      permissions: true,
    },
    ...params,
  });

  if (scope !== "user-menu") {
    return result;
  }

  const authUser = params?.user;
  if (!authUser?.role?.name) {
    return { ...result, data: [], total: 0, totalPages: 0 };
  }

  const userRoleAccess = await buildUserRoleAccess({
    roleName: authUser.role.name,
    permissions: authUser.permissions ?? [],
  });
  const allowedRoleIds = new Set(
    getUserMenuRoles(userRoleAccess).map((access) => access.roleId),
  );
  const filteredData = result.data.filter((role) =>
    allowedRoleIds.has(role.id),
  );

  return {
    ...result,
    data: filteredData,
    total: filteredData.length,
    totalPages: filteredData.length
      ? Math.ceil(filteredData.length / result.limit)
      : 0,
  };
};

export const rolesListWithDetails = async (
  params?: Omit<PaginationParams, "include">,
): Promise<PaginationResult<Role>> => {
  return getPaginatedData<Role>(prisma.role, {
    include: {
      permissions: {
        select: {
          id: true,
          resource: true,
          action: true,
          subject: true,
          description: true,
        },
      },
    },
    ...params,
  });
};

type Permission = {
  id: number;
  createdAt: Date;
  updatedAt: Date;
  description: string | null;
  resource: string;
  action: string;
  subject: string;
};

export const permissionsList = async (
  params: PaginationParams = {},
): Promise<PaginationResult<Permission>> => {
  const page = Number(params.page) || 1;
  const limit = Number(params.limit) || 10;
  const skip = (page - 1) * limit;

  const where = params.where || {};
  const orderBy = params.orderBy || { id: "asc" };

  const [data, total] = await Promise.all([
    prisma.permission.findMany({
      where,
      skip,
      take: limit,
      orderBy,
      select: {
        id: true,
        createdAt: true,
        updatedAt: true,
        description: true,
        resource: true,
        action: true,
        subject: true,
      },
    }),
    prisma.permission.count({ where }),
  ]);

  const result: PaginationResult<Permission> = {
    data: data as Permission[],
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
  };

  if (params.groupBy) {
    result.grouped = data.reduce(
      (acc: Record<string, Permission[]>, item: any) => {
        const key = item[params.groupBy!];
        if (!acc[key]) {
          acc[key] = [];
        }
        acc[key].push(item);
        return acc;
      },
      {},
    );
  }

  return result;
};

export const removeAndAddPermissions = async (
  roleId: number,
  permissionIds: number[],
) => {
  return await prisma.$transaction(async (tx) => {
    await tx.rolePermission.deleteMany({
      where: { roleId },
    });

    if (permissionIds.length > 0) {
      await tx.rolePermission.createMany({
        data: permissionIds.map((permissionId) => ({
          roleId,
          permissionId,
        })),
        skipDuplicates: true,
      });
    }

    return await tx.role.findUnique({
      where: { id: roleId },
      include: {
        permissions: true,
      },
    });
  });
};

export const getRoleWithPermissions = async (roleId: number) => {
  return await prisma.role.findUnique({
    where: { id: roleId },
    include: {
      permissions: true,
    },
  });
};

export const roleCreate = async (body: CreateRoleBody) => {
  try {
    const { name, description, permissionIds } = body;
    const existingRole = await prisma.role.findUnique({
      where: { name: name },
    });

    if (existingRole) {
      return {
        statusCode: 409,
        data: null,
        msg: `Role with name "${name}" already exists`,
      };
    }
    const role = await prisma.role.create({
      data: {
        name,
        description,
      },
    });
    if (permissionIds && permissionIds.length > 0) {
      await prisma.rolePermission.createMany({
        data: permissionIds.map((permissionId) => ({
          roleId: role?.id,
          permissionId,
        })),
        skipDuplicates: true,
      });
    }
    return {
      statusCode: 201,
      data: role,
      msg: "Role created successfully",
    };
  } catch (error) {
    return {
      statusCode: 500,
      data: null,
      msg: "Failed to create role",
    };
  }
};

export const roleUpdate = async (body: CreateRoleBody, id: number) => {
  try {
    const { name, description, permissionIds } = body;
    const existingRole = await prisma.role.findUnique({
      where: { id },
    });

    if (!existingRole) {
      return {
        statusCode: 404,
        data: null,
        msg: "Role not found",
      };
    }

    if (name && name.trim() !== existingRole.name) {
      const nameConflict = await prisma.role.findUnique({
        where: { name: name.trim() },
      });
      if (nameConflict) {
        return {
          statusCode: 400,
          data: null,
          msg: "Role with this name already exists",
        };
      }
    }

    if (permissionIds && permissionIds.length > 0) {
      const validPermissions = await prisma.permission.findMany({
        where: { id: { in: permissionIds } },
      });

      if (validPermissions.length !== permissionIds.length) {
        return {
          statusCode: 400,
          data: null,
          msg: "Some permission IDs are invalid",
        };
      }
    }
    const role = await prisma.$transaction(async (tx) => {
      const updatedRole = await tx.role.update({
        where: { id },
        data: {
          ...(name && { name: name.trim() }),
          ...(description !== undefined && {
            description: description?.trim() || null,
          }),
        },
      });

      if (permissionIds !== undefined) {
        await tx.rolePermission.deleteMany({
          where: { roleId: id },
        });
        if (permissionIds.length > 0) {
          await tx.rolePermission.createMany({
            data: permissionIds.map((permissionId) => ({
              roleId: id,
              permissionId,
            })),
            skipDuplicates: true,
          });
        }
      }
      return await tx.role.findUnique({
        where: { id },
        include: {
          permissions: {
            include: {
              permission: true,
            },
          },
        },
      });
    });

    return {
      statusCode: 200,
      data: role,
      msg: "Role updated successfully",
    };
  } catch (error) {
    return {
      statusCode: 500,
      data: null,
      msg: "Failed to update role",
    };
  }
};

export const roleDelete = async (id: number) => {
  try {
    const existingRole = await prisma.role.findUnique({
      where: { id },
      include: {
        permissions: {
          include: {
            permission: true,
          },
        },
      },
    });

    if (!existingRole) {
      return {
        statusCode: 404,
        data: null,
        msg: "Role not found",
      };
    }
    await prisma.role.delete({
      where: { id },
    });

    return {
      statusCode: 200,
      data: existingRole,
      msg: "Role deleted successfully",
    };
  } catch (error) {
    return {
      statusCode: 500,
      data: null,
      msg: "Failed to delete role",
    };
  }
};
