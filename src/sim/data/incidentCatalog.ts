import { ActiveRadioIncident, BackgroundIncidentKind, DoorSide, IntersectionState, LineId, RouteStation } from '../types';

export interface RadioIncidentBuildContext {
  bannerId: number;
  lineId: LineId;
  simTimeSec: number;
  kind: BackgroundIncidentKind;
  stationContext: string;
  atPlatform: RouteStation | null;
  targetStation: RouteStation;
  doorSide: DoorSide;
  doorCount: number;
  doorIdx: number;
  provCandidate: RouteStation | undefined;
  targetIx: IntersectionState | undefined;
  targetIxDistanceM: number;
  obsIx: IntersectionState | undefined;
  obsIxDistanceM: number;
}

export function buildBackgroundRadioIncident(ctx: RadioIncidentBuildContext): ActiveRadioIncident {
  const {
    bannerId,
    lineId,
    simTimeSec,
    kind,
    stationContext,
    atPlatform,
    targetStation,
    doorSide,
    doorCount,
    doorIdx,
    provCandidate,
    targetIx,
    targetIxDistanceM,
    obsIx,
    obsIxDistanceM,
  } = ctx;

  switch (kind) {
    case 'COLIS_SUSPECT': {
      return {
        id: bannerId,
        kind,
        title: 'Bagage oublié signalé en voiture 3',
        stationContext,
        radioPrompt: `PCC ${lineId} : Un bagage abandonné est signalé en voiture 3 (${atPlatform ? 'à quai devant vous' : `intervention préparée pour ${targetStation.name}`}). Quelle procédure appliquez-vous ?`,
        severity: 'CRITICAL',
        triggeredAtSimSec: simTimeSec,
        expiresAtSimSec: simTimeSec + 45,
        options: [
          provCandidate
            ? {
                id: 'terminus-provisoire',
                label: `Terminus provisoire à ${provCandidate.name} (sans évacuation anticipée)`,
                summary: `Annonce voyageurs, poursuite normale jusqu’à ${provCandidate.name} puis descente & aiguillage.`,
                delayImpactLabel: '+1m30s horaire',
                delayImpactSec: 90,
                holdSec: 0,
                comfortDelta: 1,
                outcomeText: `Service limité à ${provCandidate.name} pour contrôle sûreté à l’arrivée.`,
              }
            : {
                id: 'evacuer-quai',
                label: atPlatform
                  ? 'Contrôle Police / Vigipirate à quai'
                  : `Attendre Police / Vigipirate au quai ${targetStation.name}`,
                summary: 'Poursuite normale jusqu’à la station puis contrôle sûreté à quai (1m20s réel).',
                delayImpactLabel: '+1m20s réel',
                delayImpactSec: 80,
                holdSec: 80,
                comfortDelta: 2,
                outcomeText: 'Équipes Police / Vigipirate dépêchées sur le quai.',
              },
          {
            id: 'controle-cameras',
            label: atPlatform
              ? 'Levée de doute par agent RATP à quai'
              : `Agent RATP à quai à ${targetStation.name}`,
            summary: 'Vous roulez normalement et l’agent intervient une fois arrêté à quai (55s réel).',
            delayImpactLabel: '+55s réel',
            delayImpactSec: 55,
            holdSec: 55,
            comfortDelta: 0,
            outcomeText:
              'Agent RATP sur quai pour levée de doute : bagage contrôlé et dégagé.',
          },
          {
            id: 'interrompre-parcelle',
            label: 'Interrompre le trafic sur cette parcelle (Périmètre sûreté)',
            summary: 'Interruption localisée uniquement sur le tronçon de votre rame (~15 min) sans bloquer le reste de la ligne.',
            delayImpactLabel: 'Interruption locale',
            delayImpactSec: 900,
            holdSec: 0,
            comfortDelta: 2,
            outcomeText: 'Périmètre de sécurité établi sur la parcelle — déminage en cours.',
          },
          {
            id: 'interphone',
            label: 'Appel micro salle sans arrêt prolongé',
            summary: 'Gain horaire maximal, contrôle visuel minimal.',
            delayImpactLabel: 'Immédiat',
            delayImpactSec: 0,
            holdSec: 0,
            comfortDelta: -5,
            outcomeText:
              'Annonce sonore diffusée à bord. Surveillance maintenue jusqu’au prochain arrêt.',
          },
        ],
      };
    }

    case 'MALAISE_VOYAGEUR': {
      return {
        id: bannerId,
        kind,
        title: 'Malaise voyageur en rame',
        stationContext,
        radioPrompt: `PCC ${lineId} : Alerte interphone pour malaise voyageur porte 3 (${atPlatform ? 'à quai' : `accueil prévu à l’arrêt en station ${targetStation.name}`}). Confirmez la prise en charge :`,
        severity: 'CRITICAL',
        triggeredAtSimSec: simTimeSec,
        expiresAtSimSec: simTimeSec + 45,
        options: [
          {
            id: 'samu-quai',
            label: atPlatform
              ? 'Prise en charge SAMU à quai'
              : `Déclencher SAMU au quai ${targetStation.name}`,
            summary: atPlatform
              ? 'Ambulance SAMU et secouristes visibles immédiatement à quai (1m20s réel).'
              : `Vous continuez jusqu’à ${targetStation.name} ; le SAMU vous y attend à l’arrêt (1m20s réel).`,
            delayImpactLabel: '+1m20s réel',
            delayImpactSec: 80,
            holdSec: 80,
            comfortDelta: 4,
            outcomeText:
              'Ambulance SAMU mobilisée sur le quai pour prise en charge médicale.',
          },
          {
            id: 'appel-medecin',
            label: atPlatform
              ? 'Secouriste & agent RATP à quai'
              : `Secouriste & agent RATP à ${targetStation.name}`,
            summary: 'Prise en charge dès votre arrêt complet en station (45s réel).',
            delayImpactLabel: '+45s réel',
            delayImpactSec: 45,
            holdSec: 45,
            comfortDelta: 1,
            outcomeText:
              'Un secouriste prend le relais dès l’arrêt complet en station.',
          },
          {
            id: 'interrompre-parcelle',
            label: 'Interrompre la parcelle & limiter aux terminus provisoires',
            summary: 'Ferme votre section avec retournement en diagonale des autres rames de part et d’autre.',
            delayImpactLabel: 'Coupure locale',
            delayImpactSec: 900,
            holdSec: 0,
            comfortDelta: 2,
            outcomeText: 'Section fermée pour prise en charge médicale ; trafic maintenu de part et d’autre.',
          },
          {
            id: 'continuer',
            label: 'Maintenir la marche normale jusqu’au terminus',
            summary: 'Préserve l’horaire immédiat mais dégrade fortement le confort.',
            delayImpactLabel: 'Immédiat',
            delayImpactSec: 0,
            holdSec: 0,
            comfortDelta: -8,
            outcomeText:
              'Poursuite de mission sous surveillance caméra cabine. Voyageurs inquiets.',
          },
        ],
      };
    }

    case 'SIGNAL_DEFAILLANT': {
      const ixLabel = targetIx ? `${targetIx.name} (${targetIxDistanceM} m)` : 'secteur aval';
      return {
        id: bannerId,
        kind,
        title: `Signal R17 en défaut · ${targetIx?.name ?? 'Carrefour'}`,
        stationContext,
        radioPrompt: `PCC ${lineId} : Armoire SLT en défaut sur le signal ${ixLabel} (voyant HS clignotant devant vous). Quelle consigne validez-vous ?`,
        severity: 'WARNING',
        triggeredAtSimSec: simTimeSec,
        expiresAtSimSec: simTimeSec + 45,
        options: [
          {
            id: 'ordre-ecrit',
            label: 'Ordre écrit de franchissement à vue (20 km/h)',
            summary: 'Autorisation PCC : franchissez uniquement ce signal en panne à moins de 20 km/h.',
            delayImpactLabel: 'Signal < 20 km/h',
            delayImpactSec: 0,
            holdSec: 0,
            comfortDelta: 1,
            speedLimitCapKmh: 20,
            speedCapDurationSec: 24,
            outcomeText:
              'Autorisation validée : franchissez le signal en panne à moins de 20 km/h.',
          },
          {
            id: 'attente-reinit',
            label: 'Patienter l’équipe maintenance SLT sur place',
            summary: 'Dépannage visible de l’armoire par les techniciens au pied du signal (1m15s réel).',
            delayImpactLabel: '+1m15s réel',
            delayImpactSec: 75,
            holdSec: 75,
            comfortDelta: 2,
            outcomeText:
              'Équipe signalisation sur place : armoire SLT réinitialisée.',
          },
          {
            id: 'interrompre-parcelle',
            label: 'Interrompre la parcelle & limiter aux terminus provisoires',
            summary: 'Ferme votre section en sécurité avec retournement en diagonale aux terminus provisoires voisins.',
            delayImpactLabel: 'Coupure locale',
            delayImpactSec: 900,
            holdSec: 0,
            comfortDelta: 1,
            outcomeText: 'Parcelle fermée au trafic ; exploitation maintenue sur les portions ouvertes.',
          },
          {
            id: 'marche-prudente',
            label: 'Poursuivre en marche prudente (40 km/h)',
            summary: 'Autorise le franchissement de ce signal en panne à moins de 40 km/h.',
            delayImpactLabel: 'Signal < 40 km/h',
            delayImpactSec: 0,
            holdSec: 0,
            comfortDelta: -3,
            speedLimitCapKmh: 40,
            speedCapDurationSec: 35,
            outcomeText:
              'Autorisation validée : franchissez le signal en panne à moins de 40 km/h.',
          },
        ],
      };
    }

    case 'DEFAUT_PORTE': {
      const doorNum = doorCount - doorIdx;
      return {
        id: bannerId,
        kind,
        title: `Défaut capteur porte latérale ${doorSide === 'LEFT' ? 'G' : 'D'}${doorNum}`,
        stationContext,
        radioPrompt: `PCC ${lineId} : Défaut capteur visible au synoptique sur la porte n°${doorNum} (${doorSide === 'LEFT' ? 'gauche' : 'droite'}). Action souhaitée ?`,
        severity: 'WARNING',
        triggeredAtSimSec: simTimeSec,
        expiresAtSimSec: simTimeSec + 45,
        options: [
          {
            id: 'intervention-conducteur',
            label: 'Sortir fermer & verrouiller manuellement (Carré)',
            summary: `Procédure complète sur le quai : sortir de cabine et isoler P${doorNum}.`,
            delayImpactLabel: 'Manuel quai',
            delayImpactSec: 0,
            holdSec: 0,
            comfortDelta: 2,
            outcomeText: `Procédure manuelle conducteur engagée : sortez sur le quai pour verrouiller la porte n°${doorNum}.`,
          },
          {
            id: 'isoler-porte',
            label: 'Intervention agent RATP sur quai pour isoler P4',
            summary: 'Neutralisation du vantail par l’équipe d’intervention (45s réel).',
            delayImpactLabel: '+45s réel',
            delayImpactSec: 45,
            holdSec: 45,
            comfortDelta: 1,
            outcomeText: 'Agent d’intervention sur porte n°4 : vantail isolé en sécurité.',
          },
          {
            id: 'interrompre-parcelle',
            label: 'Interrompre la parcelle & maintenir le reste de la ligne',
            summary: 'Immobilise la section et retourne les autres rames en diagonale aux terminus provisoires.',
            delayImpactLabel: 'Coupure locale',
            delayImpactSec: 900,
            holdSec: 0,
            comfortDelta: 1,
            outcomeText: 'Section coupée pour dépannage rame ; reste de la ligne exploité en terminus provisoires.',
          },
          {
            id: 'rearmement',
            label: 'Réarmement boucle de sécurité depuis cabine',
            summary: 'Réinitialisation rapide depuis la cabine sous contrôle (15s réel).',
            delayImpactLabel: '+15s réel',
            delayImpactSec: 15,
            holdSec: 15,
            comfortDelta: 0,
            outcomeText: 'Boucle sécurité porte n°4 réarmée avec succès.',
          },
        ],
      };
    }

    default: {
      const ixName = obsIx?.name ?? 'Carrefour';
      return {
        id: bannerId,
        kind: 'ENCOMBREMENT_VOIE',
        title: `Utilitaire bloquant à ${ixName} (~${obsIxDistanceM} m)`,
        stationContext,
        radioPrompt: `PCC ${lineId} : Un utilitaire empiète directement sur les rails au carrefour ${ixName} (~${obsIxDistanceM} m devant vous). Quelle décision prenez-vous ?`,
        severity: 'WARNING',
        triggeredAtSimSec: simTimeSec,
        expiresAtSimSec: simTimeSec + 45,
        options: [
          {
            id: 'police-municipale',
            label: 'Arrêt et attendre dégagement police municipale',
            summary: 'Intervention police visible au carrefour pour évacuer le véhicule (1m20s réel).',
            delayImpactLabel: '+1m20s réel',
            delayImpactSec: 80,
            holdSec: 80,
            comfortDelta: 2,
            outcomeText: 'Police municipale sur place : utilitaire dégagé hors du carrefour.',
          },
          {
            id: 'interrompre-parcelle',
            label: 'Interrompre cette parcelle & limiter aux terminus provisoires',
            summary: 'Ferme votre section et retourne les autres trams en diagonale de part et d’autre.',
            delayImpactLabel: 'Coupure locale',
            delayImpactSec: 900,
            holdSec: 0,
            comfortDelta: 1,
            outcomeText: 'Section coupée pendant le dégagement ; trafic maintenu sur les tronçons ouverts.',
          },
          {
            id: 'marche-vue-gong',
            label: 'Franchir au pas (15 km/h) avec gong préventif',
            summary: 'L’utilitaire se décale légèrement : passage prudent au pas.',
            delayImpactLabel: 'Au pas 15 km/h',
            delayImpactSec: 0,
            holdSec: 0,
            comfortDelta: 0,
            speedLimitCapKmh: 15,
            speedCapDurationSec: 25,
            outcomeText: 'Franchissement à vue 15 km/h validé pendant le dégagement.',
          },
          {
            id: 'regulation-quai',
            label: 'Retenue courte le temps que le conducteur dégage',
            summary: 'Attente de sécurité avant reprise en ligne (50s réel).',
            delayImpactLabel: '+50s réel',
            delayImpactSec: 50,
            holdSec: 50,
            comfortDelta: 1,
            outcomeText: 'Carrefour dégagé par le conducteur du véhicule.',
          },
        ],
      };
    }
  }
}
