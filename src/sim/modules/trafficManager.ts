/**
 * Rôle : Évalue le niveau de perturbation du trafic (nominal, perturbé, très perturbé) à partir des intervalles et des retards cumulés.
 * Lit : AheadTram, PccRegulationState (types.ts) et evaluateDisruptionLevel (signalStateMachine.ts).
 * Modifie : Aucun état global (retourne le diagnostic de perturbation).
 * Ne doit pas : Importer TramSimulationEngine, dessiner, jouer de l'audio ou accéder à React/DOM.
 */
import { DisruptionLevel, evaluateDisruptionLevel } from '../signalStateMachine';
import { AheadTram, PccRegulationState } from '../types';

export class TrafficManager {
  public disruptionLevel: DisruptionLevel = 'NONE';
  public disruptionLabel = 'Trafic nominal';

  public evaluateLineDisruption(
    hwSec: number,
    aheadTrams: AheadTram[],
    pccRegulation: PccRegulationState,
    hasCollisionOrDerail: boolean
  ): { level: DisruptionLevel; label: string; severity: 'WARNING' | 'CRITICAL' } {
    let maxTramDelaySec = 0;
    let totalTramDelaySec = 0;
    let delayedCount = 0;
    let maxGapSec = 0;

    for (let i = 0; i < aheadTrams.length; i++) {
      const a = aheadTrams[i];
      if (a.delayTimer > 0) {
        delayedCount++;
        totalTramDelaySec += a.delayTimer;
        if (a.delayTimer > maxTramDelaySec) {
          maxTramDelaySec = a.delayTimer;
        }
      }
      if (i > 0) {
        const gapM = Math.abs(a.s - aheadTrams[i - 1].s);
        const gapSec = gapM / 8.5;
        if (gapSec > maxGapSec) maxGapSec = gapSec;
      }
    }

    const res = evaluateDisruptionLevel({
      hwSec,
      maxGapSec,
      delayedCount,
      maxTramDelaySec,
      totalTramDelaySec,
      pccMode: pccRegulation.mode,
      hasHoldIncident: pccRegulation.mode === 'TRAFFIC_INTERRUPTED' || pccRegulation.mode === 'PROVISIONAL_TERMINUS',
      hasAccidentOrCollision: hasCollisionOrDerail,
    });

    this.disruptionLevel = res.level;
    this.disruptionLabel = res.label;
    return res;
  }
}
