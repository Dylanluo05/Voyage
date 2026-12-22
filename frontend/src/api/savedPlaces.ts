import { apiFetch } from './client';
import type { ItemCategory, PlaceDetails, SavedPlace, SavedSource } from '../types';

export interface ExtractedPlace {
  name: string;
  city?: string;
  country?: string;
}

export interface ExtractResult {
  source: SavedSource | null;
  places: ExtractedPlace[];
  /** Why there are no places. Never an error: the person can carry on by hand. */
  reason?: 'unreadable' | 'no_places' | 'limit' | 'ai_unavailable';
}

export interface SaveResult {
  places: SavedPlace[];
  added: number;
  alreadySaved: number;
}

export const listSavedPlaces = () => apiFetch<SavedPlace[]>('/api/saved-places');

export const extractPlaces = (body: { link?: string; caption?: string }) =>
  apiFetch<ExtractResult>('/api/saved-places/extract', { method: 'POST', body: JSON.stringify(body) });

export const savePlaces = (body: { link?: string; places: PlaceDetails[] }) =>
  apiFetch<SaveResult>('/api/saved-places', { method: 'POST', body: JSON.stringify(body) });

export const updateSavedPlace = (id: string, body: { note?: string; place?: PlaceDetails }) =>
  apiFetch<SavedPlace>(`/api/saved-places/${id}`, { method: 'PATCH', body: JSON.stringify(body) });

export const deleteSavedPlace = (id: string) => apiFetch<void>(`/api/saved-places/${id}`, { method: 'DELETE' });

export interface DraftItem {
  placeId: string;
  day: number;
  startTime?: string;
  category?: ItemCategory;
}

export interface PlanDraft {
  items: DraftItem[];
  /** Why the AI didn't arrange it. The simple plan in `items` is still usable. */
  reason?: 'limit' | 'ai_unavailable';
}

export const draftPlan = (body: { placeIds: string[]; days: number }) =>
  apiFetch<PlanDraft>('/api/saved-places/plan-draft', { method: 'POST', body: JSON.stringify(body) });

export const createPlan = (body: { title: string; destination: string; startDate: string; endDate: string; items: DraftItem[] }) =>
  apiFetch<{ _id: string; title: string; isOuting: boolean }>('/api/saved-places/plan', { method: 'POST', body: JSON.stringify(body) });

export const addToTrip = (body: { tripId: string; day: number; placeIds: string[] }) =>
  apiFetch<{ _id: string; title: string; added: number; alreadyThere: number }>('/api/saved-places/add-to-trip', { method: 'POST', body: JSON.stringify(body) });
