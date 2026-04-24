import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { prisma } from "../prisma";
import { JWT_SECRET } from "../services/auth.service";
import { apiResponse } from "../config/helper";
import { buildPermissionTokens } from "../utils/permissionTokens";

declare global {
  namespace Express {
    interface Request {
      user?: {
        userId: number;
        email?: any;
        roleId: number;
        role?: {
          id: number;
          name: string;
        };
        permissions?: string[];
      };
    }
  }
}

interface TokenPayload {
  userId: number;
  email: string;
  roleId: number;
  iat?: number;
}

type PermissionDescriptor = {
  description?: string;
  resource?: string;
  action?: string;
  subject?: string;
};

const normalizePermission = (value: string) => value.trim().toUpperCase();

export const hasPermission = (
  user: Express.Request["user"] | undefined,
  permission: string | PermissionDescriptor,
) => {
  const grantedPermissions = new Set(
    (user?.permissions ?? []).map((entry) => normalizePermission(entry)),
  );

  if (typeof permission === "string") {
    return grantedPermissions.has(normalizePermission(permission));
  }

  return buildPermissionTokens(permission).some((entry) =>
    grantedPermissions.has(normalizePermission(entry)),
  );
};

export const authenticate = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const authHeader = req.headers["authorization"];

    const token = authHeader && authHeader.split(" ")[1];

    if (!token) {
      return apiResponse(res, 401, null, "Access token is required");
    }

    const decoded = jwt.verify(token, JWT_SECRET) as TokenPayload;

    const user = await prisma.user.findUnique({
      where: { id: decoded.userId },
      select: {
        id: true,
        email: true,
        roleId: true,
        status: true,
        role: {
          select: {
            id: true,
            name: true,
            permissions: {
              include: {
                permission: true,
              },
            },
          },
        },
      },
    });

    if (!user) {
      return apiResponse(res, 403, null, "User not found");
    }

    if (user.status !== "ACTIVE") {
      return apiResponse(res, 403, null, "Your account is inactive");
    }

    const permissions = Array.from(
      new Set(
        user.role.permissions.flatMap((rp) =>
          buildPermissionTokens(rp.permission),
        ),
      ),
    );

    req.user = {
      userId: user.id,
      email: user.email,
      roleId: user.roleId,
      role: {
        id: user.role.id,
        name: user.role.name,
      },
      permissions,
    };

    next();
  } catch (error) {
    if (error instanceof jwt.JsonWebTokenError) {
      return apiResponse(res, 401, null, "Invalid token");
    }
    if (error instanceof jwt.TokenExpiredError) {
      return apiResponse(res, 401, null, "Token expired");
    }
    return apiResponse(res, 401, null, "Authentication failed");
  }
};

export const validateRoutePermission = (
  permission: string | PermissionDescriptor,
) => {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req?.user) {
      res.status(401).json({
        error: "Unauthorized",
        message: "Authentication required abc",
      });
      return;
    }

    if (!hasPermission(req.user, permission)) {
      res.status(403).json({
        error: "Forbidden",
        message: "You do not have permission to access this route",
      });
      return;
    }

    next();
  };
};
