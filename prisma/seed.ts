import { PrismaClient, Resource, Action } from "@prisma/client";
import bcrypt from "bcrypt";

const prisma = new PrismaClient();

type PermissionRecord = {
  id: number;
  resource: Resource;
  action: Action;
  subject: string;
  description: string | null;
};

const VIEW_CREATE_UPDATE_ACTIONS: Action[] = [
  Action.VIEW,
  Action.CREATE,
  Action.UPDATE,
];

const VIEW_UPDATE_ACTIONS: Action[] = [Action.VIEW, Action.UPDATE];

async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10);
}

async function assignPermissions(
  roleId: number,
  perms: PermissionRecord[],
): Promise<void> {
  for (const permission of perms) {
    await prisma.rolePermission.upsert({
      where: { roleId_permissionId: { roleId, permissionId: permission.id } },
      update: {},
      create: { roleId, permissionId: permission.id },
    });
  }
}

async function syncPermissions(
  roleId: number,
  perms: PermissionRecord[],
): Promise<void> {
  const permissionIds = perms.map((permission) => permission.id);

  await prisma.rolePermission.deleteMany({
    where: {
      roleId,
      ...(permissionIds.length
        ? { permissionId: { notIn: permissionIds } }
        : {}),
    },
  });

  await assignPermissions(roleId, perms);
}

async function upsertPermissionByValue(params: {
  resource: Resource;
  action: Action;
  subject?: string;
  description: string;
}): Promise<PermissionRecord> {
  const subject = params.subject ?? "";

  const existingByCombo = await prisma.permission.findUnique({
    where: {
      resource_action_subject: {
        resource: params.resource,
        action: params.action,
        subject,
      },
    },
  });

  if (existingByCombo) {
    return prisma.permission.update({
      where: { id: existingByCombo.id },
      data: { description: params.description },
    });
  }

  const existingByDescription = await prisma.permission.findFirst({
    where: { description: params.description },
    orderBy: { id: "asc" },
  });

  if (existingByDescription) {
    return prisma.permission.update({
      where: { id: existingByDescription.id },
      data: {
        resource: params.resource,
        action: params.action,
        subject,
        description: params.description,
      },
    });
  }

  return prisma.permission.create({
    data: {
      resource: params.resource,
      action: params.action,
      subject,
      description: params.description,
    },
  });
}

const normalizePermissionSubject = (value: string) =>
  String(value ?? "")
    .trim()
    .toUpperCase()
    .replace(/[\s_-]+/g, "_");

const buildRoutePermissionSubject = (route: string, method: string) =>
  `${String(method ?? "")
    .trim()
    .toUpperCase()}_${String(route ?? "")
    .trim()
    .replace(/^\/+/, "")
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toUpperCase()}`;

const buildRoleScopedUserPermissions = (
  roles: Array<{ name: string }>,
): Array<{
  route: string;
  method: string;
  resource: Resource;
  action: Action;
  subject: string;
  description: string;
}> =>
  roles.flatMap((role) => {
    const roleLabel = String(role.name ?? "")
      .trim()
      .toUpperCase();
    const subject = normalizePermissionSubject(roleLabel);

    return [
      {
        route: `/admin/user?role=${subject}`,
        method: "GET",
        resource: Resource.USER,
        action: Action.VIEW,
        subject,
        description: `View ${roleLabel} user list`,
      },
      {
        route: `/admin/user?role=${subject}`,
        method: "POST",
        resource: Resource.USER,
        action: Action.CREATE,
        subject,
        description: `Create ${roleLabel} user`,
      },
      {
        route: `/admin/user/${subject}/:id`,
        method: "PUT",
        resource: Resource.USER,
        action: Action.UPDATE,
        subject,
        description: `Update ${roleLabel} user`,
      },
    ];
  });

const REMOVED_PERMISSION_DESCRIPTIONS = new Set([
  "Update sub-category status",
  "Bulk create farmers from file",
  "Bulk create farmers from filem",
  "Import PP JSON file",
  "Import employee IDs JSON",
  "Import employee IDs JSON file",
  "Send delete account OTP",
  "Verify delete account OTP",
  "Upload order address CSV",
  "Preview order CSV",
  "Import retailer order CSV",
  "Import PP order CSV",
  "Import farmer order CSV",
  "Login to Ekart",
]);

const routePermissions: {
  route: string;
  method: string;
  resource: Resource;
  action: Action;
  subject?: string;
  description: string;
}[] = [
  // ─── CATEGORY ───────────────────────────────────────────────────────────────
  {
    route: "/admin/category",
    method: "GET",
    resource: Resource.CATEGORY,
    action: Action.VIEW,
    description: "View category list",
  },
  {
    route: "/admin/category",
    method: "POST",
    resource: Resource.CATEGORY,
    action: Action.CREATE,
    description: "Create category",
  },
  {
    route: "/admin/category/:id",
    method: "PUT",
    resource: Resource.CATEGORY,
    action: Action.UPDATE,
    description: "Update category",
  },
  {
    route: "/admin/category/:id/status",
    method: "PATCH",
    resource: Resource.CATEGORY,
    action: Action.UPDATE,
    description: "Update category status",
  },
  {
    route: "/admin/category/sub-category",
    method: "GET",
    resource: Resource.CATEGORY,
    action: Action.VIEW,
    description: "View sub-category list",
  },
  {
    route: "/admin/category/sub-category",
    method: "POST",
    resource: Resource.CATEGORY,
    action: Action.CREATE,
    description: "Create sub-category",
  },
  {
    route: "/admin/category/sub-category/:id",
    method: "PUT",
    resource: Resource.CATEGORY,
    action: Action.UPDATE,
    description: "Update sub-category",
  },
  {
    route: "/admin/category/sub-category/:id/status",
    method: "PATCH",
    resource: Resource.CATEGORY,
    action: Action.UPDATE,
    description: "Update sub-category status",
  },
  // ─── BRAND ──────────────────────────────────────────────────────────────────
  {
    route: "/admin/brand",
    method: "GET",
    resource: Resource.BRAND,
    action: Action.VIEW,
    description: "View brand list",
  },
  {
    route: "/admin/brand",
    method: "POST",
    resource: Resource.BRAND,
    action: Action.CREATE,
    description: "Create brand",
  },
  {
    route: "/admin/brand/:id",
    method: "PUT",
    resource: Resource.BRAND,
    action: Action.UPDATE,
    description: "Update brand",
  },
  {
    route: "/admin/brand/:id/status",
    method: "PATCH",
    resource: Resource.BRAND,
    action: Action.UPDATE,
    description: "Update brand status",
  },

  // ─── ATTRIBUTE ──────────────────────────────────────────────────────────────
  {
    route: "/admin/attribute",
    method: "GET",
    resource: Resource.ATTRIBUTE,
    action: Action.VIEW,
    description: "View attribute list",
  },
  {
    route: "/admin/attribute",
    method: "POST",
    resource: Resource.ATTRIBUTE,
    action: Action.CREATE,
    description: "Create attribute",
  },
  {
    route: "/admin/attribute/:id",
    method: "PUT",
    resource: Resource.ATTRIBUTE,
    action: Action.UPDATE,
    description: "Update attribute",
  },
  {
    route: "/admin/attribute/value",
    method: "GET",
    resource: Resource.ATTRIBUTE,
    action: Action.VIEW,
    description: "View attribute values",
  },
  {
    route: "/admin/attribute/value",
    method: "POST",
    resource: Resource.ATTRIBUTE,
    action: Action.CREATE,
    description: "Create attribute value",
  },
  {
    route: "/admin/attribute/value/:id",
    method: "PUT",
    resource: Resource.ATTRIBUTE,
    action: Action.UPDATE,
    description: "Update attribute value",
  },

  // ─── CROP ───────────────────────────────────────────────────────────────────
  {
    route: "/admin/crop",
    method: "GET",
    resource: Resource.CROP,
    action: Action.VIEW,
    description: "View crop list",
  },
  {
    route: "/admin/crop",
    method: "POST",
    resource: Resource.CROP,
    action: Action.CREATE,
    description: "Create crop",
  },
  {
    route: "/admin/crop/:id",
    method: "PUT",
    resource: Resource.CROP,
    action: Action.UPDATE,
    description: "Update crop",
  },
  {
    route: "/admin/crop/:id/status",
    method: "PATCH",
    resource: Resource.CROP,
    action: Action.UPDATE,
    description: "Update crop status",
  },
  {
    route: "/admin/crop/stage-master",
    method: "GET",
    resource: Resource.CROP,
    action: Action.VIEW,
    description: "View crop stage master",
  },
  {
    route: "/admin/crop/stage-master",
    method: "POST",
    resource: Resource.CROP,
    action: Action.CREATE,
    description: "Create crop stage master",
  },
  {
    route: "/admin/crop/stage-master/update",
    method: "PUT",
    resource: Resource.CROP,
    action: Action.UPDATE,
    description: "Update crop stage master",
  },

  // ─── DISEASE ────────────────────────────────────────────────────────────────
  {
    route: "/admin/disease",
    method: "GET",
    resource: Resource.DISEASE,
    action: Action.VIEW,
    description: "View disease list",
  },
  {
    route: "/admin/disease",
    method: "POST",
    resource: Resource.DISEASE,
    action: Action.CREATE,
    description: "Create new disease",
  },
  {
    route: "/admin/disease/:id",
    method: "PUT",
    resource: Resource.DISEASE,
    action: Action.UPDATE,
    description: "Update disease",
  },
  {
    route: "/admin/disease/:id",
    method: "DELETE",
    resource: Resource.DISEASE,
    action: Action.DELETE,
    description: "Delete disease",
  },
  {
    route: "/admin/disease/:id/status",
    method: "PATCH",
    resource: Resource.DISEASE,
    action: Action.UPDATE,
    description: "Update disease status",
  },

  // ─── USER ───────────────────────────────────────────────────────────────────
  {
    route: "/admin/user",
    method: "GET",
    resource: Resource.USER,
    action: Action.VIEW,
    description: "View user list",
  },
  {
    route: "/admin/user",
    method: "POST",
    resource: Resource.USER,
    action: Action.CREATE,
    description: "Create user/farmer",
  },
  {
    route: "/admin/user/:id",
    method: "PUT",
    resource: Resource.USER,
    action: Action.UPDATE,
    description: "Update user/farmer",
  },
  {
    route: "/admin/user/farmer/:id",
    method: "GET",
    resource: Resource.USER,
    action: Action.VIEW,
    description: "View farmer details",
  },
  {
    route: "/admin/user/top-farmers",
    method: "GET",
    resource: Resource.USER,
    action: Action.VIEW,
    description: "View top farmers",
  },
  {
    route: "/admin/user/:id/recent-log",
    method: "GET",
    resource: Resource.USER,
    action: Action.VIEW,
    description: "View recent user call logs",
  },
  {
    route: "/admin/user/:id/recent-log-exotel",
    method: "GET",
    resource: Resource.USER,
    action: Action.VIEW,
    description: "View recent user exotel logs",
  },
  {
    route: "/admin/user/bulk-create-file",
    method: "POST",
    resource: Resource.USER,
    action: Action.CREATE,
    description: "Bulk create farmers from file",
  },
  {
    route: "/admin/user/bulk-create",
    method: "POST",
    resource: Resource.USER,
    action: Action.CREATE,
    description: "Bulk create farmers",
  },
  {
    route: "/admin/user/verify/:id",
    method: "PATCH",
    resource: Resource.USER,
    action: Action.UPDATE,
    description: "Verify user",
  },
  {
    route: "/admin/user/assign-telecaller",
    method: "POST",
    resource: Resource.USER,
    action: Action.UPDATE,
    description: "Assign telecaller to user",
  },
  {
    route: "/admin/user/dpp-list",
    method: "GET",
    resource: Resource.USER,
    action: Action.VIEW,
    description: "View delivery partner list",
  },
  {
    route: "/admin/user/dpp/:id/approve",
    method: "PATCH",
    resource: Resource.USER,
    action: Action.UPDATE,
    description: "Approve delivery partner",
  },
  {
    route: "/admin/user/dpp/:id/disapprove",
    method: "PATCH",
    resource: Resource.USER,
    action: Action.UPDATE,
    description: "Disapprove delivery partner",
  },
  {
    route: "/admin/user/partner",
    method: "GET",
    resource: Resource.USER,
    action: Action.VIEW,
    description: "View partners",
  },
  {
    route: "/admin/user/partner",
    method: "POST",
    resource: Resource.USER,
    action: Action.CREATE,
    description: "Create partner",
  },
  {
    route: "/admin/user/partner/:id",
    method: "PUT",
    resource: Resource.USER,
    action: Action.UPDATE,
    description: "Update partner",
  },
  {
    route: "/admin/user/partner/:id/info",
    method: "GET",
    resource: Resource.USER,
    action: Action.VIEW,
    description: "View partner info",
  },
  {
    route: "/admin/user/partner/import-pp-json",
    method: "POST",
    resource: Resource.USER,
    action: Action.CREATE,
    description: "Import PP JSON",
  },
  {
    route: "/admin/user/partner/import-pp-json-file",
    method: "POST",
    resource: Resource.USER,
    action: Action.CREATE,
    description: "Import PP JSON file",
  },
  {
    route: "/admin/user/employee/import-json",
    method: "POST",
    resource: Resource.USER,
    action: Action.UPDATE,
    description: "Import employee IDs JSON",
  },
  {
    route: "/admin/user/employee/import-json-file",
    method: "POST",
    resource: Resource.USER,
    action: Action.UPDATE,
    description: "Import employee IDs JSON file",
  },
  {
    route: "/admin/user/delivery-partner",
    method: "POST",
    resource: Resource.USER,
    action: Action.CREATE,
    description: "Create delivery partner",
  },
  {
    route: "/admin/delete-account/send-otp",
    method: "POST",
    resource: Resource.USER,
    action: Action.UPDATE,
    description: "Send delete account OTP",
  },
  {
    route: "/admin/delete-account/verify-otp",
    method: "POST",
    resource: Resource.USER,
    action: Action.DELETE,
    description: "Verify delete account OTP",
  },

  // ─── ADDRESS ────────────────────────────────────────────────────────────────
  {
    route: "/admin/address/state",
    method: "GET",
    resource: Resource.ADDRESS,
    action: Action.VIEW,
    description: "View state list",
  },
  {
    route: "/admin/address",
    method: "GET",
    resource: Resource.ADDRESS,
    action: Action.VIEW,
    description: "View address list",
  },
  {
    route: "/admin/address",
    method: "POST",
    resource: Resource.ADDRESS,
    action: Action.CREATE,
    description: "Create address",
  },
  {
    route: "/admin/address",
    method: "PUT",
    resource: Resource.ADDRESS,
    action: Action.UPDATE,
    description: "Update address",
  },
  {
    route: "/admin/address/:id",
    method: "DELETE",
    resource: Resource.ADDRESS,
    action: Action.DELETE,
    description: "Delete address",
  },
  {
    route: "/admin/user/address",
    method: "GET",
    resource: Resource.ADDRESS,
    action: Action.VIEW,
    description: "View user address",
  },
  {
    route: "/admin/user/address",
    method: "POST",
    resource: Resource.ADDRESS,
    action: Action.CREATE,
    description: "Create user address",
  },
  {
    route: "/admin/user/address/:id",
    method: "PUT",
    resource: Resource.ADDRESS,
    action: Action.UPDATE,
    description: "Update user address",
  },
  {
    route: "/admin/user/address/:id",
    method: "DELETE",
    resource: Resource.ADDRESS,
    action: Action.DELETE,
    description: "Delete user address",
  },
  {
    route: "/admin/user/address/delete/:id",
    method: "DELETE",
    resource: Resource.ADDRESS,
    action: Action.DELETE,
    description: "Delete user address by route",
  },

  // ─── BUSINESS_LOCATION ──────────────────────────────────────────────────────
  {
    route: "/admin/business-location",
    method: "GET",
    resource: Resource.BUSINESS_LOCATION,
    action: Action.VIEW,
    description: "View business locations",
  },
  {
    route: "/admin/business-location/:id",
    method: "GET",
    resource: Resource.BUSINESS_LOCATION,
    action: Action.VIEW,
    description: "View business location detail",
  },
  {
    route: "/admin/business-location",
    method: "POST",
    resource: Resource.BUSINESS_LOCATION,
    action: Action.CREATE,
    description: "Create business location",
  },
  {
    route: "/admin/business-location/:id",
    method: "PUT",
    resource: Resource.BUSINESS_LOCATION,
    action: Action.UPDATE,
    description: "Update business location",
  },
  {
    route: "/admin/business-location/:id",
    method: "DELETE",
    resource: Resource.BUSINESS_LOCATION,
    action: Action.DELETE,
    description: "Delete business location",
  },

  // ─── PRODUCT ────────────────────────────────────────────────────────────────
  {
    route: "/admin/product",
    method: "GET",
    resource: Resource.PRODUCT,
    action: Action.VIEW,
    description: "View product list",
  },
  {
    route: "/admin/product",
    method: "POST",
    resource: Resource.PRODUCT,
    action: Action.CREATE,
    description: "Create product",
  },
  {
    route: "/admin/product/:id",
    method: "GET",
    resource: Resource.PRODUCT,
    action: Action.VIEW,
    description: "View product details",
  },
  {
    route: "/admin/product/:id",
    method: "PUT",
    resource: Resource.PRODUCT,
    action: Action.UPDATE,
    description: "Update product",
  },
  {
    route: "/admin/product/:id/status",
    method: "PATCH",
    resource: Resource.PRODUCT,
    action: Action.UPDATE,
    description: "Update product status",
  },
  {
    route: "/admin/product/odoo/warehouses",
    method: "GET",
    resource: Resource.PRODUCT,
    action: Action.VIEW,
    description: "View Odoo warehouses",
  },
  {
    route: "/admin/product/variant-inventory",
    method: "GET",
    resource: Resource.PRODUCT,
    action: Action.VIEW,
    description: "View variant inventory",
  },
  {
    route: "/admin/product/variant-inventory",
    method: "POST",
    resource: Resource.PRODUCT,
    action: Action.CREATE,
    description: "Create variant inventory",
  },

  // ─── MEDIA ──────────────────────────────────────────────────────────────────
  {
    route: "/admin/media",
    method: "GET",
    resource: Resource.MEDIA,
    action: Action.VIEW,
    description: "View media list",
  },
  {
    route: "/admin/media/create",
    method: "POST",
    resource: Resource.MEDIA,
    action: Action.CREATE,
    description: "Upload media files",
  },
  {
    route: "/admin/media/delete-multiple-image",
    method: "POST",
    resource: Resource.MEDIA,
    action: Action.DELETE,
    description: "Soft delete multiple media",
  },

  // ─── ROLE ───────────────────────────────────────────────────────────────────
  {
    route: "/admin/role-and-permission/roles",
    method: "GET",
    resource: Resource.ROLE,
    action: Action.VIEW,
    description: "View roles list",
  },
  {
    route: "/admin/role-and-permission/roles",
    method: "POST",
    resource: Resource.ROLE,
    action: Action.CREATE,
    description: "Create new role",
  },
  {
    route: "/admin/role-and-permission/roles/:id",
    method: "PUT",
    resource: Resource.ROLE,
    action: Action.UPDATE,
    description: "Update role",
  },
  {
    route: "/admin/role-and-permission/roles/:id",
    method: "DELETE",
    resource: Resource.ROLE,
    action: Action.DELETE,
    description: "Delete role",
  },

  // ─── PERMISSION ─────────────────────────────────────────────────────────────
  {
    route: "/admin/role-and-permission/permission",
    method: "GET",
    resource: Resource.PERMISSION,
    action: Action.VIEW,
    description: "View permission list",
  },
  {
    route: "/admin/role-and-permission/remove-and-add-permission",
    method: "POST",
    resource: Resource.PERMISSION,
    action: Action.UPDATE,
    description: "Assign/remove permissions from role",
  },

  // ─── ORDER ──────────────────────────────────────────────────────────────────
  {
    route: "/admin/order/list",
    method: "GET",
    resource: Resource.ORDER,
    action: Action.VIEW,
    description: "View order list",
  },
  {
    route: "/admin/order/lookup",
    method: "GET",
    resource: Resource.ORDER,
    action: Action.VIEW,
    description: "Lookup order by id or code",
  },
  {
    route: "/admin/order/export",
    method: "GET",
    resource: Resource.ORDER,
    action: Action.VIEW,
    description: "Export orders",
  },
  {
    route: "/admin/order/details/:id",
    method: "GET",
    resource: Resource.ORDER,
    action: Action.VIEW,
    description: "View order details",
  },
  {
    route: "/admin/order/farmer/:userId/details",
    method: "GET",
    resource: Resource.ORDER,
    action: Action.VIEW,
    description: "View farmer order details",
  },
  {
    route: "/admin/order/direct-create",
    method: "POST",
    resource: Resource.ORDER,
    action: Action.CREATE,
    description: "Create direct order",
  },
  {
    route: "/admin/order/:id/sync-to-odoo",
    method: "POST",
    resource: Resource.ORDER,
    action: Action.CREATE,
    description: "Sync order to Odoo",
  },
  {
    route: "/admin/order/bulk-create-file",
    method: "POST",
    resource: Resource.ORDER,
    action: Action.CREATE,
    description: "Bulk create orders from file",
  },
  {
    route: "/admin/order/upload-address",
    method: "POST",
    resource: Resource.ORDER,
    action: Action.CREATE,
    description: "Upload order address CSV",
  },
  {
    route: "/admin/order/preview-csv",
    method: "POST",
    resource: Resource.ORDER,
    action: Action.VIEW,
    description: "Preview order CSV",
  },
  {
    route: "/admin/order/import-retailer-csv",
    method: "POST",
    resource: Resource.ORDER,
    action: Action.CREATE,
    description: "Import retailer order CSV",
  },
  {
    route: "/admin/order/import-pp-orders-csv",
    method: "POST",
    resource: Resource.ORDER,
    action: Action.CREATE,
    description: "Import PP order CSV",
  },
  {
    route: "/admin/order/import-farmer-orders-csv",
    method: "POST",
    resource: Resource.ORDER,
    action: Action.CREATE,
    description: "Import farmer order CSV",
  },
  {
    route: "/admin/order/ekart/login",
    method: "POST",
    resource: Resource.ORDER,
    action: Action.CREATE,
    description: "Login to Ekart",
  },
  {
    route: "/admin/order/ekart/create-shipment",
    method: "POST",
    resource: Resource.ORDER_MANIFEST,
    action: Action.CREATE,
    description: "Create order manifest",
  },
  {
    route: "/admin/order/ekart/cancel-shipment",
    method: "POST",
    resource: Resource.ORDER,
    action: Action.CREATE,
    description: "Cancel Ekart shipment",
  },
  {
    route: "/admin/order/ekart/download-label",
    method: "POST",
    resource: Resource.ORDER_MANIFEST,
    action: Action.VIEW,
    description: "View order manifest",
  },
  {
    route: "/admin/order/calculate",
    method: "POST",
    resource: Resource.ORDER,
    action: Action.VIEW,
    description: "Calculate order amount",
  },
  {
    route: "/admin/order/update-status",
    method: "POST",
    resource: Resource.ORDER_DELIVERY,
    action: Action.CREATE,
    description: "Mark order delivered",
  },
  {
    route: "/admin/order/update-business-location",
    method: "POST",
    resource: Resource.ORDER,
    action: Action.CREATE,
    description: "Update order business location",
  },
  {
    route: "/admin/order/confirm/:id",
    method: "POST",
    resource: Resource.ORDER_CONFIRM,
    action: Action.CREATE,
    description: "Confirm order",
  },
  {
    route: "/admin/order/cancel/:id",
    method: "POST",
    resource: Resource.ORDER_CANCEL,
    action: Action.CREATE,
    description: "Cancel order",
  },

  // ─── COUPON ─────────────────────────────────────────────────────────────────
  {
    route: "/admin/coupon/validate",
    method: "GET",
    resource: Resource.COUPON,
    action: Action.VIEW,
    description: "Validate coupon",
  },
  {
    route: "/admin/coupon",
    method: "GET",
    resource: Resource.COUPON,
    action: Action.VIEW,
    description: "View coupons",
  },
  {
    route: "/admin/coupon",
    method: "POST",
    resource: Resource.COUPON,
    action: Action.CREATE,
    description: "Create coupon",
  },
  {
    route: "/admin/coupon/:id",
    method: "GET",
    resource: Resource.COUPON,
    action: Action.VIEW,
    description: "View coupon detail",
  },
  {
    route: "/admin/coupon/:id",
    method: "PUT",
    resource: Resource.COUPON,
    action: Action.UPDATE,
    description: "Update coupon",
  },
  {
    route: "/admin/coupon/:id",
    method: "DELETE",
    resource: Resource.COUPON,
    action: Action.DELETE,
    description: "Delete coupon",
  },

  // ─── SHIPPING ───────────────────────────────────────────────────────────────
  {
    route: "/admin/shipping/resolve",
    method: "GET",
    resource: Resource.SHIPPING,
    action: Action.VIEW,
    description: "Resolve shipping charge",
  },
  {
    route: "/admin/shipping",
    method: "GET",
    resource: Resource.SHIPPING,
    action: Action.VIEW,
    description: "View shipping charges",
  },
  {
    route: "/admin/shipping",
    method: "POST",
    resource: Resource.SHIPPING,
    action: Action.CREATE,
    description: "Create shipping charge",
  },
  {
    route: "/admin/shipping/:id",
    method: "GET",
    resource: Resource.SHIPPING,
    action: Action.VIEW,
    description: "View shipping charge detail",
  },
  {
    route: "/admin/shipping/:id",
    method: "PUT",
    resource: Resource.SHIPPING,
    action: Action.UPDATE,
    description: "Update shipping charge",
  },
  {
    route: "/admin/shipping/:id",
    method: "DELETE",
    resource: Resource.SHIPPING,
    action: Action.DELETE,
    description: "Delete shipping charge",
  },

  // ─── PEER_PARTNER ───────────────────────────────────────────────────────────
  {
    route: "/admin/peer-partner",
    method: "GET",
    resource: Resource.PEER_PARTNER,
    action: Action.VIEW,
    description: "View peer partners",
  },
  {
    route: "/admin/peer-partner/farmer-list",
    method: "GET",
    resource: Resource.PEER_PARTNER,
    action: Action.VIEW,
    description: "View peer partner farmer list",
  },
  {
    route: "/admin/peer-partner/all-meeting",
    method: "GET",
    resource: Resource.PEER_PARTNER,
    action: Action.VIEW,
    description: "View peer partner meetings",
  },

  // ─── TARGET ─────────────────────────────────────────────────────────────────
  {
    route: "/admin/target",
    method: "GET",
    resource: Resource.TARGET,
    action: Action.VIEW,
    description: "View targets",
  },
  {
    route: "/admin/target/:id",
    method: "GET",
    resource: Resource.TARGET,
    action: Action.VIEW,
    description: "View target detail",
  },
  {
    route: "/admin/target",
    method: "POST",
    resource: Resource.TARGET,
    action: Action.CREATE,
    description: "Create target",
  },
  {
    route: "/admin/target/:id",
    method: "PUT",
    resource: Resource.TARGET,
    action: Action.UPDATE,
    description: "Update target",
  },
  {
    route: "/admin/target/:id",
    method: "DELETE",
    resource: Resource.TARGET,
    action: Action.DELETE,
    description: "Delete target",
  },

  // ─── SCHEME ─────────────────────────────────────────────────────────────────
  {
    route: "/admin/scheme",
    method: "GET",
    resource: Resource.SCHEME,
    action: Action.VIEW,
    description: "View schemes",
  },
  {
    route: "/admin/scheme",
    method: "POST",
    resource: Resource.SCHEME,
    action: Action.CREATE,
    description: "Create scheme",
  },
  {
    route: "/admin/scheme/:id",
    method: "PUT",
    resource: Resource.SCHEME,
    action: Action.UPDATE,
    description: "Update scheme",
  },
  {
    route: "/admin/scheme/:id",
    method: "DELETE",
    resource: Resource.SCHEME,
    action: Action.DELETE,
    description: "Delete scheme",
  },

  // ─── ACTIVITY ───────────────────────────────────────────────────────────────
  {
    route: "/admin/activity/feed-list",
    method: "GET",
    resource: Resource.ACTIVITY,
    action: Action.VIEW,
    description: "View admin feed list",
  },
  {
    route: "/admin/activity/kranti",
    method: "GET",
    resource: Resource.ACTIVITY,
    action: Action.VIEW,
    description: "View kranti activity",
  },
  {
    route: "/admin/activity/cart-list",
    method: "GET",
    resource: Resource.ACTIVITY,
    action: Action.VIEW,
    description: "View cart activity",
  },
  {
    route: "/admin/activity/feed-delete/:id",
    method: "DELETE",
    resource: Resource.ACTIVITY,
    action: Action.DELETE,
    description: "Delete feed from admin",
  },

  // ─── CAMPAIGN ───────────────────────────────────────────────────────────────
  {
    route: "/admin/campaign",
    method: "GET",
    resource: Resource.CAMPAIGN,
    action: Action.VIEW,
    description: "View campaigns",
  },
  {
    route: "/admin/campaign",
    method: "POST",
    resource: Resource.CAMPAIGN,
    action: Action.CREATE,
    description: "Create campaign",
  },
  {
    route: "/admin/campaign/:id/upload-numbers",
    method: "POST",
    resource: Resource.CAMPAIGN,
    action: Action.UPDATE,
    description: "Upload campaign numbers",
  },

  // ─── FAQ ────────────────────────────────────────────────────────────────────
  {
    route: "/admin/faq",
    method: "GET",
    resource: Resource.FAQ,
    action: Action.VIEW,
    description: "View FAQs",
  },
  {
    route: "/admin/faq",
    method: "POST",
    resource: Resource.FAQ,
    action: Action.CREATE,
    description: "Create FAQ",
  },
  {
    route: "/admin/faq",
    method: "PUT",
    resource: Resource.FAQ,
    action: Action.UPDATE,
    description: "Update FAQ",
  },
  {
    route: "/admin/faq",
    method: "DELETE",
    resource: Resource.FAQ,
    action: Action.DELETE,
    description: "Delete FAQ",
  },
  {
    route: "/admin/faq/question-answer",
    method: "GET",
    resource: Resource.FAQ,
    action: Action.VIEW,
    description: "View question answers",
  },
  {
    route: "/admin/faq/question-answer",
    method: "POST",
    resource: Resource.FAQ,
    action: Action.CREATE,
    description: "Create question answer",
  },
  {
    route: "/admin/faq/question-answer",
    method: "PUT",
    resource: Resource.FAQ,
    action: Action.UPDATE,
    description: "Update question answer",
  },
  {
    route: "/admin/faq/question-answer",
    method: "DELETE",
    resource: Resource.FAQ,
    action: Action.DELETE,
    description: "Delete question answer",
  },

  // ─── DASHBOARD ──────────────────────────────────────────────────────────────
  {
    route: "/admin/dashboard",
    method: "GET",
    resource: Resource.DASHBOARD,
    action: Action.VIEW,
    description: "View admin dashboard",
  },
  {
    route: "/admin/dashboard/product-stock-by-location",
    method: "POST",
    resource: Resource.PRODUCT,
    action: Action.VIEW,
    description: "View product stock by location",
  },

  // ─── RAZORPAY ───────────────────────────────────────────────────────────────
  {
    route: "/admin/razorpay-qr/webhook",
    method: "POST",
    resource: Resource.RAZORPAY,
    action: Action.UPDATE,
    description: "Handle Razorpay QR webhook",
  },
  {
    route: "/admin/razorpay-qr/create",
    method: "POST",
    resource: Resource.RAZORPAY,
    action: Action.CREATE,
    description: "Create Razorpay QR link",
  },
  {
    route: "/admin/razorpay-qr/refresh",
    method: "POST",
    resource: Resource.RAZORPAY,
    action: Action.UPDATE,
    description: "Refresh Razorpay QR link",
  },

  // ─── LMD ────────────────────────────────────────────────────────────────────
  {
    route: "/admin/lmd/dashboard",
    method: "GET",
    resource: Resource.LMD,
    action: Action.VIEW,
    description: "View LMD dashboard",
  },
  {
    route: "/admin/lmd/order-detail",
    method: "GET",
    resource: Resource.LMD,
    action: Action.VIEW,
    description: "View LMD order detail",
  },
  {
    route: "/admin/lmd/settlements",
    method: "GET",
    resource: Resource.LMD,
    action: Action.VIEW,
    description: "View LMD settlements",
  },
  {
    route: "/admin/lmd/settlement-list",
    method: "GET",
    resource: Resource.LMD,
    action: Action.VIEW,
    description: "View LMD settlement list",
  },
  {
    route: "/admin/lmd/deliveries",
    method: "GET",
    resource: Resource.LMD,
    action: Action.VIEW,
    description: "View LMD deliveries overview",
  },
  {
    route: "/admin/lmd/deliveries-list",
    method: "GET",
    resource: Resource.LMD,
    action: Action.VIEW,
    description: "View LMD deliveries list",
  },
  {
    route: "/admin/lmd/update-settlement-status",
    method: "POST",
    resource: Resource.LMD,
    action: Action.UPDATE,
    description: "Update LMD settlement status",
  },

  // ─── FACEBOOK ───────────────────────────────────────────────────────────────
  {
    route: "/admin/facebook/ads",
    method: "GET",
    resource: Resource.FACEBOOK,
    action: Action.VIEW,
    description: "View Facebook ads",
  },
  {
    route: "/admin/facebook/leads",
    method: "GET",
    resource: Resource.FACEBOOK,
    action: Action.VIEW,
    description: "View Facebook leads",
  },
  {
    route: "/admin/facebook/leads",
    method: "GET",
    resource: Resource.FACEBOOK,
    action: Action.VIEW,
    subject: "ALL_LEADS",
    description: "View all Facebook leads",
  },
  {
    route: "/admin/facebook/leads",
    method: "GET",
    resource: Resource.FACEBOOK,
    action: Action.VIEW,
    subject: "OWN_LEADS",
    description: "View own Facebook leads",
  },
  {
    route: "/admin/facebook/token/latest",
    method: "GET",
    resource: Resource.FACEBOOK,
    action: Action.VIEW,
    description: "View latest Facebook token",
  },
  {
    route: "/admin/facebook/sync/status",
    method: "GET",
    resource: Resource.FACEBOOK,
    action: Action.VIEW,
    description: "View Facebook sync status",
  },
  {
    route: "/admin/facebook/sync/token",
    method: "POST",
    resource: Resource.FACEBOOK,
    action: Action.UPDATE,
    description: "Sync Facebook token",
  },
  {
    route: "/admin/facebook/sync/ads",
    method: "POST",
    resource: Resource.FACEBOOK,
    action: Action.UPDATE,
    description: "Sync Facebook ads",
  },
  {
    route: "/admin/facebook/sync/leads",
    method: "POST",
    resource: Resource.FACEBOOK,
    action: Action.UPDATE,
    description: "Sync Facebook leads",
  },
  {
    route: "/admin/facebook/sync/pipeline",
    method: "POST",
    resource: Resource.FACEBOOK,
    action: Action.UPDATE,
    description: "Sync Facebook pipeline",
  },

  // ─── IVR ────────────────────────────────────────────────────────────────────
  {
    route: "/admin/ivr/leads",
    method: "GET",
    resource: Resource.IVR,
    action: Action.VIEW,
    description: "View IVR leads",
  },
  {
    route: "/admin/ivr/leads",
    method: "GET",
    resource: Resource.IVR,
    action: Action.VIEW,
    subject: "OWN_LEADS",
    description: "View own IVR leads",
  },
  {
    route: "/admin/ivr/campaigns",
    method: "GET",
    resource: Resource.IVR,
    action: Action.VIEW,
    description: "View IVR campaigns",
  },
  {
    route: "/admin/ivr/orders/report",
    method: "GET",
    resource: Resource.IVR,
    action: Action.VIEW,
    description: "View IVR order report",
  },
  {
    route: "/admin/ivr/orders/summary",
    method: "GET",
    resource: Resource.IVR,
    action: Action.VIEW,
    description: "View IVR order summary",
  },
  {
    route: "/admin/ivr/leads/assign",
    method: "POST",
    resource: Resource.IVR,
    action: Action.UPDATE,
    description: "Assign IVR lead",
  },
  {
    route: "/admin/ivr/leads/bulk-assign",
    method: "POST",
    resource: Resource.IVR,
    action: Action.UPDATE,
    description: "Bulk assign IVR leads",
  },
  {
    route: "/admin/ivr/upload/numbers",
    method: "POST",
    resource: Resource.IVR,
    action: Action.CREATE,
    description: "Upload static IVR numbers",
  },
  {
    route: "/admin/ivr/upload/facebook-numbers",
    method: "POST",
    resource: Resource.IVR,
    action: Action.CREATE,
    description: "Upload Facebook IVR numbers",
  },
  {
    route: "/admin/ivr/upload/app-farmers-number",
    method: "POST",
    resource: Resource.IVR,
    action: Action.CREATE,
    description: "Upload app farmers IVR numbers",
  },
  {
    route: "/admin/ivr/upload/not-boarded-farmers-number",
    method: "POST",
    resource: Resource.IVR,
    action: Action.CREATE,
    description: "Upload not boarded farmers IVR numbers",
  },
  {
    route: "/admin/ivr/upload/top-farmers-numbers",
    method: "POST",
    resource: Resource.IVR,
    action: Action.CREATE,
    description: "Upload top farmers IVR numbers",
  },
  {
    route: "/admin/ivr/upload/dpp-farmer-on-board-static-ivr",
    method: "POST",
    resource: Resource.IVR,
    action: Action.CREATE,
    description: "Upload DPP farmer onboard IVR numbers",
  },

  // ─── NOTIFICATION ───────────────────────────────────────────────────────────
  {
    route: "/admin/broadcast-notification",
    method: "POST",
    resource: Resource.NOTIFICATION,
    action: Action.CREATE,
    description: "Broadcast notification",
  },
];

async function main() {
  // ─── Roles ───────────────────────────────────────────────────────────────────
  console.log("Seeding roles...");

  const [
    superAdminRole,
    bsoRole,
    dsoRole,
    farmerRole,
    ppRole,
    agronomistRole,
    lmdRole,
    darkStoreRole,
  ] = await Promise.all([
    prisma.role.upsert({
      where: { name: "SUPERADMIN" },
      update: {},
      create: {
        name: "SUPERADMIN",
        description: "Super Admin with full system access",
      },
    }),
    prisma.role.upsert({
      where: { name: "BSO" },
      update: {},
      create: { name: "BSO", description: "BSO with management access" },
    }),
    prisma.role.upsert({
      where: { name: "DSO" },
      update: {},
      create: {
        name: "DSO",
        description: "DSO with limited operational access",
      },
    }),
    prisma.role.upsert({
      where: { name: "FARMER" },
      update: {},
      create: { name: "FARMER", description: "Farmer with basic access" },
    }),
    prisma.role.upsert({
      where: { name: "PP" },
      update: {},
      create: { name: "PP", description: "PP with partial operational access" },
    }),
    prisma.role.upsert({
      where: { name: "AGRONOMIST" },
      update: {},
      create: {
        name: "AGRONOMIST",
        description: "Agronomist with limited access",
      },
    }),
    prisma.role.upsert({
      where: { name: "LMD" },
      update: {},
      create: { name: "LMD", description: "LMD with operational access" },
    }),
    prisma.role.upsert({
      where: { name: "DARK STORE" },
      update: {},
      create: {
        name: "DARK STORE",
        description: "Dark Store with inventory access",
      },
    }),
  ]);

  console.log("Roles seeded.");

  // ─── Permissions ─────────────────────────────────────────────────────────────
  console.log("Seeding route-based permissions...");

  const removedDescriptions = Array.from(REMOVED_PERMISSION_DESCRIPTIONS);
  if (removedDescriptions.length > 0) {
    await prisma.permission.deleteMany({
      where: {
        description: {
          in: removedDescriptions,
        },
      },
    });
  }

  const seenCombos = new Set<string>();
  const routeBasedPermissions: PermissionRecord[] = [];

  for (const rp of routePermissions) {
    if (REMOVED_PERMISSION_DESCRIPTIONS.has(String(rp.description ?? ""))) {
      continue;
    }
    const subject =
      rp.subject ?? buildRoutePermissionSubject(rp.route, rp.method);
    const key = `${rp.resource}_${rp.action}_${subject}`;
    if (!seenCombos.has(key)) {
      seenCombos.add(key);
      const perm = await upsertPermissionByValue({
        resource: rp.resource,
        action: rp.action,
        subject,
        description: rp.description,
      });
      routeBasedPermissions.push(perm);
    }
  }

  console.log("Seeding remaining permissions...");

  const roleScopedUserPermissions = buildRoleScopedUserPermissions([
    superAdminRole,
    bsoRole,
    dsoRole,
    farmerRole,
    ppRole,
    agronomistRole,
    lmdRole,
    darkStoreRole,
  ]);

  for (const rp of roleScopedUserPermissions) {
    const subject =
      rp.subject ?? buildRoutePermissionSubject(rp.route, rp.method);
    const key = `${rp.resource}_${rp.action}_${subject}`;
    if (!seenCombos.has(key)) {
      seenCombos.add(key);
      const perm = await upsertPermissionByValue({
        resource: rp.resource,
        action: rp.action,
        subject,
        description: rp.description,
      });
      routeBasedPermissions.push(perm);
    }
  }

  const customOrderVisibilityPermissions: Array<{
    resource: Resource;
    action: Action;
    subject: string;
    description: string;
  }> = [
    {
      resource: Resource.ORDER,
      action: Action.VIEW,
      subject: "ALL_ORDERS",
      description: "View all orders",
    },
    {
      resource: Resource.ORDER,
      action: Action.VIEW,
      subject: "OWN_CREATED_ORDERS",
      description: "View own created orders",
    },
  ];

  for (const rp of customOrderVisibilityPermissions) {
    const key = `${rp.resource}_${rp.action}_${rp.subject}`;
    if (!seenCombos.has(key)) {
      seenCombos.add(key);
      const perm = await upsertPermissionByValue({
        resource: rp.resource,
        action: rp.action,
        subject: rp.subject,
        description: rp.description,
      });
      routeBasedPermissions.push(perm);
    }
  }

  const remainingPermissions: PermissionRecord[] = [];
  const restrictedResources = new Set<Resource>([
    Resource.USER,
    Resource.ROLE,
    Resource.PERMISSION,
    Resource.ROLEPERMISSION,
    Resource.CATEGORY,
    Resource.BRAND,
    Resource.ATTRIBUTE,
    Resource.CROP,
    Resource.PRODUCT,
    Resource.MEDIA,
    Resource.DISEASE,
    Resource.ORDER,
    Resource.ORDER_MANIFEST,
    Resource.ORDER_CONFIRM,
    Resource.ORDER_CANCEL,
    Resource.ORDER_DELIVERY,
    Resource.COUPON,
    Resource.SHIPPING,
    Resource.ADDRESS,
    Resource.BUSINESS_LOCATION,
    Resource.TARGET,
    Resource.SCHEME,
    Resource.CAMPAIGN,
    Resource.FAQ,
    Resource.ACTIVITY,
    Resource.PEER_PARTNER,
    Resource.LMD,
    Resource.FACEBOOK,
    Resource.IVR,
    Resource.RAZORPAY,
    Resource.DASHBOARD,
    Resource.NOTIFICATION,
  ]);

  for (const resource of Object.values(Resource)) {
    if (restrictedResources.has(resource)) {
      continue;
    }

    for (const action of Object.values(Action)) {
      const key = `${resource}_${action}_`;
      if (!seenCombos.has(key)) {
        seenCombos.add(key);
        const perm = await upsertPermissionByValue({
          resource,
          action,
          subject: "",
          description: `${action} on ${resource}`,
        });
        remainingPermissions.push(perm);
      }
    }
  }

  const allPermissions: PermissionRecord[] = [
    ...routeBasedPermissions,
    ...remainingPermissions,
  ];

console.log(`Total permissions seeded: ${allPermissions.length}`);

// ─── Role → Permission assignments ───────────────────────────────────────────
console.log("Assigning permissions to roles...");

// SUPERADMIN → sabkuch
await syncPermissions(superAdminRole.id, allPermissions);
console.log(
  "Permissions assigned. SUPERADMIN synced; other roles left unchanged.",
);

  // ─── Super Admin user ─────────────────────────────────────────────────────────
  console.log("Seeding super admin user...");

  const superAdminEmail =
    process.env.SEED_SUPERADMIN_EMAIL?.trim() || "superadmin@gramik.in";
  const superAdminPassword =
    process.env.SEED_SUPERADMIN_PASSWORD || "lens@gramik.in";

  const hashedPassword = await hashPassword(superAdminPassword);
  const existingAdmin = await prisma.user.findFirst({
    where: { email: superAdminEmail },
  });

  if (existingAdmin) {
    await prisma.user.update({
      where: { id: existingAdmin.id },
      data: { password: hashedPassword },
    });
    console.log("Super admin password updated.");
  } else {
    await prisma.user.create({
      data: {
        email: superAdminEmail,
        name: "Super Admin",
        password: hashedPassword,
        roleId: superAdminRole.id,
        status: "ACTIVE",
      },
    });
    console.log("Super admin user created.");
  }

  // ─── States ───────────────────────────────────────────────────────────────────
  console.log("Seeding states...");

  const states = [
    "Andhra Pradesh",
    "Arunachal Pradesh",
    "Assam",
    "Bihar",
    "Chhattisgarh",
    "Goa",
    "Gujarat",
    "Haryana",
    "Himachal Pradesh",
    "Jharkhand",
    "Jammu and Kashmir",
    "Karnataka",
    "Kerala",
    "Madhya Pradesh",
    "Maharashtra",
    "Manipur",
    "Meghalaya",
    "Mizoram",
    "Nagaland",
    "Odisha",
    "Punjab",
    "Rajasthan",
    "Sikkim",
    "Tamil Nadu",
    "Telangana",
    "Tripura",
    "Uttar Pradesh",
    "Uttarakhand",
    "West Bengal",
  ];

  await Promise.all(
    states.map((name) =>
      prisma.state.upsert({ where: { name }, update: {}, create: { name } }),
    ),
  );

  console.log(`${states.length} states seeded.`);
  console.log("✅ Seeding complete.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
