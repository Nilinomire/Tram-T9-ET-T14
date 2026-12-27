/**
 * Rôle : Définit le contrat TypeScript des messages entrants/sortants et de la frame de rendu échangés entre simWorker et simWorkerProxy.
 * Lit : types.ts et AudioWorkerEvent (audioEngine.ts).
 * Modifie : Aucun état (types uniquement).
 * Ne doit pas : Contenir de logique runtime, d'imports DOM/React ou d'effets de bord.
 */
import type { AudioWorkerEvent } from '../audioEngine';
import type { EsblyHubSnapshot, T14BranchTramState } from '../t14HubLogic';
import type {
  ActiveRadioIncident,
  AheadTram,
  CabMotionState,
  CrossoverSignalInfo,
  Direction,
  LineId,
  ManualSwitchFault,
  OppositeTram,
  OrlyDepotSignal,
  ParallelVehicle,
  PccRegulationState,
  PlayerRole,
  PlayerWalkState,
  PowerSectionZone,
  R17Aspect,
  RailStructureLandmark,
  RealismLevel,
  RouteStation,
  SandboxSettings,
  SimulationSnapshot,
  SpeedZone,
  StationSielInfo,
  T14MissionCode,
  T3aCrossingTram,
  TerminusSwitchAspect,
  TerminusSwitchSignal,
  TrackSegment,
  TrackSign,
  TramState,
  VisibleIncidentScene,
  WeatherMode,
  WeatherState,
  WorkZoneState,
} from '../types';

export interface StartRunOptionsPayload {
  sandboxEnabled?: boolean;
  initialRole?: PlayerRole;
  lineId?: LineId;
  fastClockEnabled?: boolean;
  t14MissionCode?: T14MissionCode;
  t14ExpressMode?: boolean;
}

export interface WorkerGeometryBundle {
  geometryVersion: number;
  lineId: LineId;
  isSingleTrack: boolean;
  routeLengthM: number;
  segments: TrackSegment[];
  signs: TrackSign[];
  speedZones: SpeedZone[];
  structures: RailStructureLandmark[];
}

export interface WorkerRenderFrame {
  geometryVersion: number;
  status: 'BRIEFING' | 'RUNNING' | 'PAUSED' | 'FINISHED';
  direction: Direction;
  lineId: LineId;
  isSingleTrack: boolean;
  routeLengthM: number;
  nextStationIndex: number;
  tram: TramState;
  walk: PlayerWalkState;
  weather: WeatherState;
  stations: RouteStation[];
  intersections: import('../types').IntersectionState[];
  aheadTrams: AheadTram[];
  oppositeTrams: OppositeTram[];
  parallelCars: ParallelVehicle[];
  workZone: WorkZoneState | null;
  terminusSwitch: TerminusSwitchSignal | null;
  originSwitch: TerminusSwitchSignal | null;
  orlyDepotSignal: OrlyDepotSignal | null;
  cabMotion: CabMotionState;
  cabLookYaw: number;
  cabLookPitch: number;
  stormFlashIntensity: number;
  orlyPlaneProgress: number;
  emergencyVehicleIxId: string | null;
  blockingCarIxId: string | null;
  visibleIncidents: VisibleIncidentScene[];
  t3aTrams: T3aCrossingTram[];
  t3aSignalAspect: R17Aspect;
  pccRegulation: PccRegulationState;
  evacuatedEmptyRun: boolean;
  playerShortTurnStationId: string | null;
  sandbox: SandboxSettings;
  activeRadioIncident: ActiveRadioIncident | null;
  startMinuteOfDay: number;
  clockTimeSec: number;
  playerRoutedToOrlyDepot: boolean;
  playerNoPassengersDisplay: string | null;
  canonicalForwardDest: string;
  canonicalReverseDest: string;
  playerDestinationInfo: { station: RouteStation; label: string; isShortTurn: boolean };
  activeTerminusStationId: string;
  activeTerminusS: number;
  crossoverSignals: CrossoverSignalInfo[];
  terminusTiroirEntryAspect: TerminusSwitchAspect;
  originTiroirEntryAspect: TerminusSwitchAspect;
  terminusTiroirBranchExits: [boolean, boolean];
  originTiroirBranchExits: [boolean, boolean];
  track1OriginDepartureClear: boolean;
  track2TerminusDepartureClear: boolean;
  aiNoPassengersById: Record<string, string | null>;
  sielByStationId: Record<string, StationSielInfo>;
  interruptionZoneMinS: number | null;
  interruptionZoneMaxS: number | null;
  currentHourDecimal: number;
  simTimeSec: number;
  lastTrack1DepartSimSec: number;
  lastTrack2DepartSimSec: number;
  effectiveHeadwayPhysicalSec: number;
  t14MissionCode: T14MissionCode;
  t14ExpressMode: boolean;
  powerSections: PowerSectionZone[];
  manualSwitchFaults: ManualSwitchFault[];
  t14BranchTrams: T14BranchTramState[];
  esblyHub: EsblyHubSnapshot | null;
  tunnelFactor: number;
  activeTunnelLabel: string | null;
  trackSurface: 'PAVE' | 'BALLAST' | 'BETON' | 'GAZON';
  tractionEngaging: boolean;
}

export type WorkerInboundMessage =
  | {
      type: 'START_RUN';
      direction: Direction;
      weatherMode: WeatherMode;
      startStationIdx: number;
      startMinuteOfDay: number;
      realismLevel: RealismLevel;
      opts?: StartRunOptionsPayload;
    }
  | {
      type: 'STEP';
      dt: number;
      seq: number;
    }
  | {
      type: 'CALL';
      method: string;
      args: unknown[];
      lookTs?: number;
    }
  | {
      type: 'SET_STATUS';
      status: 'BRIEFING' | 'RUNNING' | 'PAUSED' | 'FINISHED';
    }
  | {
      type: 'GET_SIEL';
      stationId: string;
    };

export type WorkerOutboundMessage =
  | {
      type: 'STATE';
      seq?: number;
      lookTs?: number;
      frame: WorkerRenderFrame;
      geometry?: WorkerGeometryBundle;
      snapshot?: SimulationSnapshot;
      audioEvents: AudioWorkerEvent[];
    }
  | {
      type: 'SIEL';
      stationId: string;
      info: StationSielInfo;
    }
  | {
      type: 'ERROR';
      message: string;
    };
