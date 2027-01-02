import type {
  CollisionDamageDetails,
  CollisionSeverity,
  PlayerServiceMode,
} from './collisionProcedure';

import type { EsblyHubSnapshot, T14BranchTramState } from './t14HubLogic';

export type { CollisionDamageDetails, CollisionSeverity, PlayerServiceMode };

export type LineId = 'T9' | 'T14';

export type Direction = 'SOUTHBOUND' | 'NORTHBOUND';

export type RealismLevel = 'CALM' | 'REALISTIC' | 'INTENSE';

export type WeatherMode = 'DRY' | 'LIGHT_RAIN' | 'STORM' | 'FOG' | 'ICE' | 'DYNAMIC';
export type ActiveWeather = 'DRY' | 'LIGHT_RAIN' | 'STORM' | 'FOG' | 'ICE';

export type T14MissionCode = 'T14-A' | 'T14-B' | 'T14-C';
export type VoltageMode = '25kV' | '750V';
export type PmrRampState = 'RETRACTED' | 'DEPLOYING' | 'DEPLOYED' | 'RETRACTING';

export interface PowerSectionZone {
  id: string;
  kind: 'CHANGEOVER_25KV_750V' | 'SECTIONING_SPT';
  startS: number;
  endS: number;
  signS: number;
  fromVoltage: VoltageMode;
  toVoltage: VoltageMode;
  label: string;
  triggeredThisPass?: boolean;
}

export interface ManualSwitchFault {
  id: string;
  name: string;
  s: number;
  lateralX: number;
  stationId: string;
  targetBranch: 'CRECY' | 'CHESSY' | 'MAIN';
  state: 'NORMAL' | 'FAULTED' | 'THROWN';
  faultReason?: string;
}

export type SceneryTheme =
  | 'PARIS_HAUSSMANN'
  | 'PARIS_13E_DALLE'
  | 'URBAN_RD5'
  | 'GREEN_AVENUE'
  | 'AIRPORT_CORRIDOR'
  | 'ESBLY_GARE_P'
  | 'CANAL_CHALIFERT'
  | 'VALLEE_GRAND_MORIN'
  | 'BRIE_VILLAGE'
  | 'FOREST_BRIE'
  | 'CRECY_HISTORIQUE'
  | 'SUBURBAN_AVENUE'
  | 'VAL_DEUROPE_MALL'
  | 'CHESSY_PARVIS';

export interface RailStructureLandmark {
  id: string;
  kind:
    | 'LINE_P_CORRIDOR'
    | 'CANAL_BRIDGE'
    | 'D5D_VIADUCT'
    | 'A4_VIADUCT'
    | 'MORIN_RIVER_BRIDGE'
    | 'CHESSY_PLAZA'
    | 'VAL_DEUROPE_COMPLEX';
  label: string;
  startS: number;
  endS: number;
}

export type DoorSide = 'LEFT' | 'RIGHT';
export type DoorState = 'CLOSED' | 'OPENING' | 'OPEN' | 'CLOSING';

export type R17Aspect = 'HORIZONTAL' | 'DISC' | 'VERTICAL';
export type R17FaultMode = 'FLASHING_DISC' | 'DARK';
export type R17DisplayAspect = R17Aspect | R17FaultMode;
export type TerminusSwitchAspect =
  | 'RED_HORIZONTAL'
  | 'GREEN_VERTICAL'
  | 'ORANGE_DIAGONAL';
export type TerminusPhase =
  | 'NONE'
  | 'AT_ARRIVAL_PLATFORM'
  | 'SHUNT_TO_TIROIR'
  | 'IN_TIROIR'
  | 'TO_DEPOT'
  | 'FROM_DEPOT'
  | 'SHUNT_TO_DEPARTURE'
  | 'AT_DEPARTURE_PLATFORM'
  | 'RETURN_READY';
export type ControlMode = 'DRIVING' | 'WALKING';
export type PlayerRole = 'DRIVER' | 'PASSENGER';
export type CabEnd = 'A' | 'B';
export type CrowdLevel = 'LOW' | 'MEDIUM' | 'HIGH';

export interface SandboxSettings {
  enabled: boolean;
  timeScale: 1 | 2 | 4 | 6 | 8 | 12 | 16 | 20;
  headwayOverrideMin: number | null;
  vacmaEnabled: boolean;
  autoIncidentsEnabled: boolean;
  unlimitedMode: boolean;
  aiPlayerTramAutopilot: boolean;
  passengerDemandMultiplier?: 0.5 | 1 | 1.5 | 2;
  aiDrivingStyle?: 'ECO' | 'NORMAL' | 'SPORT';
  signalPriorityMode?: 'NORMAL' | 'ABSOLUTE' | 'DEGRADED';
  incidentFrequency?: 'OFF' | 'LOW' | 'NORMAL' | 'HIGH';
  stationVoiceEnabled?: boolean;
  minStationDwellSec?: 6 | 10 | 15 | 22;
  fastClockEnabled?: boolean;
}

export interface StationArrivalEntry {
  etaMinutes: number;
  isPlayer: boolean;
  atPlatform: boolean;
  approaching?: boolean;
  departingImminent?: boolean;
  delayed?: boolean;
  isLastTram?: boolean;
  destinationLabel: string;
  tramId?: string;
}

export interface StationSielInfo {
  lineId?: LineId;
  stationId: string;
  stationName: string;
  clockLabel: string;
  lineDisruptionMessage: string | null;
  dir1Label: string;
  dir1Arrivals: StationArrivalEntry[];
  dir1Stops?: string[];
  dir1EndOfService?: boolean;
  dir2Label: string;
  dir2Arrivals: StationArrivalEntry[];
  dir2Stops?: string[];
  dir2EndOfService?: boolean;
  combinedArrivals?: StationArrivalEntry[];
  interruptedZone?: boolean;
  endOfService?: boolean;
  endOfServiceMessage?: string | null;
}
export type SignalKind =
  | 'INTERSECTION'
  | 'PEDESTRIAN'
  | 'PEDESTRIAN_R25'
  | 'SPACING_SWITCH'
  | 'STATION_ENTRY'
  | 'STATION_EXIT';
export type IntersectionPhase =
  | 'ROAD_GREEN'
  | 'ROAD_AMBER'
  | 'ALL_RED_CLEARANCE'
  | 'TRAM_ACTIVE'
  | 'TRAM_CLOSING';

export interface TrackSign {
  id: string;
  s: number;
  kind:
    | 'GONG'
    | 'STOP_45M'
    | 'SWITCH_AHEAD'
    | 'TIROIR_STOP'
    | 'VOLTAGE_CHANGE'
    | 'SPT_CUT'
    | 'SNCF_CARRE'
    | 'SNCF_AVERT'
    | 'TIV_LIMIT';
  label: string;
  lateralX?: number;
  faceDir?: 1 | -1;
}

export interface StationDef {
  id: string;
  index: number; // 1..22
  name: string;
  city: string;
  distanceM: number; // Southbound position in meters (0 .. 12840)
  connections: string[];
  platformSideSouthbound: DoorSide;
  scenery: SceneryTheme;
  isExtension?: boolean;
  dwellSeconds: number;
  crowdLevel: CrowdLevel;
  platformPassengers: number;
  paxPer30Sec: number;
  announcementNote?: string;
  branchId?: 'HUB' | 'CRECY' | 'CHESSY';
  voltageZone?: VoltageMode;
  hasTourists?: boolean;
  hasPassingLoop?: boolean;
}

export interface RouteStation {
  id: string;
  order: number;
  name: string;
  city: string;
  s: number; // Position along active route in meters
  connections: string[];
  platformSide: DoorSide;
  scenery: SceneryTheme;
  isExtension?: boolean;
  scheduledArrivalSec: number;
  scheduledDepartureSec: number;
  actualArrivalSec: number | null;
  actualDepartureSec: number | null;
  served: boolean;
  stopErrorM: number | null;
  dwellSeconds: number;
  crowdLevel: CrowdLevel;
  platformPassengers: number;
  oppositePlatformPassengers?: number;
  paxPer30Sec: number;
  paxAccumTimerSec: number;
  paxAccumOppTimerSec?: number;
  lastServedSimSec: number;
  lastServedOppSimSec?: number;
  branchId?: 'HUB' | 'CRECY' | 'CHESSY';
  voltageZone?: VoltageMode;
  hasTourists?: boolean;
  hasPassingLoop?: boolean;
  pmrWaiting?: boolean;
  pmrBoardedThisStop?: boolean;
  isSkippedExpress?: boolean;
}

export interface SpeedZone {
  startS: number;
  endS: number;
  limitKmh: number;
  label?: string;
}

export interface TrackSegment {
  startS: number;
  endS: number;
  curvature: number; // rad/m (-0.004 to +0.004)
  gradePerMille: number; // -25 to +25
  grassTrack: boolean; // vegetated turf vs urban paved track
  scenery: SceneryTheme;
}

export interface RoadVehicle {
  id: string;
  lane: 0 | 1; // 0 = left->right, 1 = right->left
  lateralPos: number; // meters from track center (-45 to +45)
  speedMs: number;
  maxSpeedMs: number;
  lengthM: number;
  color: string;
  type: 'SEDAN' | 'SUV' | 'VAN' | 'BUS';
  braking: boolean;
  honkedAt: boolean;
  strandedOnRails?: boolean;
  crashed?: boolean;
  forceClearRails?: boolean;
  roundaboutAngleRad?: number;
  roundaboutPhase?: 'APPROACH' | 'RING' | 'EXIT';
  roundaboutArmSide?: -1 | 1;
  roundaboutRingDistM?: number;
  roundaboutArmS?: number;
  roundaboutArmProgress?: number;
  roundaboutLaneIdx?: 0 | 1;
  roundaboutRingRadiusM?: number;
  roundaboutHeadingRad?: number;
}

export interface IntersectionState {
  id: string;
  name: string;
  kind: SignalKind;
  s: number; // center of intersection / crossing on track
  widthM: number; // road crossing width (4 - 18m)
  loopRangeM: number; // detection distance (60 - 175m)
  minRoadGreenLeft: number; // minimum green wait before yielding
  hasSwitchIndicator?: boolean;
  stationId?: string;
  phase: IntersectionPhase;
  phaseTimer: number;
  tramActiveElapsed: number;
  r17: R17Aspect;
  sacDiamond: boolean; // Prise en compte (loop detected)
  sacExclamation: boolean; // Changement imminent (ouverture ou fermeture)
  sacBlinkPhase: number;
  r17Rev?: R17Aspect; // Track 2 (-s direction) signal aspect
  sacDiamondRev?: boolean;
  sacExclamationRev?: boolean;
  loopTriggered: boolean;
  clearanceTimeLeft: number;
  vehicles: RoadVehicle[];
  pedestriansOffset: number;
  spawnCooldown: number;
  violationLogged: boolean;
  faultTimer?: number;
  faultReason?: string | null;
  faultMode?: R17FaultMode | null;
  faultRuleWarned?: boolean;
  faultFullStopMade?: boolean;
  openDurationSec?: number;
  sacExclamationActive?: boolean;
  preOpenTimer?: number;
  preOpenRevTimer?: number;
  isT3aCrossing?: boolean;
  isLevelCrossing?: boolean;
  barrierCloseFrac?: number;
  isRoundabout?: boolean;
  roundaboutRadiusM?: number;
  carGreenElapsed?: number;
  diamondDuration?: number;
  diamondElapsed?: number;
  diamondDurationRev?: number;
  diamondElapsedRev?: number;
  openDurationRevSec?: number;
  tramActiveRevElapsed?: number;
  phaseRev?: 'ROAD_GREEN' | 'TRAM_ACTIVE' | 'TRAM_CLOSING';
  sacExclamationActiveRev?: boolean;
  timedOutAwaitingRedetectRev?: boolean;
  r25Active?: boolean;
  r25SyncDelay?: number;
  r25SafetyTimer?: number;
  r25PreExclTimer?: number;
  r25ExclTimer?: number;
  timedOutAwaitingRedetect?: boolean;
  discTriggerDist?: number;
  discTriggerSpeedKmh?: number;
}

export interface T3aCrossingTram {
  id: string;
  x: number;
  sTrack: number;
  dir: 1 | -1;
  speedMs: number;
  braking: boolean;
  destinationLabel: string;
  inCrossingBox: boolean;
}

export type PccDecisionCategory =
  | 'DEPOT'
  | 'PROVISIONAL'
  | 'HOLD'
  | 'EQUALIZE'
  | 'RECOVERY'
  | 'MANUAL'
  | 'T3A';

export interface PccDecisionLogEntry {
  id: number;
  simTimeSec: number;
  clockLabel: string;
  category: PccDecisionCategory;
  title: string;
  detail: string;
}

export interface TerminusSwitchSignal {
  id: string;
  name: string;
  s: number; // Signal mast position (50m before platform start)
  switchStartS: number; // Physical turnout start (30m before platform start)
  switchEndS: number; // Platform start where track reaches -3.6m
  aspect: TerminusSwitchAspect;
  occupiedTimer: number;
  directToDeparture: boolean;
  violationLogged: boolean;
}

export interface CrossoverSignalInfo {
  stationId: string;
  stationName: string;
  s: number;
  vo1Aspect: TerminusSwitchAspect;
  vo2Aspect: TerminusSwitchAspect;
  vo1DiagActive: boolean;
  vo2DiagActive: boolean;
  vo1SignalS: number;
  vo2SignalS: number;
}

export type RegulationPaceMode = 'NORMAL' | 'SLOW' | 'CATCHUP';

export interface SaeivPaceNotice {
  id: number;
  targetMode: RegulationPaceMode;
  title: string;
  message: string;
  issuedAtSimSec: number;
  applyAtSimSec: number | null;
}

export interface OrlyDepotSignal {
  id: string;
  name: string;
  s: number;
  switchStartS: number;
  depotEndS: number;
  routedToDepot: boolean;
  aspect: 'TO_DEPOT' | 'TO_LINE' | 'CLOSED';
}

export interface OppositeTram {
  id: string;
  s: number; // Front nose position on route coordinates (moving in decreasing s)
  speedMs: number;
  doorState: DoorState;
  dwellTimer: number;
  lastServedStationId: string | null;
  headlights: boolean;
  braking: boolean;
  destinationLabel: string;
  delayedReason?: string | null;
  delayTimer?: number;
  aiIncidentChoice?: string | null;
  aiCautionSpeedKmh?: number | null;
  aiCautionTimer?: number;
  signalWaitSec?: number;
  turnaroundPhase?: TerminusPhase;
  turnaroundTimer?: number;
  returnDepartureSimSec?: number | null;
  useDiagonalTurnout?: boolean;
  turnoutTargetS?: number | null;
  lateralX?: number;
  tailLateralX?: number;
  passengerCount?: number;
  maxPassengers?: number;
  scheduleLeadSec?: number;
  recoveryRegulationMode?: 'NONE' | 'RECOVER_SLOW' | 'RECOVER_HOLD';
  recoveryHoldStopsLeft?: number;
  plannedHoldSec?: number;
  closedStallSec?: number;
  provisionalShortTurnS?: number | null;
  shortTurnStationId?: string | null;
  shortTurnStationName?: string | null;
  paceMode?: RegulationPaceMode;
  skipNextStop?: boolean;
  skipTargetStationId?: string | null;
  skipTargetStationName?: string | null;
  lastPccHoldStationId?: string | null;
  scheduleDelaySec?: number;
  tiroirBranch?: 1 | 2;
  tiroirEntrySimSec?: number;
  earlyReliefDeparture?: boolean;
  retiringToOrlyDepot?: boolean;
  damaged?: boolean;
  damagedWorldEnd?: 'POS_S' | 'NEG_S' | 'BOTH';
  alightBeforeBoardPending?: boolean;
  inInterruptedZone?: boolean;
  antiBugStuckSec?: number;
}

export interface AheadTram {
  id: string;
  s: number; // Front nose position on Track 1 ahead of player (moving in increasing s)
  speedMs: number;
  doorState: DoorState;
  dwellTimer: number;
  lastServedStationId: string | null;
  braking: boolean;
  delayedReason: string | null;
  delayTimer: number;
  destinationLabel: string;
  scheduleLeadSec: number; // Headway advance in seconds vs player schedule
  passengerCount: number;
  maxPassengers: number;
  aiIncidentChoice?: string | null;
  aiCautionSpeedKmh?: number | null;
  aiCautionTimer?: number;
  signalWaitSec?: number;
  turnaroundPhase?: TerminusPhase;
  turnaroundTimer?: number;
  returnDepartureSimSec?: number | null;
  useDiagonalTurnout?: boolean;
  turnoutTargetS?: number | null;
  lateralX?: number;
  tailLateralX?: number;
  recoveryRegulationMode?: 'NONE' | 'RECOVER_SLOW' | 'RECOVER_HOLD';
  recoveryHoldStopsLeft?: number;
  plannedHoldSec?: number;
  closedStallSec?: number;
  provisionalShortTurnS?: number | null;
  shortTurnStationId?: string | null;
  shortTurnStationName?: string | null;
  paceMode?: RegulationPaceMode;
  skipNextStop?: boolean;
  skipTargetStationId?: string | null;
  skipTargetStationName?: string | null;
  lastPccHoldStationId?: string | null;
  scheduleDelaySec?: number;
  retiringToOrlyDepot?: boolean;
  tiroirBranch?: 1 | 2;
  tiroirEntrySimSec?: number;
  earlyReliefDeparture?: boolean;
  damaged?: boolean;
  damagedWorldEnd?: 'POS_S' | 'NEG_S' | 'BOTH';
  alightBeforeBoardPending?: boolean;
  inInterruptedZone?: boolean;
  antiBugStuckSec?: number;
}

export type PccTramDebugAction =
  | 'DELETE'
  | 'RESET_AI'
  | 'RESET_FULL'
  | 'FORCE_DEPART'
  | 'REPAIR_DOORS'
  | 'REALIGN_TRACK'
  | 'TELEPORT_TO_TRAM';

export type DoorOpenMode = 'AUTO' | 'MANUAL';

export interface WeatherState {
  mode: WeatherMode;
  active: ActiveWeather;
  adhesionMu: number; // Base rail adhesion coefficient
  effectiveMu: number; // Including sanding boost
  visibilityM: number;
  rainIntensity: number; // 0..1
  fogIntensity: number; // 0..1
  frostIntensity: number; // 0..1
  windStrength: number; // -1..1
  nextChangeInSec: number;
}

export interface PlayerWalkState {
  s: number;
  x: number;
  y: number;
  yaw: number; // radians: 0 = +s, Math.PI = -s
  pitch: number; // slight vertical look offset
  insideTram: boolean;
  bobPhase: number;
  moveForward: number; // -1..+1
  moveStrafe: number; // -1..+1
  seated?: boolean;
  seatKind?: 'BENCH' | 'TRAM_SEAT' | null;
  ridingTramId?: string | null;
  ridingRelS?: number;
  ridingRelX?: number;
  highVisVest?: boolean;
}

export interface TramState {
  s: number; // Active cab nose position along route (meters)
  lengthM: number; // 45m Alstom Citadis 405
  speedMs: number; // m/s
  speedKmh: number; // km/h
  accelMs2: number; // m/s^2
  jerkMs3: number;
  throttleCommand: number; // -1.0 (max service brake) .. 0 .. +1.0 (max traction)
  notch: number; // -4..+4 for detent display
  tractionForceKn: number;
  isEmergencyBrake: boolean;
  emergencyReason: string | null;
  isSlipping: boolean; // Patinage (traction)
  isSliding: boolean; // Enrayage (braking)
  sandingActive: boolean;
  sandReservePct: number; // 0..100
  doorState: DoorState;
  openSide: DoorSide | 'BOTH' | null;
  authorizedSide: DoorSide | 'BOTH' | null;
  doorOpenMode: DoorOpenMode;
  doorAutoCloseEnabled: boolean;
  doorsLocked: boolean;
  doorTimer: number;
  doorLeftOpenings: number[]; // 6 double-doors on left of Track 1 (world -x side) (0..1)
  doorRightOpenings: number[]; // 6 double-doors on right of Track 1 (world +x side) (0..1)
  doorLeftStates: DoorState[];
  doorRightStates: DoorState[];
  doorLeftRequests: boolean[];
  doorRightRequests: boolean[];
  isolatedLeftDoors: boolean[]; // 6 flags: true = porte fermée manuellement au carré, ne s'ouvre plus jamais
  isolatedRightDoors: boolean[]; // 6 flags: true = porte fermée manuellement au carré, ne s'ouvre plus jamais
  forceCloseAttempts: number; // 0..3 tentatives de fermeture forcée avant blocage nécessitant intervention
  blockedDoorIndex: number | null; // 0..5 si un voyageur bloque une porte (1re porte bloquée pour compatibilité)
  blockedDoorSide: DoorSide | null;
  blockedDoorIndices?: number[]; // Toutes les portes bloquées simultanément sur blockedDoorSide
  doorBlockMode?: 'NONE' | 'BOUNCING' | 'AUTO_RECLOSE' | 'FORCED_TRYING' | 'JAMMED';
  doorForceCloseNeeded: boolean;
  doorManualFixNeeded: boolean;
  doorManualPhase: 'NONE' | 'UNBLOCK_PAX' | 'KEY_ISOLATE' | 'DONE';
  doorCloseSlowed: boolean;
  stationDwellProgress: number; // 0..1
  wiperLevel: 0 | 1 | 2; // 0=Off, 1=Normal, 2=Fast
  wiperAngle: number; // 0..1 sweep phase
  headlights: boolean;
  passengerCount: number;
  maxPassengers: number;
  powered: boolean;
  activeCab: CabEnd;
  controlMode: ControlMode;
  lateralX: number; // Track lateral position of Cab A (or active front): 0 (Track 1) to -3.6 (Track 2)
  tailLateralX: number; // Lateral position of rear end of 45m tram
  onDepartureTrack: boolean;
  terminusPhase: TerminusPhase;
  departureCountdownSec: number | null;
  departureAuthorized: boolean;
  returnDepartureSimSec: number | null;
  tiroirShuntOpen: boolean;
  tiroirBranch: 1 | 2;
  tiroirEntrySimSec?: number;
  vacmaTimerSec: number;
  vacmaWarning: boolean;
  vacmaAlarmSec: number;
  passengerAlarmActive: boolean;
  brakeMode: 'NONE' | 'REGEN' | 'DISC' | 'EMERGENCY_TRACK';
  trackBrakesActive: boolean;
  regenEnergyKwh: number;
  coasting: boolean;
  damaged?: boolean;
  damagedWorldEnd?: 'POS_S' | 'NEG_S' | 'BOTH';
  serviceMode?: PlayerServiceMode;
  hazardsOn?: boolean;
  damageSeverity?: CollisionSeverity;
  damageDetails?: CollisionDamageDetails;
  highVisVest?: boolean;
  /** Interior isolated driver-cab sliding bulkhead door state (Cab A & B) */
  cabADoorOpen?: boolean;
  cabBDoorOpen?: boolean;
  cabADoorOpening?: number; // 0 (closed) .. 1 (open)
  cabBDoorOpening?: number; // 0 (closed) .. 1 (open)
  /** T14 Dual-Voltage & Tram-Train Systems */
  voltageMode?: VoltageMode;
  targetVoltageMode?: VoltageMode;
  djTripped?: boolean;
  djTripReason?: string | null;
  djArcFlashTimer?: number;
  /** Windshield Defogging */
  defoggerOn?: boolean;
  windshieldFog?: number; // 0..1
  /** PMR Wheelchair Ramp (Door 1) */
  pmrRampState?: PmrRampState;
  pmrRampProgress?: number; // 0..1
  pmrBoardingActive?: boolean;
  pmrBoardingProgress?: number; // 0..1
  /** Bonus realism: Cruise Limiter (VI) & High Beams */
  cruiseControlKmh?: number | null;
  highBeamsOn?: boolean;
  /** Perspective cab physical controls */
  reverserPosition?: 'AV' | 'N' | 'AR';
  cabLightLevel?: 0 | 1 | 2;
  saloonLightLevel?: 0 | 1 | 2;
  hvacMode?: 'OFF' | 'AC' | 'VENT' | 'HEAT';
  washerActiveTimer?: number;
  /** KVB / Overspeed rail warning in 25kV mode */
  kvbWarning?: boolean;
  /** Active T14 Mission metadata */
  t14MissionCode?: T14MissionCode;
  t14ExpressMode?: boolean;
}

export interface CabMotionState {
  pitchOffsetPx: number;
  rollRad: number;
  bounceY: number;
  yawOffsetRad: number;
  cabSwayX: number;
  cabSwayY: number;
  shakeIntensity: number;
}

export interface ParallelVehicle {
  id: string;
  s: number;
  laneX: number;
  speedMs: number;
  dir: 1 | -1;
  color: string;
  type: 'SEDAN' | 'SUV' | 'VAN' | 'BUS_RATP';
  braking?: boolean;
}

export interface WorkZoneState {
  id: string;
  startS: number;
  endS: number;
  limitKmh: number;
  reason: string;
}

export interface PccMessageBanner {
  id: number;
  text: string;
  expiresAt: number;
}

export type PccRegulationMode =
  | 'NORMAL'
  | 'DISRUPTED_ANNOUNCED'
  | 'PROVISIONAL_TERMINUS'
  | 'TRAFFIC_INTERRUPTED';

export interface TrafficInterruptionElement {
  id: string;
  s: number;
  kind: 'MAINTENANCE_CREW' | 'POLICE_BARRIER' | 'ROAD_ACCIDENT';
  label: string;
}

export interface PccRegulationState {
  mode: PccRegulationMode;
  reason: string | null;
  provisionalTerminusId: string | null;
  provisionalTerminusName: string | null;
  provisionalTerminusS: number | null;
  interruptionRemainingSec: number;
  interruptionHoldSignalId: string | null;
  interruptionElements: TrafficInterruptionElement[];
  disruptionAnnouncedCount: number;
  holdUntilNotice: boolean;
  holdReason: string | null;
  holdRemainingSec: number;
  interruptionZoneMinS?: number | null;
  interruptionZoneMaxS?: number | null;
  interruptionUpstreamTpId?: string | null;
  interruptionUpstreamTpName?: string | null;
  interruptionDownstreamTpId?: string | null;
  interruptionDownstreamTpName?: string | null;
  closedStationIds?: string[];
  stationSignalOverrides?: Record<string, 'FORCE_OPEN' | 'HOLD_RED'>;
  stationIncidents?: Record<string, string>;
}

export type WorldIncidentVisualKind =
  | 'BLOCKING_VEHICLE'
  | 'POLICE_INTERVENTION'
  | 'SAMU_AMBULANCE'
  | 'SUSPECT_BAG'
  | 'PAX_DISTRESS'
  | 'SIGNAL_TECH_CREW'
  | 'DOOR_TECH_INTERVENTION'
  | 'CRASH_DEBRIS';

export interface VisibleIncidentScene {
  id: string;
  incidentKind: BackgroundIncidentKind;
  kind: WorldIncidentVisualKind;
  s: number;
  lateralX: number;
  label: string;
  phase: 'PROBLEM' | 'RESPONDER_ARRIVING' | 'CLEARING';
  remainingSec: number;
  totalSec: number;
  doorIndex?: number;
  side?: DoorSide;
}

export interface AccidentRecoveryState {
  active: boolean;
  kind: 'VEHICLE_COLLISION' | 'TRAM_COLLISION';
  summary: string;
  contactS: number;
  contactX: number;
  isPartial: boolean;
  involvingPlayer: boolean;
  step:
    | 'ASSESS_AND_EVACUATE'
    | 'CHOOSE_REMOVAL'
    | 'TOW_DISPATCH'
    | 'DRIVING_TO_DEPOT'
    | 'CLEARING_DEBRIS'
    | 'DEPOT_ARRIVAL_SUMMARY'
    | 'INSPECT_OUTSIDE'
    | 'DRIVE_TO_NEXT_STATION_HLP'
    | 'ROUTE_TO_SIDING_OR_DEPOT'
    | 'END_MISSION_RELIEF';
  passengersEvacuated: boolean;
  removalMode: 'NONE' | 'HLP_DEPOT' | 'TOW_DEPOT' | 'SIDING_CLEAR';
  involvedAiIds: string[];
  progressTimerSec: number;
  progressTotalSec: number;
  allowLowSpeedHlp: boolean;
  hlpMaxKmh: number;
  severity?: CollisionSeverity;
  impactKmh?: number;
  damageDetails?: CollisionDamageDetails;
  pccCalled?: boolean;
  announcementMade?: boolean;
  power750vCut?: boolean;
  adjacentTrackNeutralized?: boolean;
  inspectionDone?: boolean;
  constatTimerSec?: number;
  constatTotalSec?: number;
  pccClearedToMove?: boolean;
  nextStationDisembarkId?: string | null;
  nextStationDisembarkName?: string | null;
  passengersDisembarkedAtNextStation?: boolean;
  targetDestinationLabel?: string | null;
}

export type BackgroundIncidentKind =
  | 'COLIS_SUSPECT'
  | 'MALAISE_VOYAGEUR'
  | 'SIGNAL_DEFAILLANT'
  | 'DEFAUT_PORTE'
  | 'ENCOMBREMENT_VOIE';

export interface RadioIncidentOption {
  id: string;
  label: string;
  summary: string;
  delayImpactLabel: string;
  delayImpactSec: number;
  holdSec: number;
  comfortDelta: number;
  speedLimitCapKmh?: number;
  speedCapDurationSec?: number;
  outcomeText: string;
}

export interface ActiveRadioIncident {
  id: number;
  kind: BackgroundIncidentKind;
  title: string;
  stationContext: string;
  radioPrompt: string;
  severity: 'WARNING' | 'CRITICAL';
  triggeredAtSimSec: number;
  expiresAtSimSec: number;
  options: RadioIncidentOption[];
}

export interface TelemetrySample {
  simTimeSec: number;
  distanceKm: number;
  speedKmh: number;
  delaySeconds: number;
  totalDwellSec: number;
}

export interface StationTelemetrySample {
  stationId: string;
  stationName: string;
  order: number;
  dwellSec: number;
  delaySeconds: number;
}

export interface AnnouncementBanner {
  id: number;
  text: string;
  type: 'APPROACH' | 'ARRIVAL' | 'DEPARTURE' | 'ALERT';
  timestamp: number;
}

export interface TelemetryStats {
  simTimeSec: number;
  clockTimeSec: number;
  elapsedRunSec: number;
  distanceKm: number;
  totalDwellSec: number;
  stationsServed: number;
  totalStations: number;
  r17Infractions: number;
  overspeedSeconds: number;
  emergencyStops: number;
  comfortScore: number; // 0..100
  punctualityScore: number; // 0..100
  maxSpeedReachedKmh: number;
  stopErrorSumM: number;
  precisionStopsCount: number;
  incidentsResolved: number;
  vacmaTrips: number;
}

export interface InfractionToast {
  id: number;
  message: string;
  severity: 'WARNING' | 'CRITICAL' | 'INFO';
  expiresAt: number;
}

export interface InteractActionInfo {
  label: string;
  kind:
    | 'ENTER_CAB_B'
    | 'ENTER_CAB_A'
    | 'TOGGLE_CAB_DOOR_A'
    | 'TOGGLE_CAB_DOOR_B'
    | 'TAKE_CONTROL_AI_TRAM'
    | 'UNBLOCK_DOOR'
    | 'MANUAL_CLOSE_DOOR'
    | 'PRESS_DOOR_BUTTON'
    | 'SIT_DOWN'
    | 'STAND_UP'
    | 'THROW_MANUAL_SWITCH';
  distanceM: number;
  doorSide?: DoorSide;
  doorIndex?: number;
  switchId?: string;
}

export interface SimulationSnapshot {
  lineId: LineId;
  lineShortCode: string;
  lineColorHex: string;
  lineAccentHex: string;
  rollingStockName: string;
  isSingleTrack: boolean;
  t14MissionCode?: T14MissionCode;
  t14ExpressMode?: boolean;
  powerSections?: PowerSectionZone[];
  nextPowerSection?: {
    kind: PowerSectionZone['kind'];
    distanceM: number;
    toVoltage: VoltageMode;
    label: string;
  } | null;
  manualSwitchFaults?: ManualSwitchFault[];
  activeManualSwitchFault?: {
    id: string;
    name: string;
    distanceM: number;
    targetBranch: ManualSwitchFault['targetBranch'];
    reason?: string;
  } | null;
  shoulderStopErrorM?: number | null;
  t14BranchTrams?: T14BranchTramState[];
  esblyHub?: EsblyHubSnapshot | null;
  tunnelFactor?: number;
  activeTunnelLabel?: string | null;
  trackSurface?: 'PAVE' | 'BALLAST' | 'BETON' | 'GAZON';
  tractionEngaging?: boolean;
  structures: RailStructureLandmark[];
  status: 'BRIEFING' | 'RUNNING' | 'PAUSED' | 'FINISHED';
  direction: Direction;
  playerRole: PlayerRole;
  sandbox: SandboxSettings;
  routeLengthM: number;
  tram: TramState;
  walk: PlayerWalkState;
  interactAction: InteractActionInfo | null;
  cabBDistanceM: number;
  doorManualTarget: {
    doorNumber: number;
    side: DoorSide;
    distanceM: number;
    phase: TramState['doorManualPhase'];
  } | null;
  canPowerOff: boolean;
  canPowerOn: boolean;
  canExitSeat: boolean;
  oppositeTrams: OppositeTram[];
  aheadTrams: AheadTram[];
  behindQueueCount: number;
  closestBehindDistanceM: number | null;
  nearbyStationSiel: StationSielInfo | null;
  weather: WeatherState;
  stations: RouteStation[];
  nextStationIndex: number;
  currentSpeedLimitKmh: number;
  upcomingSpeedLimit: { limitKmh: number; distanceM: number } | null;
  nextIntersection: {
    name: string;
    distanceM: number;
    r17: R17Aspect;
    displayAspect?: R17DisplayAspect;
    faultMode?: R17FaultMode | null;
    sacDiamond: boolean;
    sacDiamondLit: boolean;
    sacExclamation: boolean;
    phase: IntersectionPhase;
    isLevelCrossing?: boolean;
    barrierCloseFrac?: number;
  } | null;
  terminusSwitch: {
    name: string;
    distanceM: number;
    aspect: TerminusSwitchAspect;
    directToDeparture: boolean;
  } | null;
  tiroirSwitch: {
    name: string;
    distanceM: number;
    open: boolean;
  } | null;
  terminusTiroirSignals: {
    entryAspect: TerminusSwitchAspect;
    branch1ExitOpen: boolean;
    branch2ExitOpen: boolean;
  };
  originTiroirSignals: {
    entryAspect: TerminusSwitchAspect;
    branch1ExitOpen: boolean;
    branch2ExitOpen: boolean;
  };
  orlyDepotSignal: {
    name: string;
    distanceM: number;
    aspect: OrlyDepotSignal['aspect'];
    routedToDepot: boolean;
  } | null;
  crossoverSignals?: CrossoverSignalInfo[];
  estimatedStopDistanceM: number;
  currentGradePerMille?: number;
  atPlatformStation: RouteStation | null;
  platformAlignmentErrorM: number | null;
  aheadTramDistanceM: number | null;
  activeIncident: string | null;
  activeRadioIncident: ActiveRadioIncident | null;
  radioHoldRemainingSec: number;
  evacuatedEmptyRun: boolean;
  endOfService?: boolean;
  playerLockedToOrlyDepot?: boolean;
  canCallPcc: boolean;
  pccMessage: PccMessageBanner | null;
  pccRegulation: PccRegulationState;
  pccDecisionLog: PccDecisionLogEntry[];
  playerPaceMode: RegulationPaceMode;
  pendingPlayerPaceMode: RegulationPaceMode | null;
  pendingPlayerPaceApplyAtSimSec: number | null;
  saeivPaceNotice: SaeivPaceNotice | null;
  playerSkipNextStop: boolean;
  playerSkipTargetStationName: string | null;
  playerShortTurnStationId: string | null;
  playerShortTurnStationName: string | null;
  pccAutoRegulationEnabled: boolean;
  t3aTrams: T3aCrossingTram[];
  t3aCrossingS: number | null;
  t3aSignalAspect: R17Aspect;
  lineDisruption: {
    active: boolean;
    message: string;
    severity: 'WARNING' | 'CRITICAL';
    level?: 'DISRUPTED' | 'VERY_DISRUPTED';
    levelLabel?: string;
    maxGapSec: number;
    isRecovery?: boolean;
  } | null;
  visibleIncidents: VisibleIncidentScene[];
  accidentRecovery?: AccidentRecoveryState | null;
  realismLevel: RealismLevel;
  delaySeconds: number; // positive = late, negative = early
  startMinuteOfDay: number;
  currentHourDecimal: number;
  headwayMinutes: number;
  announcement: AnnouncementBanner | null;
  toast: InfractionToast | null;
  telemetry: TelemetryStats;
  telemetryHistory: TelemetrySample[];
  stationMetrics: StationTelemetrySample[];
}
