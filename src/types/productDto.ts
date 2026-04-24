export enum VideoProvider {
  YOUTUBE = "YOUTUBE",
  VIMEO = "VIMEO",
  DAILYMOTION = "DAILYMOTION",
}

export enum DiscountType {
  FLAT = "FLAT",
  PERCENTAGE = "PERCENTAGE",
}

export enum ShippingType {
  FREE = "FREE",
  FLAT_RATE = "FLAT_RATE",
  CALCULATED = "CALCULATED",
}

export enum ProductStatus {
  ACTIVE = "ACTIVE",
  INACTIVE = "INACTIVE",
}

export enum InventoryAction {
  STOCK_IN = "STOCK_IN",
  STOCK_OUT = "STOCK_OUT",
  RESERVED = "RESERVED",
  RELEASED = "RELEASED",
  ADJUSTED = "ADJUSTED",
  RETURNED = "RETURNED",
}

export type GalleryItem = {
  imageUrl: number;
  sortOrder?: number;
};

export type TranslationItem = {
  language: string;
  name: string;
  description?: string;
};

export type ShippingBody = {
  shippingType: ShippingType;
  shippingCost?: number;
  freeAbove?: number;
  isCOD?: boolean;
  estimatedDays?: number;
};
export type VariantLocationPriceBody = {
  stateId: number;
  odooStateId?: number;
  farmerPrice?: number;
  sellerPrice?: number;
  discount?: number;
  discountType?: DiscountType;
  wholesaleDiscount?: number;
  wholesaleDiscountType?: DiscountType;
  stock?: number;
  isAvailable?: boolean;
  status?: ProductStatus;
  quantityPerBox?: number;
};
export type VariantBody = {
  sku: string;
  status?: string;
  attributeValueIds?: number[];
  odooProductId?: number | string;
  odooVariantId?: number | string;
  oddoVarientId?: number | string;
  locationPrices?: VariantLocationPriceBody[];
};

export type AttributeBody = {
  attributeId: number;
  attributeValueIds: number[];
};

export interface HowToUseItem {
  heading: string;
  description?: string;
}

export interface ProductDimensionBody {
  length?: number;
  width?: number;
  height?: number;
  weight?: number;
}

export interface ProductReviewBody {
  name?: string;
  rating?: number;
  division?: string;
  postLink?: string;
  reviewText?: string;
  likes?: number;
}

export interface CreateProductBody {
  name: string;
  sku?: string;
  categoryId: number;
  slug?: string;
  status?: "ACTIVE" | "INACTIVE";
  discount?: number;
  discountType?: "FLAT" | "PERCENTAGE";
  hsnCode?: string;
  length?: number;
  breadth?: number;
  weight?: number;
  width?: number;
  height?: number;
  thumbnail?: number;
  videoProvider?: "YOUTUBE" | "VIMEO" | "DAILYMOTION";
  videoLink?: string;
  description?: string;
  shortDescription?: string;
  tagline?: string;
  benefits?: string | string[];
  formulation?: string;
  dosage?: string;
  packSize?: string;
  packPrice?: number;
  price?: number;
  brandId?: number;
  subCategoryId?: number;
  odooProductId?: string;
  odooSku?: string;
  odooPrice?: number;
  tags?: string[];
  galleryImages?: number[];
  howToUse?: HowToUseItem[];
  cropIds?: number[];
  diseaseIds?: number[];
  translations?: TranslationItem[];
  shipping?: ShippingBody;
  variants?: VariantBody[];
  attributes?: AttributeBody[];
  dimensions?: ProductDimensionBody;
  reviews?: ProductReviewBody[];
  minimumBulkSellingCount?: number;
  isAvailableForBulkSelling: any;
}
export type UpdateProductBody = Partial<
  Omit<CreateProductBody, "sku" | "name">
> & {
  name?: string;
  sku?: string;
  slug?: string;
};
