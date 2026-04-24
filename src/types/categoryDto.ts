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

export interface CreateCategoryBody {
  name: string;
  type?: string;
  banner?: number;
  status?: any;
  metaTitle?: string;
  description?: string;
  slug: string;
  keywords?: string;
  commissionRate?: number;
  createdBy?: number;
}

export interface CreateSubCategoryBody {
  name: string;
  status?: any;
  metaTitle?: string;
  description?: string;
  keywords?: string;
  createdBy?: number;
  categoryId?: number;
}

export interface CreateSubSubCategoryBody {
  name: string;
  status?: any;
  metaTitle?: string;
  description?: string;
  keywords?: string;
  createdBy?: number;
  subCategoryId?: number;
}
