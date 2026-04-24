import { prisma } from "../prisma";

const USER_MENU_EXCLUDED_ROLES = new Set([
  "FARMER",
  "SUPERADMIN",
  "SUPER_ADMIN",
  "SUPER ADMIN",
]);

export type UserRoleAccessEntry = {
  roleId: number;
  roleName: string;
  view: boolean;
  create: boolean;
  update: boolean;
};

export type UserRoleAccessMap = Record<string, UserRoleAccessEntry>;

const normalizePermissionToken = (value: unknown) =>
  String(value ?? "")
    .trim()
    .toLowerCase();

const normalizeRoleName = (value: unknown) =>
  String(value ?? "")
    .trim()
    .toUpperCase();

const buildRoleScopedPermissionCandidates = (
  action: "view" | "create" | "update",
  roleName: string,
) => [
  `${action} ${roleName} user list`,
  `${action} ${roleName} user`,
  `${action} ${roleName}`,
  `${action} on ${roleName}`,
].map(normalizePermissionToken);

export const buildUserRoleAccessFromRoles = ({
  roleName,
  permissions,
  roles,
}: {
  roleName: string | null | undefined;
  permissions: string[];
  roles: Array<{ id: number; name: string }>;
}): UserRoleAccessMap => {
  const normalizedPermissions = new Set(
    permissions.map((permission) => normalizePermissionToken(permission)),
  );
  const currentRoleName = normalizeRoleName(roleName);
  const genericAccess = {
    view: normalizedPermissions.has(normalizePermissionToken("View user list")),
    create: normalizedPermissions.has(
      normalizePermissionToken("Create user/farmer"),
    ),
    update: normalizedPermissions.has(
      normalizePermissionToken("Update user/farmer"),
    ),
  };

  const allowedRoles = roles.filter(
    (role) => !USER_MENU_EXCLUDED_ROLES.has(normalizeRoleName(role.name)),
  );

  const roleAccess = allowedRoles.reduce((acc, role) => {
    const normalizedRole = normalizeRoleName(role.name);
    const scopedAccess = {
      view: buildRoleScopedPermissionCandidates("view", normalizedRole).some(
        (permission) => normalizedPermissions.has(permission),
      ),
      create: buildRoleScopedPermissionCandidates(
        "create",
        normalizedRole,
      ).some((permission) => normalizedPermissions.has(permission)),
      update: buildRoleScopedPermissionCandidates(
        "update",
        normalizedRole,
      ).some((permission) => normalizedPermissions.has(permission)),
    };

    acc[normalizedRole] = {
      roleId: role.id,
      roleName: role.name,
      view: scopedAccess.view,
      create: scopedAccess.create,
      update: scopedAccess.update,
    };

    return acc;
  }, {} as UserRoleAccessMap);

  const hasAnyScopedRule = Object.values(roleAccess).some(
    (access) => access.view || access.create || access.update,
  );

  if (!hasAnyScopedRule) {
    const isBroadAccessRole =
      currentRoleName === "ADMIN" ||
      currentRoleName === "SUPERADMIN" ||
      currentRoleName === "SUPER_ADMIN";

    Object.entries(roleAccess).forEach(([key, value]) => {
      const shouldApplyGeneric = isBroadAccessRole || key === currentRoleName;

      if (!shouldApplyGeneric) return;

      value.view = genericAccess.view;
      value.create = genericAccess.create;
      value.update = genericAccess.update;
    });
  } else {
    Object.values(roleAccess).forEach((value) => {
      value.view = value.view || genericAccess.view;
      value.create = value.create || genericAccess.create;
      value.update = value.update || genericAccess.update;
    });
  }

  return roleAccess;
};

export const buildUserRoleAccess = async ({
  roleName,
  permissions,
}: {
  roleName: string | null | undefined;
  permissions: string[];
}) => {
  const roles = await prisma.role.findMany({
    select: { id: true, name: true },
    orderBy: { id: "asc" },
  });

  return buildUserRoleAccessFromRoles({
    roleName,
    permissions,
    roles,
  });
};

export const getUserMenuRoles = (userRoleAccess: UserRoleAccessMap) =>
  Object.values(userRoleAccess).filter(
    (access) => access.view || access.create || access.update,
  );
