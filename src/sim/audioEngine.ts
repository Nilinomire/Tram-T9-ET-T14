/**
 * Moteur audio procédural Web Audio API + Annonces vocales françaises (Web Speech API)
 * Zéro dépendance externe, compatible PWA hors-ligne et mobile Android.
 */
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

  // Acoustique souterraine Ligne 7 & matériel MF 77
  private m7Mode = false;
  private m7AudioVariant: 'CLASSIC_300HZ' | 'MICROPROCESSOR_HIGH' = 'CLASSIC_300HZ';
  private m7InTunnel = true;
  private m7CompressorActive = false;
  private m7VentilationLevel = 0.55;
  private tunnelConvolver: ConvolverNode | null = null;
  private tunnelReverbGain: GainNode | null = null;
  private compressorPulseTimer = 0;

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
  private realTramGongBuffer: AudioBuffer | null = null;
  private realTramGongLoading = false;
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

      // Réverbération souterraine synthétique (tunnel / voûte de station Ligne 7)
      const convolver = ctx.createConvolver();
      const irLen = Math.floor(ctx.sampleRate * 0.85);
      const irBuf = ctx.createBuffer(2, irLen, ctx.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const data = irBuf.getChannelData(ch);
        for (let i = 0; i < irLen; i++) {
          const decay = Math.pow(1 - i / irLen, 2.7);
          const early = i < ctx.sampleRate * 0.045 ? 1.4 : 0.75;
          data[i] = (Math.random() * 2 - 1) * decay * early * 0.5;
        }
      }
      convolver.buffer = irBuf;
      const revGain = ctx.createGain();
      revGain.gain.value = 0;
      extBus.connect(convolver);
      intBus.connect(convolver);
      convolver.connect(revGain);
      revGain.connect(master);
      this.tunnelConvolver = convolver;
      this.tunnelReverbGain = revGain;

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
      this.loadRealTramGong(ctx);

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

    // Isolation stricte parois du tram :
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
      ? this.m7Mode
        ? doorsOpen && ext > 0.06
          ? 2200
          : 260 // Fort étouffement par les parois de caisse MF 77 depuis le quai
        : doorsOpen && ext > 0.06
          ? 1950
          : 380
      : insideSaloon
        ? 15500
        : 18000;
    const m7IntOutsideGain = walkingOutside && this.m7Mode && !doorsOpen ? 0.11 : null;
    const extBusTarget = walkingOutside ? 1.0 : doorsOpen ? 0.65 : this.m7Mode ? 0.34 : 0.24;
    const extCutTarget = walkingOutside ? 18000 : doorsOpen ? 8600 : this.m7Mode ? 1450 : 1950;
    setParam(this.interiorBus?.gain, m7IntOutsideGain ?? intBusTarget, 0.05);
    setParam(this.interiorFilter?.frequency, intCutTarget, 0.05);
    setParam(this.exteriorBus?.gain, extBusTarget, 0.05);
    setParam(this.exteriorFilter?.frequency, extCutTarget, 0.05);
    setParam(
      this.tunnelReverbGain?.gain,
      this.m7Mode ? (this.m7InTunnel ? 0.34 : 0.21) : 0,
      0.16
    );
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

    // 1. Chaîne de traction réaliste :
    //    - T9/T14 : Onduleur IGBT Citadis
    //    - M7 MF 77 : Hacheur à thyristors 300 Hz en crans progressifs + réducteur à taille droite + freinage récup
    const isBraking = throttle < -0.06 || tractionForceKn < -8;
    const isM7Regen = this.m7Mode && isBraking && speedKmh >= 3.5;
    let baseFreq: number;
    let harmMult: number;
    if (this.m7Mode) {
      if (this.m7AudioVariant === 'MICROPROCESSOR_HIGH') {
        // Série tardive MF 77 à microprocesseur : rampe aiguë nette + freinage descendant
        const step = speedKmh < 12 ? 1 : speedKmh < 24 ? 2 : speedKmh < 38 ? 3 : 4;
        baseFreq =
          420 +
          step * 145 +
          speedRatio * 960 +
          (isM7Regen ? 95 : powerRatio * 68);
        harmMult = 1.5;
      } else {
        // MF 77 classique JH/hacheur 300 Hz : véritable signature métro parisien
        const notchPulse =
          speedKmh > 0.6 && speedKmh < 22
            ? Math.sin(speedKmh * 1.15) * 18 + (speedKmh < 9 ? Math.floor(speedKmh * 0.7) * 14 : 0)
            : 0;
        baseFreq =
          speedKmh < 18
            ? 148 + speedKmh * 8.4 + notchPulse + powerRatio * 26
            : 296 + (speedKmh - 18) * 3.8 + (isM7Regen ? 38 : powerRatio * 34);
        harmMult = isM7Regen ? 2.5 : 2.0;
      }
    } else {
      baseFreq =
        142 +
        speedRatio * 615 +
        (speedKmh > 1 && speedKmh < 24 ? Math.sin(speedKmh * 0.42) * 22 : 0) +
        powerRatio * 28;
      harmMult = 2.01;
    }
    setParam(this.inverterOsc1?.frequency, baseFreq, 0.045);
    setParam(this.inverterOsc2?.frequency, baseFreq * harmMult, 0.045);
    const invPowerLoad = this.m7Mode
      ? this.m7AudioVariant === 'MICROPROCESSOR_HIGH'
        ? (isM7Regen ? 0.068 : 0.048) + powerRatio * 0.115
        : (isM7Regen ? 0.078 : 0.058) + powerRatio * 0.132
      : 0.022 + powerRatio * 0.075;
    const invVol =
      ext > 0.005 && powered && (speedKmh > 0.25 || powerRatio > 0.12)
        ? invPowerLoad * Math.min(1, speedKmh / 6 + 0.36) * ext
        : 0;
    setParam(this.inverterGain?.gain, invVol, 0.045);

    // 2. Bourdonnement profond du moteur de traction + réducteur mécanique MF 77
    const motorFreq = this.m7Mode
      ? 58 + speedRatio * 138 + powerRatio * 42 + (isM7Regen ? 16 : 0)
      : 54 + speedRatio * 74 + powerRatio * 26;
    setParam(this.motorHumOsc?.frequency, powered ? motorFreq : 42, 0.055);
    setParam(this.motorHumSubOsc?.frequency, powered ? motorFreq * (this.m7Mode ? 0.5 : 0.72) : 34, 0.055);
    setParam(
      this.motorHumFilter?.frequency,
      (this.m7Mode ? 280 : 210) + powerRatio * 340 + speedRatio * 180,
      0.065
    );
    const motorGainTarget =
      ext > 0.005 && powered
        ? (speedKmh > 0.15 || powerRatio > 0.06
            ? (this.m7Mode ? 0.042 : 0.024) + powerRatio * (this.m7Mode ? 0.145 : 0.105) + speedRatio * (this.m7Mode ? 0.048 : 0.022)
            : 0.015) * ext
        : 0;
    setParam(this.motorHumGain?.gain, motorGainTarget, 0.065);

    // Léger crissement sabots/disques électro-pneumatiques MF 77 à basse vitesse (< 12 km/h)
    if (this.m7Mode && isBraking && speedKmh > 1.2 && speedKmh < 12.5 && !this.muted) {
      this.playM7BrakeShoeHint(Math.min(1, powerRatio * 1.15));
    }

    // 3. Ventilation forcée à vitesse variable & compresseur d'air 7,5 bars (MF 77)
    const ventFreq = this.m7Mode
      ? 110 + this.m7VentilationLevel * 65 + (this.m7CompressorActive ? 18 : 0)
      : powered ? 98 : 40;
    const ventGain = this.m7Mode
      ? ext > 0.005 && powered
        ? (0.018 + this.m7VentilationLevel * 0.026 + (this.m7CompressorActive ? 0.028 : 0)) * ext
        : 0
      : ext > 0.005 && powered ? 0.016 * ext : 0;
    setParam(this.auxHumOsc?.frequency, ventFreq, 0.18);
    setParam(this.auxHumGain?.gain, ventGain, 0.14);

    if (this.m7Mode && this.m7CompressorActive && powered && !this.muted && this.ctx) {
      this.compressorPulseTimer += 1;
      if (this.compressorPulseTimer % 46 === 1) {
        this.playM7CompressorPulse();
      }
    } else {
      this.compressorPulseTimer = 0;
    }

    // 4. Roulement acier sur rail (bus extérieur)
    const railVol =
      ext > 0.005 && speedKmh > 0.5
        ? Math.min(0.28, (speedKmh / 70) * 0.23 + (isSliding ? 0.11 : 0)) * ext
        : 0;
    setParam(this.railNoiseGain?.gain, railVol, 0.07);
    setParam(this.railFilter?.frequency, 220 + speedRatio * 760 + (isSliding ? 460 : 0), 0.08);

    // 5. Souffle aérodynamique > 26 km/h (bus extérieur)
    const windVol =
      ext > 0.005 && speedKmh > 26
        ? Math.min(0.11, ((speedKmh - 26) / 45) * 0.11) * ext
        : 0;
    setParam(this.windNoiseGain?.gain, windVol, 0.1);
    setParam(this.windFilter?.frequency, 480 + speedRatio * 640, 0.12);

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

    // Frottement bogie & boudin en courbe (bus extérieur)
    const inCurve = ext > 0.005 && curvatureAbs > 0.00075 && speedKmh > 3;
    const curveRatio = inCurve ? Math.min(1, (curvatureAbs - 0.00075) / 0.003) : 0;
    const wetLubrication = Math.max(0.28, 1 - rainIntensity * 0.68);
    const curveSpeedFactor = Math.min(1, speedKmh / 22);
    const stickSlipPulse = 0.58 + 0.42 * Math.sin(s * 0.72) * Math.cos(s * 0.31);

    setParam(this.curveRumbleFilter?.frequency, 115 + speedRatio * 95 + curveRatio * 45, 0.12);
    setParam(
      this.curveRumbleGain?.gain,
      inCurve ? (0.025 + curveRatio * 0.085) * curveSpeedFactor * ext : 0,
      0.1
    );

    setParam(this.curveRubFilter?.frequency, 460 + speedRatio * 240 + Math.sin(s * 0.27) * 55, 0.1);
    setParam(
      this.curveRubGain?.gain,
      inCurve ? (0.015 + curveRatio * 0.055) * curveSpeedFactor * stickSlipPulse * ext : 0,
      0.1
    );

    const flangeActive = ext > 0.005 && curvatureAbs > 0.0022 && speedKmh > 10;
    setParam(this.curveFlangeFilter?.frequency, 980 + curveRatio * 340 + Math.sin(s * 0.38) * 95, 0.1);
    setParam(
      this.curveFlangeGain?.gain,
      flangeActive
        ? Math.min(0.032, (curvatureAbs - 0.0022) * 14 * curveSpeedFactor * wetLubrication * stickSlipPulse) * ext
        : 0,
      0.1
    );

    // Frottement disques de frein à basse vitesse (bus extérieur)
    const brakeVol =
      ext > 0.005 && throttle < -0.15 && speedKmh > 0.4 && speedKmh < 7.5
        ? 0.032 * (1 - speedKmh / 8) * ext
        : 0;
    setParam(this.brakeGroanOsc?.frequency, 110 + speedKmh * 6, 0.06);
    setParam(this.brakeGroanGain?.gain, brakeVol, 0.05);

    // Pluie (toujours audible en extérieur)
    setParam(this.rainGain?.gain, rainIntensity * (walkingOutside ? 0.11 : 0.055), 0.18);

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
    setParam(this.passengerMurmurLowFilter?.frequency, 380 + crowdRatio * 70, 0.25);
    setParam(this.passengerMurmurMidFilter?.frequency, 1080 + crowdRatio * 240 + (doorsOpen ? 120 : 0), 0.25);
    setParam(this.passengerLfo1?.frequency, 0.18 + crowdRatio * 0.18, 0.4);
    setParam(this.passengerLfo2?.frequency, 0.32 + crowdRatio * 0.24, 0.4);
    setParam(this.passengerMurmurGain?.gain, murmurBase, 0.2);

    if (!this.muted && !walkingOutside && ext > 0.08 && (paxCount >= 8 || doorsOpen)) {
      if (this.nextPaxCueAt === 0) {
        this.nextPaxCueAt = now + 2.4;
      }
      if (now >= this.nextPaxCueAt) {
        const minGap = doorsOpen ? 1.35 : 2.1;
        const maxGap = doorsOpen ? 3.4 : 6.4;
        const gap = maxGap - crowdRatio * (maxGap - minGap) + Math.random() * 1.8;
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
    const dest = this.getIntTarget(0);
    if (!this.ctx || !dest || this.muted || !this.canSpawnVoice(0.25, 1)) return;
    const now = this.ctx.currentTime;
    const scale = (0.35 + crowdRatio * 0.85) * (insideSaloon ? 1.35 : 0.9) * extScale;
    const roll = Math.random();

    if (doorsOpen && roll < 0.28) {
      const f1 = 1920 + Math.random() * 120;
      [0, 0.07].forEach((off, idx) => {
        if (!this.ctx) return;
        const t = now + off;
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(idx === 0 ? f1 : f1 * 1.18, t);
        g.gain.setValueAtTime(0.022 * scale, t);
        g.gain.exponentialRampToValueAtTime(0.0008, t + 0.048);
        osc.connect(g);
        g.connect(dest);
        osc.start(t);
        osc.stop(t + 0.055);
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
      rg.gain.linearRampToValueAtTime(0.038 * scale, now + 0.025);
      rg.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      rustleSrc.connect(hp);
      hp.connect(rg);
      rg.connect(dest);
      rustleSrc.start(now, Math.random() * 1.2, 0.16);

      if (Math.random() < 0.55) {
        const thud = this.ctx.createOscillator();
        const tg = this.ctx.createGain();
        thud.type = 'sine';
        thud.frequency.setValueAtTime(95 + Math.random() * 25, now + 0.04);
        thud.frequency.exponentialRampToValueAtTime(42, now + 0.11);
        tg.gain.setValueAtTime(0.032 * scale, now + 0.04);
        tg.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
        thud.connect(tg);
        tg.connect(dest);
        thud.start(now + 0.04);
        thud.stop(now + 0.13);
      }
    } else if (this.noiseBuf) {
      const syllables = 2 + (Math.random() > 0.5 ? 1 : 0);
      const formantCenter = 880 + Math.random() * 720;
      for (let i = 0; i < syllables; i++) {
        const t = now + i * (0.075 + Math.random() * 0.04);
        const sSrc = this.ctx.createBufferSource();
        sSrc.buffer = this.noiseBuf;
        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = formantCenter + (Math.random() - 0.5) * 260;
        bp.Q.value = 3.2;
        const sg = this.ctx.createGain();
        sg.gain.setValueAtTime(0.001, t);
        sg.gain.linearRampToValueAtTime(0.042 * scale, t + 0.018);
        sg.gain.exponentialRampToValueAtTime(0.001, t + 0.072);
        sSrc.connect(bp);
        bp.connect(sg);
        sg.connect(dest);
        sSrc.start(t, Math.random() * 1.3, 0.085);
      }
    }
  }

  private playWindowRattleTick(volume: number) {
    const dest = this.getIntTarget(0);
    if (!this.ctx || !dest || this.muted || volume <= 0.002 || !this.canSpawnVoice(0.08, 1)) return;
    const now = this.ctx.currentTime;
    const clicks = Math.random() < 0.45 ? 2 : 1;
    for (let i = 0; i < clicks; i++) {
      const t = now + i * (0.04 + Math.random() * 0.045);
      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(2200 + Math.random() * 1400, t);
      osc.frequency.exponentialRampToValueAtTime(980, t + 0.024);
      filter.type = 'bandpass';
      filter.frequency.value = 2500 + Math.random() * 900;
      filter.Q.value = 4.2;
      gain.gain.setValueAtTime(volume * (i === 0 ? 1 : 0.65), t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.028);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(dest);
      osc.start(t);
      osc.stop(t + 0.032);
    }
  }

  private playBogieJoint(volume: number, pan = 0, source?: AudioSourceSpec) {
    const dest = this.acquireSpatialSlot('EXT', 0.15, 1, source, volume, pan);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    [0, 0.085].forEach((off, idx) => {
      if (!this.ctx) return;
      const t = now + off;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(idx === 0 ? 118 : 104, t);
      osc.frequency.exponentialRampToValueAtTime(44, t + 0.045);
      gain.gain.setValueAtTime(idx === 0 ? 1 : 0.8, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.055);
      osc.connect(gain);
      gain.connect(dest);
      osc.start(t);
      osc.stop(t + 0.06);
    });
  }

  public playTurnoutClatter(speedKmh = 20, isTrackChange = true, volumeScale = 1.0, pan = 0, source?: AudioSourceSpec) {
    this.init();
    const dest = this.acquireSpatialSlot('EXT', 0.72, 2, source, volumeScale, pan);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    const speedMs = Math.max(2.2, Math.min(20, speedKmh / 3.6));
    const axleGap = Math.max(0.045, Math.min(0.22, 1.6 / speedMs));
    const bogieGap = Math.max(0.18, Math.min(0.85, 7.2 / speedMs));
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
      thump.frequency.exponentialRampToValueAtTime(48, t + 0.055);
      thumpG.gain.setValueAtTime(isTrackChange ? 0.21 : 0.16, t);
      thumpG.gain.exponentialRampToValueAtTime(0.001, t + 0.065);
      thump.connect(thumpG);
      thumpG.connect(dest);
      thump.start(t);
      thump.stop(t + 0.07);

      const ring = this.ctx.createOscillator();
      const ringG = this.ctx.createGain();
      ring.type = 'sine';
      ring.frequency.setValueAtTime(idx % 2 === 0 ? 740 : 610, t);
      ring.frequency.exponentialRampToValueAtTime(420, t + 0.09);
      ringG.gain.setValueAtTime(0.055, t);
      ringG.gain.exponentialRampToValueAtTime(0.001, t + 0.095);
      ring.connect(ringG);
      ringG.connect(dest);
      ring.start(t);
      ring.stop(t + 0.1);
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
      ng.gain.linearRampToValueAtTime(isTrackChange ? 0.085 : 0.055, now + 0.04);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.36);
      src.connect(bp);
      bp.connect(ng);
      ng.connect(dest);
      src.start(now);
      src.stop(now + 0.38);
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
    this.init();
    const dest = this.acquireSpatialSlot('EXT', 0.55, 2, source, volumeScale, pan);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    const speedMs = Math.max(2.0, Math.min(20, speedKmh / 3.6));
    const bogieGap = Math.max(0.14, Math.min(0.62, 6.2 / speedMs));
    const axleGap = Math.max(0.038, Math.min(0.16, 1.4 / speedMs));
    const hits = [0, axleGap, bogieGap, bogieGap + axleGap];

    for (let idx = 0; idx < hits.length; idx++) {
      const t = now + hits[idx];
      const thump = this.ctx.createOscillator();
      const thumpG = this.ctx.createGain();
      thump.type = 'triangle';
      thump.frequency.setValueAtTime(idx % 2 === 0 ? 225 : 170, t);
      thump.frequency.exponentialRampToValueAtTime(52, t + 0.042);
      thumpG.gain.setValueAtTime(0.19, t);
      thumpG.gain.exponentialRampToValueAtTime(0.001, t + 0.048);
      thump.connect(thumpG);
      thumpG.connect(dest);
      thump.start(t);
      thump.stop(t + 0.052);

      const clack = this.ctx.createOscillator();
      const clackG = this.ctx.createGain();
      clack.type = 'sine';
      clack.frequency.setValueAtTime(idx % 2 === 0 ? 940 : 810, t);
      clack.frequency.exponentialRampToValueAtTime(480, t + 0.055);
      clackG.gain.setValueAtTime(0.068, t);
      clackG.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
      clack.connect(clackG);
      clackG.connect(dest);
      clack.start(t);
      clack.stop(t + 0.064);
    }

    if (this.lastListener.insideTramId !== null && (!source?.tramId || source.tramId === this.lastListener.insideTramId)) {
      this.playWindowRattleTick(0.036);
    }
  }

  public playSwitchMotorThrow(volumeScale = 1.0, pan = 0, source?: AudioSourceSpec) {
    this.init();
    const dest = this.acquireSpatialSlot('EXT', 0.14, 1, source, volumeScale, pan);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    const clack = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    clack.type = 'square';
    clack.frequency.setValueAtTime(280, now);
    clack.frequency.exponentialRampToValueAtTime(88, now + 0.09);
    g.gain.setValueAtTime(0.11, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    clack.connect(g);
    g.connect(dest);
    clack.start(now);
    clack.stop(now + 0.12);
  }

  public playManipulatorDetent(notch: number) {
    this.init();
    const dest = this.getIntTarget(0);
    if (!this.ctx || !dest || this.muted || !this.canSpawnVoice(0.04, 3)) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    const isNeutral = notch === 0;
    osc.frequency.setValueAtTime(isNeutral ? 520 : 340, now);
    osc.frequency.exponentialRampToValueAtTime(isNeutral ? 160 : 120, now + 0.025);
    gain.gain.setValueAtTime(isNeutral ? 0.14 : 0.09, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.03);
    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.035);
  }

  public playSwitchClick(heavy = false) {
    this.init();
    const dest = this.getIntTarget(0);
    if (!this.ctx || !dest || this.muted || !this.canSpawnVoice(0.035, 3)) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(heavy ? 680 : 1050, now);
    osc.frequency.exponentialRampToValueAtTime(220, now + 0.022);
    gain.gain.setValueAtTime(heavy ? 0.11 : 0.07, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.026);
    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.03);
  }

  public playWiperStroke(fast: boolean) {
    const dest = this.getIntTarget(0);
    if (!this.ctx || !dest || this.muted || !this.canSpawnVoice(0.1, 1)) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(fast ? 165 : 130, now);
    osc.frequency.exponentialRampToValueAtTime(58, now + 0.08);
    gain.gain.setValueAtTime(0.06, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  public playParkingBrakeRelease(volumeScale = 1.0, pan = 0, source?: AudioSourceSpec) {
    this.init();
    const dest = this.acquireSpatialSlot('EXT', 0.28, 2, source, volumeScale, pan);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    if (this.noiseBuf) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 2100;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.14, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
      src.connect(filter);
      filter.connect(g);
      g.connect(dest);
      src.start(now);
      src.stop(now + 0.26);
    }
    const clunk = this.ctx.createOscillator();
    const cg = this.ctx.createGain();
    clunk.type = 'triangle';
    clunk.frequency.setValueAtTime(140, now);
    clunk.frequency.exponentialRampToValueAtTime(52, now + 0.07);
    cg.gain.setValueAtTime(0.14, now);
    cg.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    clunk.connect(cg);
    cg.connect(dest);
    clunk.start(now);
    clunk.stop(now + 0.09);
  }

  public playBrakeStopSqueak(volumeScale = 1.0, pan = 0, source?: AudioSourceSpec) {
    const dest = this.acquireSpatialSlot('EXT', 0.26, 2, source, volumeScale, pan);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    const squeak = this.ctx.createOscillator();
    const sg = this.ctx.createGain();
    squeak.type = 'sine';
    squeak.frequency.setValueAtTime(1480, now);
    squeak.frequency.exponentialRampToValueAtTime(1120, now + 0.16);
    sg.gain.setValueAtTime(0.001, now);
    sg.gain.linearRampToValueAtTime(0.032, now + 0.03);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    squeak.connect(sg);
    sg.connect(dest);
    squeak.start(now);
    squeak.stop(now + 0.2);

    const lock = this.ctx.createOscillator();
    const lg = this.ctx.createGain();
    lock.type = 'triangle';
    lock.frequency.setValueAtTime(110, now + 0.14);
    lock.frequency.exponentialRampToValueAtTime(42, now + 0.21);
    lg.gain.setValueAtTime(0.11, now + 0.14);
    lg.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    lock.connect(lg);
    lg.connect(dest);
    lock.start(now + 0.14);
    lock.stop(now + 0.24);
  }

  public playWheelSlipChirp(volumeScale = 1.0, pan = 0, source?: AudioSourceSpec) {
    const dest = this.acquireSpatialSlot('EXT', 0.22, 2, source, volumeScale, pan);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(420, now);
    osc.frequency.linearRampToValueAtTime(640, now + 0.09);
    osc.frequency.linearRampToValueAtTime(360, now + 0.16);
    gain.gain.setValueAtTime(0.055, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.19);
  }

  public playSacDetectionPing() {
    const dest = this.acquireSpatialSlot('INT', 0.08, 2);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1180, now);
    gain.gain.setValueAtTime(0.05, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.075);
  }

  public playSignalOpenChime() {
    const dest = this.acquireSpatialSlot('INT', 0.2, 2);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    [880, 1174.66].forEach((f, idx) => {
      if (!this.ctx) return;
      const t = now + idx * 0.065;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t);
      gain.gain.setValueAtTime(0.06, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
      osc.connect(gain);
      gain.connect(dest);
      osc.start(t);
      osc.stop(t + 0.12);
    });
  }

  public playSignalWarningTone() {
    const dest = this.acquireSpatialSlot('INT', 0.1, 2);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(980, now);
    gain.gain.setValueAtTime(0.055, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.09);
  }

  public playSaeivDepartureBeep(volumeScale = 1.0, pan = 0, source?: AudioSourceSpec) {
    this.init();
    const dest = this.acquireSpatialSlot('INT', 0.48, 3, source, volumeScale, pan);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    [587.33, 880, 1174.66].forEach((f, idx) => {
      if (!this.ctx) return;
      const t = now + idx * 0.09;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t);
      gain.gain.setValueAtTime(0.14, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
      osc.connect(gain);
      gain.connect(dest);
      osc.start(t);
      osc.stop(t + 0.27);
    });
  }

  public playThunderClap() {
    const dest = this.acquireSpatialSlot('EXT', 1.95, 1);
    if (!this.ctx || !dest || this.muted || !this.noiseBuf) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(190, now);
    filter.frequency.exponentialRampToValueAtTime(55, now + 1.8);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.28, now + 0.14);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 1.9);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(dest);
    src.start(now);
    src.stop(now + 1.95);
  }

  public playAirportPlaneFlyover() {
    const dest = this.acquireSpatialSlot('EXT', 2.35, 1);
    if (!this.ctx || !dest || this.muted || !this.noiseBuf) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(260, now);
    filter.frequency.linearRampToValueAtTime(140, now + 2.2);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.11, now + 0.85);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 2.3);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(dest);
    src.start(now);
    src.stop(now + 2.35);
  }

  public playCatenarySectionClick(volumeScale = 1.0, source?: AudioSourceSpec) {
    this.init();
    const dest = this.acquireSpatialSlot('INT', 0.08, 2, source, volumeScale, 0);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(240, now);
    osc.frequency.exponentialRampToValueAtTime(65, now + 0.045);
    gain.gain.setValueAtTime(0.12, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.06);
  }

  public playBreakerTrip(volumeScale = 1.0, source?: AudioSourceSpec) {
    this.init();
    const dest = this.acquireSpatialSlot('INT', 0.2, 3, source, volumeScale, 0);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    const clack = this.ctx.createOscillator();
    const clackGain = this.ctx.createGain();
    clack.type = 'sawtooth';
    clack.frequency.setValueAtTime(320, now);
    clack.frequency.exponentialRampToValueAtTime(48, now + 0.14);
    clackGain.gain.setValueAtTime(0.28, now);
    clackGain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    clack.connect(clackGain);
    clackGain.connect(dest);
    clack.start(now);
    clack.stop(now + 0.17);

    if (this.noiseBuf) {
      const arc = this.ctx.createBufferSource();
      arc.buffer = this.noiseBuf;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2400, now);
      bp.Q.value = 1.8;
      const ag = this.ctx.createGain();
      ag.gain.setValueAtTime(0.18, now);
      ag.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      arc.connect(bp);
      bp.connect(ag);
      ag.connect(dest);
      arc.start(now);
      arc.stop(now + 0.1);
    }
  }

  public playBreakerClose(source?: AudioSourceSpec) {
    this.init();
    const dest = this.acquireSpatialSlot('INT', 0.18, 3, source, 1.0, 0);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    const thud = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    thud.type = 'triangle';
    thud.frequency.setValueAtTime(110, now);
    thud.frequency.linearRampToValueAtTime(190, now + 0.045);
    thud.frequency.exponentialRampToValueAtTime(75, now + 0.13);
    g.gain.setValueAtTime(0.24, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    thud.connect(g);
    g.connect(dest);
    thud.start(now);
    thud.stop(now + 0.15);
  }

  public playTrackBrakeClamp(volumeScale = 1.0, source?: AudioSourceSpec) {
    this.init();
    const dest = this.acquireSpatialSlot('EXT', 0.16, 3, source, volumeScale, 0);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    [0, 0.035].forEach((off, idx) => {
      if (!this.ctx) return;
      const t = now + off;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(idx === 0 ? 155 : 112, t);
      osc.frequency.exponentialRampToValueAtTime(42, t + 0.11);
      g.gain.setValueAtTime(0.26, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
      osc.connect(g);
      g.connect(dest);
      osc.start(t);
      osc.stop(t + 0.13);
    });
  }

  public playPassingTramWhoosh(relativeSpeedKmh = 60, volumeScale = 1.0, pan = 0, source?: AudioSourceSpec) {
    this.init();
    const dest = this.acquireSpatialSlot('EXT', 0.82, 2, source, volumeScale, pan);
    if (!this.ctx || !dest || !this.noiseBuf || this.muted) return;
    const now = this.ctx.currentTime;
    const intensity = Math.min(1, Math.max(0.25, relativeSpeedKmh / 90));
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.1;
    bp.frequency.setValueAtTime(620, now);
    bp.frequency.exponentialRampToValueAtTime(190, now + 0.72);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.16 * intensity, now + 0.18);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.78);
    src.connect(bp);
    bp.connect(g);
    g.connect(dest);
    src.start(now);
    src.stop(now + 0.8);
  }

  public playSeatSwivel() {
    this.init();
    const dest = this.acquireSpatialSlot('INT', 0.18, 2);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(160, now);
    osc.frequency.exponentialRampToValueAtTime(60, now + 0.14);
    gain.gain.setValueAtTime(0.16, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.16);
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

  private loadRealTramGong(ctx: AudioContext) {
    if (this.realTramGongBuffer || this.realTramGongLoading || typeof fetch === 'undefined') return;
    this.realTramGongLoading = true;
    fetch('/assets/aistudio/gong_t9_t14.mp3')
      .then((res) => (res.ok ? res.arrayBuffer() : null))
      .then((arr) => (arr ? ctx.decodeAudioData(arr) : null))
      .then((decoded) => {
        if (decoded) this.realTramGongBuffer = decoded;
      })
      .catch(() => {
        // Fallback synthétique conservé si hors-ligne
      })
      .finally(() => {
        this.realTramGongLoading = false;
      });
  }

  private lastBrakeShoeAt = 0;

  private playM7BrakeShoeHint(intensity: number) {
    if (!this.ctx || !this.exteriorBus || this.muted || this.ambientVolume <= 0) return;
    const now = this.ctx.currentTime;
    if (now - this.lastBrakeShoeAt < 0.34) return;
    this.lastBrakeShoeAt = now;
    try {
      const osc = this.ctx.createOscillator();
      const filt = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();
      osc.type = 'sawtooth';
      const f = 1480 + Math.random() * 440;
      osc.frequency.setValueAtTime(f, now);
      osc.frequency.linearRampToValueAtTime(f - 220, now + 0.32);
      filt.type = 'bandpass';
      filt.frequency.value = f;
      filt.Q.value = 6.0;
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(Math.min(0.048, 0.02 + intensity * 0.028), now + 0.08);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);
      osc.connect(filt);
      filt.connect(g);
      g.connect(this.exteriorBus);
      osc.start(now);
      osc.stop(now + 0.36);
    } catch {
      // ignore transient audio errors
    }
  }

  public playGong(volumeScale = 1.0, pan = 0, source?: AudioSourceSpec) {
    this.init();
    const dest = this.acquireSpatialSlot('EXT', 1.45, 3, source, volumeScale, pan);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;

    // Ligne 7 (métro) : avertisseur métro grave — PAS de gong tramway !
    if (this.m7Mode) {
      const h1 = this.ctx.createOscillator();
      const h2 = this.ctx.createOscillator();
      const filt = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();
      h1.type = 'sawtooth';
      h2.type = 'sawtooth';
      h1.frequency.setValueAtTime(220, now);
      h2.frequency.setValueAtTime(277, now);
      filt.type = 'lowpass';
      filt.frequency.value = 980;
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.24, now + 0.03);
      g.gain.setValueAtTime(0.2, now + 0.36);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.52);
      h1.connect(filt);
      h2.connect(filt);
      filt.connect(g);
      g.connect(dest);
      h1.start(now);
      h2.start(now);
      h1.stop(now + 0.54);
      h2.stop(now + 0.54);
      return;
    }

    // Lignes T9 & T14 uniquement : véritable échantillon audio de gong tramway découpé !
    const buf = this.realTramGongBuffer ?? this.gongSampleBuffer;
    if (buf) {
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = 0.992 + Math.random() * 0.016;

      const bodyFilter = this.ctx.createBiquadFilter();
      bodyFilter.type = 'lowpass';
      bodyFilter.frequency.value = this.realTramGongBuffer ? 7200 : 5400;

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(this.realTramGongBuffer ? 0.92 : 0.68, now);

      src.connect(bodyFilter);
      bodyFilter.connect(gain);
      gain.connect(dest);
      src.start(now);
      return;
    }

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(659.25, now);
    gain.gain.setValueAtTime(0.24, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.58);
  }

  public playHorn(volumeScale = 1.0, pan = 0, source?: AudioSourceSpec) {
    this.init();
    const dest = this.acquireSpatialSlot('EXT', 0.52, 3, source, volumeScale, pan);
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
      gain.gain.setValueAtTime(0.22, now + 0.35);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(dest);
      osc.start(now);
      osc.stop(now + 0.5);
    });
  }

  public playSncfHorn(volumeScale = 1.0, pan = 0, source?: AudioSourceSpec) {
    this.init();
    const dest = this.acquireSpatialSlot('EXT', 0.66, 3, source, volumeScale, pan);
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
      gain.gain.linearRampToValueAtTime(0.2, now + 0.035);
      gain.gain.setValueAtTime(0.18, now + 0.42);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.62);

      osc.connect(filter);
      sub.connect(filter);
      filter.connect(gain);
      gain.connect(dest);
      osc.start(now);
      sub.start(now);
      osc.stop(now + 0.65);
      sub.stop(now + 0.65);
    });
  }

  public playLevelCrossingBell(volumeScale = 1.0, pan = 0, source?: AudioSourceSpec) {
    this.init();
    const dest = this.acquireSpatialSlot('EXT', 0.56, 2, source, volumeScale, pan);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    [0, 0.28].forEach((offset) => {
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
        g.gain.linearRampToValueAtTime(amp, t + 0.006);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
        osc.connect(g);
        g.connect(dest);
        osc.start(t);
        osc.stop(t + 0.26);
      });
    });
  }

  public playDoorChime(closing: boolean, volumeScale = 1.0, timeScale = 1.0, pan = 0, source?: AudioSourceSpec) {
    this.init();
    const ts = Math.max(1, Math.min(20, timeScale));
    const inv = 1 / ts;
    const dur = (sec: number) => Math.max(0.004, sec * inv);
    const totalSec = closing ? dur(6.15) : dur(3.06);
    const dest = this.acquireSpatialSlot('EXT', totalSec, 2, source, volumeScale, pan);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;

    if (this.m7Mode) {
      this.playM7DoorSequence(closing, dest, now, inv);
      return;
    }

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
        env.gain.linearRampToValueAtTime(0.115, t + dur(0.012));
        env.gain.setValueAtTime(0.102, t + dur(0.165));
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
        pneuG.gain.linearRampToValueAtTime(0.075, pneuStart + dur(0.025));
        pneuG.gain.exponentialRampToValueAtTime(0.001, pneuStart + dur(0.22));
        pneu.connect(pneuF);
        pneuF.connect(pneuG);
        pneuG.connect(dest);
        pneu.start(pneuStart);
        pneu.stop(pneuStart + dur(0.24));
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
      motorG.gain.linearRampToValueAtTime(0.052, mStart + dur(0.18));
      motorG.gain.setValueAtTime(0.044, mStart + dur(1.85));
      motorG.gain.exponentialRampToValueAtTime(0.001, mStart + dur(motorDur + 0.04));
      motor.connect(motorLP);
      motorLP.connect(motorG);
      motorG.connect(dest);
      motor.start(mStart);
      motor.stop(mStart + dur(motorDur + 0.06));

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
        railG.gain.linearRampToValueAtTime(0.028, mStart + dur(0.25));
        railG.gain.setValueAtTime(0.022, mStart + dur(1.8));
        railG.gain.exponentialRampToValueAtTime(0.001, mStart + dur(motorDur + 0.04));
        slideRail.connect(railF);
        railF.connect(railG);
        railG.connect(dest);
        slideRail.start(mStart);
        slideRail.stop(mStart + dur(motorDur + 0.06));
      }

      // 4) Accostage feutré des joints caoutchouc + double clic-clac du verrou électromécanique (4,35 s)
      const sealAt = now + 4.35 * inv;
      const sealThud = this.ctx.createOscillator();
      const sealThudG = this.ctx.createGain();
      sealThud.type = 'sine';
      sealThud.frequency.setValueAtTime(86, sealAt);
      sealThud.frequency.exponentialRampToValueAtTime(30, sealAt + dur(0.15));
      sealThudG.gain.setValueAtTime(0.17, sealAt);
      sealThudG.gain.exponentialRampToValueAtTime(0.001, sealAt + dur(0.17));
      sealThud.connect(sealThudG);
      sealThudG.connect(dest);
      sealThud.start(sealAt);
      sealThud.stop(sealAt + dur(0.19));

      if (this.noiseBuf) {
        const rubberBump = this.ctx.createBufferSource();
        rubberBump.buffer = this.noiseBuf;
        const rbF = this.ctx.createBiquadFilter();
        rbF.type = 'lowpass';
        rbF.frequency.value = 420;
        const rbG = this.ctx.createGain();
        rbG.gain.setValueAtTime(0.095, sealAt);
        rbG.gain.exponentialRampToValueAtTime(0.001, sealAt + dur(0.09));
        rubberBump.connect(rbF);
        rbF.connect(rbG);
        rbG.connect(dest);
        rubberBump.start(sealAt);
        rubberBump.stop(sealAt + dur(0.11));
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
        clG.gain.setValueAtTime(amp, ct);
        clG.gain.exponentialRampToValueAtTime(0.001, ct + dur(0.042));
        cl.connect(clF);
        clF.connect(clG);
        clG.connect(dest);
        cl.start(ct);
        cl.stop(ct + dur(0.05));
      }
    }
  }

  public playHarshForceCloseSound(volumeScale = 1.0, timeScale = 1.0, pan = 0, source?: AudioSourceSpec) {
    this.init();
    const ts = Math.max(1, Math.min(20, timeScale));
    const inv = 1 / ts;
    const dur = (sec: number) => Math.max(0.004, sec * inv);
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
  }

  public playCrashBoom(volumeScale = 1.0, pan = 0, source?: AudioSourceSpec) {
    this.init();
    const dest = this.acquireSpatialSlot('EXT', 1.48, 3, source, Math.max(0.1, Math.min(1.4, volumeScale)), pan);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;

    const subOsc = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(95, now);
    subOsc.frequency.exponentialRampToValueAtTime(18, now + 1.2);
    subGain.gain.setValueAtTime(0.85, now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 1.4);
    subOsc.connect(subGain);
    subGain.connect(dest);
    subOsc.start(now);
    subOsc.stop(now + 1.45);

    const metalOsc = this.ctx.createOscillator();
    const metalGain = this.ctx.createGain();
    const metalFilter = this.ctx.createBiquadFilter();
    metalOsc.type = 'sawtooth';
    metalFilter.type = 'bandpass';
    metalFilter.frequency.setValueAtTime(320, now);
    metalFilter.frequency.linearRampToValueAtTime(140, now + 0.6);
    metalFilter.Q.value = 3.5;
    metalOsc.frequency.setValueAtTime(185, now);
    metalOsc.frequency.exponentialRampToValueAtTime(45, now + 0.9);
    metalGain.gain.setValueAtTime(0.65, now);
    metalGain.gain.exponentialRampToValueAtTime(0.001, now + 1.1);
    metalOsc.connect(metalFilter);
    metalFilter.connect(metalGain);
    metalGain.connect(dest);
    metalOsc.start(now);
    metalOsc.stop(now + 1.15);

    if (this.noiseBuf) {
      const crashNoise = this.ctx.createBufferSource();
      crashNoise.buffer = this.noiseBuf;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2100, now);
      bp.frequency.exponentialRampToValueAtTime(800, now + 0.8);
      bp.Q.value = 1.4;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.72, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.95);
      crashNoise.connect(bp);
      bp.connect(ng);
      ng.connect(dest);
      crashNoise.start(now);
      crashNoise.stop(now + 1.0);
    }
  }

  public playEmergencyAlarm(source?: AudioSourceSpec) {
    this.init();
    const dest = this.acquireSpatialSlot('INT', 0.55, 3, source, 1.0, 0);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    for (let i = 0; i < 3; i++) {
      const start = now + i * 0.18;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(740, start);
      gain.gain.setValueAtTime(0.16, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.12);
      osc.connect(gain);
      gain.connect(dest);
      osc.start(start);
      osc.stop(start + 0.13);
    }
  }

  public playDoorBlockedBeep(volumeScale = 1.0, timeScale = 1.0, pan = 0, source?: AudioSourceSpec) {
    this.init();
    const ts = Math.max(1, Math.min(20, timeScale));
    const inv = 1 / ts;
    const dur = Math.max(0.005, 0.1 * inv);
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
    });
  }

  public playPassingWhoosh(relativeSpeedMs: number, volumeScale = 1.0, pan = 0, source?: AudioSourceSpec) {
    this.init();
    const dest = this.acquireSpatialSlot('EXT', 0.45, 2, source, volumeScale, pan);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const vol = Math.min(0.28, 0.08 + (relativeSpeedMs / 30) * 0.18);
    osc.type = 'sine';
    osc.frequency.setValueAtTime(165, now);
    osc.frequency.exponentialRampToValueAtTime(82, now + 0.38);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(vol, now + 0.1);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.44);
  }

  public playIdfmJingle(source?: AudioSourceSpec) {
    this.init();
    const bus: 'INT' | 'EXT' = source && source.kind === 'AMBIENT' ? 'EXT' : 'INT';
    const dest = this.acquireSpatialSlot(bus, 0.92, 3, source, 1.0, 0);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, idx) => {
      if (!this.ctx) return;
      const start = now + idx * 0.14;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.18, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.45);
      osc.connect(gain);
      gain.connect(dest);
      osc.start(start);
      osc.stop(start + 0.48);
    });
  }

  public playPowerToggle(poweringOn: boolean) {
    this.init();
    const dest = this.acquireSpatialSlot('INT', 0.92, 3);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;

    const clack = this.ctx.createOscillator();
    const clackG = this.ctx.createGain();
    clack.type = 'square';
    clack.frequency.setValueAtTime(poweringOn ? 160 : 120, now);
    clack.frequency.exponentialRampToValueAtTime(45, now + 0.08);
    clackG.gain.setValueAtTime(0.24, now);
    clackG.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    clack.connect(clackG);
    clackG.connect(dest);
    clack.start(now);
    clack.stop(now + 0.1);

    if (poweringOn) {
      const servo = this.ctx.createOscillator();
      const sg = this.ctx.createGain();
      servo.type = 'triangle';
      servo.frequency.setValueAtTime(220, now + 0.12);
      servo.frequency.linearRampToValueAtTime(340, now + 0.45);
      sg.gain.setValueAtTime(0.08, now + 0.12);
      sg.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
      servo.connect(sg);
      sg.connect(dest);
      servo.start(now + 0.12);
      servo.stop(now + 0.5);
    }

    const hum = this.ctx.createOscillator();
    const humG = this.ctx.createGain();
    hum.type = 'sine';
    if (poweringOn) {
      hum.frequency.setValueAtTime(110, now + 0.08);
      hum.frequency.exponentialRampToValueAtTime(400, now + 0.75);
      humG.gain.setValueAtTime(0.001, now + 0.08);
      humG.gain.linearRampToValueAtTime(0.14, now + 0.25);
      humG.gain.exponentialRampToValueAtTime(0.001, now + 0.88);
    } else {
      hum.frequency.setValueAtTime(380, now + 0.05);
      hum.frequency.exponentialRampToValueAtTime(68, now + 0.72);
      humG.gain.setValueAtTime(0.14, now + 0.05);
      humG.gain.exponentialRampToValueAtTime(0.001, now + 0.76);
    }
    hum.connect(humG);
    humG.connect(dest);
    hum.start(now + 0.05);
    hum.stop(now + 0.9);
  }

  public playCabDoor() {
    this.init();
    const dest = this.acquireSpatialSlot('INT', 0.15, 2);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(75, now + 0.12);
    gain.gain.setValueAtTime(0.2, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.14);
  }

  public playFootstep(surface: 'SALOON' | 'CONCRETE' | 'BALLAST' = 'CONCRETE') {
    const dest = this.acquireSpatialSlot(surface === 'SALOON' ? 'INT' : 'EXT', 0.07, 1);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    if (surface === 'SALOON') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(92 + Math.random() * 18, now);
      osc.frequency.exponentialRampToValueAtTime(36, now + 0.05);
      gain.gain.setValueAtTime(0.075, now);
    } else if (surface === 'BALLAST') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(195 + Math.random() * 45, now);
      osc.frequency.exponentialRampToValueAtTime(70, now + 0.05);
      gain.gain.setValueAtTime(0.1, now);
    } else {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(125 + Math.random() * 25, now);
      osc.frequency.exponentialRampToValueAtTime(46, now + 0.045);
      gain.gain.setValueAtTime(0.09, now);
    }
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.06);
  }

  public playRadioChirp(outbound = true) {
    this.init();
    const dest = this.acquireSpatialSlot('INT', 0.2, 2);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    const tones = outbound ? [1320, 1760] : [1760, 1480, 1975];
    tones.forEach((f, idx) => {
      if (!this.ctx) return;
      const t = now + idx * 0.055;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(0.11, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.048);
      osc.connect(g);
      g.connect(dest);
      osc.start(t);
      osc.stop(t + 0.052);
    });
  }

  public playVacmaWarning(urgent = false) {
    this.init();
    const dest = this.acquireSpatialSlot('INT', 0.2, 3);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = urgent ? 'sawtooth' : 'triangle';
    osc.frequency.setValueAtTime(urgent ? 1280 : 940, now);
    g.gain.setValueAtTime(urgent ? 0.14 : 0.08, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + (urgent ? 0.16 : 0.09));
    osc.connect(g);
    g.connect(dest);
    osc.start(now);
    osc.stop(now + 0.18);
  }

  public playVacmaAck() {
    this.init();
    const dest = this.acquireSpatialSlot('INT', 0.08, 3);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(640, now);
    osc.frequency.exponentialRampToValueAtTime(860, now + 0.05);
    g.gain.setValueAtTime(0.09, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    osc.connect(g);
    g.connect(dest);
    osc.start(now);
    osc.stop(now + 0.065);
  }

  public playEmergencySiren(volumeScale = 1.0, pan = 0, source?: AudioSourceSpec) {
    this.init();
    const dest = this.acquireSpatialSlot('EXT', 1.38, 2, source, volumeScale, pan);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    for (let i = 0; i < 4; i++) {
      const t = now + i * 0.34;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(i % 2 === 0 ? 435 : 580, t);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.11, t + 0.04);
      g.gain.exponentialRampToValueAtTime(0.002, t + 0.32);
      osc.connect(g);
      g.connect(dest);
      osc.start(t);
      osc.stop(t + 0.33);
    }
  }

  public playPrecisionStopChime() {
    this.init();
    const dest = this.acquireSpatialSlot('INT', 0.34, 2);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    [783.99, 1046.5].forEach((f, idx) => {
      if (!this.ctx) return;
      const t = now + idx * 0.09;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(0.1, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
      osc.connect(g);
      g.connect(dest);
      osc.start(t);
      osc.stop(t + 0.24);
    });
  }

  public playPassengerAlarmBuzzer(source?: AudioSourceSpec) {
    this.init();
    const dest = this.acquireSpatialSlot('INT', 0.62, 3, source, 1.0, 0);
    if (!this.ctx || !dest || this.muted) return;
    const now = this.ctx.currentTime;
    [0, 0.22, 0.44].forEach((off) => {
      if (!this.ctx) return;
      const t = now + off;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(1020, t);
      g.gain.setValueAtTime(0.11, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
      osc.connect(g);
      g.connect(dest);
      osc.start(t);
      osc.stop(t + 0.15);
    });
  }

  public speakAnnouncement(
    text: string,
    withJingle = true,
    forceRepeat = false,
    volumeScale = 1.0,
    source?: SpeechSourceSpec
  ) {
    let trimmed = text.trim();
    if (!trimmed) return;
    if (this.m7Mode) {
      trimmed = trimmed
        .replace(/\b(direction|vers)\s+La Courneuve\s*[–-]\s*8\s*Mai\s*1945\b/gi, '$1 La Courneuve')
        .replace(/\b(direction|vers)\s+Villejuif\s*[–-]\s*Louis\s*Aragon\b/gi, '$1 Villejuif')
        .replace(/\b(direction|vers)\s+Mairie\s+d['’]Ivry\b/gi, '$1 Ivry')
        .replace(/\bTerminus\s+La Courneuve\s*[–-]\s*8\s*Mai\s*1945\b/gi, 'Terminus La Courneuve')
        .replace(/\bTerminus\s+Villejuif\s*[–-]\s*Louis\s*Aragon\b/gi, 'Terminus Villejuif')
        .replace(/\bTerminus\s+Mairie\s+d['’]Ivry\b/gi, 'Terminus Ivry');
    }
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

      const finalVol = Math.max(0, Math.min(1, this.voiceVolume * evalScale * (next.source ? 1 : next.volumeScale)));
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
        const hasSpeechApi =
          typeof window !== 'undefined' &&
          'speechSynthesis' in window &&
          typeof SpeechSynthesisUtterance !== 'undefined';

        if (!hasSpeechApi) {
          const estMs = Math.max(450, Math.min(4500, next.text.length * 45));
          this.speechWatchdogTimer = setTimeout(finishCurrentAndAdvance, estMs);
          return;
        }

        try {
          const utter = new SpeechSynthesisUtterance(next.text);
          this.activeUtterance = utter;
          utter.lang = 'fr-FR';
          utter.rate = 0.98;
          utter.pitch = 1.04;
          utter.volume = finalVol;
          const voices = window.speechSynthesis.getVoices();
          const frVoice = voices.find((v) => v.lang.toLowerCase().startsWith('fr'));
          if (frVoice) utter.voice = frVoice;

          utter.onend = () => finishCurrentAndAdvance();
          utter.onerror = () => finishCurrentAndAdvance();

          // Sécurité WebView Android si onend ne remonte pas
          const watchdogMs = Math.max(4500, Math.min(18000, next.text.length * 95 + 2400));
          this.speechWatchdogTimer = setTimeout(finishCurrentAndAdvance, watchdogMs);

          window.speechSynthesis.speak(utter);
        } catch {
          finishCurrentAndAdvance();
        }
      };

      if (next.withJingle && this.ambientVolume > 0) {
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
        }, 560);
      } else {
        startSpeech();
      }
      return;
    }
  }

  public setM7Acoustics(opts: {
    enabled: boolean;
    variant?: 'CLASSIC_300HZ' | 'MICROPROCESSOR_HIGH';
    inTunnel?: boolean;
    compressorActive?: boolean;
    ventilationLevel?: number;
  }) {
    this.m7Mode = opts.enabled;
    if (opts.variant) this.m7AudioVariant = opts.variant;
    if (typeof opts.inTunnel === 'boolean') this.m7InTunnel = opts.inTunnel;
    if (typeof opts.compressorActive === 'boolean') this.m7CompressorActive = opts.compressorActive;
    if (typeof opts.ventilationLevel === 'number') {
      this.m7VentilationLevel = Math.max(0.15, Math.min(1, opts.ventilationLevel));
    }
    if (!opts.enabled && this.tunnelReverbGain && this.ctx) {
      this.tunnelReverbGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.12);
    }
  }

  public playM7AirBrakeRelease() {
    if (!this.ctx || !this.noiseBuf || !this.exteriorBus || this.muted || this.ambientVolume <= 0) {
      return;
    }
    try {
      const now = this.ctx.currentTime;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const filt = this.ctx.createBiquadFilter();
      filt.type = 'bandpass';
      filt.frequency.setValueAtTime(2400, now);
      filt.frequency.exponentialRampToValueAtTime(900, now + 0.45);
      filt.Q.value = 1.4;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.16, now + 0.04);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.52);
      src.connect(filt);
      filt.connect(g);
      g.connect(this.exteriorBus);
      src.start(now);
      src.stop(now + 0.55);
    } catch {
      // ignore transient audio errors
    }
  }

  /**
   * Séquence sonore authentique portes MF 77 (Métro de Paris Ligne 7) :
   * - Ouverture : déverrouillage pneumatique sec + souffle d'air + glissement lourd des vantaux
   * - Fermeture : ronfleur strident continu RATP (~425 Hz multi-harmonique vibrant) + fermeture pneumatique + claquement verrou
   */
  private playM7DoorSequence(closing: boolean, dest: AudioNode, now: number, inv: number) {
    if (!this.ctx) return;
    const d = (sec: number) => Math.max(0.004, sec * inv);

    if (!closing) {
      // Déverrouillage électropneumatique net
      const pop = this.ctx.createOscillator();
      const popG = this.ctx.createGain();
      pop.type = 'triangle';
      pop.frequency.setValueAtTime(168, now);
      pop.frequency.exponentialRampToValueAtTime(52, now + d(0.11));
      popG.gain.setValueAtTime(0.28, now);
      popG.gain.exponentialRampToValueAtTime(0.001, now + d(0.13));
      pop.connect(popG);
      popG.connect(dest);
      pop.start(now);
      pop.stop(now + d(0.14));

      // Purge d'air comprimé (7,5 bars)
      if (this.noiseBuf) {
        const hiss = this.ctx.createBufferSource();
        hiss.buffer = this.noiseBuf;
        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(2800, now + d(0.02));
        bp.frequency.exponentialRampToValueAtTime(1250, now + d(0.42));
        bp.Q.value = 1.25;
        const hg = this.ctx.createGain();
        hg.gain.setValueAtTime(0.001, now + d(0.02));
        hg.gain.linearRampToValueAtTime(0.19, now + d(0.06));
        hg.gain.exponentialRampToValueAtTime(0.001, now + d(0.46));
        hiss.connect(bp);
        bp.connect(hg);
        hg.connect(dest);
        hiss.start(now + d(0.02));
        hiss.stop(now + d(0.48));
      }

      // Glissement mécanique lourd dans les rails louvoyants-coulissants
      if (this.noiseBuf) {
        const roll = this.ctx.createBufferSource();
        roll.buffer = this.noiseBuf;
        const rf = this.ctx.createBiquadFilter();
        rf.type = 'bandpass';
        rf.frequency.setValueAtTime(520, now + d(0.09));
        rf.frequency.linearRampToValueAtTime(860, now + d(0.55));
        rf.frequency.linearRampToValueAtTime(420, now + d(1.35));
        rf.Q.value = 1.7;
        const rg = this.ctx.createGain();
        rg.gain.setValueAtTime(0.001, now + d(0.09));
        rg.gain.linearRampToValueAtTime(0.11, now + d(0.22));
        rg.gain.exponentialRampToValueAtTime(0.001, now + d(1.42));
        roll.connect(rf);
        rf.connect(rg);
        rg.connect(dest);
        roll.start(now + d(0.09));
        roll.stop(now + d(1.46));
      }

      // Butée de fin de course amortie
      const thud = this.ctx.createOscillator();
      const tg = this.ctx.createGain();
      thud.type = 'sine';
      thud.frequency.setValueAtTime(78, now + d(1.36));
      thud.frequency.exponentialRampToValueAtTime(34, now + d(1.52));
      tg.gain.setValueAtTime(0.18, now + d(1.36));
      tg.gain.exponentialRampToValueAtTime(0.001, now + d(1.55));
      thud.connect(tg);
      tg.connect(dest);
      thud.start(now + d(1.36));
      thud.stop(now + d(1.58));
      return;
    }

    // 1) L'emblématique RONFLEUR RATP continu (~2,15 s) du métro parisien MF 77
    const buzzDur = 2.15;
    const buzzBus = this.ctx.createGain();
    const buzzShape = this.ctx.createBiquadFilter();
    buzzShape.type = 'bandpass';
    buzzShape.frequency.value = 880;
    buzzShape.Q.value = 1.4;
    const buzzWarm = this.ctx.createBiquadFilter();
    buzzWarm.type = 'lowpass';
    buzzWarm.frequency.value = 2300;
    buzzBus.gain.setValueAtTime(0.001, now);
    buzzBus.gain.linearRampToValueAtTime(0.22, now + d(0.035));
    buzzBus.gain.setValueAtTime(0.2, now + d(buzzDur - 0.14));
    buzzBus.gain.exponentialRampToValueAtTime(0.001, now + d(buzzDur));

    buzzBus.connect(buzzShape);
    buzzBus.connect(buzzWarm);
    buzzShape.connect(dest);
    buzzWarm.connect(dest);

    const oscA = this.ctx.createOscillator();
    oscA.type = 'sawtooth';
    oscA.frequency.setValueAtTime(422, now);
    oscA.connect(buzzBus);

    const oscB = this.ctx.createOscillator();
    oscB.type = 'square';
    oscB.frequency.setValueAtTime(438, now);
    const oscBG = this.ctx.createGain();
    oscBG.gain.value = 0.58;
    oscB.connect(oscBG);
    oscBG.connect(buzzBus);

    const oscSub = this.ctx.createOscillator();
    oscSub.type = 'sawtooth';
    oscSub.frequency.setValueAtTime(211, now);
    const oscSubG = this.ctx.createGain();
    oscSubG.gain.value = 0.35;
    oscSub.connect(oscSubG);
    oscSubG.connect(buzzBus);

    // Modulation rugueuse type membrane électromagnétique (~26 Hz)
    const lfo = this.ctx.createOscillator();
    const lfoG = this.ctx.createGain();
    lfo.type = 'square';
    lfo.frequency.value = 27;
    lfoG.gain.value = 0.055;
    lfo.connect(lfoG);
    lfoG.connect(buzzBus.gain);

    oscA.start(now);
    oscB.start(now);
    oscSub.start(now);
    lfo.start(now);
    oscA.stop(now + d(buzzDur + 0.02));
    oscB.stop(now + d(buzzDur + 0.02));
    oscSub.stop(now + d(buzzDur + 0.02));
    lfo.stop(now + d(buzzDur + 0.02));

    // 2) Fermeture pneumatique LOURDE & réaliste (calibrée sur le volume du ronfleur — fini l'effet « tout doux » !)
    const closeStart = now + d(1.92);
    if (this.noiseBuf) {
      // Purge valve d'air comprimé franche
      const air = this.ctx.createBufferSource();
      air.buffer = this.noiseBuf;
      const af = this.ctx.createBiquadFilter();
      af.type = 'bandpass';
      af.frequency.setValueAtTime(2450, closeStart);
      af.frequency.exponentialRampToValueAtTime(920, closeStart + d(0.42));
      af.Q.value = 1.25;
      const ag = this.ctx.createGain();
      ag.gain.setValueAtTime(0.001, closeStart);
      ag.gain.linearRampToValueAtTime(0.44, closeStart + d(0.03));
      ag.gain.exponentialRampToValueAtTime(0.001, closeStart + d(0.48));
      air.connect(af);
      af.connect(ag);
      ag.connect(dest);
      air.start(closeStart);
      air.stop(closeStart + d(0.5));

      // Roulement mécanique lourd des rails bas (grave/médium vibrant)
      const slideLow = this.ctx.createBufferSource();
      slideLow.buffer = this.noiseBuf;
      const sfL = this.ctx.createBiquadFilter();
      sfL.type = 'bandpass';
      sfL.frequency.setValueAtTime(240, closeStart + d(0.08));
      sfL.frequency.linearRampToValueAtTime(380, closeStart + d(0.72));
      sfL.frequency.linearRampToValueAtTime(190, closeStart + d(1.38));
      sfL.Q.value = 1.4;
      const sgL = this.ctx.createGain();
      sgL.gain.setValueAtTime(0.001, closeStart + d(0.08));
      sgL.gain.linearRampToValueAtTime(0.38, closeStart + d(0.22));
      sgL.gain.setValueAtTime(0.34, closeStart + d(1.15));
      sgL.gain.exponentialRampToValueAtTime(0.001, closeStart + d(1.42));
      slideLow.connect(sfL);
      sfL.connect(sgL);
      sgL.connect(dest);
      slideLow.start(closeStart + d(0.08));
      slideLow.stop(closeStart + d(1.45));

      // Cliquetis galets métal dans le rail supérieur louvoyant
      const slideHi = this.ctx.createBufferSource();
      slideHi.buffer = this.noiseBuf;
      const sfH = this.ctx.createBiquadFilter();
      sfH.type = 'bandpass';
      sfH.frequency.setValueAtTime(880, closeStart + d(0.08));
      sfH.frequency.linearRampToValueAtTime(1420, closeStart + d(0.7));
      sfH.frequency.linearRampToValueAtTime(720, closeStart + d(1.38));
      sfH.Q.value = 2.0;
      const sgH = this.ctx.createGain();
      sgH.gain.setValueAtTime(0.001, closeStart + d(0.08));
      sgH.gain.linearRampToValueAtTime(0.28, closeStart + d(0.24));
      sgH.gain.exponentialRampToValueAtTime(0.001, closeStart + d(1.4));
      slideHi.connect(sfH);
      sfH.connect(sgH);
      sgH.connect(dest);
      slideHi.start(closeStart + d(0.08));
      slideHi.stop(closeStart + d(1.44));
    }

    // 3) CLAC-BOUM franc des vantaux MF 77 (impact caoutchouc + caisse qui résonne + double verrou acier)
    const slamAt = closeStart + d(1.36);
    const slam = this.ctx.createOscillator();
    const slamG = this.ctx.createGain();
    slam.type = 'triangle';
    slam.frequency.setValueAtTime(124, slamAt);
    slam.frequency.exponentialRampToValueAtTime(30, slamAt + d(0.22));
    slamG.gain.setValueAtTime(0.66, slamAt);
    slamG.gain.exponentialRampToValueAtTime(0.001, slamAt + d(0.26));
    slam.connect(slamG);
    slamG.connect(dest);
    slam.start(slamAt);
    slam.stop(slamAt + d(0.28));

    // Onde sub-grave de la tôle des portes louvoyantes-coulissantes
    const subSlam = this.ctx.createOscillator();
    const subG = this.ctx.createGain();
    subSlam.type = 'sine';
    subSlam.frequency.setValueAtTime(64, slamAt);
    subSlam.frequency.exponentialRampToValueAtTime(24, slamAt + d(0.28));
    subG.gain.setValueAtTime(0.55, slamAt);
    subG.gain.exponentialRampToValueAtTime(0.001, slamAt + d(0.32));
    subSlam.connect(subG);
    subG.connect(dest);
    subSlam.start(slamAt);
    subSlam.stop(slamAt + d(0.34));

    if (this.noiseBuf) {
      const rub = this.ctx.createBufferSource();
      rub.buffer = this.noiseBuf;
      const rf = this.ctx.createBiquadFilter();
      rf.type = 'lowpass';
      rf.frequency.value = 820;
      const rg = this.ctx.createGain();
      rg.gain.setValueAtTime(0.46, slamAt);
      rg.gain.exponentialRampToValueAtTime(0.001, slamAt + d(0.14));
      rub.connect(rf);
      rf.connect(rg);
      rg.connect(dest);
      rub.start(slamAt);
      rub.stop(slamAt + d(0.16));
    }

    for (const [off, f, a] of [
      [0.015, 1480, 0.28],
      [0.085, 960, 0.32],
    ] as const) {
      const lock = this.ctx.createOscillator();
      const lf = this.ctx.createBiquadFilter();
      const lg = this.ctx.createGain();
      lock.type = 'square';
      lock.frequency.setValueAtTime(f, slamAt + d(off));
      lock.frequency.exponentialRampToValueAtTime(f * 0.42, slamAt + d(off + 0.042));
      lf.type = 'bandpass';
      lf.frequency.value = f;
      lf.Q.value = 2.1;
      lg.gain.setValueAtTime(a, slamAt + d(off));
      lg.gain.exponentialRampToValueAtTime(0.001, slamAt + d(off + 0.055));
      lock.connect(lf);
      lf.connect(lg);
      lg.connect(dest);
      lock.start(slamAt + d(off));
      lock.stop(slamAt + d(off + 0.06));
    }
  }

  /**
   * Double choc authentique "clac-clac" d'essieux sur joints de rail 18 m (ou cœur d'aiguille).
   */
  public playM7RailJoint(speedRatio: number, isTurnout = false) {
    if (!this.ctx || !this.exteriorBus || this.muted || this.ambientVolume <= 0) return;
    try {
      const sr = Math.max(0.15, Math.min(1.2, speedRatio));
      const now = this.ctx.currentTime;
      const spacing = Math.max(0.045, 0.16 - sr * 0.095);
      const gainScale = (isTurnout ? 0.24 : 0.14) * (0.45 + sr * 0.65);

      for (const dt of [0, spacing, ...(isTurnout ? [spacing * 2.15] : [])]) {
        const t = now + dt;
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(isTurnout ? 138 : 112, t);
        osc.frequency.exponentialRampToValueAtTime(34, t + 0.068);
        g.gain.setValueAtTime(gainScale, t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.085);
        osc.connect(g);
        g.connect(this.exteriorBus);
        osc.start(t);
        osc.stop(t + 0.095);

        if (this.noiseBuf) {
          const cl = this.ctx.createBufferSource();
          cl.buffer = this.noiseBuf;
          const bp = this.ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.value = isTurnout ? 980 : 720;
          bp.Q.value = 1.8;
          const cg = this.ctx.createGain();
          cg.gain.setValueAtTime(gainScale * 0.65, t);
          cg.gain.exponentialRampToValueAtTime(0.0001, t + 0.055);
          cl.connect(bp);
          bp.connect(cg);
          cg.connect(this.exteriorBus);
          cl.start(t);
          cl.stop(t + 0.065);
        }
      }
    } catch {
      // ignore transient audio errors
    }
  }

  private lastFlangeTime = 0;

  /**
   * Crissement métallique boudin de roue / rail dans les courbes serrées du tunnel.
   */
  public playM7FlangeSqueal(intensity: number) {
    if (!this.ctx || !this.exteriorBus || this.muted || this.ambientVolume <= 0) return;
    const now = this.ctx.currentTime;
    if (now - this.lastFlangeTime < 0.72) return;
    this.lastFlangeTime = now;
    const lvl = Math.max(0.02, Math.min(0.11, intensity * 0.085));
    try {
      const osc = this.ctx.createOscillator();
      const f = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      const base = 2480 + Math.random() * 420;
      osc.frequency.setValueAtTime(base, now);
      osc.frequency.linearRampToValueAtTime(base + 190, now + 0.25);
      osc.frequency.linearRampToValueAtTime(base - 110, now + 0.62);
      f.type = 'bandpass';
      f.frequency.value = base;
      f.Q.value = 9.0;
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(lvl, now + 0.14);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.68);
      osc.connect(f);
      f.connect(g);
      g.connect(this.exteriorBus);
      osc.start(now);
      osc.stop(now + 0.7);
    } catch {
      // ignore transient audio errors
    }
  }

  private playM7CompressorPulse() {
    if (!this.ctx || !this.exteriorBus) return;
    try {
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(52, now);
      osc.frequency.linearRampToValueAtTime(46, now + 0.36);
      const filt = this.ctx.createBiquadFilter();
      filt.type = 'lowpass';
      filt.frequency.value = 180;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.068, now + 0.05);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.42);
      osc.connect(filt);
      filt.connect(g);
      g.connect(this.exteriorBus);
      osc.start(now);
      osc.stop(now + 0.45);
    } catch {
      // ignore transient audio errors
    }
  }
}

export const audioEngine = new TramAudioEngine();
