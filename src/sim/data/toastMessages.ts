/**
 * Libellés des notifications toast (conduite, sécurité, VACMA, portes, signaux).
 * Extrait de la logique de simulation pour séparer les contenus textuels du moteur.
 */

export const TOASTS = {
  STATION_BOARDING: 'À quai : embarquement en cours — fermez les portes (D) pour partir.',
  TRAM_UNPOWERED: 'Rame éteinte : mettez le tram en marche avant de tracter.',
  ALARM_RESET_OK: 'Signal d’alarme voyageur réarmé à l’arrêt.',
  VACMA_ALERT: 'Veille automatique VACMA : appuyez sur V pour acquitter.',
  EMERGENCY_BRAKE_ARMED: (reason: string) => `ARRÊT D'URGENCE : ${reason}`,
  EMERGENCY_BRAKE_WAIT_STOP: "Attendez l'arrêt complet pour réarmer le FU.",
  EMERGENCY_BRAKE_RESET: 'Freinage d’urgence réarmé.',
  DEPARTURE_TRACK_BOARDING: 'Embarquement au quai de départ — suivez l’horaire SAEIV.',
  SIGNAL_RECLOSE_WARNING: (sigName: string) =>
    `Signal de sortie refermé (${sigName} · aucun départ) — gong 2× ou nouvelle demande requise.`,
  DOOR_OBSTRUCTED: (doorNum: number) =>
    `Porte ${doorNum} bloquée par un obstacle — réouverture automatique.`,
  DOORS_FORCED_CLOSE: 'Fermeture énergique des portes enclenchée (avertisseur sonore activé).',
  WEATHER_EVOLVED: (label: string) => `Météo évolutive : ${label}`,
  PASSENGER_DOOR_EXIT: 'Sorti de la rame par la porte ouverte.',
  SEATED_IN_TRAM: 'Installé confortablement à une place assise.',
} as const;
