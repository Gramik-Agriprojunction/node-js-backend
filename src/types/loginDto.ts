export interface LoginRequest {
  email?: string;
  mobile?: string;
  password?: string;
  otp?: string;
}

export interface TokenPayload {
  userId: number;
  mobile: string;
  roleId?: number;
}

export interface LoginResult {
  status: boolean;
  statusCode: number;
  data: any;
  msg: string;
}

export interface PaginationParams {
  page?: number;
  limit?: number;
  userId?: number;
  search?: string;
}

// export interface PaginationResult<T> {
//   users?: T[];
//   total?: number;
//   page?: number;
//   limit?: number;
//   totalPages?: number;
// }
export interface PaginationMeta {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}
export interface PaginationResult<T> {
  data: T[];
  meta: PaginationMeta;
}

export enum userStatus {
  ACTIVE = "ACTIVE",
  INACTIVE = "INACTIVE",
}

export interface UpdateUserBody {
  name: string;
  roleId: number;
  status: userStatus;
  serviceable: boolean;
}

export interface CreateUserBody {
  name: string;
  email: string;
  roleId: number;
  password: string;
  status: userStatus;
  serviceable: boolean;
}

export interface UpdateProfileRequest {
  name?: string;
  phone?: string;
}

export interface ApiResponse<T = any> {
  status: boolean;
  statusCode: number;
  data: T | null;
  msg: string;
}
