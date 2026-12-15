'use client';

import { useEffect } from 'react';
import { activateMusicAccount, deactivateMusicAccount } from './local-session';

let mountedAccount: string | null = null;

export function MusicSessionBoundary({ accountId }: { accountId: string }) {
  useEffect(() => {
    mountedAccount = accountId;
    void activateMusicAccount(accountId).catch(() => undefined);
    return () => {
      mountedAccount = null;
      // Defer cleanup so React's development remount can keep the live player.
      queueMicrotask(() => {
        if (mountedAccount !== accountId) deactivateMusicAccount(accountId);
      });
    };
  }, [accountId]);

  return null;
}
