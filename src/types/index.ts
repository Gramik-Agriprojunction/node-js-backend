import { Request } from "express";

export interface AuthenticatedRequest extends Request {
  user?: {
    userId: number;
    email?: any;
    mobile?: string;
    roleId: number;
    role?: {
      id: number;
      name: string;
    };
    permissions?: string[];
  };
}
export interface JwtPayload {
  id: string;
  email: string;
  role: string;
  iat?: number;
  exp?: number;
}

export interface ApiResponse<T = unknown> {
  success: boolean;
  message: string;
  data?: T;
  error?: string;
}

export interface S3UploadResult {
  url: string;
  key: string;
  bucket: string;
  size: number;
}

export interface CreateCategoryBody {
  diseaseName: string;
  status: any;
  createdBy: number;
}
