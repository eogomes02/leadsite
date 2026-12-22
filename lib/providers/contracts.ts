import type { PresenceReview } from "../scoring/presence-review";
import type { DuplicateCandidate } from "../scoring/duplicates";
export const categoryIds = [
  "restaurante", "saude", "juridico", "beleza", "fitness", "automotivo",
  "pet", "varejo", "alimentos", "servicos", "outros",
] as const;

export type CategoryId = typeof categoryIds[number];
export type GeoResult = {
  id: string;
  label: string;
  latitude: number;
  longitude: number;
  city: string | null;
  state: string | null;
};

export type RawBusiness = {
  source: "osm";
  osmRef: string;
  name: string;
  category: CategoryId;
  latitude: number;
  longitude: number;
  distanceM: number;
  street: string | null;
  houseNumber: string | null;
  suburb: string | null;
  city: string | null;
  postcode: string | null;
  phone: string | null;
  whatsapp: string | null;
  email: string | null;
  website: string | null;
  facebook: string | null;
  instagram: string | null;
  openingHours: string | null;
  websiteConfirmedAt?: number | null;
  presenceReview?: PresenceReview | null;
  crmWebsite?: string | null;
  crmHasSocials?: boolean;
  knownWebsite?: string | null;
  probablePublicBody?: boolean | undefined;
  possibleDuplicates?: DuplicateCandidate[];
};

export type SearchParameters = {
  lat: number;
  lon: number;
  radiusM: number;
  categories: CategoryId[];
  limit: number;
  refresh?: boolean;
};

export interface BusinessProvider<Parameters, Business> {
  readonly id: "osm" | "google";
  searchBusinesses(parameters: Parameters, signal?: AbortSignal): Promise<Business[]>;
}

export interface LeadProvider extends BusinessProvider<SearchParameters, RawBusiness> {
  readonly id: "osm";
  geocode(query: string, contactEmail: string, signal?: AbortSignal): Promise<GeoResult[]>;
  searchBusinesses(parameters: SearchParameters, signal?: AbortSignal): Promise<RawBusiness[]>;
}

