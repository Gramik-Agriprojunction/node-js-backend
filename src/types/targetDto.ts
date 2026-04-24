export type CommissionType = "PERCENTAGE" | "FLAT";

export interface PaginationParams {
  page?: string | number;
  limit?: string | number;
  search?: string; // user name search
  month?: string | Date;
  year?: string | number;
  roleId?: string;
  userId?: string;
}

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

export interface CreateTargetBody {
  userId: number;
  roleId: number;
  month: string | Date;
  year?: number;
  metricType?: string;
  targetType?: CommissionType | string;
  orderTarget?: number;
  connectionTarget?: number | null;
  myAgriInputTarget?: number | null;
  myCattleFeedTarget?: number | null;
  agriInputCommission?: number | null;
  cattleFeedCommission?: number | null;
  connectionAgriInputTarget?: number | null;
  connectionCattleFeedTarget?: number | null;
  target?: number;
  achievedTarget?: number | null;
  extraPercentage?: number | null;
  fixedReward?: number | null;
  commission?: number;
  commissionType?: CommissionType | string;
  incentiveEarned?: number | null;
  addedId?: number;
}

export interface UpdateTargetBody {
  userId?: number;
  roleId?: number;
  month?: string | Date;
  year?: number;
  metricType?: string;
  targetType?: CommissionType | string;
  orderTarget?: number;
  connectionTarget?: number | null;
  myAgriInputTarget?: number | null;
  myCattleFeedTarget?: number | null;
  agriInputCommission?: number | null;
  cattleFeedCommission?: number | null;
  connectionAgriInputTarget?: number | null;
  connectionCattleFeedTarget?: number | null;
  target?: number;
  achievedTarget?: number | null;
  extraPercentage?: number | null;
  fixedReward?: number | null;
  commission?: number;
  commissionType?: CommissionType | string;
  incentiveEarned?: number | null;
  addedId?: number;
}
