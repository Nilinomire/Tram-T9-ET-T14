import { AnnouncementBanner, DoorSide } from '../types';

/**
 * Annonces sonores et visuelles voyageurs (SAEIV, haut-parleurs, bandeaux).
 * Extrait de la logique de simulation pour séparer les contenus textuels du moteur.
 */

export interface PresetAnnouncement {
  text: string;
  type: AnnouncementBanner['type'];
}

export const PRESET_ANNOUNCEMENTS: Record<string, PresetAnnouncement> = {
  LET_ALIGHT: {
    text: 'Mesdames, messieurs, merci de laisser descendre les voyageurs avant de monter à bord.',
    type: 'ALERT',
  },
  REGULATION_WAIT: {
    text: 'Mesdames, messieurs, nous patientons quelques instants en station pour régulation du trafic. Merci de votre patience.',
    type: 'ALERT',
  },
  DOORS_CLOSING: {
    text: 'Attention à la fermeture automatique des portes, veuillez vous éloigner du seuil.',
    type: 'DEPARTURE',
  },
  DISRUPTION_SLOW: {
    text: 'Information trafic : en raison d’une perturbation sur la ligne, notre marche est momentanément ralentie.',
    type: 'ALERT',
  },
  PCC_STOP_HOLD: {
    text: 'Mesdames, messieurs, sur ordre du poste de régulation, notre rame marque un arrêt momentané. Merci de rester à bord.',
    type: 'ALERT',
  },
  DOOR_OBSTRUCTION_WARN: {
    text: 'Veuillez ne pas gêner la fermeture des portes.',
    type: 'ALERT',
  },
  TERMINUS_DESCENT: {
    text: 'Terminus du tramway. Tous les voyageurs sont invités à descendre de voiture. Merci de vérifier que vous n’oubliez rien à bord.',
    type: 'ALERT',
  },
  GAP_PLATFORM: {
    text: 'Attention à l’espace entre le marchepied et le quai en descendant de la rame.',
    type: 'ARRIVAL',
  },
  BAGGAGE_SECURITY: {
    text: 'Mesdames, messieurs, dans le cadre du plan Vigipirate, ne laissez aucun bagage sans surveillance à bord ou sur les quais.',
    type: 'ALERT',
  },
  VALIDATE_TICKET: {
    text: 'Bienvenue à bord. N’oubliez pas de valider votre titre de transport à chaque montée, même en correspondance.',
    type: 'DEPARTURE',
  },
  HOLD_RAIL: {
    text: 'Pour votre sécurité, merci de bien vous tenir aux barres et poignées pendant la marche et le freinage de la rame.',
    type: 'ALERT',
  },
  EVAC_EMERGENCY: {
    text: 'Attention voyageurs : suite à un incident, nous devons évacuer la rame. Veuillez descendre calmement et suivre les consignes du personnel.',
    type: 'ALERT',
  },
  END_OF_SERVICE_DEPOT: {
    text: 'Fin de service pour cette rame. Tous les voyageurs sont invités à descendre. Retour au dépôt.',
    type: 'ARRIVAL',
  },
  PICKPOCKET_WARN: {
    text: 'Des pickpockets peuvent être présents à bord. Veillez sur vos effets personnels et gardez vos sacs fermés.',
    type: 'ALERT',
  },
  DOORS_CLEAR: {
    text: 'Merci de ne pas empêcher la fermeture des portes afin de ne pas retarder le départ de la rame.',
    type: 'DEPARTURE',
  },
};

export function getDynamicPresetAnnouncement(
  presetId: string,
  ctx: {
    termName?: string;
    nextName?: string;
    side?: DoorSide;
    provTarget?: string;
    skipName?: string;
  }
): PresetAnnouncement {
  switch (presetId) {
    case 'TERMINUS_ALIGHT':
      return {
        text: `Terminus ${ctx.termName ?? ''}. Tous les voyageurs sont invités à descendre. Merci d’avoir voyagé sur cette ligne.`,
        type: 'ARRIVAL',
      };
    case 'ALIGHT_SIDE':
      return {
        text:
          ctx.side === 'LEFT'
            ? 'Attention à la descente à gauche.'
            : 'Attention à la descente à droite.',
        type: 'APPROACH',
      };
    case 'APPROACH_TERM_PROV':
      return {
        text: `Information voyageurs : en raison d’un incident sur la ligne, cette rame aura pour terminus exceptionnel ${ctx.provTarget ?? ctx.termName ?? 'la prochaine station'}.`,
        type: 'ALERT',
      };
    case 'SKIP_STOP':
      return {
        text: `Information voyageurs : cette rame ne s’arrêtera pas à ${ctx.skipName ?? ctx.nextName ?? 'la prochaine station'}.`,
        type: 'ALERT',
      };
    default:
      return {
        text: ctx.nextName
          ? `Direction ${ctx.termName ?? ''}. Prochain arrêt : ${ctx.nextName}.`
          : 'Merci de votre attention à bord.',
        type: 'APPROACH',
      };
  }
}

export function getStationApproachSpoken(
  stationName: string,
  _platformSide: 'LEFT' | 'RIGHT' | null,
  isTerminus: boolean,
  connections: string[] = []
): { spokenText: string; bannerText: string } {
  if (isTerminus) {
    const connStr = connections.length > 0 ? ` Correspondances : ${connections.join(', ')}.` : '';
    return {
      spokenText: `Prochain arrêt : ${stationName}. Terminus du tramway. Tous les voyageurs descendent.${connStr}`,
      bannerText: `PROCHAIN ARRÊT : ${stationName.toUpperCase()} · TERMINUS`,
    };
  }

  const connStr = connections.length > 0 ? ` Correspondances : ${connections.join(', ')}.` : '';
  return {
    spokenText: `Prochain arrêt : ${stationName}.${connStr}`,
    bannerText: `PROCHAIN ARRÊT : ${stationName.toUpperCase()}`,
  };
}
