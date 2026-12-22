import type { PlaceDetails } from '../types';
import type { ExtractedPlace } from '../api/savedPlaces';

const LOOKUP_TIMEOUT = 8_000;

export interface PlacePhoto {
  url: string;
  /** Google requires the photographer's credit to be shown with the photo. */
  credit?: string;
}

let service: google.maps.places.PlacesService | null = null;
function places(): google.maps.places.PlacesService | null {
  if (!window.google?.maps?.places) return null;
  service ??= new google.maps.places.PlacesService(document.createElement('div'));
  return service;
}

const orNull = <T,>(run: (resolve: (v: T | null) => void) => void) =>
  new Promise<T | null>((resolve) => {
    const timer = window.setTimeout(() => resolve(null), LOOKUP_TIMEOUT);
    run((v) => {
      window.clearTimeout(timer);
      resolve(v);
    });
  });

export function toPlaceDetails(result: google.maps.places.PlaceResult | null | undefined): PlaceDetails | null {
  const loc = result?.geometry?.location;
  if (!result?.name || !loc) return null;
  return {
    name: result.name,
    address: result.formatted_address,
    lat: Number(loc.lat().toFixed(6)),
    lng: Number(loc.lng().toFixed(6)),
    googlePlaceId: result.place_id,
  };
}

/** Google's best match for a place named in a caption, or null. A suggestion only: the user confirms it. */
export async function lookupPlace(place: ExtractedPlace): Promise<PlaceDetails | null> {
  const svc = places();
  if (!svc) return null;
  const query = [place.name, place.city, place.country].filter(Boolean).join(', ');
  return orNull((done) =>
    svc.findPlaceFromQuery({ query, fields: ['name', 'formatted_address', 'geometry', 'place_id'] }, (results) => done(toPlaceDetails(results?.[0]))),
  );
}

const photoCache = new Map<string, Promise<PlacePhoto | null>>();

/** A Google photo of the place. Kept in memory only: Google doesn't allow storing its photos. */
export function placePhoto(placeId: string): Promise<PlacePhoto | null> {
  const svc = places();
  if (!svc) return Promise.resolve(null);
  let cached = photoCache.get(placeId);
  if (!cached) {
    cached = orNull<PlacePhoto>((done) =>
      svc.getDetails({ placeId, fields: ['photos'] }, (result) => {
        const photo = result?.photos?.[0];
        if (!photo) return done(null);
        const credit = new DOMParser().parseFromString(photo.html_attributions?.[0] ?? '', 'text/html').body.textContent?.trim();
        done({ url: photo.getUrl({ maxWidth: 640, maxHeight: 480 }), credit: credit || undefined });
      }),
    );
    photoCache.set(placeId, cached);
  }
  return cached;
}
