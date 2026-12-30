import { Injectable } from '@angular/core';
import type {
  ClinicConfig,
  MarketplaceDentalServiceId,
  MarketplaceRegionId,
} from '../config/clinic.config';
import { clinicHasPlatformFeature } from '../config/platform-entitlements';
import { MARKETPLACE_DENTAL_SERVICES } from '../config/marketplace.config';

export interface MarketplaceClinic extends ClinicConfig {
  profileEntity?: 'dentist' | 'clinic';
  registrationCouncil?: string;
  bookingSlug?: string;
  practiceLocations?: PublicPracticeLocation[];
  publicDentists?: { name: string; slug: string }[];
  providerSchedule?: Record<string, unknown>;
  id: string;
  averageRating?: number;
  ratingCount?: number;
  isIndependent?: boolean;
  eligibleForInClinic?: boolean;
  eligibleForVideo?: boolean;
  consultationModes?: ('in_person' | 'video')[];
}

export interface PublicPracticeLocation {
  id?: string;
  name?: string;
  clinicSlug?: string;
  city: string;
  locality: string;
  addressLine1: string;
  consultationFee: number | null;
  acceptingNewPatients: boolean;
  schedule: Record<string, unknown>;
}

export interface MarketplaceSearchResponse {
  dentists: MarketplaceClinic[];
  totalCount: number;
  limit: number;
  offset: number;
}

export interface MarketplaceProvider {
  photoUrl?: string; verifiedAt?: string; registrationCouncil?: string; verificationStatus?: string;
  bookingSlug?: string; bookingDoctorId?: string;
  id: string; slug: string; fullName: string; qualification: string | null;
  speciality: string | null; experienceYears: number | null; languages: string[];
  locationId: string; locationName: string; locality: string | null; city: string;
  consultationFee: number | null; acceptingNewPatients: boolean;
  serviceIds?: string[];
  isIndependent?: boolean;
  eligibleForInClinic?: boolean;
  eligibleForVideo?: boolean;
  consultationModes?: ('in_person' | 'video')[];
}

export interface MarketplaceReview {
  id: string;
  clinicId: string;
  rating: number;
  text: string;
  patientAlias: string;
  publishedAt: string | null;
  clinicResponse: string;
  clinicRespondedAt: string | null;
}

export interface MarketplaceAvailabilitySlot {
  doctorId: string;
  doctorName: string;
  time: string;
  startsAt: string;
}

export interface MarketplaceAvailabilityDay {
  date: string;
  slots: MarketplaceAvailabilitySlot[];
}

export interface MarketplaceAvailability {
  dentistSlug: string;
  timezone: string;
  days: MarketplaceAvailabilityDay[];
}

@Injectable({ providedIn: 'root' })
export class MarketplaceService {
  async getVerifiedProviders(signal?: AbortSignal): Promise<MarketplaceProvider[]> {
    const providers: MarketplaceProvider[] = [];
    let total = 1;
    while (providers.length < total) {
      const response = await fetch(`/api/v1/providers?limit=50&offset=${providers.length}`, signal ? {signal} : undefined);
      if (!response.ok) throw new Error('Could not load verified dentist profiles.');
      const page = await response.json() as { providers: MarketplaceProvider[]; totalCount: number };
      if (!page.providers.length) break;
      providers.push(...page.providers);
      total = page.totalCount;
    }
    return providers;
  }
  async videoAvailable(): Promise<boolean> {
    try {
      const response = await fetch('/api/public/video-consultations/status');
      return response.ok && (await response.json()).available === true;
    } catch { return false; }
  }
  private readonly serviceLabels = new Map<MarketplaceDentalServiceId, string>(
    MARKETPLACE_DENTAL_SERVICES.map(service => [service.id, service.label]),
  );

  async getVerifiedClinics(
    region: MarketplaceRegionId,
    options?: { limit?: number; offset?: number },
    signal?: AbortSignal,
  ): Promise<MarketplaceSearchResponse> {
    if (!options && region === 'india') {
      const dentists: MarketplaceClinic[] = [];
      const seen = new Set<string>();
      const limit = 50;
      while (true) {
        const page = await this.getVerifiedClinics(region, { limit, offset: dentists.length }, signal);
        // Overlapping pages can hide a listing. Let the directory retry from
        // offset zero instead of showing a partial list or looping forever.
        for (const clinic of page.dentists) {
          if (!clinic.id || seen.has(clinic.id)) throw new Error('Could not load the next page of dentists.');
          seen.add(clinic.id);
        }
        dentists.push(...page.dentists);
        if (page.dentists.length < limit) break;
      }
      return { dentists, totalCount: dentists.length, limit: dentists.length, offset: 0 };
    }
    const params = new URLSearchParams({ region });
    if (options?.limit) params.set('limit', String(options.limit));
    if (options?.offset) params.set('offset', String(options.offset));
    const response = await fetch(`/api/marketplace/clinics?${params}`, signal ? {signal} : undefined);
    if (!response.ok) throw new Error('Could not load dentists.');
    const data = await response.json();
    return {
      dentists: data.dentists ?? data,
      totalCount: data.totalCount ?? (data.dentists ?? data).length,
      limit: data.limit ?? 50,
      offset: data.offset ?? 0,
    };
  }

  async getVerifiedClinicBySlug(slug: string, allowProviderFallback = true): Promise<MarketplaceClinic | null> {
    const normalizedSlug = slug.trim().toLowerCase();
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(normalizedSlug)) return null;

    const response = await fetch(`/api/marketplace/clinics/${encodeURIComponent(normalizedSlug)}`,{cache:"no-store"});
    if (response.status === 404) {
      return allowProviderFallback ? this.getVerifiedProviderBySlug(normalizedSlug) : null;
    }
    if (!response.ok) throw new Error('Could not load this dentist.');
    const clinic = await response.json() as MarketplaceClinic;
    if (clinic.isIndependent) return allowProviderFallback ? this.getVerifiedProviderBySlug(normalizedSlug) : null;
    return clinic;
  }

  async getVerifiedProviderBySlug(slug: string): Promise<MarketplaceClinic | null> {
    const normalizedSlug = slug.trim().toLowerCase();
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(normalizedSlug)) return null;
    try {
      const response = await fetch(`/api/v1/providers/${encodeURIComponent(normalizedSlug)}`,{cache:"no-store"});
      if (response.status === 404) return null;
      if (!response.ok) throw new Error('Could not load this dentist.');
      const provider = await response.json() as {
        id: string; slug: string; fullName: string; qualification?: string; speciality?: string;
        verification?: { registrationCouncil?: string; registrationVerified?: boolean };
        biography?: string; phoneE164?: string; city?: string; locality?: string; photoUrl?: string; verifiedAt?: string;
        isIndependent?: boolean; bookingSlug?: string;
        experienceYears?: number; consultationFee?: number; acceptingNewPatients?: boolean;
        services?: (string | {service_id: string})[]; languages?: string[];
        practiceLocations?: PublicPracticeLocation[];
      };
      const practice = provider.practiceLocations?.[0];
      const independent = provider.isIndependent !== false;
      const bookingClinic = !independent && provider.bookingSlug
        ? await this.getVerifiedClinicBySlug(provider.bookingSlug, false) : null;
      return {
        id: String(provider.id),
        profileEntity: 'dentist',
        bookingSlug: independent ? provider.slug : provider.bookingSlug,
        practiceLocations: provider.practiceLocations ?? [],
        name: provider.fullName,
        tagline: provider.speciality || 'Dental Professional',
        doctorName: provider.fullName,
        doctorQualification: provider.qualification || '',
        doctorBio: provider.biography ? [provider.biography] : [],
        phone: provider.phoneE164 || '',
        phoneE164: provider.phoneE164 || '',
        city: practice?.city || provider.city || '',
        addressLine1: practice?.addressLine1 || '',
        bookingRefPrefix: 'MDP',
        isIndependent: independent,
        eligibleForInClinic: !independent,
        eligibleForVideo: independent || bookingClinic?.marketplaceProfile?.videoConsultationEnabled === true,
        consultationModes: independent ? ['video'] : ['in_person'],
        marketplaceSlug: provider.slug,
        marketplaceStatus: 'verified',
        marketplaceVerifiedAt: provider.verifiedAt,
        registrationCouncil: provider.verification?.registrationVerified ? provider.verification.registrationCouncil : undefined,
        marketplaceProfile: {
          listingImageUrl: provider.photoUrl,
          region: 'india',
          locality: practice?.locality || provider.locality || '',
          speciality: provider.speciality,
          experienceYears: provider.experienceYears,
          consultationFee: practice?.consultationFee ?? provider.consultationFee,
          videoConsultationFee: independent
            ? practice?.consultationFee ?? provider.consultationFee
            : bookingClinic?.marketplaceProfile?.videoConsultationFee,
          videoConsultationEnabled: independent || bookingClinic?.marketplaceProfile?.videoConsultationEnabled === true,
          acceptingNewPatients: (practice?.acceptingNewPatients ?? false) && (independent || bookingClinic?.marketplaceProfile?.acceptingNewPatients === true),
          serviceIds: (provider.services ?? []).map(s => typeof s === 'string' ? s : s.service_id),
          languages: provider.languages || [],
        },
        services: [{
          name: independent ? 'Video Consultation' : 'Consultation',
          price: practice?.consultationFee != null ? `₹${practice.consultationFee}` : undefined,
          duration: '30 mins',
          description: independent ? 'Remote video consultation with verified independent dentist' : 'Consultation at a published clinic',
        }],
        testimonials: [],
        hours: [],
        providerSchedule: practice?.schedule ?? {},
        marketplaceVerifiedDoctorIds: [String(provider.id)],
      } as unknown as MarketplaceClinic;
    } catch {
      throw new Error('Could not load this dentist. Please try again.');
    }
  }

  async getPublishedReviews(clinicId: string): Promise<MarketplaceReview[]> {
    const normalizedClinicId = clinicId.trim();
    if (!normalizedClinicId || normalizedClinicId.includes('/')) return [];
    const response = await fetch(`/api/marketplace/clinics/${encodeURIComponent(normalizedClinicId)}/reviews`);
    if (!response.ok) throw new Error('Could not load reviews.');
    return await response.json() as MarketplaceReview[];
  }

  async getPublicClinicDentists(slug: string): Promise<{ name: string; slug: string }[]> {
    const response = await fetch(`/api/marketplace/clinics/${encodeURIComponent(slug)}/dentists`);
    if (!response.ok) throw new Error('Could not load the published clinic team.');
    return response.json();
  }

  async getAvailability(slug: string, days = 7, from?: string, signal?: AbortSignal): Promise<MarketplaceAvailability> {
    const response = await fetch(
      `/api/v1/dentists/${encodeURIComponent(slug)}/availability?days=${days}${from ? `&from=${encodeURIComponent(from)}` : ''}`,
      {signal,cache:'no-store'},
    );
    if (!response.ok) throw new Error('Could not load appointment times.');
    return await response.json() as MarketplaceAvailability;
  }

  serviceLabel(serviceId: MarketplaceDentalServiceId): string {
    return this.serviceLabels.get(serviceId) ?? serviceId;
  }

  clinicWebsiteUrl(clinic: MarketplaceClinic): string | null {
    const customDomain = clinicHasPlatformFeature(clinic, 'customDomain')
      ? clinic.domain
      : null;
    const host = String(customDomain || clinic.hostedDomain || '').trim()
      .replace(/^https?:\/\//, '')
      .replace(/\/.*$/, '');
    return host ? `https://${host}` : null;
  }

  listingImage(clinic: MarketplaceClinic): string {
    return clinic.marketplaceProfile?.listingImageUrl ||
      clinic.customization?.media?.clinicImages?.[0]?.src ||
      clinic.logoDataUrl ||
      '/assets/brand/mydentalplatform-logo-full.svg';
  }

  hasListingPhoto(clinic: MarketplaceClinic): boolean {
    return Boolean(
      clinic.marketplaceProfile?.listingImageUrl ||
      clinic.customization?.media?.clinicImages?.[0]?.src,
    );
  }

}
