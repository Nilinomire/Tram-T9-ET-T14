import React, { useState } from 'react';
import { Download, Smartphone, WifiOff } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className="flex min-h-[44px] items-center gap-2 rounded-lg bg-[#0066CC] px-4 py-2 text-sm font-semibold text-white transition hover:bg-blue-500 active:scale-[0.98] whitespace-nowrap shrink-0"
      >
        <Download className="h-4 w-4" />
        Installer sur Android
      </button>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setShowGuide(true)}
        className="flex min-h-[44px] items-center gap-2 rounded-lg border border-slate-700 bg-slate-800/80 px-4 py-2 text-sm font-medium text-slate-200 transition hover:bg-slate-700 active:scale-[0.98] whitespace-nowrap shrink-0"
      >
        <Smartphone className="h-4 w-4 text-blue-400" />
        {isIOS ? 'Installer sur iOS' : 'Application Android (PWA)'}
      </button>

      {showGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-700 bg-[#141E28] p-6 shadow-2xl">
            <h3 className="font-display text-lg font-bold text-white">
              Installer le simulateur tramway en application mobile
            </h3>
            {isIOS ? (
              <p className="mt-3 text-sm leading-relaxed text-slate-300">
                1. Touchez le bouton <strong>Partager</strong> dans Safari.
                <br />
                2. Sélectionnez <strong>Sur l’écran d’accueil</strong> pour lancer le simulateur en plein écran.
              </p>
            ) : (
              <p className="mt-3 text-sm leading-relaxed text-slate-300">
                Sur Android (Chrome), ouvrez le menu du navigateur (<strong>⋮</strong>) puis sélectionnez{' '}
                <strong>Ajouter à l’écran d’accueil</strong> ou <strong>Installer l’application</strong> pour obtenir le mode plein écran paysage hors-ligne.
              </p>
            )}
            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-5 flex min-h-[44px] w-full items-center justify-center rounded-lg bg-[#0066CC] px-4 py-2 text-sm font-semibold text-white hover:bg-blue-500"
            >
              Compris
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div className="fixed bottom-3 left-3 z-50 flex items-center gap-2 rounded-lg border border-amber-500/40 bg-[#141E28] px-3 py-1.5 text-xs font-medium text-amber-300 shadow-lg">
      <WifiOff className="h-3.5 w-3.5" />
      Mode hors-ligne actif
    </div>
  );
};
