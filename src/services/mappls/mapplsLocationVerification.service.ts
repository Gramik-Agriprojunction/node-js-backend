import axios from "axios";

export type AddressParams = {
  latitude: number;
  longitude: number;
  pincode: string;
};

export type ReverseGeocodeResult = {
  houseNumber?: string;
  houseName?: string;
  poi?: string;
  poi_dist?: string;
  street?: string;
  street_dist?: string;
  subSubLocality?: string;
  subLocality?: string;
  locality?: string;
  village?: string;
  district?: string;
  subDistrict?: string;
  city?: string;
  state?: string;
  pincode?: string;
  lat?: string;
  lng?: string;
  area?: string;
  formatted_address?: string;
};

export type AddressDetailResult = {
  reverseGeocode: ReverseGeocodeResult;
  pincodeMatch: boolean;
  inputPincode: string;
};

function getRestApiKey(): string {
  const key = process.env.MAPPLS_REST_API_KEY?.trim();
  if (!key) {
    throw new Error(
      "MAPPLS_REST_API_KEY missing in .env — copy the full Key from Mappls Console → Credentials → REST / Map SDK Key",
    );
  }
  return key;
}

/**
 * Mappls Reverse Geocode via the advancedmaps endpoint.
 * Key goes in URL path: /advancedmaps/v1/{key}/rev_geocode
 * @see https://github.com/MapmyIndia/mapmyindia-rest-api/tree/master/mapmyindia-maps-reverse-geocoding-rest-api-example
 */
export async function mapplsReverseGeocode(
  lat: number,
  lng: number,
): Promise<ReverseGeocodeResult | null> {
  const key = getRestApiKey();

  const baseUrl =
    process.env.MAPPLS_REVERSE_GEOCODE_URL?.trim() ||
    "https://apis.mappls.com/advancedmaps/v1";
  const url = `${baseUrl}/${key}/rev_geocode`;

  const { data, status } = await axios.get<{
    responseCode?: number;
    results?: ReverseGeocodeResult[];
  }>(url, {
    params: { lat, lng },
    timeout: 30_000,
    validateStatus: () => true,
  });

  if (status === 401 || status === 403) {
    const body = JSON.stringify(data ?? {});
    throw new Error(
      `Mappls reverse geocode failed (${status}): ${body.length > 300 ? body.slice(0, 300) : body}`,
    );
  }

  if (status === 204 || !data?.results?.length) {
    return null;
  }

  if (status < 200 || status >= 300) {
    throw new Error(`Mappls reverse geocode failed (${status})`);
  }

  return data.results[0] ?? null;
}

/**
 * Common reusable function: accepts lat, lng, pincode and returns
 * Mappls address detail + whether the returned pincode matches input.
 * Call from any controller/service in the project.
 */
export async function getAddressDetailFromMappls(
  params: AddressParams,
): Promise<AddressDetailResult> {
  const result = await mapplsReverseGeocode(params.latitude, params.longitude);

  if (!result) {
    throw new Error("No address found for the given coordinates");
  }

  const pincodeMatch =
    !!params.pincode &&
    !!result.pincode &&
    result.pincode.trim() === params.pincode.trim();

  return {
    reverseGeocode: result,
    pincodeMatch,
    inputPincode: params.pincode,
  };
}
