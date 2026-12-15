'use client';

import {
  LogOut,
} from 'lucide-react';

import {
  useRouter,
} from 'next/navigation';

import {
  useState,
} from 'react';

import {
  authClient,
} from '../../lib/auth-client';

import { signOutMusic } from '../../apps/music/local-session';

export const AccountMenu = ({
  accountId,
  name,
  email,
  initials,
}: {
  accountId: string;
  name: string;
  email: string;
  initials: string;
}) => {
  const router =
    useRouter();

  const [
    signingOut,
    setSigningOut,
  ] = useState(false);
  const [logoutError, setLogoutError] = useState('');

  const signOut =
    async () => {
      if (signingOut) {
        return;
      }

      setSigningOut(true);
      setLogoutError('');

      try {
        const { error } = await authClient
          .signOut();
        if (error) throw error;

        try {
          await signOutMusic(accountId);
        } catch {
          window.alert('La sesión se cerró. El navegador no pudo confirmar el borrado de las descargas de Música.');
        }

        router.replace(
          '/login',
        );

        router.refresh();
      } catch {
        setLogoutError('No se pudo cerrar la sesión.');
      } finally {
        setSigningOut(false);
      }
    };

  return (
    <details className="account-menu">
      <summary
        className="profile-button"
        aria-label="Perfil"
      >
        {initials}
      </summary>

      <div className="account-menu-panel">
        <div className="account-menu-user">
          <strong>
            {name}
          </strong>

          <span>
            {email}
          </span>
        </div>

        <button
          type="button"
          className="account-menu-logout"
          disabled={
            signingOut
          }
          onClick={() => {
            void signOut();
          }}
        >
          <LogOut />

          <span>
            {signingOut
              ? 'Saliendo…'
              : 'Cerrar sesión'}
          </span>
        </button>
        {logoutError && <p role="alert">{logoutError}</p>}
      </div>
    </details>
  );
};
