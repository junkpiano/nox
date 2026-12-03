/**
 * A number that changes when the account does.
 *
 * Several screens read `getSessionPrivateKey()` while rendering - to decide
 * whether to draw the compose button, the action row, the reply box - and
 * nothing told them when the answer changed. Signing in on the settings
 * screen and coming back to a timeline with no compose button, until the app
 * was restarted, was the symptom.
 *
 * The key also arrives late at every start: it is read from the credential
 * store asynchronously, after the first frame, and a timeline drawn before
 * then had no compose button until another tab triggered a re-render.
 *
 * Re-rendering on `session-changed` and `signing-key-restored` is enough: the
 * reads themselves are already fresh.
 */

import { useEffect, useState } from 'react';

import { onAppEvent } from '../../src/common/app-events';

export function useSessionVersion(): number {
  const [version, setVersion] = useState(0);
  useEffect((): (() => void) => {
    const bump = (): void => setVersion((n: number): number => n + 1);
    const offSession = onAppEvent('session-changed', bump);
    const offKey = onAppEvent('signing-key-restored', bump);
    return (): void => {
      offSession();
      offKey();
    };
  }, []);
  return version;
}
