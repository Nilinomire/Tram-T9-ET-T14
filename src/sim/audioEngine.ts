/**
 * Moteur audio procédural Web Audio API + Annonces vocales françaises (Web Speech API)
 * Zéro dépendance externe, compatible PWA hors-ligne et mobile Android.
 */
import {
  computeAnnouncementAcoustics,
  computeCurveSquealProfile,
  computeRollingBedProfile,
  type AnnouncementAcoustics,
  type TrackSurfaceKind,
} from './immersionPhysics';

export interface AudioSourceSpec {
  kind: 'TRAM_EXT' | 'TRAM_INT' | 'DOOR' | 'SIGNAL' | 'AMBIENT' | 'CAB';
  tramId?: string | null;
  worldS: number;
  rearS?: number;
  worldX: number;
  maxDistM: number;
  attachedToListener?: boolean;
}

export interface AudioListenerSpec {
  s: number;
  x: number;
  yaw: number;
  insideTramId: string | null;
  insideSaloon?: boolean;
  playerTramDoorsOpen?: boolean;
}

export interface SpeechSourceSpec {
  kind: 'CAB_PA' | 'SALOON_PIS' | 'STATION_PA';
  tramId?: string | null;
  worldS?: number;
  worldX?: number;
  maxDistM?: number;
}

export interface TramAudioTrackInfo {
  frontS: number;
  rearS: number;
  centerX: number;
  doorsOpen: boolean;
}

export type TramAudioTrackerFn = (tramId: string) => TramAudioTrackInfo | null;

export interface ContinuousAiTramAudioSpec {
  id: string;
  frontS: number;
  rearS: number;
  centerX: number;
  speedKmh: number;
  braking: boolean;
  throttle: number;
  doorsOpen: boolean;
}

interface SpatialVoiceSlot {
  active: boolean;
  bus: 'EXT' | 'INT';
  panner: StereoPannerNode;
  slotGain: GainNode;
  endTime: number;
  priority: 1 | 2 | 3;
  source: AudioSourceSpec;
  baseScale: number;
  cutByDistance: boolean;
}

interface AiContinuousChannel {
  panNode: StereoPannerNode;
  masterGain: GainNode;
  railFilter: BiquadFilterNode;
  railGain: GainNode;
  invOsc: OscillatorNode;
  invGain: GainNode;
  brakeOsc: OscillatorNode;
  brakeGain: GainNode;
}

export interface AudioWorkerEvent {
  method:
    | 'setTimeScale'
    | 'playTurnoutClatter'
    | 'playCrossingClack'
    | 'playSwitchMotorThrow'
    | 'playManipulatorDetent'
    | 'playSwitchClick'
    | 'playContactorEngage'
    | 'playBrakeAirRelease'
    | 'playDoorCloseBoom'
    | 'playWiperStroke'
    | 'playParkingBrakeRelease'
    | 'playBrakeStopSqueak'
    | 'playWheelSlipChirp'
    | 'playSacDetectionPing'
    | 'playSignalOpenChime'
    | 'playSignalWarningTone'
    | 'playSaeivDepartureBeep'
    | 'playThunderClap'
    | 'playAirportPlaneFlyover'
    | 'playCatenarySectionClick'
    | 'playBreakerTrip'
    | 'playBreakerClose'
    | 'playTrackBrakeClamp'
    | 'playPassingTramWhoosh'
    | 'playSeatSwivel'
    | 'playGong'
    | 'playHorn'
    | 'playSncfHorn'
    | 'playLevelCrossingBell'
    | 'playDoorChime'
    | 'playHarshForceCloseSound'
    | 'playCrashBoom'
    | 'playEmergencyAlarm'
    | 'playDoorBlockedBeep'
    | 'playPassingWhoosh'
    | 'playIdfmJingle'
    | 'playPowerToggle'
    | 'playCabDoor'
    | 'playFootstep'
    | 'playRadioChirp'
    | 'playVacmaWarning'
    | 'playVacmaAck'
    | 'playEmergencySiren'
    | 'playPrecisionStopChime'
    | 'playPassengerAlarmBuzzer'
    | 'speakAnnouncement'
    | 'clearSpeechQueue';
  args: unknown[];
}

class TramAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private interiorBus: GainNode | null = null;
  private interiorFilter: BiquadFilterNode | null = null;
  private exteriorBus: GainNode | null = null;
  private exteriorFilter: BiquadFilterNode | null = null;
  private intPanNode: StereoPannerNode | null = null;
  private extPanNode: StereoPannerNode | null = null;
  private extPanPool: StereoPannerNode[] = [];
  private intPanPool: StereoPannerNode[] = [];
  private extVoiceSlots: SpatialVoiceSlot[] = [];
  private intVoiceSlots: SpatialVoiceSlot[] = [];
  private aiExtChannels: AiContinuousChannel[] = [];
  private noiseBuf: AudioBuffer | null = null;
  private readonly maxActiveVoices = 16;
  private activeVoiceEnds: number[] = [];

  // Couches continues
  private inverterOsc1: OscillatorNode | null = null;
  private inverterOsc2: OscillatorNode | null = null;
  private inverterGain: GainNode | null = null;
  private auxHumOsc: OscillatorNode | null = null;
  private auxHumGain: GainNode | null = null;
  private railNoiseGain: GainNode | null = null;
  private railFilter: BiquadFilterNode | null = null;
  private windNoiseGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private sandNoiseGain: GainNode | null = null;
  private curveRubFilter: BiquadFilterNode | null = null;
  private curveRubGain: GainNode | null = null;
  private curveFlangeFilter: BiquadFilterNode | null = null;
  private curveFlangeGain: GainNode | null = null;
  private curveRumbleFilter: BiquadFilterNode | null = null;
  private curveRumbleGain: GainNode | null = null;
  private brakeGroanOsc: OscillatorNode | null = null;
  private brakeGroanGain: GainNode | null = null;
  private rainGain: GainNode | null = null;
  private motorHumOsc: OscillatorNode | null = null;
  private motorHumSubOsc: OscillatorNode | null = null;
  private motorHumFilter: BiquadFilterNode | null = null;
  private motorHumGain: GainNode | null = null;
  private windowRattleFilter: BiquadFilterNode | null = null;
  private windowRattleGain: GainNode | null = null;

  // Ambiance intérieure voyageurs (chuchotements, bruits de sacs, validation)
  private passengerMurmurGain: GainNode | null = null;
  private passengerMurmurLowFilter: BiquadFilterNode | null = null;
  private passengerMurmurMidFilter: BiquadFilterNode | null = null;
  private passengerLfo1: OscillatorNode | null = null;
  private passengerLfo2: OscillatorNode | null = null;

  // Ambiance extérieure quai / ville / circulation (liées à leur source réelle)
  private platformAmbientGain: GainNode | null = null;
  private platformAmbientFilter: BiquadFilterNode | null = null;
  private stationCrowdPan: StereoPannerNode | null = null;
  private stationCrowdFilter: BiquadFilterNode | null = null;
  private stationCrowdGain: GainNode | null = null;
  private platformTrafficPan: StereoPannerNode | null = null;
  private platformTrafficGain: GainNode | null = null;
  private platformTrafficFilter: BiquadFilterNode | null = null;

  // Bus d'écho/réverbération léger pour les annonces & jingles (tunnel, quai, rame vide/pleine)
  private paEchoInput: GainNode | null = null;
  private paEchoDelay: DelayNode | null = null;
  private paEchoFeedback: GainNode | null = null;
  private paEchoFilter: BiquadFilterNode | null = null;
  private paEchoWetGain: GainNode | null = null;
  private lastAcoustics: AnnouncementAcoustics = computeAnnouncementAcoustics({
    inTunnel: false,
    walkingOutside: false,
    passengerCount: 24,
    maxPassengers: 300,
  });

  private muted = false;
  private voiceEnabled = true;
  private ambientVolume = 1.0; // 0..1
  private voiceVolume = 1.0; // 0..1
  private initialized = false;
  private lastJointClickS = 0;
  private lastRattleS = 0;
  private nextRattleSpacingM = 11;
  private nextPaxCueAt = 0;
  private lastSpokenText = '';
  private gongSampleBuffer: AudioBuffer | null = null;
  private speechQueue: Array<{
    text: string;
    withJingle: boolean;
    volumeScale: number;
    source?: SpeechSourceSpec;
  }> = [];
  private isSpeaking = false;
  private speechWatchdogTimer: ReturnType<typeof setTimeout> | null = null;
  private speechDelayTimer: ReturnType<typeof setTimeout> | null = null;
  private activeUtterance: SpeechSynthesisUtterance | null = null;
  private activeSpeechSource: SpeechSourceSpec | null = null;
  private speechSilentFrames = 0;
  private lastListener: AudioListenerSpec = { s: 0, x: 0, yaw: 0, insideTramId: 'PLAYER' };
  private lastTramTracker: TramAudioTrackerFn | undefined = undefined;
  private forceInstantNextFrame = false;
  private timeScale = 1;
  private workerCaptureMode = false;
  private workerEventQueue: AudioWorkerEvent[] = [];

  public setWorkerCaptureMode(enabled: boolean) {
    this.workerCaptureMode = enabled;
    if (!enabled) {
      this.workerEventQueue.length = 0;
    }
  }

  public drainWorkerEvents(): AudioWorkerEvent[] {
    if (this.workerEventQueue.length === 0) return [];
    const copy = this.workerEventQueue.slice();
    this.workerEventQueue.length = 0;
    return copy;
  }

  public replayWorkerEvents(events: AudioWorkerEvent[]) {
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      const fn = (this as unknown as Record<string, (...a: unknown[]) => void>)[ev.method];
      if (typeof fn === 'function') {
        fn.apply(this, ev.args);
      }
    }
  }

  private emitWorkerEvent(method: AudioWorkerEvent['method'], args: unknown[]): boolean {
    if (!this.workerCaptureMode) return false;
    if (this.workerEventQueue.length < 128) {
      this.workerEventQueue.push({ method, args });
    }
    return true;
  }

  public setTimeScale(scale: number) {
    this.timeScale = Number.isFinite(scale) ? Math.max(1, Math.min(20, scale)) : 1;
    this.emitWorkerEvent('setTimeScale', [this.timeScale]);
  }

  public getTimeScale(): number {
    return this.timeScale;
  }

  public getVoiceSpeedScale(): number {
    return Math.max(1, Math.min(4, this.timeScale));
  }

  public getSfxSpeedScale(overrideScale?: number): number {
    const raw = overrideScale !== undefined ? overrideScale : this.timeScale;
    return Math.max(1, Math.min(4, Number.isFinite(raw) ? raw : 1));
  }

  private scaledDur(sec: number, overrideScale?: number, minSec = 0.012): number {
    return Math.max(minSec, sec / this.getSfxSpeedScale(overrideScale));
  }

  constructor() {
    if (typeof window !== 'undefined') {
      try {
        const savedAmb = window.localStorage.getItem('t9_ambient_volume');
        if (savedAmb !== null) {
          const parsed = Number(savedAmb);
          if (!Number.isNaN(parsed)) {
            this.ambientVolume = Math.max(0, Math.min(1, parsed / 100));
          }
        }
        const savedVoice = window.localStorage.getItem('t9_voice_volume');
        if (savedVoice !== null) {
          const parsed = Number(savedVoice);
          if (!Number.isNaN(parsed)) {
            this.voiceVolume = Math.max(0, Math.min(1, parsed / 100));
          }
        }
      } catch {
        // Ignore storage restriction
      }
    }
  }

  public init() {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }
    if (typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;

    try {
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.44 * this.ambientVolume;
      master.connect(ctx.destination);
      this.masterGain = master;

      // Bus séparés Intérieur Rame vs Extérieur / Quai / Environnement
      const intFilter = ctx.createBiquadFilter();
      intFilter.type = 'lowpass';
      intFilter.frequency.value = 18000;
      const intBus = ctx.createGain();
      intBus.gain.value = 1.0;
      intFilter.connect(intBus);
      intBus.connect(master);
      this.interiorFilter = intFilter;
      this.interiorBus = intBus;

      const extFilter = ctx.createBiquadFilter();
      extFilter.type = 'lowpass';
      extFilter.frequency.value = 18000;
      const extBus = ctx.createGain();
      extBus.gain.value = 1.0;
      extFilter.connect(extBus);
      extBus.connect(master);
      this.exteriorFilter = extFilter;
      this.exteriorBus = extBus;

      // Bus d'écho léger dédié aux annonces sonores & carillons (tunnel / quai / rame vide ou pleine)
      const paIn = ctx.createGain();
      paIn.gain.value = 1.0;
      const paDelay = ctx.createDelay(0.6);
      paDelay.delayTime.value = 0.08;
      const paFilter = ctx.createBiquadFilter();
      paFilter.type = 'lowpass';
      paFilter.frequency.value = 2600;
      const paFb = ctx.createGain();
      paFb.gain.value = 0.18;
      const paWet = ctx.createGain();
      paWet.gain.value = 0.22;
      paIn.connect(paDelay);
      paDelay.connect(paFilter);
      paFilter.connect(paFb);
      paFb.connect(paDelay);
      paFilter.connect(paWet);
      paWet.connect(master);
      this.paEchoInput = paIn;
      this.paEchoDelay = paDelay;
      this.paEchoFeedback = paFb;
      this.paEchoFilter = paFilter;
      this.paEchoWetGain = paWet;

      // Panoramique continu des couches de la rame active
      const intPan = ctx.createStereoPanner();
      intPan.pan.value = 0;
      intPan.connect(intFilter);
      this.intPanNode = intPan;

      const extPan = ctx.createStereoPanner();
      extPan.pan.value = 0;
      extPan.connect(extFilter);
      this.extPanNode = extPan;

      // Pool réutilisable de 9 canaux stéréo par bus (zéro allocation StereoPannerNode par effet)
      this.extPanPool = [];
      this.intPanPool = [];
      for (let i = 0; i < 9; i++) {
        const panVal = -1 + i * 0.25;
        const ep = ctx.createStereoPanner();
        ep.pan.value = panVal;
        ep.connect(extFilter);
        this.extPanPool.push(ep);

        const ip = ctx.createStereoPanner();
        ip.pan.value = panVal;
        ip.connect(intFilter);
        this.intPanPool.push(ip);
      }

      // Pool pré-alloué de voix spatialisées suivies en continu (coupure à 0 hors portée et à la téléportation)
      this.extVoiceSlots = [];
      for (let i = 0; i < 16; i++) {
        const panner = ctx.createStereoPanner();
        const slotGain = ctx.createGain();
        slotGain.gain.value = 0;
        panner.connect(slotGain);
        slotGain.connect(extFilter);
        this.extVoiceSlots.push({
          active: false,
          bus: 'EXT',
          panner,
          slotGain,
          endTime: 0,
          priority: 1,
          source: { kind: 'AMBIENT', worldS: 0, worldX: 0, maxDistM: 100 },
          baseScale: 1,
          cutByDistance: false,
        });
      }
      this.intVoiceSlots = [];
      for (let i = 0; i < 8; i++) {
        const panner = ctx.createStereoPanner();
        const slotGain = ctx.createGain();
        slotGain.gain.value = 0;
        panner.connect(slotGain);
        slotGain.connect(intFilter);
        this.intVoiceSlots.push({
          active: false,
          bus: 'INT',
          panner,
          slotGain,
          endTime: 0,
          priority: 1,
          source: { kind: 'CAB', worldS: 0, worldX: 0, maxDistM: 30, attachedToListener: true },
          baseScale: 1,
          cutByDistance: false,
        });
      }

      // Buffer de bruit rose/brun 2s partagé
      const bufferSize = ctx.sampleRate * 2;
      const noiseBuf = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      let lastOut = 0;
      for (let i = 0; i < bufferSize; i++) {
        const white = Math.random() * 2 - 1;
        data[i] = (lastOut + 0.05 * white) / 1.05;
        lastOut = data[i];
      }
      this.noiseBuf = noiseBuf;
      this.gongSampleBuffer = this.buildT9GongBuffer(ctx);

      // 1. Onduleur IGBT Citadis 405 (bus intérieur / caisse)
      const invGain = ctx.createGain();
      invGain.gain.value = 0;
      invGain.connect(intPan);
      this.inverterGain = invGain;

      const osc1 = ctx.createOscillator();
      osc1.type = 'sine';
      osc1.frequency.value = 180;
      osc1.connect(invGain);
      osc1.start();
      this.inverterOsc1 = osc1;

      const osc2 = ctx.createOscillator();
      osc2.type = 'triangle';
      osc2.frequency.value = 360;
      const osc2SubGain = ctx.createGain();
      osc2SubGain.gain.value = 0.22;
      osc2.connect(osc2SubGain);
      osc2SubGain.connect(invGain);
      osc2.start();
      this.inverterOsc2 = osc2;

      // 2. Convertisseur statique / ventilation auxiliaire cabine (bus intérieur)
      const auxGain = ctx.createGain();
      auxGain.gain.value = 0;
      auxGain.connect(intPan);
      this.auxHumGain = auxGain;

      const auxOsc = ctx.createOscillator();
      auxOsc.type = 'sine';
      auxOsc.frequency.value = 100;
      auxOsc.connect(auxGain);
      auxOsc.start();
      this.auxHumOsc = auxOsc;

      // 3. Roulement acier sur rail (bus extérieur)
      const railSrc = ctx.createBufferSource();
      railSrc.buffer = noiseBuf;
      railSrc.loop = true;
      const railFilter = ctx.createBiquadFilter();
      railFilter.type = 'bandpass';
      railFilter.frequency.value = 320;
      railFilter.Q.value = 1.05;
      this.railFilter = railFilter;
      const railGain = ctx.createGain();
      railGain.gain.value = 0;
      this.railNoiseGain = railGain;
      railSrc.connect(railFilter);
      railFilter.connect(railGain);
      railGain.connect(extPan);
      railSrc.start();

      // 4. Souffle aérodynamique & pantographe à haute vitesse (bus extérieur)
      const windSrc = ctx.createBufferSource();
      windSrc.buffer = noiseBuf;
      windSrc.loop = true;
      const windFilter = ctx.createBiquadFilter();
      windFilter.type = 'bandpass';
      windFilter.frequency.value = 650;
      windFilter.Q.value = 0.7;
      this.windFilter = windFilter;
      const windGain = ctx.createGain();
      windGain.gain.value = 0;
      this.windNoiseGain = windGain;
      windSrc.connect(windFilter);
      windFilter.connect(windGain);
      windGain.connect(extPan);
      windSrc.start();

      // 5. Souffle pneumatique sablière (bus extérieur)
      const sandSrc = ctx.createBufferSource();
      sandSrc.buffer = noiseBuf;
      sandSrc.loop = true;
      const sandFilter = ctx.createBiquadFilter();
      sandFilter.type = 'highpass';
      sandFilter.frequency.value = 2600;
      const sandGain = ctx.createGain();
      sandGain.gain.value = 0;
      this.sandNoiseGain = sandGain;
      sandSrc.connect(sandFilter);
      sandFilter.connect(sandGain);
      sandGain.connect(extPan);
      sandSrc.start();

      // 6. Frottement réaliste de bogie & boudin de roue dans le rail à gorge en courbe (bus extérieur)
      const curveRumbleSrc = ctx.createBufferSource();
      curveRumbleSrc.buffer = noiseBuf;
      curveRumbleSrc.loop = true;
      const curveRumbleFilter = ctx.createBiquadFilter();
      curveRumbleFilter.type = 'bandpass';
      curveRumbleFilter.frequency.value = 135;
      curveRumbleFilter.Q.value = 1.4;
      const curveRumbleGain = ctx.createGain();
      curveRumbleGain.gain.value = 0;
      curveRumbleSrc.connect(curveRumbleFilter);
      curveRumbleFilter.connect(curveRumbleGain);
      curveRumbleGain.connect(extPan);
      curveRumbleSrc.start();
      this.curveRumbleFilter = curveRumbleFilter;
      this.curveRumbleGain = curveRumbleGain;

      const curveRubSrc = ctx.createBufferSource();
      curveRubSrc.buffer = noiseBuf;
      curveRubSrc.loop = true;
      const curveRubFilter = ctx.createBiquadFilter();
      curveRubFilter.type = 'bandpass';
      curveRubFilter.frequency.value = 540;
      curveRubFilter.Q.value = 3.6;
      const curveRubGain = ctx.createGain();
      curveRubGain.gain.value = 0;
      curveRubSrc.connect(curveRubFilter);
      curveRubFilter.connect(curveRubGain);
      curveRubGain.connect(extPan);
      curveRubSrc.start();
      this.curveRubFilter = curveRubFilter;
      this.curveRubGain = curveRubGain;

      const curveFlangeSrc = ctx.createBufferSource();
      curveFlangeSrc.buffer = noiseBuf;
      curveFlangeSrc.loop = true;
      const curveFlangeFilter = ctx.createBiquadFilter();
      curveFlangeFilter.type = 'bandpass';
      curveFlangeFilter.frequency.value = 1120;
      curveFlangeFilter.Q.value = 9.5;
      const curveFlangeGain = ctx.createGain();
      curveFlangeGain.gain.value = 0;
      curveFlangeSrc.connect(curveFlangeFilter);
      curveFlangeFilter.connect(curveFlangeGain);
      curveFlangeGain.connect(extPan);
      curveFlangeSrc.start();
      this.curveFlangeFilter = curveFlangeFilter;
      this.curveFlangeGain = curveFlangeGain;

      // 7. Frottement garnitures de frein avant arrêt (bus extérieur)
      const brakeGain = ctx.createGain();
      brakeGain.gain.value = 0;
      brakeGain.connect(extPan);
      this.brakeGroanGain = brakeGain;
      const brakeOsc = ctx.createOscillator();
      brakeOsc.type = 'sawtooth';
      brakeOsc.frequency.value = 135;
      const brakeFilter = ctx.createBiquadFilter();
      brakeFilter.type = 'lowpass';
      brakeFilter.frequency.value = 280;
      brakeOsc.connect(brakeFilter);
      brakeFilter.connect(brakeGain);
      brakeOsc.start();
      this.brakeGroanOsc = brakeOsc;

      // 8. Pluie sur pare-brise & environnement extérieur (bus extérieur)
      const rainSrc = ctx.createBufferSource();
      rainSrc.buffer = noiseBuf;
      rainSrc.loop = true;
      const rainFilter = ctx.createBiquadFilter();
      rainFilter.type = 'highpass';
      rainFilter.frequency.value = 1450;
      const rainGain = ctx.createGain();
      rainGain.gain.value = 0;
      this.rainGain = rainGain;
      rainSrc.connect(rainFilter);
      rainFilter.connect(rainGain);
      rainGain.connect(extFilter);
      rainSrc.start();

      // 9. Bourdonnement moteur de traction Citadis (bus intérieur)
      const motorGain = ctx.createGain();
      motorGain.gain.value = 0;
      const motorFilter = ctx.createBiquadFilter();
      motorFilter.type = 'lowpass';
      motorFilter.frequency.value = 260;
      motorFilter.Q.value = 1.4;
      motorFilter.connect(motorGain);
      motorGain.connect(intPan);
      this.motorHumFilter = motorFilter;
      this.motorHumGain = motorGain;

      const motorOsc = ctx.createOscillator();
      motorOsc.type = 'triangle';
      motorOsc.frequency.value = 64;
      motorOsc.connect(motorFilter);
      motorOsc.start();
      this.motorHumOsc = motorOsc;

      const motorSubOsc = ctx.createOscillator();
      motorSubOsc.type = 'sine';
      motorSubOsc.frequency.value = 48;
      const subGain = ctx.createGain();
      subGain.gain.value = 0.65;
      motorSubOsc.connect(subGain);
      subGain.connect(motorFilter);
      motorSubOsc.start();
      this.motorHumSubOsc = motorSubOsc;

      // 10. Cliquetis & vibrations continues des vitres cabine selon la vitesse (bus intérieur)
      const rattleSrc = ctx.createBufferSource();
      rattleSrc.buffer = noiseBuf;
      rattleSrc.loop = true;
      const rattleFilter = ctx.createBiquadFilter();
      rattleFilter.type = 'bandpass';
      rattleFilter.frequency.value = 2350;
      rattleFilter.Q.value = 3.2;
      const rattleGain = ctx.createGain();
      rattleGain.gain.value = 0;
      rattleSrc.connect(rattleFilter);
      rattleFilter.connect(rattleGain);
      rattleGain.connect(intPan);
      rattleSrc.start();
      this.windowRattleFilter = rattleFilter;
      this.windowRattleGain = rattleGain;

      // 12. Ambiance intérieure voyageurs : double formant vocal feutré modulé par LFO (bus intérieur)
      const paxMasterGain = ctx.createGain();
      paxMasterGain.gain.value = 0;
      paxMasterGain.connect(intPan);
      this.passengerMurmurGain = paxMasterGain;

      const paxSrc = ctx.createBufferSource();
      paxSrc.buffer = noiseBuf;
      paxSrc.loop = true;

      const paxLowBp = ctx.createBiquadFilter();
      paxLowBp.type = 'bandpass';
      paxLowBp.frequency.value = 410;
      paxLowBp.Q.value = 2.1;
      this.passengerMurmurLowFilter = paxLowBp;

      const paxMidBp = ctx.createBiquadFilter();
      paxMidBp.type = 'bandpass';
      paxMidBp.frequency.value = 1160;
      paxMidBp.Q.value = 1.85;
      this.passengerMurmurMidFilter = paxMidBp;

      const paxLowG = ctx.createGain();
      paxLowG.gain.value = 0.62;
      const paxMidG = ctx.createGain();
      paxMidG.gain.value = 0.45;

      paxSrc.connect(paxLowBp);
      paxSrc.connect(paxMidBp);
      paxLowBp.connect(paxLowG);
      paxMidBp.connect(paxMidG);
      paxLowG.connect(paxMasterGain);
      paxMidG.connect(paxMasterGain);
      paxSrc.start();

      const lfo1 = ctx.createOscillator();
      lfo1.type = 'sine';
      lfo1.frequency.value = 0.23;
      const lfo1Depth = ctx.createGain();
      lfo1Depth.gain.value = 0.16;
      lfo1.connect(lfo1Depth);
      lfo1Depth.connect(paxLowG.gain);
      lfo1.start();
      this.passengerLfo1 = lfo1;

      const lfo2 = ctx.createOscillator();
      lfo2.type = 'sine';
      lfo2.frequency.value = 0.39;
      const lfo2Depth = ctx.createGain();
      lfo2Depth.gain.value = 0.14;
      lfo2.connect(lfo2Depth);
      lfo2Depth.connect(paxMidG.gain);
      lfo2.start();
      this.passengerLfo2 = lfo2;

      // 13. Ambiance extérieure quai, foule station & voirie (source liée avec coupure stricte hors distance)
      const ambSrc = ctx.createBufferSource();
      ambSrc.buffer = noiseBuf;
      ambSrc.loop = true;
      const ambFilter = ctx.createBiquadFilter();
      ambFilter.type = 'bandpass';
      ambFilter.frequency.value = 520;
      ambFilter.Q.value = 0.65;
      const ambGain = ctx.createGain();
      ambGain.gain.value = 0;
      ambSrc.connect(ambFilter);
      ambFilter.connect(ambGain);
      ambGain.connect(extFilter);
      ambSrc.start();
      this.platformAmbientFilter = ambFilter;
      this.platformAmbientGain = ambGain;

      const crowdSrc = ctx.createBufferSource();
      crowdSrc.buffer = noiseBuf;
      crowdSrc.loop = true;
      const crowdFilter = ctx.createBiquadFilter();
      crowdFilter.type = 'bandpass';
      crowdFilter.frequency.value = 690;
      crowdFilter.Q.value = 1.05;
      const crowdGain = ctx.createGain();
      crowdGain.gain.value = 0;
      const crowdPan = ctx.createStereoPanner();
      crowdPan.pan.value = 0;
      crowdSrc.connect(crowdFilter);
      crowdFilter.connect(crowdGain);
      crowdGain.connect(crowdPan);
      crowdPan.connect(extFilter);
      crowdSrc.start();
      this.stationCrowdFilter = crowdFilter;
      this.stationCrowdGain = crowdGain;
      this.stationCrowdPan = crowdPan;

      const trafSrc = ctx.createBufferSource();
      trafSrc.buffer = noiseBuf;
      trafSrc.loop = true;
      const trafFilter = ctx.createBiquadFilter();
      trafFilter.type = 'lowpass';
      trafFilter.frequency.value = 260;
      const trafGain = ctx.createGain();
      trafGain.gain.value = 0;
      const trafPan = ctx.createStereoPanner();
      trafPan.pan.value = 0;
      trafSrc.connect(trafFilter);
      trafFilter.connect(trafGain);
      trafGain.connect(trafPan);
      trafPan.connect(extFilter);
      trafSrc.start();
      this.platformTrafficFilter = trafFilter;
      this.platformTrafficGain = trafGain;
      this.platformTrafficPan = trafPan;

      // 14. 2 canaux continus supplémentaires pour entendre plusieurs rames IA en parallèle à l'extérieur
      this.aiExtChannels = [];
      for (let i = 0; i < 2; i++) {
        const panNode = ctx.createStereoPanner();
        const masterG = ctx.createGain();
        masterG.gain.value = 0;
        panNode.connect(masterG);
        masterG.connect(extFilter);

        const rSrc = ctx.createBufferSource();
        rSrc.buffer = noiseBuf;
        rSrc.loop = true;
        const rBp = ctx.createBiquadFilter();
        rBp.type = 'bandpass';
        rBp.frequency.value = 320;
        rBp.Q.value = 1.05;
        const rGain = ctx.createGain();
        rGain.gain.value = 0;
        rSrc.connect(rBp);
        rBp.connect(rGain);
        rGain.connect(panNode);
        rSrc.start();

        const iOsc = ctx.createOscillator();
        iOsc.type = 'sine';
        iOsc.frequency.value = 180;
        const iGain = ctx.createGain();
        iGain.gain.value = 0;
        iOsc.connect(iGain);
        iGain.connect(panNode);
        iOsc.start();

        const bOsc = ctx.createOscillator();
        bOsc.type = 'sawtooth';
        bOsc.frequency.value = 130;
        const bLp = ctx.createBiquadFilter();
        bLp.type = 'lowpass';
        bLp.frequency.value = 280;
        const bGain = ctx.createGain();
        bGain.gain.value = 0;
        bOsc.connect(bLp);
        bLp.connect(bGain);
        bGain.connect(panNode);
        bOsc.start();

        this.aiExtChannels.push({
          panNode,
          masterGain: masterG,
          railFilter: rBp,
          railGain: rGain,
          invOsc: iOsc,
          invGain: iGain,
          brakeOsc: bOsc,
          brakeGain: bGain,
        });
      }

      this.initialized = true;
    } catch {
      // Ignore audio init errors in restricted browsers
    }
  }

  private getExtTarget(pan = 0): AudioNode | null {
    if (!this.exteriorFilter) return this.masterGain;
    if (this.extPanPool.length !== 9) return this.exteriorFilter;
    const clamped = Math.max(-1, Math.min(1, pan));
    const idx = Math.max(0, Math.min(8, Math.round((clamped + 1) * 4)));
    return this.extPanPool[idx] ?? this.exteriorFilter;
  }

  private getIntTarget(pan = 0): AudioNode | null {
    if (!this.interiorFilter) return this.masterGain;
    if (this.intPanPool.length !== 9) return this.interiorFilter;
    const clamped = Math.max(-1, Math.min(1, pan));
    const idx = Math.max(0, Math.min(8, Math.round((clamped + 1) * 4)));
    return this.intPanPool[idx] ?? this.interiorFilter;
  }

  public computeSourceAttenuation(
    source: AudioSourceSpec,
    listener: AudioListenerSpec = this.lastListener,
    tramTracker: TramAudioTrackerFn | undefined = this.lastTramTracker
  ): { gain: number; pan: number } {
    if (source.attachedToListener) {
      return { gain: 1.0, pan: 0 };
    }
    let effS = source.worldS;
    let effRearS = source.rearS;
    let effX = source.worldX;
    let tramDoorsOpen = false;
    if (source.tramId && tramTracker) {
      const tracked = tramTracker(source.tramId);
      if (tracked) {
        effS = tracked.frontS;
        effRearS = tracked.rearS;
        effX = tracked.centerX;
        tramDoorsOpen = tracked.doorsOpen;
      }
    }
    if (effRearS !== undefined) {
      const minS = Math.min(effS, effRearS);
      const maxS = Math.max(effS, effRearS);
      effS = Math.max(minS, Math.min(maxS, listener.s));
    }
    const dz = effS - listener.s;
    const dx = effX - listener.x;
    const d = Math.hypot(dz, dx);
    if (d >= source.maxDistM) {
      return { gain: 0, pan: 0 };
    }
    const ratio = 1 - d / Math.max(1, source.maxDistM);
    const nearSoft = 1 / (1 + (d / Math.max(10, source.maxDistM * 0.26)) * 1.15);
    let distGain = Math.max(0, Math.min(1, ratio * ratio * (0.45 + 0.55 * nearSoft)));

    // Isolation parois du tram pour les sons émis à l'intérieur d'une rame
    if (source.kind === 'TRAM_INT' || source.kind === 'CAB') {
      const targetTramId = source.tramId ?? 'PLAYER';
      if (listener.insideTramId !== null) {
        if (listener.insideTramId !== targetTramId) {
          return { gain: 0, pan: 0 };
        }
        // Un son d'écran / salle voyageurs (TRAM_INT) est légèrement atténué depuis la cabine isolée
        if (source.kind === 'TRAM_INT' && listener.insideSaloon === false) {
          distGain *= 0.64;
        }
      } else {
        // Caméra à l'extérieur / sur le quai : quasi inaudible derrière les parois fermées
        const doorsOpen = tramDoorsOpen || (targetTramId === 'PLAYER' && Boolean(listener.playerTramDoorsOpen));
        if (doorsOpen && d < 12) {
          distGain *= 0.08 * Math.max(0, 1 - d / 12);
        } else if (d < 14) {
          distGain *= 0.004;
        } else {
          return { gain: 0, pan: 0 };
        }
      }
    }

    const cosY = Math.cos(listener.yaw);
    const sinY = Math.sin(listener.yaw);
    const rz = dz * cosY + dx * sinY;
    const rx = dx * cosY - dz * sinY;
    const pan = Math.max(-1, Math.min(1, rx / Math.max(2.5, Math.hypot(rx, rz))));
    return { gain: distGain, pan };
  }

  private evaluateSpeechVolume(
    source: SpeechSourceSpec | undefined,
    listener: AudioListenerSpec = this.lastListener,
    tramTracker: TramAudioTrackerFn | undefined = this.lastTramTracker
  ): number {
    if (!source) return 1.0;
    if (source.kind === 'SALOON_PIS' || source.kind === 'CAB_PA') {
      const tramId = source.tramId ?? 'PLAYER';
      if (listener.insideTramId === tramId) {
        if (source.kind === 'SALOON_PIS') {
          // Émis par l'écran d'informations voyageur en salle : plein volume en salle, légèrement atténué en cabine
          if (listener.insideSaloon) {
            return 1.0;
          }
          return 0.60;
        }
        return 1.0;
      }
      if (listener.insideTramId !== null) {
        return 0;
      }
      // Hors du tram : uniquement léger débordement si portes ouvertes à proximité immédiate
      const tracked = tramTracker ? tramTracker(tramId) : null;
      const doorsOpen = tracked ? tracked.doorsOpen : Boolean(listener.playerTramDoorsOpen);
      if (!doorsOpen) return 0;
      const worldS = tracked ? tracked.frontS : (source.worldS ?? listener.s);
      const rearS = tracked ? tracked.rearS : worldS;
      const worldX = tracked ? tracked.centerX : (source.worldX ?? 0);
      const clampedS = Math.max(Math.min(worldS, rearS), Math.min(Math.max(worldS, rearS), listener.s));
      const d = Math.hypot(clampedS - listener.s, worldX - listener.x);
      if (d >= 26) return 0;
      return Math.max(0, 0.35 * (1 - d / 26));
    }

    // STATION_PA : audible sur le quai / dehors dans le rayon de la station
    const maxDist = source.maxDistM ?? 72;
    const d = Math.hypot((source.worldS ?? listener.s) - listener.s, (source.worldX ?? 0) - listener.x);
    if (d >= maxDist) return 0;
    const distScale = Math.max(0, 1 - d / maxDist);
    if (listener.insideTramId !== null) {
      const doorsOpen = Boolean(listener.playerTramDoorsOpen);
      return doorsOpen ? distScale * 0.32 : 0;
    }
    return Math.max(0.18, Math.min(1, 0.35 + distScale * 0.65));
  }

  /**
   * Déconnecte et détruit automatiquement les nœuds audio temporaires une fois la lecture terminée.
   * Évite toute accumulation de nœuds et fuite mémoire sur de longues sessions.
   */
  private autoCleanup(
    source: AudioScheduledSourceNode,
    ...downstreamNodes: (AudioNode | null | undefined)[]
  ) {
    source.onended = () => {
      try {
        source.disconnect();
      } catch {}
      for (const node of downstreamNodes) {
        if (node) {
          try {
            node.disconnect();
          } catch {}
        }
      }
    };
  }

  private acquireSpatialSlot(
    bus: 'EXT' | 'INT',
    durationSec: number,
    priority: 1 | 2 | 3,
    source?: AudioSourceSpec,
    fallbackVolumeScale = 1.0,
    fallbackPan = 0
  ): AudioNode | null {
    if (!this.ctx || this.muted) return null;
    const resolvedSource: AudioSourceSpec = source ?? {
      kind: bus === 'INT' ? 'CAB' : 'TRAM_EXT',
      worldS: this.lastListener.s,
      worldX: this.lastListener.x,
      maxDistM: 120,
      attachedToListener: true,
    };
    const atten = source
      ? this.computeSourceAttenuation(resolvedSource, this.lastListener, this.lastTramTracker)
      : { gain: Math.max(0, Math.min(1.5, fallbackVolumeScale)), pan: fallbackPan };

    if (atten.gain <= 0.004) return null;
    if (!this.canSpawnVoice(durationSec, priority)) {
      return null;
    }

    const pool = bus === 'EXT' ? this.extVoiceSlots : this.intVoiceSlots;
    if (pool.length === 0) {
      return bus === 'EXT' ? this.getExtTarget(atten.pan) : this.getIntTarget(atten.pan);
    }

    const now = this.ctx.currentTime;
    let chosen: SpatialVoiceSlot | null = null;
    for (let i = 0; i < pool.length; i++) {
      if (!pool[i].active || pool[i].endTime <= now) {
        chosen = pool[i];
        break;
      }
    }
    if (!chosen) {
      // Réutilisation du canal coupé par distance ou du plus proche de la fin si priorité suffisante
      let bestScore = Infinity;
      for (let i = 0; i < pool.length; i++) {
        const s = pool[i];
        if (s.priority > priority && priority < 3) continue;
        const score = (s.cutByDistance ? -100 : 0) + s.priority * 10 + (s.endTime - now);
        if (score < bestScore) {
          bestScore = score;
          chosen = s;
        }
      }
    }
    if (!chosen) {
      return bus === 'EXT' ? this.getExtTarget(atten.pan) : this.getIntTarget(atten.pan);
    }

    chosen.active = true;
    chosen.bus = bus;
    chosen.priority = priority;
    chosen.source = resolvedSource;
    chosen.baseScale = source ? Math.max(0.05, Math.min(1.4, fallbackVolumeScale)) : 1.0;
    chosen.cutByDistance = false;
    chosen.endTime = now + Math.max(0.05, durationSec + 0.06);

    const initGain = Math.max(0, Math.min(1.5, atten.gain * chosen.baseScale));
    chosen.slotGain.gain.cancelScheduledValues(now);
    chosen.slotGain.gain.setValueAtTime(initGain, now);
    chosen.panner.pan.cancelScheduledValues(now);
    chosen.panner.pan.setValueAtTime(Math.max(-1, Math.min(1, atten.pan)), now);

    return chosen.panner;
  }

  public notifyCameraTeleport(
    listener?: AudioListenerSpec,
    tramTracker?: TramAudioTrackerFn
  ) {
    if (listener) {
      this.lastListener = listener;
    }
    if (tramTracker) {
      this.lastTramTracker = tramTracker;
    }
    this.forceInstantNextFrame = true;
    this.clearSpeechQueue();
    if (!this.initialized || !this.ctx) return;
    const now = this.ctx.currentTime;
    const cutSlotPool = (pool: SpatialVoiceSlot[]) => {
      for (let i = 0; i < pool.length; i++) {
        const slot = pool[i];
        if (!slot.active) continue;
        if (!slot.source.attachedToListener) {
          const att = this.computeSourceAttenuation(slot.source, this.lastListener, this.lastTramTracker);
          if (att.gain <= 0.004) {
            slot.slotGain.gain.cancelScheduledValues(now);
            slot.slotGain.gain.setValueAtTime(0, now);
            slot.active = false;
            slot.endTime = now;
            slot.cutByDistance = true;
          } else {
            slot.slotGain.gain.cancelScheduledValues(now);
            slot.slotGain.gain.setValueAtTime(att.gain * slot.baseScale, now);
            slot.panner.pan.cancelScheduledValues(now);
            slot.panner.pan.setValueAtTime(att.pan, now);
          }
        }
      }
    };
    cutSlotPool(this.extVoiceSlots);
    cutSlotPool(this.intVoiceSlots);

    // Coupe instantanément toute traîne continue de la zone précédente avant recalcul immédiat
    const zeroGainNow = (g: GainNode | null) => {
      if (!g) return;
      g.gain.cancelScheduledValues(now);
      g.gain.setValueAtTime(0, now);
    };
    zeroGainNow(this.inverterGain);
    zeroGainNow(this.auxHumGain);
    zeroGainNow(this.motorHumGain);
    zeroGainNow(this.railNoiseGain);
    zeroGainNow(this.windNoiseGain);
    zeroGainNow(this.windowRattleGain);
    zeroGainNow(this.sandNoiseGain);
    zeroGainNow(this.curveRumbleGain);
    zeroGainNow(this.curveRubGain);
    zeroGainNow(this.curveFlangeGain);
    zeroGainNow(this.brakeGroanGain);
    zeroGainNow(this.passengerMurmurGain);
    zeroGainNow(this.stationCrowdGain);
    zeroGainNow(this.platformTrafficGain);
    for (let i = 0; i < this.aiExtChannels.length; i++) {
      zeroGainNow(this.aiExtChannels[i].masterGain);
    }
  }

  public syncSpatialSources(
    listener: AudioListenerSpec,
    tramTracker?: TramAudioTrackerFn,
    instantCut = false
  ) {
    this.lastListener = listener;
    if (tramTracker) {
      this.lastTramTracker = tramTracker;
    }
    if (instantCut) {
      this.notifyCameraTeleport(listener, tramTracker);
    }

    if (this.initialized && this.ctx && this.ctx.state === 'running') {
      const now = this.ctx.currentTime;
      const updatePool = (pool: SpatialVoiceSlot[]) => {
        for (let i = 0; i < pool.length; i++) {
          const slot = pool[i];
          if (!slot.active) continue;
          if (now >= slot.endTime) {
            slot.active = false;
            slot.slotGain.gain.cancelScheduledValues(now);
            slot.slotGain.gain.setValueAtTime(0, now);
            continue;
          }
          if (slot.source.attachedToListener) continue;
          const att = this.computeSourceAttenuation(slot.source, listener, this.lastTramTracker);
          if (att.gain <= 0.004) {
            slot.cutByDistance = true;
            slot.slotGain.gain.cancelScheduledValues(now);
            if (instantCut) {
              slot.slotGain.gain.setValueAtTime(0, now);
              slot.active = false;
              slot.endTime = now;
            } else {
              slot.slotGain.gain.setTargetAtTime(0, now, 0.012);
            }
          } else {
            slot.cutByDistance = false;
            const target = Math.max(0, Math.min(1.5, att.gain * slot.baseScale));
            if (instantCut) {
              slot.slotGain.gain.cancelScheduledValues(now);
              slot.slotGain.gain.setValueAtTime(target, now);
              slot.panner.pan.cancelScheduledValues(now);
              slot.panner.pan.setValueAtTime(att.pan, now);
            } else {
              slot.slotGain.gain.setTargetAtTime(target, now, 0.03);
              slot.panner.pan.setTargetAtTime(att.pan, now, 0.03);
            }
          }
        }
      };
      updatePool(this.extVoiceSlots);
      updatePool(this.intVoiceSlots);
    }

    // Coupe immédiate si une annonce vocale en cours sort de la zone d'audition ou de l'isolement
    if (this.isSpeaking && this.activeSpeechSource) {
      const vol = this.evaluateSpeechVolume(this.activeSpeechSource, listener, this.lastTramTracker);
      if (vol <= 0.01) {
        this.cancelCurrentSpeechAndAdvance();
      }
    }

    // Anti-blocage file d'attente Web Speech API (Android / navigateur)
    if (
      this.isSpeaking &&
      this.speechDelayTimer === null &&
      typeof window !== 'undefined' &&
      'speechSynthesis' in window
    ) {
      if (!window.speechSynthesis.speaking && !window.speechSynthesis.pending) {
        this.speechSilentFrames += 1;
        if (this.speechSilentFrames > 18) {
          this.speechSilentFrames = 0;
          this.cancelCurrentSpeechAndAdvance();
        }
      } else {
        this.speechSilentFrames = 0;
      }
    } else {
      this.speechSilentFrames = 0;
    }
  }

  private cancelCurrentSpeechAndAdvance() {
    if (this.speechDelayTimer !== null) {
      clearTimeout(this.speechDelayTimer);
      this.speechDelayTimer = null;
    }
    if (this.speechWatchdogTimer !== null) {
      clearTimeout(this.speechWatchdogTimer);
      this.speechWatchdogTimer = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore speech synthesis errors
      }
    }
    this.isSpeaking = false;
    this.activeUtterance = null;
    this.activeSpeechSource = null;
    this.processSpeechQueue();
  }

  private canSpawnVoice(durationSec: number, priority: 1 | 2 | 3 = 2): boolean {
    if (!this.ctx) return false;
    const now = this.ctx.currentTime;
    let writeIdx = 0;
    for (let i = 0; i < this.activeVoiceEnds.length; i++) {
      if (this.activeVoiceEnds[i] > now) {
        this.activeVoiceEnds[writeIdx++] = this.activeVoiceEnds[i];
      }
    }
    this.activeVoiceEnds.length = writeIdx;
    if (writeIdx >= this.maxActiveVoices) {
      if (priority < 3) return false;
      let earliestIdx = 0;
      for (let i = 1; i < this.activeVoiceEnds.length; i++) {
        if (this.activeVoiceEnds[i] < this.activeVoiceEnds[earliestIdx]) earliestIdx = i;
      }
      this.activeVoiceEnds[earliestIdx] = now + Math.max(0.04, durationSec);
      return true;
    }
    this.activeVoiceEnds.push(now + Math.max(0.04, durationSec));
    return true;
  }

  private syncMasterGain() {
    if (this.masterGain && this.ctx) {
      const target = this.muted ? 0 : 0.44 * this.ambientVolume;
      this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.04);
    }
  }

  public clearSpeechQueue() {
    if (this.emitWorkerEvent('clearSpeechQueue', [])) return;
    this.speechQueue = [];
    this.isSpeaking = false;
    this.activeUtterance = null;
    this.activeSpeechSource = null;
    this.speechSilentFrames = 0;
    if (this.speechDelayTimer !== null) {
      clearTimeout(this.speechDelayTimer);
      this.speechDelayTimer = null;
    }
    if (this.speechWatchdogTimer !== null) {
      clearTimeout(this.speechWatchdogTimer);
      this.speechWatchdogTimer = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore speech synthesis errors
      }
    }
  }

  public getSpeechQueueSnapshot(): { isSpeaking: boolean; pendingCount: number } {
    return { isSpeaking: this.isSpeaking, pendingCount: this.speechQueue.length };
  }

  public cleanup() {
    this.clearSpeechQueue();
    this.workerEventQueue.length = 0;
    this.timeScale = 1;
    const now = this.ctx?.currentTime ?? 0;
    for (const slot of this.extVoiceSlots) {
      slot.active = false;
      slot.endTime = 0;
      try {
        slot.slotGain.gain.cancelScheduledValues(now);
        slot.slotGain.gain.setValueAtTime(0, now);
      } catch {
        // Ignore disconnected nodes
      }
    }
    for (const slot of this.intVoiceSlots) {
      slot.active = false;
      slot.endTime = 0;
      try {
        slot.slotGain.gain.cancelScheduledValues(now);
        slot.slotGain.gain.setValueAtTime(0, now);
      } catch {
        // Ignore disconnected nodes
      }
    }
    for (const ch of this.aiExtChannels) {
      try {
        ch.masterGain.gain.cancelScheduledValues(now);
        ch.masterGain.gain.setValueAtTime(0, now);
        ch.railGain.gain.setValueAtTime(0, now);
        ch.invGain.gain.setValueAtTime(0, now);
        ch.brakeGain.gain.setValueAtTime(0, now);
      } catch {
        // Ignore disconnected nodes
      }
    }
    this.updateContinuous(0, 0, 0, 0, false, true, false, 0, false, 0);
  }

  public setMuted(muted: boolean) {
    this.muted = muted;
    this.syncMasterGain();
    if (muted) {
      this.clearSpeechQueue();
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public getAmbientVolume(): number {
    return Math.round(this.ambientVolume * 100);
  }

  public setAmbientVolume(pct: number) {
    const clamped = Math.max(0, Math.min(100, Math.round(pct)));
    this.ambientVolume = clamped / 100;
    this.syncMasterGain();
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem('t9_ambient_volume', String(clamped));
      } catch {
        // Ignore storage restriction
      }
    }
  }

  public getVoiceVolume(): number {
    return Math.round(this.voiceVolume * 100);
  }

  public setVoiceVolume(pct: number) {
    const clamped = Math.max(0, Math.min(100, Math.round(pct)));
    this.voiceVolume = clamped / 100;
    this.syncMasterGain();
    if (clamped === 0) {
      this.clearSpeechQueue();
    }
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem('t9_voice_volume', String(clamped));
      } catch {
        // Ignore storage restriction
      }
    }
  }

  public setVoiceEnabled(enabled: boolean) {
    this.voiceEnabled = enabled;
    this.syncMasterGain();
    if (!enabled) {
      this.clearSpeechQueue();
    }
  }

  public updateContinuous(
    speedKmh: number,
    throttle: number,
    s: number,
    rainIntensity: number,
    isSliding: boolean,
    paused: boolean,
    powered = true,
    curvatureAbs = 0,
    sandingActive = false,
    tractionForceKn = 0,
    interior?: {
      passengerCount: number;
      maxPassengers: number;
      doorsOpen: boolean;
      insideSaloon: boolean;
      walkingOutside: boolean;
    },
    _isRegenBraking = false,
    externalScale = 1.0,
    pan = 0,
    env?: {
      nearestStationDistM: number;
      nearestStationPan?: number;
      stationCrowdCount?: number;
      nearestIxDistM?: number;
      nearestIxPan?: number;
      isRuralLine: boolean;
      exteriorTrafficFactor?: number;
      trackSurface?: TrackSurfaceKind;
      tunnelFactor?: number;
    },
    extraTrams?: ContinuousAiTramAudioSpec[]
  ) {
    if (!this.initialized || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const instantSnap = this.forceInstantNextFrame;
    this.forceInstantNextFrame = false;

    const setParam = (param: AudioParam | undefined, val: number, tc: number) => {
      if (!param) return;
      if (instantSnap) {
        param.cancelScheduledValues(now);
        param.setValueAtTime(val, now);
      } else {
        param.setTargetAtTime(val, now, val === 0 ? Math.min(tc, 0.018) : tc);
      }
    };

    const ext = Math.max(0, Math.min(1, externalScale));
    const clampedPan = Math.max(-1, Math.min(1, pan));

    if (paused || this.muted) {
      setParam(this.inverterGain?.gain, 0, 0.06);
      setParam(this.auxHumGain?.gain, 0, 0.06);
      setParam(this.motorHumGain?.gain, 0, 0.06);
      setParam(this.railNoiseGain?.gain, 0, 0.06);
      setParam(this.windNoiseGain?.gain, 0, 0.06);
      setParam(this.windowRattleGain?.gain, 0, 0.06);
      setParam(this.sandNoiseGain?.gain, 0, 0.06);
      setParam(this.curveRumbleGain?.gain, 0, 0.06);
      setParam(this.curveRubGain?.gain, 0, 0.06);
      setParam(this.curveFlangeGain?.gain, 0, 0.06);
      setParam(this.brakeGroanGain?.gain, 0, 0.06);
      setParam(this.rainGain?.gain, 0, 0.06);
      setParam(this.passengerMurmurGain?.gain, 0, 0.06);
      setParam(this.platformAmbientGain?.gain, 0, 0.06);
      setParam(this.stationCrowdGain?.gain, 0, 0.06);
      setParam(this.platformTrafficGain?.gain, 0, 0.06);
      for (let i = 0; i < this.aiExtChannels.length; i++) {
        setParam(this.aiExtChannels[i].masterGain.gain, 0, 0.04);
      }
      return;
    }

    const doorsOpen = interior?.doorsOpen ?? false;
    const insideSaloon = interior?.insideSaloon ?? false;
    const walkingOutside = interior?.walkingOutside ?? false;
    const tunnelFactor = Math.max(0, Math.min(1, env?.tunnelFactor ?? 0));
    const trackSurface: TrackSurfaceKind = env?.trackSurface ?? 'BETON';

    // Met à jour le profil acoustique des annonces (tunnel / quai ouvert / rame vide ou pleine)
    const ac = computeAnnouncementAcoustics({
      inTunnel: tunnelFactor >= 0.45,
      walkingOutside,
      passengerCount: interior?.passengerCount ?? 0,
      maxPassengers: interior?.maxPassengers ?? 300,
    });
    this.lastAcoustics = ac;
    setParam(this.paEchoDelay?.delayTime, ac.echoDelaySec, 0.08);
    setParam(this.paEchoFeedback?.gain, ac.echoFeedback, 0.08);
    setParam(this.paEchoFilter?.frequency, ac.filterFreqHz, 0.12);
    setParam(this.paEchoWetGain?.gain, ac.echoMix, 0.08);

    // Isolation stricte parois du tram + changement acoustique net sous tunnel/voûte :
    // Hors de la rame, les sons intérieurs sont quasi inaudibles (0.004 à 380 Hz),
    // avec un léger filtrage si les portes sont ouvertes tout près (< 12 m).
    const intBusTarget = walkingOutside
      ? doorsOpen && ext > 0.06
        ? Math.min(0.08, ext * 0.09)
        : 0.004
      : insideSaloon
        ? 1.05
        : 1.0;
    const intCutTarget = walkingOutside
      ? doorsOpen && ext > 0.06
        ? 1950
        : 380
      : insideSaloon
        ? 15500
        : 18000;
    const extBusBase = walkingOutside ? 1.0 : doorsOpen ? 0.65 : 0.24;
    // Dans un tunnel, le bruit de roulement résonne nettement plus fort (réflexion de voûte)
    const extBusTarget = Math.min(1.25, extBusBase * (1 + tunnelFactor * 0.42));
    const extCutBase = walkingOutside ? 18000 : doorsOpen ? 8600 : 1950;
    // Timbre légèrement plus sourd et caverneux dans les passages couverts
    const extCutTarget = Math.max(920, extCutBase * (1 - tunnelFactor * 0.36));
    setParam(this.interiorBus?.gain, intBusTarget, 0.05);
    setParam(this.interiorFilter?.frequency, intCutTarget, 0.05);
    setParam(this.exteriorBus?.gain, extBusTarget, 0.05);
    setParam(this.exteriorFilter?.frequency, extCutTarget, 0.05);
    setParam(this.intPanNode?.pan, walkingOutside ? clampedPan : 0, 0.04);
    setParam(this.extPanNode?.pan, walkingOutside ? clampedPan : 0, 0.04);

    // Ambiance quai, foule station et voirie attachées aux coordonnées réelles (coupure stricte à 0 hors portée)
    const stDist = env?.nearestStationDistM ?? 150;
    const nearStationFactor = stDist < 68 ? Math.max(0, 1 - stDist / 68) : 0;
    const ixDist = env?.nearestIxDistM ?? 200;
    const nearIxFactor = ixDist < 125 ? Math.max(0, 1 - ixDist / 125) : 0;
    const isRural = Boolean(env?.isRuralLine);
    const envVisScale = walkingOutside ? 1.0 : doorsOpen ? 0.52 : 0.14;
    const ambTarget = ((isRural ? 0.026 : 0.032) + nearStationFactor * 0.028) * envVisScale;
    const crowdCountFactor = Math.min(1, Math.max(0.15, (env?.stationCrowdCount ?? 12) / 38));
    const crowdTarget = nearStationFactor > 0 ? nearStationFactor * nearStationFactor * 0.068 * crowdCountFactor * envVisScale : 0;
    const trafBase = nearIxFactor > 0 ? nearIxFactor * (isRural ? 0.028 : 0.062) : isRural ? 0.006 : 0.018;
    const trafTarget = trafBase * (env?.exteriorTrafficFactor ?? 1) * envVisScale;

    setParam(this.platformAmbientFilter?.frequency, isRural ? 720 : 480, 0.18);
    setParam(this.platformAmbientGain?.gain, ambTarget, 0.14);
    setParam(this.stationCrowdFilter?.frequency, 660 + crowdCountFactor * 160, 0.2);
    setParam(this.stationCrowdGain?.gain, crowdTarget, 0.12);
    setParam(this.stationCrowdPan?.pan, walkingOutside ? (env?.nearestStationPan ?? 0) : 0, 0.08);
    setParam(this.platformTrafficFilter?.frequency, isRural ? 190 : 300, 0.18);
    setParam(this.platformTrafficGain?.gain, trafTarget, 0.12);
    setParam(this.platformTrafficPan?.pan, walkingOutside ? (env?.nearestIxPan ?? 0) : 0, 0.08);

    const speedRatio = Math.min(1, speedKmh / 70);
    const powerRatio = Math.min(
      1,
      Math.max(Math.abs(throttle), Math.abs(tractionForceKn) / 210)
    );

    // 1. Onduleur IGBT Citadis (bus intérieur)
    const baseFreq =
      142 +
      speedRatio * 615 +
      (speedKmh > 1 && speedKmh < 24 ? Math.sin(speedKmh * 0.42) * 22 : 0) +
      powerRatio * 28;
    setParam(this.inverterOsc1?.frequency, baseFreq, 0.06);
    setParam(this.inverterOsc2?.frequency, baseFreq * 2.01, 0.06);
    const invPowerLoad = 0.022 + powerRatio * 0.075;
    const invVol =
      ext > 0.005 && powered && (speedKmh > 0.25 || powerRatio > 0.12)
        ? invPowerLoad * Math.min(1, speedKmh / 10 + 0.3) * ext
        : 0;
    setParam(this.inverterGain?.gain, invVol, 0.06);

    // 2. Bourdonnement profond du moteur de traction Citadis (bus intérieur)
    const motorFreq = 54 + speedRatio * 74 + powerRatio * 26;
    setParam(this.motorHumOsc?.frequency, powered ? motorFreq : 42, 0.07);
    setParam(this.motorHumSubOsc?.frequency, powered ? motorFreq * 0.72 : 34, 0.07);
    setParam(this.motorHumFilter?.frequency, 210 + powerRatio * 290 + speedRatio * 120, 0.08);
    const motorGainTarget =
      ext > 0.005 && powered
        ? (speedKmh > 0.15 || powerRatio > 0.06
            ? 0.024 + powerRatio * 0.105 + speedRatio * 0.022
            : 0.015) * ext
        : 0;
    setParam(this.motorHumGain?.gain, motorGainTarget, 0.08);

    // 3. Ventilation / convertisseur statique cabine (bus intérieur)
    setParam(this.auxHumOsc?.frequency, powered ? 98 : 40, 0.2);
    setParam(this.auxHumGain?.gain, ext > 0.005 && powered ? 0.016 * ext : 0, 0.18);

    // 4. Ambiance de roulement continue adaptée à la vitesse, au revêtement (pavé/ballast/béton/gazon) et au tunnel
    const rollingBed = computeRollingBedProfile(trackSurface, speedKmh, tunnelFactor);
    const railVol =
      ext > 0.005 && speedKmh > 0.4
        ? Math.min(0.32, (rollingBed.gain + (isSliding ? 0.11 : 0)) * ext)
        : 0;
    setParam(this.railNoiseGain?.gain, railVol, 0.07);
    setParam(this.railFilter?.frequency, rollingBed.filterFreqHz + (isSliding ? 460 : 0), 0.08);
    setParam(this.railFilter?.Q, rollingBed.resonanceQ + tunnelFactor * 0.55, 0.12);

    // 5. Souffle aérodynamique > 26 km/h (plus présent en tunnel confiné)
    const windVol =
      ext > 0.005 && speedKmh > 26
        ? Math.min(0.14, ((speedKmh - 26) / 45) * 0.11 * (1 + tunnelFactor * 0.28)) * ext
        : 0;
    setParam(this.windNoiseGain?.gain, windVol, 0.1);
    setParam(this.windFilter?.frequency, Math.max(320, (480 + speedRatio * 640) * (1 - tunnelFactor * 0.25)), 0.12);

    // 6. Cliquetis continus & micro-vibrations des vitres (bus intérieur)
    const rattleRatio = speedKmh > 16 ? Math.min(1, (speedKmh - 16) / 52) : 0;
    const rattlePulse = 0.72 + 0.28 * Math.sin(s * 2.4);
    setParam(this.windowRattleFilter?.frequency, 2150 + rattleRatio * 780, 0.1);
    setParam(
      this.windowRattleGain?.gain,
      ext > 0.005 && rattleRatio > 0 ? (0.008 + rattleRatio * 0.036) * rattlePulse * ext : 0,
      0.08
    );

    if (!walkingOutside && ext > 0.08 && speedKmh > 20 && Math.abs(s - this.lastRattleS) >= this.nextRattleSpacingM) {
      this.lastRattleS = s;
      this.nextRattleSpacingM = Math.max(4.5, 13 - rattleRatio * 7.5 + Math.random() * 5);
      this.playWindowRattleTick((0.02 + rattleRatio * 0.052) * ext);
    }

    // Sablière active (bus extérieur)
    const sandVol = ext > 0.005 && sandingActive && speedKmh > 0.3 ? 0.065 * ext : 0;
    setParam(this.sandNoiseGain?.gain, sandVol, 0.05);

    // Frottement bogie & crissement de boudin en courbe serrée (plus fort à basse vitesse)
    const curveProfile = computeCurveSquealProfile({
      curvatureAbs,
      speedKmh,
      rainIntensity,
      s,
    });
    const curveActive = ext > 0.005 && curveProfile.active;
    const curveTunnelBoost = 1 + tunnelFactor * 0.48;

    setParam(this.curveRumbleFilter?.frequency, 115 + speedRatio * 95 + (curveActive ? 30 : 0), 0.12);
    setParam(
      this.curveRumbleGain?.gain,
      curveActive ? curveProfile.rumbleGain * curveTunnelBoost * ext : 0,
      0.09
    );

    setParam(this.curveRubFilter?.frequency, curveProfile.rubFreqHz, 0.1);
    setParam(
      this.curveRubGain?.gain,
      curveActive ? curveProfile.rubGain * curveTunnelBoost * ext : 0,
      0.09
    );

    setParam(this.curveFlangeFilter?.frequency, curveProfile.flangeFreqHz, 0.09);
    setParam(
      this.curveFlangeGain?.gain,
      curveActive && curveProfile.flangeGain > 0
        ? Math.min(0.075, curveProfile.flangeGain * curveTunnelBoost) * ext
        : 0,
      0.08
    );

    // Frottement disques de frein à basse vitesse (bus extérieur)
    const brakeVol =
      ext > 0.005 && throttle < -0.15 && speedKmh > 0.4 && speedKmh < 7.5
        ? 0.032 * (1 - speedKmh / 8) * ext
        : 0;
    setParam(this.brakeGroanOsc?.frequency, 110 + speedKmh * 6, 0.06);
    setParam(this.brakeGroanGain?.gain, brakeVol, 0.05);

    // Pluie fortement atténuée sous tunnel / passage couvert
    const rainShelter = Math.max(0.08, 1 - tunnelFactor * 0.9);
    setParam(this.rainGain?.gain, rainIntensity * (walkingOutside ? 0.11 : 0.055) * rainShelter, 0.18);

    // Joint de rail double bogie "ba-doum, ba-doum" tous les 18m
    if (ext > 0.06 && speedKmh > 6 && Math.abs(s - this.lastJointClickS) >= 18) {
      this.lastJointClickS = s;
      this.playBogieJoint(Math.min(0.2, 0.045 + speedRatio * 0.12) * ext, walkingOutside ? clampedPan : 0);
      if (!walkingOutside && speedKmh > 28) {
        this.playWindowRattleTick((0.024 + speedRatio * 0.035) * ext);
      }
    }

    // 7. Ambiance intérieure voyageurs (bus intérieur)
    const paxCount = interior?.passengerCount ?? 0;
    const paxMax = Math.max(1, interior?.maxPassengers ?? 300);
    const crowdRatio = Math.min(1, Math.max(0, paxCount / paxMax));

    const listenerScale = walkingOutside ? 0.25 : insideSaloon ? 1.55 : doorsOpen ? 1.22 : 0.85;
    const murmurBase =
      ext > 0.005
        ? (paxCount >= 5
            ? (0.014 + Math.pow(crowdRatio, 0.82) * 0.115) * listenerScale
            : doorsOpen && !walkingOutside
              ? 0.012
              : 0) * ext
        : 0;
    const sfxScale = this.getSfxSpeedScale();
    setParam(this.passengerMurmurLowFilter?.frequency, 380 + crowdRatio * 70, 0.25);
    setParam(this.passengerMurmurMidFilter?.frequency, 1080 + crowdRatio * 240 + (doorsOpen ? 120 : 0), 0.25);
    setParam(this.passengerLfo1?.frequency, (0.18 + crowdRatio * 0.18) * sfxScale, 0.4);
    setParam(this.passengerLfo2?.frequency, (0.32 + crowdRatio * 0.24) * sfxScale, 0.4);
    setParam(this.passengerMurmurGain?.gain, murmurBase, 0.2);

    if (!this.muted && !walkingOutside && ext > 0.08 && (paxCount >= 8 || doorsOpen)) {
      if (this.nextPaxCueAt === 0) {
        this.nextPaxCueAt = now + 2.4 / sfxScale;
      }
      if (now >= this.nextPaxCueAt) {
        const minGap = doorsOpen ? 1.35 : 2.1;
        const maxGap = doorsOpen ? 3.4 : 6.4;
        const gap = (maxGap - crowdRatio * (maxGap - minGap) + Math.random() * 1.8) / sfxScale;
        this.nextPaxCueAt = now + gap;
        this.playPassengerMicroCue(crowdRatio, doorsOpen, insideSaloon, ext);
      }
    }

    // 8. Canaux continus supplémentaires pour entendre plusieurs rames simultanées en mode extérieur
    for (let i = 0; i < this.aiExtChannels.length; i++) {
      const ch = this.aiExtChannels[i];
      const spec = walkingOutside && extraTrams ? extraTrams[i] : undefined;
      if (!spec) {
        setParam(ch.masterGain.gain, 0, 0.04);
        continue;
      }
      const att = this.computeSourceAttenuation(
        {
          kind: 'TRAM_EXT',
          tramId: spec.id,
          worldS: spec.frontS,
          rearS: spec.rearS,
          worldX: spec.centerX,
          maxDistM: 95,
        },
        this.lastListener,
        this.lastTramTracker
      );
      if (att.gain <= 0.004) {
        setParam(ch.masterGain.gain, 0, 0.04);
        continue;
      }
      const aiSpdRatio = Math.min(1, spec.speedKmh / 70);
      const aiPower = Math.min(1, Math.abs(spec.throttle));
      setParam(ch.panNode.pan, att.pan, 0.04);
      setParam(ch.masterGain.gain, att.gain, 0.06);
      setParam(ch.railFilter.frequency, 220 + aiSpdRatio * 740, 0.08);
      setParam(
        ch.railGain.gain,
        spec.speedKmh > 0.5 ? Math.min(0.24, (spec.speedKmh / 70) * 0.21) : 0,
        0.07
      );
      setParam(ch.invOsc.frequency, 142 + aiSpdRatio * 605 + aiPower * 24, 0.06);
      setParam(
        ch.invGain.gain,
        spec.speedKmh > 0.4 ? (0.012 + aiPower * 0.032) * Math.min(1, spec.speedKmh / 12 + 0.25) : 0,
        0.07
      );
      setParam(ch.brakeOsc.frequency, 110 + spec.speedKmh * 6, 0.06);
      setParam(
        ch.brakeGain.gain,
        spec.braking && spec.speedKmh > 0.4 && spec.speedKmh < 7.5
          ? 0.028 * (1 - spec.speedKmh / 8)
          : 0,
        0.05
      );
    }
  }

  private playPassengerMicroCue(crowdRatio: number, doorsOpen: boolean, insideSaloon: boolean, extScale = 1.0) {
    const inv = 1 / this.getSfxSpeedScale();
    const dur = (sec: number) => Math.max(0.012, sec * inv);
    const dest = this.getIntTarget(0);
    if (!this.ctx || !dest || this.muted || !this.canSpawnVoice(dur(0.25), 1)) return;
    const now = this.ctx.currentTime;
    const scale = (0.35 + crowdRatio * 0.85) * (insideSaloon ? 1.35 : 0.9) * extScale;
    const roll = Math.random();

    if (doorsOpen && roll < 0.28) {
      const f1 = 1920 + Math.random() * 120;
      [0, 0.07 * inv].forEach((off, idx) => {
        if (!this.ctx) return;
        const t = now + off;
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(idx === 0 ? f1 : f1 * 1.18, t);
        g.gain.setValueAtTime(0.022 * scale, t);
        g.gain.exponentialRampToValueAtTime(0.0008, t + dur(0.048));
        osc.connect(g);
        g.connect(dest);
        osc.start(t);
        osc.stop(t + dur(0.055));
        this.autoCleanup(osc, g);
      });
    } else if (roll < 0.64 && this.noiseBuf) {
      const rustleSrc = this.ctx.createBufferSource();
      rustleSrc.buffer = this.noiseBuf;
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'bandpass';
      hp.frequency.value = 2800 + Math.random() * 1100;
      hp.Q.value = 1.6;
      const rg = this.ctx.createGain();
      rg.gain.setValueAtTime(0.001, now);
      rg.gain.linearRampToValueAtTime(0.038 * scale, now + dur(0.025));
      rg.gain.exponentialRampToValueAtTime(0.001, now + dur(0.14));
      rustleSrc.connect(hp);
      hp.connect(rg);
      rg.connect(dest);
      rustleSrc.start(now, Math.random() * 1.2, dur(0.16));
      this.autoCleanup(rustleSrc, hp, rg);

      if (Math.random() < 0.55) {
        const thud = this.ctx.createOscillator();
        const tg = this.ctx.createGain();
        thud.type = 'sine';
        thud.frequency.setValueAtTime(95 + Math.random() * 25, now + dur(0.04));
        thud.frequency.exponentialRampToValueAtTime(42, now + dur(0.11));
        tg.gain.setValueAtTime(0.032 * scale, now + dur(0.04));
        tg.gain.exponentialRampToValueAtTime(0.001, now + dur(0.12));
        thud.connect(tg);
        tg.connect(dest);
        thud.start(now + dur(0.04));
        thud.stop(now + dur(0.13));
        this.autoCleanup(thud, tg);
      }
    } else if (this.noiseBuf) {
      const syllables = 2 + (Math.random() > 0.5 ? 1 : 0);
      const formantCenter = 880 + Math.random() * 720;
      for (let i = 0; i < syllables; i++) {
        const t = now + i * (0.075 + Math.random() * 0.04) * inv;
        const sSrc = this.ctx.createBufferSource();
        sSrc.buffer = this.noiseBuf;
        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = formantCenter + (Math.random() - 0.5) * 260;
        bp.Q.value = 3.2;
        const sg = this.ctx.createGain();
        sg.gain.setValueAtTime(0.001, t);
        sg.gain.linearRampToValueAtTime(0.042 * scale, t + dur(0.018));
        sg.gain.exponentialRampToValueAtTime(0.001, t + dur(0.072));
        sSrc.connect(bp);
        bp.connect(sg);
        sg.connect(dest);
        sSrc.start(t, Math.random() * 1.3, dur(0.085));
        this.autoCleanup(sSrc, bp, sg);
      }
    }
  }

  private playWindowRattleTick(volume: number) {
    const inv = 1 / this.getSfxSpeedScale();
    const dur = (sec: number) => Math.max(0.012, sec * inv);
    const dest = this.getIntTarget(0);
    if (!this.ctx || !dest || this.muted || volume <= 0.002 || !this.canSpawnVoice(dur(0.08), 1)) return;
    const now = this.ctx.currentTime;
    const clicks = Math.random() < 0.45 ? 2 : 1;
    for (let i = 0; i < clicks; i++) {
      const t = now + i * (0.04 + Math.random() * 0.045) * inv;
      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(2200 + Math.random() * 1400, t);
      osc.frequency.exponentialRampToValueAtTime(980, t + dur(0.024));
      filter.type = 'bandpass';
      filter.frequency.value = 2500 + Math.random() * 900;
      filter.Q.value = 4.2;
      gain.gain.setValueAtTime(volume * (i === 0 ? 1 : 0.65), t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + dur(0.028));
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(dest);
      osc.start(t);
      osc.stop(t + dur(0.032));
      this.autoCleanup(osc, filter, gain);
    }
  }

  private playBogieJoint(volume: number, pan = 0, source?: AudioSourceSpec) {
    const inv = 1 / this.getSfxSpeedScale();
    const dur = (sec: number) => Math.max(0.014, sec * inv);
    const dest = this.acquireSpatialSlot('EXT', dur(0.15), 1, source, volume, pan);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    [0, 0.085 * inv].forEach((off, idx) => {
      if (!this.ctx) return;
      const t = now + off;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(idx === 0 ? 118 : 104, t);
      osc.frequency.exponentialRampToValueAtTime(44, t + dur(0.045));
      gain.gain.setValueAtTime(idx === 0 ? 1 : 0.8, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + dur(0.055));
      osc.connect(gain);
      gain.connect(dest);
      osc.start(t);
      osc.stop(t + dur(0.06));
      this.autoCleanup(osc, gain);
    });
  }

  public playTurnoutClatter(speedKmh = 20, isTrackChange = true, volumeScale = 1.0, pan = 0, source?: AudioSourceSpec) {
    if (this.emitWorkerEvent('playTurnoutClatter', [speedKmh, isTrackChange, volumeScale, pan, source])) return;
    this.init();
    const inv = 1 / this.getSfxSpeedScale();
    const dur = (sec: number) => Math.max(0.014, sec * inv);
    const dest = this.acquireSpatialSlot('EXT', dur(0.72), 2, source, volumeScale, pan);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    const speedMs = Math.max(2.2, Math.min(20, speedKmh / 3.6));
    const axleGap = Math.max(0.018, Math.min(0.22, 1.6 / speedMs) * inv);
    const bogieGap = Math.max(0.045, Math.min(0.85, 7.2 / speedMs) * inv);
    const hits = isTrackChange
      ? [0, axleGap, bogieGap, bogieGap + axleGap, bogieGap * 1.9]
      : [0, axleGap, bogieGap, bogieGap + axleGap];

    hits.forEach((off, idx) => {
      if (!this.ctx) return;
      const t = now + off;
      const thump = this.ctx.createOscillator();
      const thumpG = this.ctx.createGain();
      thump.type = 'triangle';
      thump.frequency.setValueAtTime(idx % 2 === 0 ? 185 : 140, t);
      thump.frequency.exponentialRampToValueAtTime(48, t + dur(0.055));
      thumpG.gain.setValueAtTime(isTrackChange ? 0.21 : 0.16, t);
      thumpG.gain.exponentialRampToValueAtTime(0.001, t + dur(0.065));
      thump.connect(thumpG);
      thumpG.connect(dest);
      thump.start(t);
      thump.stop(t + dur(0.07));
      this.autoCleanup(thump, thumpG);

      const ring = this.ctx.createOscillator();
      const ringG = this.ctx.createGain();
      ring.type = 'sine';
      ring.frequency.setValueAtTime(idx % 2 === 0 ? 740 : 610, t);
      ring.frequency.exponentialRampToValueAtTime(420, t + dur(0.09));
      ringG.gain.setValueAtTime(0.055, t);
      ringG.gain.exponentialRampToValueAtTime(0.001, t + dur(0.095));
      ring.connect(ringG);
      ringG.connect(dest);
      ring.start(t);
      ring.stop(t + dur(0.1));
      this.autoCleanup(ring, ringG);
    });

    if (this.noiseBuf) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1850;
      bp.Q.value = 2.0;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.001, now);
      ng.gain.linearRampToValueAtTime(isTrackChange ? 0.085 : 0.055, now + dur(0.04));
      ng.gain.exponentialRampToValueAtTime(0.001, now + dur(0.36));
      src.connect(bp);
      bp.connect(ng);
      ng.connect(dest);
      src.start(now);
      src.stop(now + dur(0.38));
      this.autoCleanup(src, bp, ng);
    }

    if (this.lastListener.insideTramId !== null && (!source?.tramId || source.tramId === this.lastListener.insideTramId)) {
      this.playWindowRattleTick(0.045);
    }
  }

  public playCrossingClack(
    speedKmh = 20,
    kind: 'SWITCH' | 'CROSSING' | 'DOUBLE_TRACK' = 'SWITCH',
    volumeScale = 1.0,
    pan = 0,
    source?: AudioSourceSpec
  ) {
    if (kind === 'SWITCH' || kind === 'DOUBLE_TRACK') {
      this.playTurnoutClatter(speedKmh, kind === 'DOUBLE_TRACK', volumeScale, pan, source);
      return;
    }
    if (this.emitWorkerEvent('playCrossingClack', [speedKmh, kind, volumeScale, pan, source])) return;
    this.init();
    const inv = 1 / this.getSfxSpeedScale();
    const dur = (sec: number) => Math.max(0.014, sec * inv);
    const dest = this.acquireSpatialSlot('EXT', dur(0.55), 2, source, volumeScale, pan);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    const speedMs = Math.max(2.0, Math.min(20, speedKmh / 3.6));
    const bogieGap = Math.max(0.04, Math.min(0.62, 6.2 / speedMs) * inv);
    const axleGap = Math.max(0.016, Math.min(0.16, 1.4 / speedMs) * inv);
    const hits = [0, axleGap, bogieGap, bogieGap + axleGap];

    for (let idx = 0; idx < hits.length; idx++) {
      const t = now + hits[idx];
      const thump = this.ctx.createOscillator();
      const thumpG = this.ctx.createGain();
      thump.type = 'triangle';
      thump.frequency.setValueAtTime(idx % 2 === 0 ? 225 : 170, t);
      thump.frequency.exponentialRampToValueAtTime(52, t + dur(0.042));
      thumpG.gain.setValueAtTime(0.19, t);
      thumpG.gain.exponentialRampToValueAtTime(0.001, t + dur(0.048));
      thump.connect(thumpG);
      thumpG.connect(dest);
      thump.start(t);
      thump.stop(t + dur(0.052));
      this.autoCleanup(thump, thumpG);

      const clack = this.ctx.createOscillator();
      const clackG = this.ctx.createGain();
      clack.type = 'sine';
      clack.frequency.setValueAtTime(idx % 2 === 0 ? 940 : 810, t);
      clack.frequency.exponentialRampToValueAtTime(480, t + dur(0.055));
      clackG.gain.setValueAtTime(0.068, t);
      clackG.gain.exponentialRampToValueAtTime(0.001, t + dur(0.06));
      clack.connect(clackG);
      clackG.connect(dest);
      clack.start(t);
      clack.stop(t + dur(0.064));
      this.autoCleanup(clack, clackG);
    }

    if (this.lastListener.insideTramId !== null && (!source?.tramId || source.tramId === this.lastListener.insideTramId)) {
      this.playWindowRattleTick(0.036);
    }
  }

  public playSwitchMotorThrow(volumeScale = 1.0, pan = 0, source?: AudioSourceSpec) {
    if (this.emitWorkerEvent('playSwitchMotorThrow', [volumeScale, pan, source])) return;
    this.init();
    const dur = (sec: number) => this.scaledDur(sec);
    const dest = this.acquireSpatialSlot('EXT', dur(0.22), 1, source, volumeScale, pan);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    const clack = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    clack.type = 'square';
    clack.frequency.setValueAtTime(320, now);
    clack.frequency.exponentialRampToValueAtTime(78, now + dur(0.12));
    g.gain.setValueAtTime(0.18, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur(0.14));
    clack.connect(g);
    g.connect(dest);
    clack.start(now);
    clack.stop(now + dur(0.16));
    this.autoCleanup(clack, g);
    const clunk = this.ctx.createOscillator();
    const cg = this.ctx.createGain();
    clunk.type = 'triangle';
    clunk.frequency.setValueAtTime(115, now + dur(0.04));
    clunk.frequency.exponentialRampToValueAtTime(42, now + dur(0.17));
    cg.gain.setValueAtTime(0.16, now + dur(0.04));
    cg.gain.exponentialRampToValueAtTime(0.001, now + dur(0.19));
    clunk.connect(cg);
    cg.connect(dest);
    clunk.start(now + dur(0.04));
    clunk.stop(now + dur(0.2));
    this.autoCleanup(clunk, cg);
  }

  public playManipulatorDetent(notch: number) {
    if (this.emitWorkerEvent('playManipulatorDetent', [notch])) return;
    this.init();
    const dest = this.getIntTarget(0);
    if (!this.ctx || !dest || this.muted || !this.canSpawnVoice(0.055, 3)) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    const isNeutral = notch === 0;
    osc.frequency.setValueAtTime(isNeutral ? 560 : 380, now);
    osc.frequency.exponentialRampToValueAtTime(isNeutral ? 145 : 115, now + 0.032);
    gain.gain.setValueAtTime(isNeutral ? 0.22 : 0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.038);
    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.045);
    this.autoCleanup(osc, gain);
  }

  public playSwitchClick(heavy = false) {
    if (this.emitWorkerEvent('playSwitchClick', [heavy])) return;
    this.init();
    const dest = this.getIntTarget(0);
    if (!this.ctx || !dest || this.muted || !this.canSpawnVoice(0.045, 3)) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(heavy ? 680 : 1080, now);
    osc.frequency.exponentialRampToValueAtTime(195, now + 0.028);
    gain.gain.setValueAtTime(heavy ? 0.17 : 0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.034);
    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.038);
    this.autoCleanup(osc, gain);
  }

  public playContactorEngage(volumeScale = 1.0, pan = 0, source?: AudioSourceSpec) {
    if (this.emitWorkerEvent('playContactorEngage', [volumeScale, pan, source])) return;
    this.init();
    const dest = this.acquireSpatialSlot('INT', 0.32, 2, source, volumeScale, pan);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    // Double claquement électromécanique du contacteur de traction
    const thud = this.ctx.createOscillator();
    const tg = this.ctx.createGain();
    thud.type = 'triangle';
    thud.frequency.setValueAtTime(165, now);
    thud.frequency.exponentialRampToValueAtTime(46, now + 0.14);
    tg.gain.setValueAtTime(0.28, now);
    tg.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    thud.connect(tg);
    tg.connect(dest);
    thud.start(now);
    thud.stop(now + 0.18);
    this.autoCleanup(thud, tg);

    const snap = this.ctx.createOscillator();
    const sg = this.ctx.createGain();
    snap.type = 'square';
    snap.frequency.setValueAtTime(860, now + 0.01);
    snap.frequency.exponentialRampToValueAtTime(210, now + 0.055);
    sg.gain.setValueAtTime(0.11, now + 0.01);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
    snap.connect(sg);
    sg.connect(dest);
    snap.start(now + 0.01);
    snap.stop(now + 0.075);
    this.autoCleanup(snap, sg);

    // Brève montée d'amorce onduleur
    const hum = this.ctx.createOscillator();
    const hg = this.ctx.createGain();
    hum.type = 'sine';
    hum.frequency.setValueAtTime(190, now + 0.02);
    hum.frequency.exponentialRampToValueAtTime(310, now + 0.24);
    hg.gain.setValueAtTime(0.001, now + 0.02);
    hg.gain.linearRampToValueAtTime(0.065, now + 0.08);
    hg.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    hum.connect(hg);
    hg.connect(dest);
    hum.start(now + 0.02);
    hum.stop(now + 0.3);
    this.autoCleanup(hum, hg);
  }

  public playBrakeAirRelease(volumeScale = 1.0, pan = 0, source?: AudioSourceSpec) {
    if (this.emitWorkerEvent('playBrakeAirRelease', [volumeScale, pan, source])) return;
    this.init();
    const dur = (sec: number) => this.scaledDur(sec);
    const dest = this.acquireSpatialSlot('EXT', dur(0.42), 2, source, volumeScale, pan);
    if (!this.ctx || !dest || this.muted || !this.noiseBuf) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(3100, now);
    bp.frequency.exponentialRampToValueAtTime(1250, now + dur(0.36));
    bp.Q.value = 1.4;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.18, now + dur(0.03));
    g.gain.exponentialRampToValueAtTime(0.001, now + dur(0.38));
    src.connect(bp);
    bp.connect(g);
    g.connect(dest);
    src.start(now);
    src.stop(now + dur(0.4));
    this.autoCleanup(src, bp, g);
  }

  public playDoorCloseBoom(volumeScale = 1.0, pan = 0, source?: AudioSourceSpec) {
    if (this.emitWorkerEvent('playDoorCloseBoom', [volumeScale, pan, source])) return;
    this.init();
    const dur = (sec: number) => this.scaledDur(sec);
    const dest = this.acquireSpatialSlot('EXT', dur(0.38), 2, source, volumeScale, pan);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    // Petit boom sourd de verrouillage des vantaux
    const boom = this.ctx.createOscillator();
    const bg = this.ctx.createGain();
    boom.type = 'sine';
    boom.frequency.setValueAtTime(98, now);
    boom.frequency.exponentialRampToValueAtTime(32, now + dur(0.24));
    bg.gain.setValueAtTime(0.34, now);
    bg.gain.exponentialRampToValueAtTime(0.001, now + dur(0.29));
    boom.connect(bg);
    bg.connect(dest);
    boom.start(now);
    boom.stop(now + dur(0.32));
    this.autoCleanup(boom, bg);

    // Clac mécanique de gâche
    const latch = this.ctx.createOscillator();
    const lg = this.ctx.createGain();
    latch.type = 'triangle';
    latch.frequency.setValueAtTime(260, now + dur(0.01));
    latch.frequency.exponentialRampToValueAtTime(64, now + dur(0.09));
    lg.gain.setValueAtTime(0.22, now + dur(0.01));
    lg.gain.exponentialRampToValueAtTime(0.001, now + dur(0.11));
    latch.connect(lg);
    lg.connect(dest);
    latch.start(now + dur(0.01));
    latch.stop(now + dur(0.13));
    this.autoCleanup(latch, lg);

    if (this.noiseBuf) {
      const air = this.ctx.createBufferSource();
      air.buffer = this.noiseBuf;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 340;
      const ag = this.ctx.createGain();
      ag.gain.setValueAtTime(0.2, now);
      ag.gain.exponentialRampToValueAtTime(0.001, now + dur(0.16));
      air.connect(lp);
      lp.connect(ag);
      ag.connect(dest);
      air.start(now);
      air.stop(now + dur(0.18));
      this.autoCleanup(air, lp, ag);
    }
  }

  public playWiperStroke(fast: boolean) {
    if (this.emitWorkerEvent('playWiperStroke', [fast])) return;
    const dur = (sec: number) => this.scaledDur(sec);
    const dest = this.getIntTarget(0);
    if (!this.ctx || !dest || this.muted || !this.canSpawnVoice(dur(0.12), 1)) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(fast ? 175 : 138, now);
    osc.frequency.exponentialRampToValueAtTime(56, now + dur(0.09));
    gain.gain.setValueAtTime(0.10, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur(0.1));
    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + dur(0.11));
    this.autoCleanup(osc, gain);
  }

  public playParkingBrakeRelease(volumeScale = 1.0, pan = 0, source?: AudioSourceSpec) {
    if (this.emitWorkerEvent('playParkingBrakeRelease', [volumeScale, pan, source])) return;
    this.init();
    const dur = (sec: number) => this.scaledDur(sec);
    const dest = this.acquireSpatialSlot('EXT', dur(0.32), 2, source, volumeScale, pan);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    if (this.noiseBuf) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 2100;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.22, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + dur(0.28));
      src.connect(filter);
      filter.connect(g);
      g.connect(dest);
      src.start(now);
      src.stop(now + dur(0.3));
      this.autoCleanup(src, filter, g);
    }
    const clunk = this.ctx.createOscillator();
    const cg = this.ctx.createGain();
    clunk.type = 'triangle';
    clunk.frequency.setValueAtTime(145, now);
    clunk.frequency.exponentialRampToValueAtTime(48, now + dur(0.09));
    cg.gain.setValueAtTime(0.22, now);
    cg.gain.exponentialRampToValueAtTime(0.001, now + dur(0.1));
    clunk.connect(cg);
    cg.connect(dest);
    clunk.start(now);
    clunk.stop(now + dur(0.11));
    this.autoCleanup(clunk, cg);
  }

  public playBrakeStopSqueak(volumeScale = 1.0, pan = 0, source?: AudioSourceSpec) {
    if (this.emitWorkerEvent('playBrakeStopSqueak', [volumeScale, pan, source])) return;
    const inv = 1 / this.getSfxSpeedScale();
    const dur = (sec: number) => Math.max(0.014, sec * inv);
    const dest = this.acquireSpatialSlot('EXT', dur(0.28), 2, source, volumeScale, pan);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    const squeak = this.ctx.createOscillator();
    const sg = this.ctx.createGain();
    squeak.type = 'sine';
    squeak.frequency.setValueAtTime(1480, now);
    squeak.frequency.exponentialRampToValueAtTime(1080, now + dur(0.18));
    sg.gain.setValueAtTime(0.001, now);
    sg.gain.linearRampToValueAtTime(0.052, now + dur(0.03));
    sg.gain.exponentialRampToValueAtTime(0.001, now + dur(0.2));
    squeak.connect(sg);
    sg.connect(dest);
    squeak.start(now);
    squeak.stop(now + dur(0.22));
    this.autoCleanup(squeak, sg);

    const lockAt = now + 0.14 * inv;
    const lock = this.ctx.createOscillator();
    const lg = this.ctx.createGain();
    lock.type = 'triangle';
    lock.frequency.setValueAtTime(115, lockAt);
    lock.frequency.exponentialRampToValueAtTime(38, lockAt + dur(0.08));
    lg.gain.setValueAtTime(0.18, lockAt);
    lg.gain.exponentialRampToValueAtTime(0.001, lockAt + dur(0.1));
    lock.connect(lg);
    lg.connect(dest);
    lock.start(lockAt);
    lock.stop(lockAt + dur(0.11));
    this.autoCleanup(lock, lg);
  }

  public playWheelSlipChirp(volumeScale = 1.0, pan = 0, source?: AudioSourceSpec) {
    if (this.emitWorkerEvent('playWheelSlipChirp', [volumeScale, pan, source])) return;
    const inv = 1 / this.getSfxSpeedScale();
    const dur = (sec: number) => Math.max(0.014, sec * inv);
    const dest = this.acquireSpatialSlot('EXT', dur(0.22), 2, source, volumeScale, pan);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(420, now);
    osc.frequency.linearRampToValueAtTime(640, now + dur(0.09));
    osc.frequency.linearRampToValueAtTime(360, now + dur(0.16));
    gain.gain.setValueAtTime(0.055, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur(0.18));
    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + dur(0.19));
    this.autoCleanup(osc, gain);
  }

  public playSacDetectionPing() {
    if (this.emitWorkerEvent('playSacDetectionPing', [])) return;
    const dur = (sec: number) => this.scaledDur(sec);
    const dest = this.acquireSpatialSlot('INT', dur(0.08), 2);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1180, now);
    gain.gain.setValueAtTime(0.05, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur(0.065));
    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + dur(0.075));
    this.autoCleanup(osc, gain);
  }

  public playSignalOpenChime() {
    if (this.emitWorkerEvent('playSignalOpenChime', [])) return;
    const inv = 1 / this.getSfxSpeedScale();
    const dur = (sec: number) => Math.max(0.016, sec * inv);
    const dest = this.acquireSpatialSlot('INT', dur(0.2), 2);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    [880, 1174.66].forEach((f, idx) => {
      if (!this.ctx) return;
      const t = now + idx * 0.065 * inv;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t);
      gain.gain.setValueAtTime(0.06, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + dur(0.11));
      osc.connect(gain);
      gain.connect(dest);
      osc.start(t);
      osc.stop(t + dur(0.12));
      this.autoCleanup(osc, gain);
    });
  }

  public playSignalWarningTone() {
    if (this.emitWorkerEvent('playSignalWarningTone', [])) return;
    const dur = (sec: number) => this.scaledDur(sec);
    const dest = this.acquireSpatialSlot('INT', dur(0.1), 2);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(980, now);
    gain.gain.setValueAtTime(0.055, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur(0.08));
    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + dur(0.09));
    this.autoCleanup(osc, gain);
  }

  public playSaeivDepartureBeep(volumeScale = 1.0, pan = 0, source?: AudioSourceSpec) {
    if (this.emitWorkerEvent('playSaeivDepartureBeep', [volumeScale, pan, source])) return;
    this.init();
    const inv = 1 / this.getSfxSpeedScale();
    const dur = (sec: number) => Math.max(0.02, sec * inv);
    const dest = this.acquireSpatialSlot('INT', dur(0.48), 3, source, volumeScale, pan);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    [587.33, 880, 1174.66].forEach((f, idx) => {
      if (!this.ctx) return;
      const t = now + idx * 0.09 * inv;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t);
      gain.gain.setValueAtTime(0.14, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + dur(0.25));
      osc.connect(gain);
      gain.connect(dest);
      osc.start(t);
      osc.stop(t + dur(0.27));
      this.autoCleanup(osc, gain);
    });
  }

  public playThunderClap() {
    if (this.emitWorkerEvent('playThunderClap', [])) return;
    const dur = (sec: number) => this.scaledDur(sec);
    const dest = this.acquireSpatialSlot('EXT', dur(1.95), 1);
    if (!this.ctx || !dest || this.muted || !this.noiseBuf) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(190, now);
    filter.frequency.exponentialRampToValueAtTime(55, now + dur(1.8));
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.28, now + dur(0.14));
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur(1.9));
    src.connect(filter);
    filter.connect(gain);
    gain.connect(dest);
    src.start(now);
    src.stop(now + dur(1.95));
    this.autoCleanup(src, filter, gain);
  }

  public playAirportPlaneFlyover() {
    if (this.emitWorkerEvent('playAirportPlaneFlyover', [])) return;
    const dur = (sec: number) => this.scaledDur(sec);
    const dest = this.acquireSpatialSlot('EXT', dur(2.35), 1);
    if (!this.ctx || !dest || this.muted || !this.noiseBuf) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(260, now);
    filter.frequency.linearRampToValueAtTime(140, now + dur(2.2));
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.11, now + dur(0.85));
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur(2.3));
    src.connect(filter);
    filter.connect(gain);
    gain.connect(dest);
    src.start(now);
    src.stop(now + dur(2.35));
    this.autoCleanup(src, filter, gain);
  }

  public playCatenarySectionClick(volumeScale = 1.0, source?: AudioSourceSpec) {
    if (this.emitWorkerEvent('playCatenarySectionClick', [volumeScale, source])) return;
    this.init();
    const dur = (sec: number) => this.scaledDur(sec);
    const dest = this.acquireSpatialSlot('INT', dur(0.08), 2, source, volumeScale, 0);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(240, now);
    osc.frequency.exponentialRampToValueAtTime(65, now + dur(0.045));
    gain.gain.setValueAtTime(0.12, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur(0.05));
    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + dur(0.06));
    this.autoCleanup(osc, gain);
  }

  public playBreakerTrip(volumeScale = 1.0, source?: AudioSourceSpec) {
    if (this.emitWorkerEvent('playBreakerTrip', [volumeScale, source])) return;
    this.init();
    const dur = (sec: number) => this.scaledDur(sec);
    const dest = this.acquireSpatialSlot('INT', dur(0.2), 3, source, volumeScale, 0);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    const clack = this.ctx.createOscillator();
    const clackGain = this.ctx.createGain();
    clack.type = 'sawtooth';
    clack.frequency.setValueAtTime(320, now);
    clack.frequency.exponentialRampToValueAtTime(48, now + dur(0.14));
    clackGain.gain.setValueAtTime(0.28, now);
    clackGain.gain.exponentialRampToValueAtTime(0.001, now + dur(0.16));
    clack.connect(clackGain);
    clackGain.connect(dest);
    clack.start(now);
    clack.stop(now + dur(0.17));
    this.autoCleanup(clack, clackGain);

    if (this.noiseBuf) {
      const arc = this.ctx.createBufferSource();
      arc.buffer = this.noiseBuf;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2400, now);
      bp.Q.value = 1.8;
      const ag = this.ctx.createGain();
      ag.gain.setValueAtTime(0.18, now);
      ag.gain.exponentialRampToValueAtTime(0.001, now + dur(0.09));
      arc.connect(bp);
      bp.connect(ag);
      ag.connect(dest);
      arc.start(now);
      arc.stop(now + dur(0.1));
      this.autoCleanup(arc, bp, ag);
    }
  }

  public playBreakerClose(source?: AudioSourceSpec) {
    if (this.emitWorkerEvent('playBreakerClose', [source])) return;
    this.init();
    const dur = (sec: number) => this.scaledDur(sec);
    const dest = this.acquireSpatialSlot('INT', dur(0.18), 3, source, 1.0, 0);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    const thud = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    thud.type = 'triangle';
    thud.frequency.setValueAtTime(110, now);
    thud.frequency.linearRampToValueAtTime(190, now + dur(0.045));
    thud.frequency.exponentialRampToValueAtTime(75, now + dur(0.13));
    g.gain.setValueAtTime(0.24, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur(0.14));
    thud.connect(g);
    g.connect(dest);
    thud.start(now);
    thud.stop(now + dur(0.15));
    this.autoCleanup(thud, g);
  }

  public playTrackBrakeClamp(volumeScale = 1.0, source?: AudioSourceSpec) {
    if (this.emitWorkerEvent('playTrackBrakeClamp', [volumeScale, source])) return;
    this.init();
    const inv = 1 / this.getSfxSpeedScale();
    const dur = (sec: number) => Math.max(0.014, sec * inv);
    const dest = this.acquireSpatialSlot('EXT', dur(0.16), 3, source, volumeScale, 0);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    [0, 0.035 * inv].forEach((off, idx) => {
      if (!this.ctx) return;
      const t = now + off;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(idx === 0 ? 155 : 112, t);
      osc.frequency.exponentialRampToValueAtTime(42, t + dur(0.11));
      g.gain.setValueAtTime(0.26, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur(0.12));
      osc.connect(g);
      g.connect(dest);
      osc.start(t);
      osc.stop(t + dur(0.13));
      this.autoCleanup(osc, g);
    });
  }

  public playPassingTramWhoosh(relativeSpeedKmh = 60, volumeScale = 1.0, pan = 0, source?: AudioSourceSpec) {
    if (this.emitWorkerEvent('playPassingTramWhoosh', [relativeSpeedKmh, volumeScale, pan, source])) return;
    this.init();
    const dur = (sec: number) => this.scaledDur(sec);
    const dest = this.acquireSpatialSlot('EXT', dur(0.82), 2, source, volumeScale, pan);
    if (!this.ctx || !dest || !this.noiseBuf || this.muted) return;
    const now = this.ctx.currentTime;
    const intensity = Math.min(1, Math.max(0.25, relativeSpeedKmh / 90));
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.1;
    bp.frequency.setValueAtTime(620, now);
    bp.frequency.exponentialRampToValueAtTime(190, now + dur(0.72));
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.16 * intensity, now + dur(0.18));
    g.gain.exponentialRampToValueAtTime(0.001, now + dur(0.78));
    src.connect(bp);
    bp.connect(g);
    g.connect(dest);
    src.start(now);
    src.stop(now + dur(0.8));
    this.autoCleanup(src, bp, g);
  }

  public playSeatSwivel() {
    if (this.emitWorkerEvent('playSeatSwivel', [])) return;
    this.init();
    const dur = (sec: number) => this.scaledDur(sec);
    const dest = this.acquireSpatialSlot('INT', dur(0.18), 2);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(160, now);
    osc.frequency.exponentialRampToValueAtTime(60, now + dur(0.14));
    gain.gain.setValueAtTime(0.16, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur(0.15));
    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + dur(0.16));
    this.autoCleanup(osc, gain);
  }

  /**
   * Pré-calcul d'un échantillon acoustique fidèle du véritable gong électromécanique
   * des rames Alstom Citadis 405 du Tramway T9 Île-de-France :
   * double coup de marteau sur cloche en bronze/acier (timbres modaux inharmoniques
   * 659 / 1046 / 1412 / 1968 / 2610 Hz, attaque mécanique sèche + résonance de caisse).
   */
  private buildT9GongBuffer(ctx: AudioContext): AudioBuffer {
    const sr = ctx.sampleRate;
    const durationSec = 1.45;
    const len = Math.floor(sr * durationSec);
    const buf = ctx.createBuffer(1, len, sr);
    const ch = buf.getChannelData(0);

    // Deux frappes réelles de gong Citadis (aller + retour électroaimant à 0.205s)
    const hits = [
      { t0: 0.0, amp: 1.0, detune: 1.0 },
      { t0: 0.205, amp: 0.86, detune: 1.0035 },
    ];
    // Partiels physiques d'une cloche hémisphérique bronze-acier RATP / IDFM T9
    const bellModes = [
      { freq: 659.25, gain: 0.44, decay: 0.78 }, // Mi5 fondamentale réelle
      { freq: 662.4, gain: 0.18, decay: 0.72 },  // Battement acoustique naturel de la coupelle
      { freq: 1048.6, gain: 0.24, decay: 0.56 }, // Mode transverse (~1.59x)
      { freq: 1414.2, gain: 0.16, decay: 0.42 }, // Partiel brillant (~2.14x)
      { freq: 1969.5, gain: 0.11, decay: 0.28 }, // Résonance métallique (~2.98x)
      { freq: 2637.0, gain: 0.065, decay: 0.16 }, // Claquement aigu initial
      { freq: 3420.0, gain: 0.035, decay: 0.075 },
    ];

    for (const hit of hits) {
      const startSample = Math.floor(hit.t0 * sr);
      // 1. Transitoire sec du marteau électromécanique (0..18ms)
      const hammerLen = Math.min(len - startSample, Math.floor(0.022 * sr));
      for (let i = 0; i < hammerLen; i++) {
        const t = i / sr;
        const noise = Math.sin(i * 1.731) * Math.cos(i * 0.613); // bruit déterministe propre
        const impact =
          (Math.sin(2 * Math.PI * 2280 * t) * 0.45 + noise * 0.55) *
          Math.exp(-t * 210) *
          0.32 *
          hit.amp;
        ch[startSample + i] += impact;
      }

      // 2. Modes propres amortis de la cloche
      for (let i = startSample; i < len; i++) {
        const t = (i - startSample) / sr;
        const envAttack = Math.min(1, t / 0.0028);
        let sample = 0;
        for (let m = 0; m < bellModes.length; m++) {
          const mode = bellModes[m];
          if (t > mode.decay * 2.2) continue;
          sample +=
            Math.sin(2 * Math.PI * mode.freq * hit.detune * t) *
            mode.gain *
            Math.exp(-t / mode.decay);
        }
        // Légère résonance feutrée de la caisse cabine (~145 Hz)
        sample += Math.sin(2 * Math.PI * 146 * t) * 0.045 * Math.exp(-t / 0.18);
        ch[i] += sample * envAttack * hit.amp;
      }
    }

    // Normalisation douce + légère saturation chaude (sans écrêtage)
    let peak = 0;
    for (let i = 0; i < len; i++) {
      const a = Math.abs(ch[i]);
      if (a > peak) peak = a;
    }
    const norm = peak > 0 ? 0.88 / peak : 1;
    for (let i = 0; i < len; i++) {
      ch[i] = Math.tanh(ch[i] * norm * 1.15) * 0.92;
    }
    return buf;
  }

  public playGong(volumeScale = 1.0, pan = 0, source?: AudioSourceSpec) {
    if (this.emitWorkerEvent('playGong', [volumeScale, pan, source])) return;
    this.init();
    const sfxScale = this.getSfxSpeedScale();
    const gongSpeed = Math.min(2.2, 1 + (sfxScale - 1) * 0.4);
    const dur = (sec: number) => Math.max(0.015, sec / gongSpeed);
    const dest = this.acquireSpatialSlot('EXT', dur(1.45), 3, source, volumeScale, pan);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;

    if (this.gongSampleBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.gongSampleBuffer;
      src.playbackRate.value = (0.994 + Math.random() * 0.012) * gongSpeed;

      const bodyFilter = this.ctx.createBiquadFilter();
      bodyFilter.type = 'lowpass';
      bodyFilter.frequency.value = 5400;

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.68, now);

      src.connect(bodyFilter);
      bodyFilter.connect(gain);
      gain.connect(dest);
      src.start(now);
      this.autoCleanup(src, bodyFilter, gain);
      return;
    }

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(659.25, now);
    gain.gain.setValueAtTime(0.24, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur(0.55));
    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + dur(0.58));
    this.autoCleanup(osc, gain);
  }

  public playHorn(volumeScale = 1.0, pan = 0, source?: AudioSourceSpec) {
    if (this.emitWorkerEvent('playHorn', [volumeScale, pan, source])) return;
    this.init();
    const dur = (sec: number) => this.scaledDur(sec);
    const dest = this.acquireSpatialSlot('EXT', dur(0.52), 3, source, volumeScale, pan);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    [220, 277.18].forEach((f) => {
      if (!this.ctx) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 950;
      osc.frequency.setValueAtTime(f, now);
      gain.gain.setValueAtTime(0.24, now);
      gain.gain.setValueAtTime(0.22, now + dur(0.35));
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur(0.48));
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(dest);
      osc.start(now);
      osc.stop(now + dur(0.5));
      this.autoCleanup(osc, filter, gain);
    });
  }

  public playSncfHorn(volumeScale = 1.0, pan = 0, source?: AudioSourceSpec) {
    if (this.emitWorkerEvent('playSncfHorn', [volumeScale, pan, source])) return;
    this.init();
    const dur = (sec: number) => this.scaledDur(sec);
    const dest = this.acquireSpatialSlot('EXT', dur(0.66), 3, source, volumeScale, pan);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    const freqs = [329.63, 415.3];
    freqs.forEach((f, idx) => {
      if (!this.ctx) return;
      const osc = this.ctx.createOscillator();
      const sub = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      sub.type = 'triangle';
      osc.frequency.setValueAtTime(f, now);
      sub.frequency.setValueAtTime(f * 0.5, now);
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(idx === 0 ? 780 : 980, now);
      filter.Q.value = 1.15;

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.2, now + dur(0.035));
      gain.gain.setValueAtTime(0.18, now + dur(0.42));
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur(0.62));

      osc.connect(filter);
      sub.connect(filter);
      filter.connect(gain);
      gain.connect(dest);
      osc.start(now);
      sub.start(now);
      osc.stop(now + dur(0.65));
      sub.stop(now + dur(0.65));
      this.autoCleanup(osc, filter, gain);
      this.autoCleanup(sub);
    });
  }

  public playLevelCrossingBell(volumeScale = 1.0, pan = 0, source?: AudioSourceSpec) {
    if (this.emitWorkerEvent('playLevelCrossingBell', [volumeScale, pan, source])) return;
    this.init();
    const inv = 1 / this.getSfxSpeedScale();
    const dur = (sec: number) => Math.max(0.014, sec * inv);
    const dest = this.acquireSpatialSlot('EXT', dur(0.56), 2, source, volumeScale, pan);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    [0, 0.28 * inv].forEach((offset) => {
      if (!this.ctx) return;
      const t = now + offset;
      [940, 1410, 2180].forEach((f, idx) => {
        if (!this.ctx) return;
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(f, t);
        const amp = idx === 0 ? 0.14 : idx === 1 ? 0.08 : 0.04;
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(amp, t + dur(0.006));
        g.gain.exponentialRampToValueAtTime(0.001, t + dur(0.24));
        osc.connect(g);
        g.connect(dest);
        osc.start(t);
        osc.stop(t + dur(0.26));
        this.autoCleanup(osc, g);
      });
    });
  }

  public playDoorChime(closing: boolean, volumeScale = 1.0, timeScale = 1.0, pan = 0, source?: AudioSourceSpec) {
    if (this.emitWorkerEvent('playDoorChime', [closing, volumeScale, timeScale, pan, source])) return;
    this.init();
    const ts = this.getSfxSpeedScale(timeScale);
    const inv = 1 / ts;
    const dur = (sec: number) => Math.max(0.012, sec * inv);
    const totalSec = closing ? dur(6.15) : dur(3.06);
    const dest = this.acquireSpatialSlot('EXT', totalSec, 2, source, volumeScale, pan);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;

    if (!closing) {
      const latch = this.ctx.createOscillator();
      const latchG = this.ctx.createGain();
      latch.type = 'triangle';
      latch.frequency.setValueAtTime(210, now);
      latch.frequency.exponentialRampToValueAtTime(68, now + dur(0.09));
      latchG.gain.setValueAtTime(0.2, now);
      latchG.gain.exponentialRampToValueAtTime(0.001, now + dur(0.11));
      latch.connect(latchG);
      latchG.connect(dest);
      latch.start(now);
      latch.stop(now + dur(0.12));
      this.autoCleanup(latch, latchG);

      if (this.noiseBuf) {
        const hiss = this.ctx.createBufferSource();
        hiss.buffer = this.noiseBuf;
        const hp = this.ctx.createBiquadFilter();
        hp.type = 'bandpass';
        hp.frequency.value = 2100;
        const hg = this.ctx.createGain();
        const hStart = now + dur(0.02);
        hg.gain.setValueAtTime(0.08, hStart);
        hg.gain.exponentialRampToValueAtTime(0.001, now + dur(0.28));
        hiss.connect(hp);
        hp.connect(hg);
        hg.connect(dest);
        hiss.start(hStart);
        hiss.stop(now + dur(0.3));
        this.autoCleanup(hiss, hp, hg);
      }

      const motor = this.ctx.createOscillator();
      const motorG = this.ctx.createGain();
      motor.type = 'sine';
      const mStart = now + dur(0.1);
      motor.frequency.setValueAtTime(118, mStart);
      motor.frequency.linearRampToValueAtTime(168, now + dur(1.1));
      motor.frequency.linearRampToValueAtTime(108, now + dur(2.85));
      motorG.gain.setValueAtTime(0.001, mStart);
      motorG.gain.linearRampToValueAtTime(0.075, now + dur(0.35));
      motorG.gain.setValueAtTime(0.068, now + dur(2.45));
      motorG.gain.exponentialRampToValueAtTime(0.001, now + dur(2.92));
      motor.connect(motorG);
      motorG.connect(dest);
      motor.start(mStart);
      motor.stop(now + dur(2.95));
      this.autoCleanup(motor, motorG);

      const creak = this.ctx.createOscillator();
      const creakFilter = this.ctx.createBiquadFilter();
      const creakG = this.ctx.createGain();
      creak.type = 'triangle';
      creakFilter.type = 'bandpass';
      creakFilter.frequency.value = 1420;
      creakFilter.Q.value = 4.0;
      const cStart = now + dur(0.72);
      creak.frequency.setValueAtTime(1520, cStart);
      creak.frequency.linearRampToValueAtTime(1340, now + dur(1.45));
      creak.frequency.linearRampToValueAtTime(1460, now + dur(2.08));
      creakG.gain.setValueAtTime(0.001, cStart);
      creakG.gain.linearRampToValueAtTime(0.018, now + dur(1.05));
      creakG.gain.linearRampToValueAtTime(0.012, now + dur(1.65));
      creakG.gain.exponentialRampToValueAtTime(0.001, now + dur(2.15));
      creak.connect(creakFilter);
      creakFilter.connect(creakG);
      creakG.connect(dest);
      creak.start(cStart);
      creak.stop(now + dur(2.2));
      this.autoCleanup(creak, creakFilter, creakG);

      const endStop = this.ctx.createOscillator();
      const endG = this.ctx.createGain();
      endStop.type = 'sine';
      const eStart = now + dur(2.9);
      endStop.frequency.setValueAtTime(92, eStart);
      endStop.frequency.exponentialRampToValueAtTime(42, now + dur(3.0));
      endG.gain.setValueAtTime(0.095, eStart);
      endG.gain.exponentialRampToValueAtTime(0.001, now + dur(3.02));
      endStop.connect(endG);
      endG.connect(dest);
      endStop.start(eStart);
      endStop.stop(now + dur(3.04));
      this.autoCleanup(endStop, endG);
    } else {
      // Avertisseur de fermeture réaliste type tramway Citadis (Île-de-France) :
      // 1) Buzzer/ronfleur bi-tonal net et rythmé (double-impulsions de haut-parleur de porte)
      const speakerFilter = this.ctx.createBiquadFilter();
      speakerFilter.type = 'bandpass';
      speakerFilter.frequency.value = 1120;
      speakerFilter.Q.value = 0.85;
      speakerFilter.connect(dest);

      const speakerWarm = this.ctx.createBiquadFilter();
      speakerWarm.type = 'lowpass';
      speakerWarm.frequency.value = 2400;
      speakerWarm.connect(dest);

      // 6 cycles rapides et francs sur ~2,25 s (cadence caractéristique avant fermeture)
      const closeGainScale = 0.46;
      const beepCount = 6;
      const beepStep = 0.375;
      for (let i = 0; i < beepCount; i++) {
        const t = now + i * (beepStep * inv);
        const oscMain = this.ctx.createOscillator();
        const oscHarm = this.ctx.createOscillator();
        const env = this.ctx.createGain();
        // Tonalité claire de buzzer tramway (résonance 988 Hz / 784 Hz + légère harmonique 2e)
        oscMain.type = 'triangle';
        oscMain.frequency.setValueAtTime(988, t);
        oscMain.frequency.setValueAtTime(784, t + dur(0.095));

        oscHarm.type = 'sine';
        oscHarm.frequency.setValueAtTime(1976, t);
        oscHarm.frequency.setValueAtTime(1568, t + dur(0.095));

        const harmGain = this.ctx.createGain();
        harmGain.gain.value = 0.22;

        env.gain.setValueAtTime(0.001, t);
        env.gain.linearRampToValueAtTime(0.115 * closeGainScale, t + dur(0.012));
        env.gain.setValueAtTime(0.102 * closeGainScale, t + dur(0.165));
        env.gain.exponentialRampToValueAtTime(0.001, t + dur(0.225));

        oscMain.connect(env);
        oscHarm.connect(harmGain);
        harmGain.connect(env);
        env.connect(speakerFilter);
        env.connect(speakerWarm);

        oscMain.start(t);
        oscHarm.start(t);
        oscMain.stop(t + dur(0.24));
        oscHarm.stop(t + dur(0.24));
        const isLastBeep = i === beepCount - 1;
        this.autoCleanup(
          oscMain,
          env,
          ...(isLastBeep ? [speakerFilter, speakerWarm] : [])
        );
        this.autoCleanup(oscHarm, harmGain);
      }

      // 2) Impulsion pneumatique de déverrouillage & amorce du vantail (à ~2,12 s)
      const pneuStart = now + 2.12 * inv;
      if (this.noiseBuf) {
        const pneu = this.ctx.createBufferSource();
        pneu.buffer = this.noiseBuf;
        const pneuF = this.ctx.createBiquadFilter();
        pneuF.type = 'bandpass';
        pneuF.frequency.setValueAtTime(1350, pneuStart);
        pneuF.frequency.exponentialRampToValueAtTime(2250, pneuStart + dur(0.16));
        pneuF.Q.value = 1.6;
        const pneuG = this.ctx.createGain();
        pneuG.gain.setValueAtTime(0.001, pneuStart);
        pneuG.gain.linearRampToValueAtTime(0.075 * closeGainScale, pneuStart + dur(0.025));
        pneuG.gain.exponentialRampToValueAtTime(0.001, pneuStart + dur(0.22));
        pneu.connect(pneuF);
        pneuF.connect(pneuG);
        pneuG.connect(dest);
        pneu.start(pneuStart);
        pneu.stop(pneuStart + dur(0.24));
        this.autoCleanup(pneu, pneuF, pneuG);
      }

      // 3) Servomoteur électrique discret & glissement sur rail (2,20 s -> 4,35 s)
      const mStart = now + 2.2 * inv;
      const motorDur = 2.15;
      const motor = this.ctx.createOscillator();
      const motorG = this.ctx.createGain();
      motor.type = 'triangle';
      const motorLP = this.ctx.createBiquadFilter();
      motorLP.type = 'lowpass';
      motorLP.frequency.value = 340;
      motor.frequency.setValueAtTime(148, mStart);
      motor.frequency.linearRampToValueAtTime(212, mStart + dur(0.45));
      motor.frequency.setValueAtTime(204, mStart + dur(1.45));
      motor.frequency.linearRampToValueAtTime(126, mStart + dur(motorDur));
      motorG.gain.setValueAtTime(0.001, mStart);
      motorG.gain.linearRampToValueAtTime(0.052 * closeGainScale, mStart + dur(0.18));
      motorG.gain.setValueAtTime(0.044 * closeGainScale, mStart + dur(1.85));
      motorG.gain.exponentialRampToValueAtTime(0.001, mStart + dur(motorDur + 0.04));
      motor.connect(motorLP);
      motorLP.connect(motorG);
      motorG.connect(dest);
      motor.start(mStart);
      motor.stop(mStart + dur(motorDur + 0.06));
      this.autoCleanup(motor, motorLP, motorG);

      // Roulement mécanique des galets dans le rail supérieur
      if (this.noiseBuf) {
        const slideRail = this.ctx.createBufferSource();
        slideRail.buffer = this.noiseBuf;
        const railF = this.ctx.createBiquadFilter();
        railF.type = 'bandpass';
        railF.frequency.setValueAtTime(840, mStart);
        railF.frequency.linearRampToValueAtTime(1180, mStart + dur(1.0));
        railF.frequency.linearRampToValueAtTime(760, mStart + dur(motorDur));
        railF.Q.value = 2.1;
        const railG = this.ctx.createGain();
        railG.gain.setValueAtTime(0.001, mStart);
        railG.gain.linearRampToValueAtTime(0.028 * closeGainScale, mStart + dur(0.25));
        railG.gain.setValueAtTime(0.022 * closeGainScale, mStart + dur(1.8));
        railG.gain.exponentialRampToValueAtTime(0.001, mStart + dur(motorDur + 0.04));
        slideRail.connect(railF);
        railF.connect(railG);
        railG.connect(dest);
        slideRail.start(mStart);
        slideRail.stop(mStart + dur(motorDur + 0.06));
        this.autoCleanup(slideRail, railF, railG);
      }

      // 4) Accostage feutré des joints caoutchouc + double clic-clac du verrou électromécanique (4,35 s)
      const sealAt = now + 4.35 * inv;
      const sealThud = this.ctx.createOscillator();
      const sealThudG = this.ctx.createGain();
      sealThud.type = 'sine';
      sealThud.frequency.setValueAtTime(86, sealAt);
      sealThud.frequency.exponentialRampToValueAtTime(30, sealAt + dur(0.15));
      sealThudG.gain.setValueAtTime(0.17 * closeGainScale, sealAt);
      sealThudG.gain.exponentialRampToValueAtTime(0.001, sealAt + dur(0.17));
      sealThud.connect(sealThudG);
      sealThudG.connect(dest);
      sealThud.start(sealAt);
      sealThud.stop(sealAt + dur(0.19));
      this.autoCleanup(sealThud, sealThudG);

      if (this.noiseBuf) {
        const rubberBump = this.ctx.createBufferSource();
        rubberBump.buffer = this.noiseBuf;
        const rbF = this.ctx.createBiquadFilter();
        rbF.type = 'lowpass';
        rbF.frequency.value = 420;
        const rbG = this.ctx.createGain();
        rbG.gain.setValueAtTime(0.095 * closeGainScale, sealAt);
        rbG.gain.exponentialRampToValueAtTime(0.001, sealAt + dur(0.09));
        rubberBump.connect(rbF);
        rbF.connect(rbG);
        rbG.connect(dest);
        rubberBump.start(sealAt);
        rubberBump.stop(sealAt + dur(0.11));
        this.autoCleanup(rubberBump, rbF, rbG);
      }

      // Double cliquetis sec du verrouillage de porte (pêne + gâche)
      for (const [offset, freq, amp] of [
        [0.03, 1480, 0.065],
        [0.095, 1120, 0.08],
      ] as const) {
        const cl = this.ctx.createOscillator();
        const clG = this.ctx.createGain();
        cl.type = 'square';
        const clF = this.ctx.createBiquadFilter();
        clF.type = 'bandpass';
        clF.frequency.value = freq;
        clF.Q.value = 3.2;
        const ct = sealAt + dur(offset);
        cl.frequency.setValueAtTime(freq, ct);
        cl.frequency.exponentialRampToValueAtTime(freq * 0.42, ct + dur(0.032));
        clG.gain.setValueAtTime(amp * closeGainScale, ct);
        clG.gain.exponentialRampToValueAtTime(0.001, ct + dur(0.042));
        cl.connect(clF);
        clF.connect(clG);
        clG.connect(dest);
        cl.start(ct);
        cl.stop(ct + dur(0.05));
        this.autoCleanup(cl, clF, clG);
      }
    }
  }

  public playHarshForceCloseSound(volumeScale = 1.0, timeScale = 1.0, pan = 0, source?: AudioSourceSpec) {
    if (this.emitWorkerEvent('playHarshForceCloseSound', [volumeScale, timeScale, pan, source])) return;
    this.init();
    const ts = this.getSfxSpeedScale(timeScale);
    const inv = 1 / ts;
    const dur = (sec: number) => Math.max(0.012, sec * inv);
    const dest = this.acquireSpatialSlot('EXT', dur(1.75), 2, source, volumeScale, pan);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;

    const pulses = 3;
    for (let i = 0; i < pulses; i++) {
      const t = now + i * (0.16 * inv);
      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      filter.type = 'lowpass';
      filter.frequency.value = 1800;
      osc.frequency.setValueAtTime(760, t);
      osc.frequency.setValueAtTime(580, t + dur(0.075));
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.18, t + dur(0.01));
      gain.gain.setValueAtTime(0.15, t + dur(0.11));
      gain.gain.exponentialRampToValueAtTime(0.001, t + dur(0.145));
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(dest);
      osc.start(t);
      osc.stop(t + dur(0.155));
      this.autoCleanup(osc, filter, gain);
    }

    if (this.noiseBuf) {
      const hiss = this.ctx.createBufferSource();
      hiss.buffer = this.noiseBuf;
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'bandpass';
      hp.frequency.value = 1450;
      hp.Q.value = 1.8;
      const hg = this.ctx.createGain();
      const hStart = now + 0.48 * inv;
      hg.gain.setValueAtTime(0.12, hStart);
      hg.gain.exponentialRampToValueAtTime(0.001, hStart + dur(0.75));
      hiss.connect(hp);
      hp.connect(hg);
      hg.connect(dest);
      hiss.start(hStart);
      hiss.stop(hStart + dur(0.78));
      this.autoCleanup(hiss, hp, hg);
    }

    const lockAt = now + 1.35 * inv;
    const boomSub = this.ctx.createOscillator();
    const boomSubG = this.ctx.createGain();
    boomSub.type = 'triangle';
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 240;
    boomSub.frequency.setValueAtTime(102, lockAt);
    boomSub.frequency.exponentialRampToValueAtTime(34, lockAt + dur(0.28));
    boomSubG.gain.setValueAtTime(0.32, lockAt);
    boomSubG.gain.exponentialRampToValueAtTime(0.001, lockAt + dur(0.32));
    boomSub.connect(filter);
    filter.connect(boomSubG);
    boomSubG.connect(dest);
    boomSub.start(lockAt);
    boomSub.stop(lockAt + dur(0.34));
    this.autoCleanup(boomSub, filter, boomSubG);

    const metalClack = this.ctx.createOscillator();
    const metalClackG = this.ctx.createGain();
    metalClack.type = 'triangle';
    metalClack.frequency.setValueAtTime(185, lockAt + 0.005 * inv);
    metalClack.frequency.exponentialRampToValueAtTime(52, lockAt + dur(0.11));
    metalClackG.gain.setValueAtTime(0.18, lockAt + 0.005 * inv);
    metalClackG.gain.exponentialRampToValueAtTime(0.001, lockAt + dur(0.13));
    metalClack.connect(metalClackG);
    metalClackG.connect(dest);
    metalClack.start(lockAt + 0.005 * inv);
    metalClack.stop(lockAt + dur(0.15));
    this.autoCleanup(metalClack, metalClackG);
  }

  public playCrashBoom(volumeScale = 1.0, pan = 0, source?: AudioSourceSpec) {
    if (this.emitWorkerEvent('playCrashBoom', [volumeScale, pan, source])) return;
    this.init();
    const dur = (sec: number) => this.scaledDur(sec);
    const dest = this.acquireSpatialSlot('EXT', dur(1.48), 3, source, Math.max(0.1, Math.min(1.4, volumeScale)), pan);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;

    const subOsc = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(95, now);
    subOsc.frequency.exponentialRampToValueAtTime(18, now + dur(1.2));
    subGain.gain.setValueAtTime(0.85, now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + dur(1.4));
    subOsc.connect(subGain);
    subGain.connect(dest);
    subOsc.start(now);
    subOsc.stop(now + dur(1.45));
    this.autoCleanup(subOsc, subGain);

    const metalOsc = this.ctx.createOscillator();
    const metalGain = this.ctx.createGain();
    const metalFilter = this.ctx.createBiquadFilter();
    metalOsc.type = 'sawtooth';
    metalFilter.type = 'bandpass';
    metalFilter.frequency.setValueAtTime(320, now);
    metalFilter.frequency.linearRampToValueAtTime(140, now + dur(0.6));
    metalFilter.Q.value = 3.5;
    metalOsc.frequency.setValueAtTime(185, now);
    metalOsc.frequency.exponentialRampToValueAtTime(45, now + dur(0.9));
    metalGain.gain.setValueAtTime(0.65, now);
    metalGain.gain.exponentialRampToValueAtTime(0.001, now + dur(1.1));
    metalOsc.connect(metalFilter);
    metalFilter.connect(metalGain);
    metalGain.connect(dest);
    metalOsc.start(now);
    metalOsc.stop(now + dur(1.15));
    this.autoCleanup(metalOsc, metalFilter, metalGain);

    if (this.noiseBuf) {
      const crashNoise = this.ctx.createBufferSource();
      crashNoise.buffer = this.noiseBuf;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2100, now);
      bp.frequency.exponentialRampToValueAtTime(800, now + dur(0.8));
      bp.Q.value = 1.4;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.72, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + dur(0.95));
      crashNoise.connect(bp);
      bp.connect(ng);
      ng.connect(dest);
      crashNoise.start(now);
      crashNoise.stop(now + dur(1.0));
      this.autoCleanup(crashNoise, bp, ng);
    }
  }

  public playEmergencyAlarm(source?: AudioSourceSpec) {
    if (this.emitWorkerEvent('playEmergencyAlarm', [source])) return;
    this.init();
    const inv = 1 / this.getSfxSpeedScale();
    const dur = (sec: number) => Math.max(0.015, sec * inv);
    const dest = this.acquireSpatialSlot('INT', dur(0.55), 3, source, 1.0, 0);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    for (let i = 0; i < 3; i++) {
      const start = now + i * 0.18 * inv;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(740, start);
      gain.gain.setValueAtTime(0.16, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + dur(0.12));
      osc.connect(gain);
      gain.connect(dest);
      osc.start(start);
      osc.stop(start + dur(0.13));
      this.autoCleanup(osc, gain);
    }
  }

  public playDoorBlockedBeep(volumeScale = 1.0, timeScale = 1.0, pan = 0, source?: AudioSourceSpec) {
    if (this.emitWorkerEvent('playDoorBlockedBeep', [volumeScale, timeScale, pan, source])) return;
    this.init();
    const ts = this.getSfxSpeedScale(timeScale);
    const inv = 1 / ts;
    const dur = Math.max(0.014, 0.1 * inv);
    const dest = this.acquireSpatialSlot('EXT', 0.28 * inv + dur + 0.02, 2, source, volumeScale, pan);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    [0, 0.14 * inv, 0.28 * inv].forEach((offset, idx) => {
      if (!this.ctx) return;
      const t = now + offset;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(idx === 1 ? 660 : 880, t);
      gain.gain.setValueAtTime(0.16, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
      osc.connect(gain);
      gain.connect(dest);
      osc.start(t);
      osc.stop(t + dur + 0.004);
      this.autoCleanup(osc, gain);
    });
  }

  public playPassingWhoosh(relativeSpeedMs: number, volumeScale = 1.0, pan = 0, source?: AudioSourceSpec) {
    if (this.emitWorkerEvent('playPassingWhoosh', [relativeSpeedMs, volumeScale, pan, source])) return;
    this.init();
    const dur = (sec: number) => this.scaledDur(sec);
    const dest = this.acquireSpatialSlot('EXT', dur(0.45), 2, source, volumeScale, pan);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const vol = Math.min(0.28, 0.08 + (relativeSpeedMs / 30) * 0.18);
    osc.type = 'sine';
    osc.frequency.setValueAtTime(165, now);
    osc.frequency.exponentialRampToValueAtTime(82, now + dur(0.38));
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(vol, now + dur(0.1));
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur(0.42));
    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + dur(0.44));
    this.autoCleanup(osc, gain);
  }

  public playIdfmJingle(source?: AudioSourceSpec) {
    if (this.emitWorkerEvent('playIdfmJingle', [source])) return;
    this.init();
    const inv = 1 / this.getVoiceSpeedScale();
    const dur = (sec: number) => Math.max(0.03, sec * inv);
    const voiceScale = this.voiceVolume <= 0 ? 0 : Math.min(0.65, Math.pow(this.voiceVolume, 1.35) * 0.65);
    if (voiceScale <= 0) return;
    const bus: 'INT' | 'EXT' = source && source.kind === 'AMBIENT' ? 'EXT' : 'INT';
    const dest = this.acquireSpatialSlot(bus, dur(0.92), 3, source, voiceScale, 0);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, idx) => {
      if (!this.ctx) return;
      const start = now + idx * 0.14 * inv;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.14, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + dur(0.45));
      osc.connect(gain);
      gain.connect(dest);
      // Envoi léger vers le bus d'écho adapté au lieu (tunnel / quai / rame vide ou pleine)
      if (this.paEchoInput) {
        gain.connect(this.paEchoInput);
      }
      osc.start(start);
      osc.stop(start + dur(0.48));
      this.autoCleanup(osc, gain);
    });
  }

  public playPowerToggle(poweringOn: boolean) {
    if (this.emitWorkerEvent('playPowerToggle', [poweringOn])) return;
    this.init();
    const inv = 1 / this.getSfxSpeedScale();
    const dur = (sec: number) => Math.max(0.014, sec * inv);
    const dest = this.acquireSpatialSlot('INT', dur(0.92), 3);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;

    const clack = this.ctx.createOscillator();
    const clackG = this.ctx.createGain();
    clack.type = 'square';
    clack.frequency.setValueAtTime(poweringOn ? 160 : 120, now);
    clack.frequency.exponentialRampToValueAtTime(45, now + dur(0.08));
    clackG.gain.setValueAtTime(0.24, now);
    clackG.gain.exponentialRampToValueAtTime(0.001, now + dur(0.09));
    clack.connect(clackG);
    clackG.connect(dest);
    clack.start(now);
    clack.stop(now + dur(0.1));
    this.autoCleanup(clack, clackG);

    if (poweringOn) {
      const servo = this.ctx.createOscillator();
      const sg = this.ctx.createGain();
      servo.type = 'triangle';
      const sAt = now + 0.12 * inv;
      servo.frequency.setValueAtTime(220, sAt);
      servo.frequency.linearRampToValueAtTime(340, now + dur(0.45));
      sg.gain.setValueAtTime(0.08, sAt);
      sg.gain.exponentialRampToValueAtTime(0.001, now + dur(0.48));
      servo.connect(sg);
      sg.connect(dest);
      servo.start(sAt);
      servo.stop(now + dur(0.5));
      this.autoCleanup(servo, sg);
    }

    const hum = this.ctx.createOscillator();
    const humG = this.ctx.createGain();
    hum.type = 'sine';
    if (poweringOn) {
      const hAt = now + 0.08 * inv;
      hum.frequency.setValueAtTime(110, hAt);
      hum.frequency.exponentialRampToValueAtTime(400, now + dur(0.75));
      humG.gain.setValueAtTime(0.001, hAt);
      humG.gain.linearRampToValueAtTime(0.14, now + dur(0.25));
      humG.gain.exponentialRampToValueAtTime(0.001, now + dur(0.88));
      hum.connect(humG);
      humG.connect(dest);
      hum.start(hAt);
      hum.stop(now + dur(0.9));
      this.autoCleanup(hum, humG);
    } else {
      const hAt = now + 0.05 * inv;
      hum.frequency.setValueAtTime(380, hAt);
      hum.frequency.exponentialRampToValueAtTime(68, now + dur(0.72));
      humG.gain.setValueAtTime(0.14, hAt);
      humG.gain.exponentialRampToValueAtTime(0.001, now + dur(0.76));
      hum.connect(humG);
      humG.connect(dest);
      hum.start(hAt);
      hum.stop(now + dur(0.9));
      this.autoCleanup(hum, humG);
    }
  }

  public playCabDoor() {
    if (this.emitWorkerEvent('playCabDoor', [])) return;
    this.init();
    const dur = (sec: number) => this.scaledDur(sec);
    const dest = this.acquireSpatialSlot('INT', dur(0.15), 2);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(75, now + dur(0.12));
    gain.gain.setValueAtTime(0.2, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur(0.13));
    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + dur(0.14));
    this.autoCleanup(osc, gain);
  }

  public playFootstep(surface: 'SALOON' | 'CONCRETE' | 'BALLAST' = 'CONCRETE') {
    if (this.emitWorkerEvent('playFootstep', [surface])) return;
    const dur = (sec: number) => this.scaledDur(sec);
    const dest = this.acquireSpatialSlot(surface === 'SALOON' ? 'INT' : 'EXT', dur(0.07), 1);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    if (surface === 'SALOON') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(92 + Math.random() * 18, now);
      osc.frequency.exponentialRampToValueAtTime(36, now + dur(0.05));
      gain.gain.setValueAtTime(0.075, now);
    } else if (surface === 'BALLAST') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(195 + Math.random() * 45, now);
      osc.frequency.exponentialRampToValueAtTime(70, now + dur(0.05));
      gain.gain.setValueAtTime(0.1, now);
    } else {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(125 + Math.random() * 25, now);
      osc.frequency.exponentialRampToValueAtTime(46, now + dur(0.045));
      gain.gain.setValueAtTime(0.09, now);
    }
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur(0.055));
    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + dur(0.06));
    this.autoCleanup(osc, gain);
  }

  public playRadioChirp(outbound = true) {
    if (this.emitWorkerEvent('playRadioChirp', [outbound])) return;
    this.init();
    const inv = 1 / this.getSfxSpeedScale();
    const dur = (sec: number) => Math.max(0.014, sec * inv);
    const dest = this.acquireSpatialSlot('INT', dur(0.2), 2);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    const tones = outbound ? [1320, 1760] : [1760, 1480, 1975];
    tones.forEach((f, idx) => {
      if (!this.ctx) return;
      const t = now + idx * 0.055 * inv;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(0.11, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur(0.048));
      osc.connect(g);
      g.connect(dest);
      osc.start(t);
      osc.stop(t + dur(0.052));
      this.autoCleanup(osc, g);
    });
  }

  public playVacmaWarning(urgent = false) {
    if (this.emitWorkerEvent('playVacmaWarning', [urgent])) return;
    this.init();
    const dur = (sec: number) => this.scaledDur(sec);
    const dest = this.acquireSpatialSlot('INT', dur(0.2), 3);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = urgent ? 'sawtooth' : 'triangle';
    osc.frequency.setValueAtTime(urgent ? 1280 : 940, now);
    g.gain.setValueAtTime(urgent ? 0.14 : 0.08, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur(urgent ? 0.16 : 0.09));
    osc.connect(g);
    g.connect(dest);
    osc.start(now);
    osc.stop(now + dur(0.18));
    this.autoCleanup(osc, g);
  }

  public playVacmaAck() {
    if (this.emitWorkerEvent('playVacmaAck', [])) return;
    this.init();
    const dur = (sec: number) => this.scaledDur(sec);
    const dest = this.acquireSpatialSlot('INT', dur(0.08), 3);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(640, now);
    osc.frequency.exponentialRampToValueAtTime(860, now + dur(0.05));
    g.gain.setValueAtTime(0.09, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur(0.06));
    osc.connect(g);
    g.connect(dest);
    osc.start(now);
    osc.stop(now + dur(0.065));
    this.autoCleanup(osc, g);
  }

  public playEmergencySiren(volumeScale = 1.0, pan = 0, source?: AudioSourceSpec) {
    if (this.emitWorkerEvent('playEmergencySiren', [volumeScale, pan, source])) return;
    this.init();
    const inv = 1 / this.getSfxSpeedScale();
    const dur = (sec: number) => Math.max(0.02, sec * inv);
    const dest = this.acquireSpatialSlot('EXT', dur(1.38), 2, source, volumeScale, pan);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    for (let i = 0; i < 4; i++) {
      const t = now + i * 0.34 * inv;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(i % 2 === 0 ? 435 : 580, t);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.11, t + dur(0.04));
      g.gain.exponentialRampToValueAtTime(0.002, t + dur(0.32));
      osc.connect(g);
      g.connect(dest);
      osc.start(t);
      osc.stop(t + dur(0.33));
      this.autoCleanup(osc, g);
    }
  }

  public playPrecisionStopChime() {
    if (this.emitWorkerEvent('playPrecisionStopChime', [])) return;
    this.init();
    const inv = 1 / this.getSfxSpeedScale();
    const dur = (sec: number) => Math.max(0.018, sec * inv);
    const dest = this.acquireSpatialSlot('INT', dur(0.34), 2);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    [783.99, 1046.5].forEach((f, idx) => {
      if (!this.ctx) return;
      const t = now + idx * 0.09 * inv;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(0.1, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur(0.22));
      osc.connect(g);
      g.connect(dest);
      osc.start(t);
      osc.stop(t + dur(0.24));
      this.autoCleanup(osc, g);
    });
  }

  public playPassengerAlarmBuzzer(source?: AudioSourceSpec) {
    if (this.emitWorkerEvent('playPassengerAlarmBuzzer', [source])) return;
    this.init();
    const inv = 1 / this.getSfxSpeedScale();
    const dur = (sec: number) => Math.max(0.018, sec * inv);
    const dest = this.acquireSpatialSlot('INT', dur(0.62), 3, source, 1.0, 0);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    [0, 0.22 * inv, 0.44 * inv].forEach((off) => {
      if (!this.ctx) return;
      const t = now + off;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(1020, t);
      g.gain.setValueAtTime(0.11, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur(0.14));
      osc.connect(g);
      g.connect(dest);
      osc.start(t);
      osc.stop(t + dur(0.15));
      this.autoCleanup(osc, g);
    });
  }

  public speakAnnouncement(
    text: string,
    withJingle = true,
    forceRepeat = false,
    volumeScale = 1.0,
    source?: SpeechSourceSpec
  ) {
    if (this.emitWorkerEvent('speakAnnouncement', [text, withJingle, forceRepeat, volumeScale, source])) return;
    const trimmed = text.trim();
    if (!trimmed) return;
    if (this.muted || !this.voiceEnabled || this.voiceVolume <= 0) return;

    if (source) {
      const liveScale = this.evaluateSpeechVolume(source, this.lastListener, this.lastTramTracker);
      if (liveScale <= 0.01) return;
    } else if (volumeScale <= 0.01) {
      return;
    }

    const alreadyQueued = this.speechQueue.some((item) => item.text === trimmed);
    if (!forceRepeat && (trimmed === this.lastSpokenText || alreadyQueued)) return;
    this.lastSpokenText = trimmed;

    // File d'attente FIFO : aucune énonciation en cours n'est coupée tant qu'elle reste à portée
    if (this.speechQueue.length >= 6) {
      this.speechQueue.shift();
    }
    this.speechQueue.push({ text: trimmed, withJingle, volumeScale, source });
    this.processSpeechQueue();
  }

  private processSpeechQueue() {
    if (this.isSpeaking) return;
    while (this.speechQueue.length > 0) {
      const next = this.speechQueue.shift()!;
      if (this.muted || !this.voiceEnabled || this.voiceVolume <= 0) {
        this.speechQueue = [];
        return;
      }

      const evalScale = next.source
        ? this.evaluateSpeechVolume(next.source, this.lastListener, this.lastTramTracker)
        : next.volumeScale;
      if (evalScale <= 0.01) {
        continue;
      }

      // Courbe perceptuelle abaissée : évite une synthèse vocale trop forte même à bas volume (ex. 1 %)
      const shapedVoiceVol =
        this.voiceVolume <= 0 ? 0 : Math.min(0.45, Math.pow(this.voiceVolume, 1.85) * 0.45);
      const finalVol = Math.max(
        0,
        Math.min(0.45, shapedVoiceVol * evalScale * (next.source ? 1 : next.volumeScale))
      );
      const voiceScale = this.getVoiceSpeedScale();
      this.isSpeaking = true;
      this.activeSpeechSource = next.source ?? null;
      this.speechSilentFrames = 0;

      const finishCurrentAndAdvance = () => {
        if (this.speechWatchdogTimer !== null) {
          clearTimeout(this.speechWatchdogTimer);
          this.speechWatchdogTimer = null;
        }
        if (!this.isSpeaking) return;
        this.isSpeaking = false;
        this.activeUtterance = null;
        this.activeSpeechSource = null;
        this.speechSilentFrames = 0;
        this.processSpeechQueue();
      };

      const startSpeech = () => {
        if (this.muted || !this.voiceEnabled || this.voiceVolume <= 0) {
          this.isSpeaking = false;
          this.activeSpeechSource = null;
          this.speechQueue = [];
          return;
        }
        if (next.source) {
          const liveNow = this.evaluateSpeechVolume(next.source, this.lastListener, this.lastTramTracker);
          if (liveNow <= 0.01) {
            finishCurrentAndAdvance();
            return;
          }
        }
        const liveVoiceScale = this.getVoiceSpeedScale();
        const hasSpeechApi =
          typeof window !== 'undefined' &&
          'speechSynthesis' in window &&
          typeof SpeechSynthesisUtterance !== 'undefined';

        if (!hasSpeechApi) {
          const estMs = Math.max(180, Math.round(Math.max(450, Math.min(4500, next.text.length * 45)) / liveVoiceScale));
          this.speechWatchdogTimer = setTimeout(finishCurrentAndAdvance, estMs);
          return;
        }

        try {
          const utter = new SpeechSynthesisUtterance(next.text);
          this.activeUtterance = utter;
          utter.lang = 'fr-FR';
          // Timbre & débit ajustés selon l'acoustique (tunnel / quai ouvert / rame vide ou pleine)
          utter.rate = Math.min(4, Math.max(0.5, 0.98 * this.lastAcoustics.speechRateScale * liveVoiceScale));
          utter.pitch = this.lastAcoustics.speechPitch;
          utter.volume = finalVol;
          const voices = window.speechSynthesis.getVoices();
          const frVoice = voices.find((v) => v.lang.toLowerCase().startsWith('fr'));
          if (frVoice) utter.voice = frVoice;

          utter.onend = () => finishCurrentAndAdvance();
          utter.onerror = () => finishCurrentAndAdvance();

          // Sécurité WebView Android si onend ne remonte pas
          const watchdogMs = Math.max(1400, Math.round(Math.max(4500, Math.min(18000, next.text.length * 95 + 2400)) / liveVoiceScale));
          this.speechWatchdogTimer = setTimeout(finishCurrentAndAdvance, watchdogMs);

          window.speechSynthesis.speak(utter);
        } catch {
          finishCurrentAndAdvance();
        }
      };

      if (next.withJingle && this.ambientVolume > 0 && this.voiceVolume > 0) {
        const jingleSource: AudioSourceSpec | undefined = next.source
          ? {
              kind:
                next.source.kind === 'SALOON_PIS' || next.source.kind === 'CAB_PA'
                  ? 'TRAM_INT'
                  : 'AMBIENT',
              tramId: next.source.tramId,
              worldS: next.source.worldS ?? this.lastListener.s,
              worldX: next.source.worldX ?? this.lastListener.x,
              maxDistM: next.source.maxDistM ?? 72,
            }
          : undefined;
        this.playIdfmJingle(jingleSource);
        this.speechDelayTimer = setTimeout(() => {
          this.speechDelayTimer = null;
          startSpeech();
        }, Math.max(140, Math.round(560 / voiceScale)));
      } else {
        startSpeech();
      }
      return;
    }
  }
}

export const audioEngine = new TramAudioEngine();
