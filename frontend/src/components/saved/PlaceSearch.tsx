import { useRef, useState } from 'react';
import { Autocomplete } from '@react-google-maps/api';
import type { PlaceDetails } from '../../types';
import { useGoogleMaps } from '../../context/GoogleMapsContext';
import { toPlaceDetails } from '../../utils/placeLookup';

type Props = { label: string; onPick: (place: PlaceDetails) => void };

/** Search Google Places for one place. If Google can't load, it takes a plain name instead. */
export default function PlaceSearch({ label, onPick }: Props) {
  const { isLoaded, loadError } = useGoogleMaps();
  const autoRef = useRef<google.maps.places.Autocomplete | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const [note, setNote] = useState('');

  function onPlaceChanged() {
    const place = toPlaceDetails(autoRef.current?.getPlace());
    if (!place) {
      setNote('Pick a place from the suggestions.');
      return;
    }
    setNote('');
    if (inputRef.current) inputRef.current.value = '';
    onPick(place);
  }

  function addByName() {
    if (!text.trim()) return;
    onPick({ name: text.trim() });
    setText('');
  }

  if (loadError) {
    return (
      <div className="sv-field">
        <span>Place search is unavailable right now. Add it by name and pin it later.</span>
        <div className="sv-row">
          <input
            aria-label={label}
            value={text}
            maxLength={200}
            placeholder="Name of the place"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                addByName();
              }
            }}
          />
          <button type="button" className="qb-btn qb-btn--outline" disabled={!text.trim()} onClick={addByName}>
            Add
          </button>
        </div>
      </div>
    );
  }

  return (
    <label className="sv-field">
      {label}
      {isLoaded ? (
        <Autocomplete
          onLoad={(a) => (autoRef.current = a)}
          onPlaceChanged={onPlaceChanged}
          options={{ fields: ['name', 'formatted_address', 'geometry', 'place_id'] }}
        >
          <input ref={inputRef} type="text" placeholder="Search a cafe, museum, city" onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()} />
        </Autocomplete>
      ) : (
        <input type="text" disabled placeholder="Loading place search" />
      )}
      {note && <span role="status">{note}</span>}
    </label>
  );
}
