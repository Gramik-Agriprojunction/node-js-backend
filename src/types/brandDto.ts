export interface PaginationParams {
  page?: string | number;
  limit?: string | number;
  search?: string;
  status?: string;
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

export interface CreateBrandBody {
  name: string;
  logo?: number;
  status?: any;
  metaTitle?: string;
  description?: string;
  address?: string;
  createdBy?: number;
}
