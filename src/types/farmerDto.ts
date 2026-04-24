export interface LocationDto {
  lat?: number;
  long?: number;
  fullAddress: string;
  state: string;
  district: string;
  block?: string;
  pin: string;
  village?: string;
}

export interface CattleCountDto {
  cow?: number;
  buffalo?: number;
  goat?: number;
  other?: number;
}

export interface LandDto {
  lat?: number;
  long?: number;
  crop?: string;
  /** Stored in DB as `Land.sowing_area`. */
  sowingArea?: number;
  area?: number;
  /** Same as sowing area for admin/app clients that use this name. */
  totalLandArea?: number;
}

export interface CropDto {
  cropId?: number;
  sowingDate?: string;
  season?: "KHARIF" | "RABI" | "ZAID" | "PERENNIAL";
  sowingArea?: number;
  isCurrent?: boolean;
  variety?: string;
  varietyId?: number;
  varietyIds?: number[];
  seedRate?: number;
}

export interface ReferralDto {
  referredBy?: number;
}

export interface CreateFarmerDto {
  name: string;
  mobile: string;
  tempUserId?: string;
  email?: string;
  source: "APP" | "PP" | "TELECALLER" | "AGRONOMIST" | "LEADS";
  location: LocationDto;
  cattleCount?: CattleCountDto;
  land?: LandDto;
  userId?: number;
  createdBy?: number;
  crops?: CropDto[];
  referral?: ReferralDto;
}
