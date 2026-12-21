/**
 * Messages radio, réponses et libellés du Poste de Commande Centralisée (PCC).
 * Extrait de la logique de simulation pour séparer les contenus textuels du moteur.
 */

export function getPccNominalReply(lineId: string): string {
  return `PCC ${lineId} reçu : ligne fluide, poursuivez selon la marche horaire SAEIV.`;
}

export function getPccPassengerAlarmReply(lineId: string, stopped: boolean): string {
  if (stopped) {
    return `PCC ${lineId} : Alarme voyageur vérifiée par caméra embarquée — réarmement validé, reprenez le service.`;
  }
  return `PCC ${lineId} : Immobilisez la rame au plus vite pour vérifier et réarmer l’alarme voyageur !`;
}

export function getPccInterruptionReply(
  lineId: string,
  reason: string | undefined,
  minsLeft: number,
  nearestStationName?: string
): string {
  const stLabel = nearestStationName ? ` (${nearestStationName})` : '';
  const effReason = reason ?? 'Interruption de trafic en cours';
  return `PCC ${lineId} : ${effReason}. Reprise estimée dans ~${minsLeft} min — rejoignez la station la plus proche${stLabel} (ou attendez devant le signal d’entrée si le quai est occupé).`;
}

export function getPccSectorInterruptionReply(
  lineId: string,
  reason: string | undefined,
  minsLeft: number
): string {
  const effReason = reason ?? 'incident';
  return `PCC ${lineId} : Interruption localisée sur un autre secteur (${effReason}, ~${minsLeft} min). Votre secteur reste circulable.`;
}

export function getPccProvisionalTerminusReply(lineId: string, terminusName: string): string {
  return `PCC ${lineId} : Maintenez l’ordre de régulation — terminus provisoire confirmé à ${terminusName}.`;
}

export function getPccSacFaultReply(lineId: string, signalName: string): string {
  return `PCC ${lineId} : Boucle SAC de ${signalName} réinitialisée à distance. Passage imminent (marche prudente).`;
}

export function getPccBlockingCarReply(lineId: string, locationName: string): string {
  return `PCC ${lineId} : Véhicule gênant signalé à ${locationName} — maintenez le gong/klaxon, police municipale prévenue.`;
}

export function getPccEmergencyVehicleReply(lineId: string): string {
  return `PCC ${lineId} : Priorité absolue accordée aux secours sur l’axe routier, patientez quelques secondes.`;
}

export function getPccWorkZoneReply(lineId: string, reason: string, limitKmh: number): string {
  return `PCC ${lineId} : Zone de travaux confirmée (${reason}). Respectez la limitation ${limitKmh} km/h.`;
}

export function getPccSpacingAheadReply(lineId: string, gapM: number, delayed: boolean): string {
  if (delayed) {
    return `PCC ${lineId} : Rame devant à ${gapM} m retenue en station. Adaptez votre allure.`;
  }
  return `PCC ${lineId} : Vous rattrapez la rame précédente (${gapM} m). Conduite souple recommandée.`;
}

export function getPccRadioAckMessage(tramId: string): string {
  return `CONTACT RADIO · ${tramId} : « Bien reçu PCC, rame sous contrôle, RAS sur le parcours. »`;
}
