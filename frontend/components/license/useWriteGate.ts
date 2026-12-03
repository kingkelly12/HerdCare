import { useCallback } from 'react';
import { router } from 'expo-router';
import { useLicense } from './LicenseProvider';

/**
 * The write check for actions taken on a screen rather than on a route of their own.
 *
 * `WriteRouteGuard` covers every form that has its own route. A few changes happen in place:
 * marking an animal sold, ticking off a reminder (which logs onto a flock's timeline). Those call
 * this first. It returns false, and opens the subscription screen, when the licence no longer
 * allows writing. Reading, exporting, backing up and deleting a farmer's own records stay open,
 * the same as the route guard.
 */
export function useWriteGate(): () => boolean {
  const { canWrite } = useLicense();
  return useCallback(() => {
    if (canWrite) return true;
    router.push('/activate');
    return false;
  }, [canWrite]);
}
