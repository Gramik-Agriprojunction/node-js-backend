import express from "express";
import {
  roleList,
  permissionList,
  removeAndAddPermission,
  createRole,
  updateRole,
  deleteRole,
} from "../../controllers/Admin/roleAndPermission.controller";
import { validateRoutePermission } from "../../middleware/auth.middleware";
const roleAndPermissionRoute = express.Router();

roleAndPermissionRoute.get(
  "/roles",
  validateRoutePermission("View roles list"),
  roleList,
);
roleAndPermissionRoute.post(
  "/roles",
  validateRoutePermission("Create new role"),
  createRole,
);
roleAndPermissionRoute.put(
  "/roles/:id",
  validateRoutePermission("Update role"),
  updateRole,
);
roleAndPermissionRoute.delete(
  "/roles/:id",
  validateRoutePermission("Delete role"),
  deleteRole,
);
roleAndPermissionRoute.get(
  "/permission",
  validateRoutePermission("View permission list"),
  permissionList,
);
roleAndPermissionRoute.post(
  "/remove-and-add-permission",
  validateRoutePermission("Assign/remove permissions from role"),
  removeAndAddPermission,
);

export default roleAndPermissionRoute;
