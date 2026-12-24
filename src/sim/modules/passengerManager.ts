/**
 * Rôle : Calcule les échanges voyageurs (montées, descentes, flux quai par sens) selon la charge et l'état des portes.
 * Lit : RouteStation (types.ts) et paramètres numériques fournis par l'appelant.
 * Modifie : Aucun état global (utilitaires purs retournant des résultats d'échange ou des compteurs).
 * Ne doit pas : Importer TramSimulationEngine, dessiner, jouer de l'audio ou accéder à React/DOM.
 */
import { RouteStation } from '../types';

export class PassengerManager {
  public stationPassengers = new Map<string, number>();

  public initStations(stations: RouteStation[]) {
    this.stationPassengers.clear();
    for (const st of stations) {
      const base = st.crowdLevel === 'HIGH' ? 65 : st.crowdLevel === 'MEDIUM' ? 35 : 18;
      this.stationPassengers.set(st.id, base + Math.floor(Math.random() * 16));
    }
  }

  public getPlatformCount(stationId: string): number {
    return this.stationPassengers.get(stationId) ?? 20;
  }

  public setPlatformCount(stationId: string, count: number) {
    this.stationPassengers.set(stationId, Math.max(0, count));
  }

  public calculateAlightCount(onboard: number, isTerminus: boolean, crowdLevel: string): number {
    if (isTerminus) return onboard;
    if (onboard <= 0) return 0;
    const factor = crowdLevel === 'HIGH' ? 0.35 : crowdLevel === 'MEDIUM' ? 0.22 : 0.12;
    return Math.min(onboard, Math.max(1, Math.round(onboard * factor + (Math.random() * 4 - 2))));
  }

  public calculateBoardCount(platformCount: number, capacityLeft: number): number {
    if (capacityLeft <= 0 || platformCount <= 0) return 0;
    const wantBoard = Math.min(platformCount, Math.max(2, Math.round(platformCount * 0.75)));
    return Math.min(capacityLeft, wantBoard);
  }

  public stepExchange(
    dt: number,
    alightLeft: number,
    boardLeft: number,
    doorsOpen: boolean,
    doorCount: number
  ): { alighted: number; boarded: number } {
    if (!doorsOpen) return { alighted: 0, boarded: 0 };
    // Débit passagers réaliste par porte active (~1.3 voy/s/porte)
    const rate = doorCount * 1.35 * dt;
    let alighted = 0;
    let boarded = 0;

    if (alightLeft > 0) {
      alighted = Math.min(alightLeft, Math.max(1, Math.round(rate)));
    } else if (boardLeft > 0) {
      boarded = Math.min(boardLeft, Math.max(1, Math.round(rate)));
    }

    return { alighted, boarded };
  }
}
