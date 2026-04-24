export interface PaginationParams {
  page?: string | number;
  limit?: string | number;
  search?: string;
  status?: string;
  userId?: string;
  categoryId?: string | number;
  subCategoryId?: string | number;
  brandId?: string | number;
  cropId?: string | number;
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
