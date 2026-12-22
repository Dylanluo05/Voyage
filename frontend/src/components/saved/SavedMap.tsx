import { useEffect, useState } from 'react';
import { GoogleMap, InfoWindowF, MarkerF } from '@react-google-maps/api';
import type { SavedPlace } from '../../types';
import { useGoogleMaps } from '../../context/GoogleMapsContext';
import { directionsLink } from '../../utils/geo';

const OPTIONS: google.maps.MapOptions = { disableDefaultUI: true, zoomControl: true, clickableIcons: false, gestureHandling: 'cooperative' };

type Pinned = SavedPlace & { lat: number; lng: number };

export default function SavedMap({ places }: { places: SavedPlace[] }) {
  const { isLoaded, loadError } = useGoogleMaps();
  const [map, setMap] = useState<google.maps.Map | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const pinned = places.filter((p): p is Pinned => p.lat !== undefined && p.lng !== undefined);
  const signature = pinned.map((p) => `${p._id}@${p.lat},${p.lng}`).join('|');
  const open = pinned.find((p) => p._id === openId);

  // Refit only when the set of pins changes, not on every render.
  useEffect(() => {
    if (!map || pinned.length === 0) return;
    if (pinned.length === 1) {
      map.setCenter({ lat: pinned[0].lat, lng: pinned[0].lng });
      map.setZoom(14);
      return;
    }
    const bounds = new google.maps.LatLngBounds();
    pinned.forEach((p) => bounds.extend({ lat: p.lat, lng: p.lng }));
    map.fitBounds(bounds, 48);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, signature]);

  if (loadError) return <div className="sv-map sv-map--empty">The map couldn't load. Check your connection and try again.</div>;
  if (pinned.length === 0) return <div className="sv-map sv-map--empty">No places with a map pin here yet.</div>;
  if (!isLoaded) return <div className="sv-map sv-map--empty">Loading map…</div>;

  return (
    <div className="sv-map">
      <GoogleMap mapContainerClassName="sv-map-canvas" center={{ lat: 20, lng: 0 }} zoom={2} options={OPTIONS} onLoad={setMap} onUnmount={() => setMap(null)} onClick={() => setOpenId(null)}>
        {pinned.map((p) => (
          <MarkerF key={p._id} position={{ lat: p.lat, lng: p.lng }} title={p.name} onClick={() => setOpenId(p._id)} />
        ))}
        {open && (
          <InfoWindowF position={{ lat: open.lat, lng: open.lng }} onCloseClick={() => setOpenId(null)}>
            <div className="sv-pop">
              <b>{open.name}</b>
              <span>{open.address}</span>
              <a href={directionsLink(open)} target="_blank" rel="noreferrer">Directions</a>
            </div>
          </InfoWindowF>
        )}
      </GoogleMap>
    </div>
  );
}
