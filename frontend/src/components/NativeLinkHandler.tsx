import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { isNative, closeExternal } from '../utils/native';
import { pathFromAppUrl } from '../utils/deepLink';

/**
 * Handles `voyage://` links in the native app: Spotify and Stripe send the user back this way after
 * an external page. Closes the in-app browser and navigates to the requested screen.
 */
export default function NativeLinkHandler() {
  const navigate = useNavigate();

  useEffect(() => {
    if (!isNative) return;
    let remove: (() => void) | undefined;
    let cancelled = false;

    void import('@capacitor/app').then(async ({ App }) => {
      const handle = await App.addListener('appUrlOpen', ({ url }) => {
        const path = pathFromAppUrl(url);
        if (!path) return;
        void closeExternal();
        navigate(path);
      });
      if (cancelled) void handle.remove();
      else remove = () => void handle.remove();
    });

    return () => {
      cancelled = true;
      remove?.();
    };
  }, [navigate]);

  return null;
}
