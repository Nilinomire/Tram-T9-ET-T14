/**
 * Moteur audio procédural Web Audio API + Annonces vocales françaises (Web Speech API)
 * Zéro dépendance externe, compatible PWA hors-ligne et mobile Android.
 */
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
  private noiseBuf: AudioBuffer | null = null;
  private readonly maxActiveVoices = 14;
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

  // Ambiance extérieure quai / ville / circulation
  private platformAmbientGain: GainNode | null = null;
  private platformAmbientFilter: BiquadFilterNode | null = null;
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
  private speechQueue: Array<{ text: string; withJingle: boolean; volumeScale: number }> = [];
  private isSpeaking = false;
  private speechWatchdogTimer: ReturnType<typeof setTimeout> | null = null;
  private speechDelayTimer: ReturnType<typeof setTimeout> | null = null;
  private activeUtterance: SpeechSynthesisUtterance | null = null;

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

      // 13. Ambiance extérieure quai & voirie (vent léger + rumeur urbaine/circulation)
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

      const trafSrc = ctx.createBufferSource();
      trafSrc.buffer = noiseBuf;
      trafSrc.loop = true;
      const trafFilter = ctx.createBiquadFilter();
      trafFilter.type = 'lowpass';
      trafFilter.frequency.value = 260;
      const trafGain = ctx.createGain();
      trafGain.gain.value = 0;
      trafSrc.connect(trafFilter);
      trafFilter.connect(trafGain);
      trafGain.connect(extFilter);
      trafSrc.start();
      this.platformTrafficFilter = trafFilter;
      this.platformTrafficGain = trafGain;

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
      isRuralLine: boolean;
      exteriorTrafficFactor?: number;
    }
  ) {
    if (!this.initialized || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const ext = Math.max(0, Math.min(1, externalScale));
    const clampedPan = Math.max(-1, Math.min(1, pan));

    if (paused) {
      this.inverterGain?.gain.setTargetAtTime(0, now, 0.08);
      this.auxHumGain?.gain.setTargetAtTime(0, now, 0.08);
      this.motorHumGain?.gain.setTargetAtTime(0, now, 0.08);
      this.railNoiseGain?.gain.setTargetAtTime(0, now, 0.08);
      this.windNoiseGain?.gain.setTargetAtTime(0, now, 0.08);
      this.windowRattleGain?.gain.setTargetAtTime(0, now, 0.08);
      this.sandNoiseGain?.gain.setTargetAtTime(0, now, 0.08);
      this.curveRumbleGain?.gain.setTargetAtTime(0, now, 0.08);
      this.curveRubGain?.gain.setTargetAtTime(0, now, 0.08);
      this.curveFlangeGain?.gain.setTargetAtTime(0, now, 0.08);
      this.brakeGroanGain?.gain.setTargetAtTime(0, now, 0.08);
      this.rainGain?.gain.setTargetAtTime(0, now, 0.08);
      this.passengerMurmurGain?.gain.setTargetAtTime(0, now, 0.08);
      this.platformAmbientGain?.gain.setTargetAtTime(0, now, 0.08);
      this.platformTrafficGain?.gain.setTargetAtTime(0, now, 0.08);
      return;
    }

    const doorsOpen = interior?.doorsOpen ?? false;
    const insideSaloon = interior?.insideSaloon ?? false;
    const walkingOutside = interior?.walkingOutside ?? false;

    // Séparation acoustique Intérieur rame vs Extérieur / Quai :
    // Hors du tram, les sons propres à la caisse (onduleur, ventilation, vibrations vitres, murmure intérieur)
    // sont fortement atténués et filtrés au profit de l'ambiance quai/environnement.
    const intBusTarget = walkingOutside ? (doorsOpen ? 0.22 : 0.055) : insideSaloon ? 1.05 : 1.0;
    const intCutTarget = walkingOutside ? (doorsOpen ? 4200 : 1200) : insideSaloon ? 15500 : 18000;
    const extBusTarget = walkingOutside ? 1.0 : doorsOpen ? 0.72 : 0.44;
    const extCutTarget = walkingOutside ? 18000 : doorsOpen ? 9200 : 2850;
    this.interiorBus?.gain.setTargetAtTime(intBusTarget, now, 0.08);
    this.interiorFilter?.frequency.setTargetAtTime(intCutTarget, now, 0.08);
    this.exteriorBus?.gain.setTargetAtTime(extBusTarget, now, 0.08);
    this.exteriorFilter?.frequency.setTargetAtTime(extCutTarget, now, 0.08);
    this.intPanNode?.pan.setTargetAtTime(walkingOutside ? clampedPan : 0, now, 0.05);
    this.extPanNode?.pan.setTargetAtTime(walkingOutside ? clampedPan : 0, now, 0.05);

    // Ambiance quai & environnement (nettement présente quand la caméra est à l'extérieur)
    const stDist = env?.nearestStationDistM ?? 150;
    const nearStationFactor = Math.max(0, 1 - stDist / 75);
    const isRural = Boolean(env?.isRuralLine);
    const envVisScale = walkingOutside ? 1.0 : doorsOpen ? 0.62 : 0.22;
    const ambTarget = ((isRural ? 0.042 : 0.048) + nearStationFactor * 0.036) * envVisScale;
    const trafTarget =
      ((isRural ? 0.016 : 0.046) * (env?.exteriorTrafficFactor ?? 1) + nearStationFactor * (isRural ? 0.012 : 0.032)) *
      envVisScale;
    this.platformAmbientFilter?.frequency.setTargetAtTime(isRural ? 720 : 480, now, 0.25);
    this.platformAmbientGain?.gain.setTargetAtTime(ambTarget, now, 0.2);
    this.platformTrafficFilter?.frequency.setTargetAtTime(isRural ? 190 : 290, now, 0.25);
    this.platformTrafficGain?.gain.setTargetAtTime(trafTarget, now, 0.2);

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
    this.inverterOsc1?.frequency.setTargetAtTime(baseFreq, now, 0.06);
    this.inverterOsc2?.frequency.setTargetAtTime(baseFreq * 2.01, now, 0.06);
    const invPowerLoad = 0.022 + powerRatio * 0.075;
    const invVol =
      powered && (speedKmh > 0.25 || powerRatio > 0.12)
        ? invPowerLoad * Math.min(1, speedKmh / 10 + 0.3) * ext
        : 0;
    this.inverterGain?.gain.setTargetAtTime(invVol, now, 0.08);

    // 2. Bourdonnement profond du moteur de traction Citadis (bus intérieur)
    const motorFreq = 54 + speedRatio * 74 + powerRatio * 26;
    this.motorHumOsc?.frequency.setTargetAtTime(powered ? motorFreq : 42, now, 0.07);
    this.motorHumSubOsc?.frequency.setTargetAtTime(powered ? motorFreq * 0.72 : 34, now, 0.07);
    this.motorHumFilter?.frequency.setTargetAtTime(210 + powerRatio * 290 + speedRatio * 120, now, 0.08);
    const motorGainTarget = powered
      ? (speedKmh > 0.15 || powerRatio > 0.06
          ? 0.024 + powerRatio * 0.105 + speedRatio * 0.022
          : 0.015) * ext
      : 0;
    this.motorHumGain?.gain.setTargetAtTime(motorGainTarget, now, 0.09);

    // 3. Ventilation / convertisseur statique cabine (bus intérieur)
    this.auxHumOsc?.frequency.setTargetAtTime(powered ? 98 : 40, now, 0.2);
    this.auxHumGain?.gain.setTargetAtTime(powered ? 0.016 * ext : 0, now, 0.25);

    // 4. Roulement acier sur rail (bus extérieur)
    const railVol =
      speedKmh > 0.5 ? Math.min(0.28, (speedKmh / 70) * 0.23 + (isSliding ? 0.11 : 0)) * ext : 0;
    this.railNoiseGain?.gain.setTargetAtTime(railVol, now, 0.08);
    this.railFilter?.frequency.setTargetAtTime(
      220 + speedRatio * 760 + (isSliding ? 460 : 0),
      now,
      0.08
    );

    // 5. Souffle aérodynamique > 26 km/h (bus extérieur)
    const windVol = speedKmh > 26 ? Math.min(0.11, ((speedKmh - 26) / 45) * 0.11) * ext : 0;
    this.windNoiseGain?.gain.setTargetAtTime(windVol, now, 0.12);
    this.windFilter?.frequency.setTargetAtTime(480 + speedRatio * 640, now, 0.12);

    // 6. Cliquetis continus & micro-vibrations des vitres (bus intérieur)
    const rattleRatio = speedKmh > 16 ? Math.min(1, (speedKmh - 16) / 52) : 0;
    const rattlePulse = 0.72 + 0.28 * Math.sin(s * 2.4);
    this.windowRattleFilter?.frequency.setTargetAtTime(2150 + rattleRatio * 780, now, 0.1);
    this.windowRattleGain?.gain.setTargetAtTime(
      rattleRatio > 0 ? (0.008 + rattleRatio * 0.036) * rattlePulse * ext : 0,
      now,
      0.09
    );

    if (!walkingOutside && ext > 0.08 && speedKmh > 20 && Math.abs(s - this.lastRattleS) >= this.nextRattleSpacingM) {
      this.lastRattleS = s;
      this.nextRattleSpacingM = Math.max(4.5, 13 - rattleRatio * 7.5 + Math.random() * 5);
      this.playWindowRattleTick((0.02 + rattleRatio * 0.052) * ext);
    }

    // Sablière active (bus extérieur)
    const sandVol = sandingActive && speedKmh > 0.3 ? 0.065 * ext : 0;
    this.sandNoiseGain?.gain.setTargetAtTime(sandVol, now, 0.06);

    // Frottement bogie & boudin en courbe (bus extérieur)
    const inCurve = curvatureAbs > 0.00075 && speedKmh > 3;
    const curveRatio = inCurve ? Math.min(1, (curvatureAbs - 0.00075) / 0.003) : 0;
    const wetLubrication = Math.max(0.28, 1 - rainIntensity * 0.68);
    const curveSpeedFactor = Math.min(1, speedKmh / 22);
    const stickSlipPulse = 0.58 + 0.42 * Math.sin(s * 0.72) * Math.cos(s * 0.31);

    this.curveRumbleFilter?.frequency.setTargetAtTime(115 + speedRatio * 95 + curveRatio * 45, now, 0.12);
    this.curveRumbleGain?.gain.setTargetAtTime(
      inCurve ? (0.025 + curveRatio * 0.085) * curveSpeedFactor * ext : 0,
      now,
      0.12
    );

    this.curveRubFilter?.frequency.setTargetAtTime(
      460 + speedRatio * 240 + Math.sin(s * 0.27) * 55,
      now,
      0.1
    );
    this.curveRubGain?.gain.setTargetAtTime(
      inCurve ? (0.015 + curveRatio * 0.055) * curveSpeedFactor * stickSlipPulse * ext : 0,
      now,
      0.11
    );

    const flangeActive = curvatureAbs > 0.0022 && speedKmh > 10;
    this.curveFlangeFilter?.frequency.setTargetAtTime(
      980 + curveRatio * 340 + Math.sin(s * 0.38) * 95,
      now,
      0.1
    );
    this.curveFlangeGain?.gain.setTargetAtTime(
      flangeActive
        ? Math.min(0.032, (curvatureAbs - 0.0022) * 14 * curveSpeedFactor * wetLubrication * stickSlipPulse) * ext
        : 0,
      now,
      0.12
    );

    // Frottement disques de frein à basse vitesse (bus extérieur)
    const brakeVol =
      throttle < -0.15 && speedKmh > 0.4 && speedKmh < 7.5
        ? 0.032 * (1 - speedKmh / 8) * ext
        : 0;
    this.brakeGroanOsc?.frequency.setTargetAtTime(110 + speedKmh * 6, now, 0.06);
    this.brakeGroanGain?.gain.setTargetAtTime(brakeVol, now, 0.06);

    // Pluie (toujours audible en extérieur)
    this.rainGain?.gain.setTargetAtTime(rainIntensity * (walkingOutside ? 0.11 : 0.075), now, 0.2);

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
      (paxCount >= 5
        ? (0.014 + Math.pow(crowdRatio, 0.82) * 0.115) * listenerScale
        : doorsOpen && !walkingOutside
          ? 0.012
          : 0) * ext;
    this.passengerMurmurLowFilter?.frequency.setTargetAtTime(380 + crowdRatio * 70, now, 0.3);
    this.passengerMurmurMidFilter?.frequency.setTargetAtTime(
      1080 + crowdRatio * 240 + (doorsOpen ? 120 : 0),
      now,
      0.3
    );
    this.passengerLfo1?.frequency.setTargetAtTime(0.18 + crowdRatio * 0.18, now, 0.5);
    this.passengerLfo2?.frequency.setTargetAtTime(0.32 + crowdRatio * 0.24, now, 0.5);
    this.passengerMurmurGain?.gain.setTargetAtTime(murmurBase, now, 0.28);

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

  private playBogieJoint(volume: number, pan = 0) {
    const dest = this.getExtTarget(pan);
    if (!this.ctx || !dest || this.muted || !this.canSpawnVoice(0.15, 1)) return;
    const now = this.ctx.currentTime;
    [0, 0.085].forEach((off, idx) => {
      if (!this.ctx) return;
      const t = now + off;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(idx === 0 ? 118 : 104, t);
      osc.frequency.exponentialRampToValueAtTime(44, t + 0.045);
      gain.gain.setValueAtTime(volume * (idx === 0 ? 1 : 0.8), t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.055);
      osc.connect(gain);
      gain.connect(dest);
      osc.start(t);
      osc.stop(t + 0.06);
    });
  }

  public playTurnoutClatter(speedKmh = 20, isTrackChange = true, volumeScale = 1.0, pan = 0) {
    this.init();
    const dest = this.getExtTarget(pan);
    if (!this.ctx || !dest || this.muted || volumeScale <= 0.02 || !this.canSpawnVoice(0.65, 2)) return;
    const sc = Math.max(0.02, Math.min(1, volumeScale));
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
      thumpG.gain.setValueAtTime((isTrackChange ? 0.21 : 0.16) * sc, t);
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
      ringG.gain.setValueAtTime(0.055 * sc, t);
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
      ng.gain.linearRampToValueAtTime((isTrackChange ? 0.085 : 0.055) * sc, now + 0.04);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.36);
      src.connect(bp);
      bp.connect(ng);
      ng.connect(dest);
      src.start(now);
      src.stop(now + 0.38);
    }

    this.playWindowRattleTick(0.045 * sc);
  }

  public playCrossingClack(
    speedKmh = 20,
    kind: 'SWITCH' | 'CROSSING' | 'DOUBLE_TRACK' = 'SWITCH',
    volumeScale = 1.0,
    pan = 0
  ) {
    if (kind === 'SWITCH' || kind === 'DOUBLE_TRACK') {
      this.playTurnoutClatter(speedKmh, kind === 'DOUBLE_TRACK', volumeScale, pan);
      return;
    }
    this.init();
    const dest = this.getExtTarget(pan);
    if (!this.ctx || !dest || this.muted || volumeScale <= 0.02 || !this.canSpawnVoice(0.55, 2)) return;
    const sc = Math.max(0.02, Math.min(1, volumeScale));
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
      thumpG.gain.setValueAtTime(0.19 * sc, t);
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
      clackG.gain.setValueAtTime(0.068 * sc, t);
      clackG.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
      clack.connect(clackG);
      clackG.connect(dest);
      clack.start(t);
      clack.stop(t + 0.064);
    }

    this.playWindowRattleTick(0.036 * sc);
  }

  public playSwitchMotorThrow(volumeScale = 1.0, pan = 0) {
    this.init();
    const dest = this.getExtTarget(pan);
    if (!this.ctx || !dest || this.muted || volumeScale <= 0.02 || !this.canSpawnVoice(0.14, 1)) return;
    const sc = Math.max(0.02, Math.min(1, volumeScale));
    const now = this.ctx.currentTime;
    const clack = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    clack.type = 'square';
    clack.frequency.setValueAtTime(280, now);
    clack.frequency.exponentialRampToValueAtTime(88, now + 0.09);
    g.gain.setValueAtTime(0.11 * sc, now);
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

  public playParkingBrakeRelease(volumeScale = 1.0, pan = 0) {
    this.init();
    const dest = this.getExtTarget(pan);
    if (!this.ctx || !dest || this.muted || volumeScale <= 0.02 || !this.canSpawnVoice(0.26, 2)) return;
    const sc = Math.max(0.02, Math.min(1, volumeScale));
    const now = this.ctx.currentTime;
    if (this.noiseBuf) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 2100;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.14 * sc, now);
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
    cg.gain.setValueAtTime(0.14 * sc, now);
    cg.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    clunk.connect(cg);
    cg.connect(dest);
    clunk.start(now);
    clunk.stop(now + 0.09);
  }

  public playBrakeStopSqueak(volumeScale = 1.0, pan = 0) {
    const dest = this.getExtTarget(pan);
    if (!this.ctx || !dest || this.muted || volumeScale <= 0.02 || !this.canSpawnVoice(0.25, 2)) return;
    const sc = Math.max(0.02, Math.min(1, volumeScale));
    const now = this.ctx.currentTime;
    const squeak = this.ctx.createOscillator();
    const sg = this.ctx.createGain();
    squeak.type = 'sine';
    squeak.frequency.setValueAtTime(1480, now);
    squeak.frequency.exponentialRampToValueAtTime(1120, now + 0.16);
    sg.gain.setValueAtTime(0.001, now);
    sg.gain.linearRampToValueAtTime(0.032 * sc, now + 0.03);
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
    lg.gain.setValueAtTime(0.11 * sc, now + 0.14);
    lg.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    lock.connect(lg);
    lg.connect(dest);
    lock.start(now + 0.14);
    lock.stop(now + 0.24);
  }

  public playWheelSlipChirp(volumeScale = 1.0, pan = 0) {
    const dest = this.getExtTarget(pan);
    if (!this.ctx || !dest || this.muted || volumeScale <= 0.02 || !this.canSpawnVoice(0.2, 2)) return;
    const sc = Math.max(0.02, Math.min(1, volumeScale));
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(420, now);
    osc.frequency.linearRampToValueAtTime(640, now + 0.09);
    osc.frequency.linearRampToValueAtTime(360, now + 0.16);
    gain.gain.setValueAtTime(0.055 * sc, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.19);
  }

  public playSacDetectionPing() {
    const dest = this.getIntTarget(0);
    if (!this.ctx || !dest || this.muted || !this.canSpawnVoice(0.08, 2)) return;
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
    const dest = this.getIntTarget(0);
    if (!this.ctx || !dest || this.muted || !this.canSpawnVoice(0.18, 2)) return;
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
    const dest = this.getIntTarget(0);
    if (!this.ctx || !dest || this.muted || !this.canSpawnVoice(0.09, 2)) return;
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

  public playSaeivDepartureBeep(volumeScale = 1.0, pan = 0) {
    this.init();
    const dest = this.getIntTarget(pan);
    if (!this.ctx || !dest || this.muted || volumeScale <= 0.02 || !this.canSpawnVoice(0.42, 3)) return;
    const sc = Math.max(0.02, Math.min(1, volumeScale));
    const now = this.ctx.currentTime;
    [587.33, 880, 1174.66].forEach((f, idx) => {
      if (!this.ctx) return;
      const t = now + idx * 0.09;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t);
      gain.gain.setValueAtTime(0.14 * sc, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
      osc.connect(gain);
      gain.connect(dest);
      osc.start(t);
      osc.stop(t + 0.27);
    });
  }

  public playThunderClap() {
    const dest = this.getExtTarget(0);
    if (!this.ctx || !dest || this.muted || !this.noiseBuf || !this.canSpawnVoice(1.9, 1)) return;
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
    const dest = this.getExtTarget(0);
    if (!this.ctx || !dest || this.muted || !this.noiseBuf || !this.canSpawnVoice(2.3, 1)) return;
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

  public playCatenarySectionClick(volumeScale = 1.0) {
    if (!this.ctx || !this.masterGain || this.muted || volumeScale <= 0.02) return;
    const sc = Math.max(0.02, Math.min(1, volumeScale));
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(240, now);
    osc.frequency.exponentialRampToValueAtTime(65, now + 0.045);
    gain.gain.setValueAtTime(0.12 * sc, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.06);
  }

  public playBreakerTrip(volumeScale = 1.0) {
    this.init();
    if (!this.ctx || !this.masterGain || this.muted || volumeScale <= 0.02) return;
    const sc = Math.max(0.02, Math.min(1, volumeScale));
    const now = this.ctx.currentTime;
    const clack = this.ctx.createOscillator();
    const clackGain = this.ctx.createGain();
    clack.type = 'sawtooth';
    clack.frequency.setValueAtTime(320, now);
    clack.frequency.exponentialRampToValueAtTime(48, now + 0.14);
    clackGain.gain.setValueAtTime(0.28 * sc, now);
    clackGain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    clack.connect(clackGain);
    clackGain.connect(this.masterGain);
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
      ag.gain.setValueAtTime(0.18 * sc, now);
      ag.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      arc.connect(bp);
      bp.connect(ag);
      ag.connect(this.masterGain);
      arc.start(now);
      arc.stop(now + 0.1);
    }
  }

  public playBreakerClose() {
    this.init();
    if (!this.ctx || !this.masterGain || this.muted) return;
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
    g.connect(this.masterGain);
    thud.start(now);
    thud.stop(now + 0.15);
  }

  public playTrackBrakeClamp(volumeScale = 1.0) {
    this.init();
    if (!this.ctx || !this.masterGain || this.muted || volumeScale <= 0.02) return;
    const sc = Math.max(0.02, Math.min(1, volumeScale));
    const now = this.ctx.currentTime;
    [0, 0.035].forEach((off, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const t = now + off;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(idx === 0 ? 155 : 112, t);
      osc.frequency.exponentialRampToValueAtTime(42, t + 0.11);
      g.gain.setValueAtTime(0.26 * sc, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.13);
    });
  }

  public playPassingTramWhoosh(relativeSpeedKmh = 60, volumeScale = 1.0, pan = 0) {
    this.init();
    const dest = this.getExtTarget(pan);
    if (!this.ctx || !dest || !this.noiseBuf || this.muted || volumeScale <= 0.02 || !this.canSpawnVoice(0.8, 2)) return;
    const sc = Math.max(0.02, Math.min(1, volumeScale));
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
    g.gain.linearRampToValueAtTime(0.16 * intensity * sc, now + 0.18);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.78);
    src.connect(bp);
    bp.connect(g);
    g.connect(dest);
    src.start(now);
    src.stop(now + 0.8);
  }

  public playSeatSwivel() {
    this.init();
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(160, now);
    osc.frequency.exponentialRampToValueAtTime(60, now + 0.14);
    gain.gain.setValueAtTime(0.16, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
    osc.connect(gain);
    gain.connect(this.masterGain);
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

  public playGong(volumeScale = 1.0, pan = 0) {
    this.init();
    const dest = this.getExtTarget(pan);
    if (!this.ctx || !dest || this.muted || volumeScale <= 0.02 || !this.canSpawnVoice(1.2, 3)) return;
    const sc = Math.max(0.02, Math.min(1, volumeScale));
    const now = this.ctx.currentTime;

    if (this.gongSampleBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.gongSampleBuffer;
      src.playbackRate.value = 0.994 + Math.random() * 0.012;

      const bodyFilter = this.ctx.createBiquadFilter();
      bodyFilter.type = 'lowpass';
      bodyFilter.frequency.value = 5400;

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.68 * sc, now);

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
    gain.gain.setValueAtTime(0.24 * sc, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.58);
  }

  public playHorn(volumeScale = 1.0, pan = 0) {
    this.init();
    const dest = this.getExtTarget(pan);
    if (!this.ctx || !dest || this.muted || volumeScale <= 0.02 || !this.canSpawnVoice(0.5, 3)) return;
    const sc = Math.max(0.02, Math.min(1, volumeScale));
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
      gain.gain.setValueAtTime(0.24 * sc, now);
      gain.gain.setValueAtTime(0.22 * sc, now + 0.35);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(dest);
      osc.start(now);
      osc.stop(now + 0.5);
    });
  }

  public playSncfHorn(volumeScale = 1.0, pan = 0) {
    this.init();
    const dest = this.getExtTarget(pan);
    if (!this.ctx || !dest || this.muted || volumeScale <= 0.02 || !this.canSpawnVoice(0.65, 3)) return;
    const sc = Math.max(0.02, Math.min(1, volumeScale));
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
      gain.gain.linearRampToValueAtTime(0.2 * sc, now + 0.035);
      gain.gain.setValueAtTime(0.18 * sc, now + 0.42);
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

  public playLevelCrossingBell(volumeScale = 1.0, pan = 0) {
    this.init();
    const dest = this.getExtTarget(pan);
    if (!this.ctx || !dest || this.muted || volumeScale <= 0.025 || !this.canSpawnVoice(0.55, 2)) return;
    const sc = Math.max(0.02, Math.min(1, volumeScale));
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
        const amp = (idx === 0 ? 0.14 : idx === 1 ? 0.08 : 0.04) * sc;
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

  public playDoorChime(closing: boolean, volumeScale = 1.0, timeScale = 1.0, pan = 0) {
    this.init();
    const dest = this.getExtTarget(pan);
    if (!this.ctx || !dest || this.muted || volumeScale <= 0.02 || !this.canSpawnVoice(1.8, 2)) return;
    const sc = Math.max(0.02, Math.min(1, volumeScale));
    const ts = Math.max(1, Math.min(20, timeScale));
    const inv = 1 / ts;
    const dur = (sec: number) => Math.max(0.004, sec * inv);
    const now = this.ctx.currentTime;

    if (!closing) {
      const latch = this.ctx.createOscillator();
      const latchG = this.ctx.createGain();
      latch.type = 'triangle';
      latch.frequency.setValueAtTime(210, now);
      latch.frequency.exponentialRampToValueAtTime(68, now + dur(0.09));
      latchG.gain.setValueAtTime(0.2 * sc, now);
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
        hg.gain.setValueAtTime(0.08 * sc, hStart);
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
      motorG.gain.linearRampToValueAtTime(0.075 * sc, now + dur(0.35));
      motorG.gain.setValueAtTime(0.068 * sc, now + dur(2.45));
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
      creakG.gain.linearRampToValueAtTime(0.018 * sc, now + dur(1.05));
      creakG.gain.linearRampToValueAtTime(0.012 * sc, now + dur(1.65));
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
      endG.gain.setValueAtTime(0.095 * sc, eStart);
      endG.gain.exponentialRampToValueAtTime(0.001, now + dur(3.02));
      endStop.connect(endG);
      endG.connect(dest);
      endStop.start(eStart);
      endStop.stop(now + dur(3.04));
    } else {
      const chimeBus = this.ctx.createBiquadFilter();
      chimeBus.type = 'lowpass';
      chimeBus.frequency.value = 1750;
      chimeBus.Q.value = 0.7;
      chimeBus.connect(dest);

      const pulses = 8;
      for (let i = 0; i < pulses; i++) {
        const t = now + i * (0.36 * inv);
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(739.99, t);
        osc.frequency.setValueAtTime(587.33, t + dur(0.12));
        gain.gain.setValueAtTime(0.001, t);
        gain.gain.linearRampToValueAtTime(0.095 * sc, t + dur(0.025));
        gain.gain.linearRampToValueAtTime(0.072 * sc, t + dur(0.18));
        gain.gain.exponentialRampToValueAtTime(0.001, t + dur(0.285));
        osc.connect(gain);
        gain.connect(chimeBus);
        osc.start(t);
        osc.stop(t + dur(0.305));
      }

      const motor = this.ctx.createOscillator();
      const motorG = this.ctx.createGain();
      motor.type = 'triangle';
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 260;
      const mStart = now + 3.0 * inv;
      motor.frequency.setValueAtTime(135, mStart);
      motor.frequency.linearRampToValueAtTime(96, mStart + dur(2.92));
      motorG.gain.setValueAtTime(0.001, mStart);
      motorG.gain.linearRampToValueAtTime(0.045 * sc, mStart + dur(0.28));
      motorG.gain.setValueAtTime(0.038 * sc, mStart + dur(2.6));
      motorG.gain.exponentialRampToValueAtTime(0.001, mStart + dur(2.95));
      motor.connect(filter);
      filter.connect(motorG);
      motorG.connect(dest);
      motor.start(mStart);
      motor.stop(mStart + dur(2.96));

      if (this.noiseBuf) {
        const slideAir = this.ctx.createBufferSource();
        slideAir.buffer = this.noiseBuf;
        const airFilter = this.ctx.createBiquadFilter();
        airFilter.type = 'bandpass';
        airFilter.frequency.value = 980;
        airFilter.Q.value = 1.2;
        const airG = this.ctx.createGain();
        airG.gain.setValueAtTime(0.001, mStart);
        airG.gain.linearRampToValueAtTime(0.022 * sc, mStart + dur(0.45));
        airG.gain.linearRampToValueAtTime(0.016 * sc, mStart + dur(2.55));
        airG.gain.exponentialRampToValueAtTime(0.001, mStart + dur(2.95));
        slideAir.connect(airFilter);
        airFilter.connect(airG);
        airG.connect(dest);
        slideAir.start(mStart);
        slideAir.stop(mStart + dur(2.96));
      }

      const sealAt = now + 5.92 * inv;
      const sealThud = this.ctx.createOscillator();
      const sealThudG = this.ctx.createGain();
      sealThud.type = 'sine';
      sealThud.frequency.setValueAtTime(68, sealAt);
      sealThud.frequency.exponentialRampToValueAtTime(30, sealAt + dur(0.14));
      sealThudG.gain.setValueAtTime(0.14 * sc, sealAt);
      sealThudG.gain.exponentialRampToValueAtTime(0.001, sealAt + dur(0.16));
      sealThud.connect(sealThudG);
      sealThudG.connect(dest);
      sealThud.start(sealAt);
      sealThud.stop(sealAt + dur(0.18));

      const latchSoft = this.ctx.createOscillator();
      const latchSoftG = this.ctx.createGain();
      latchSoft.type = 'triangle';
      latchSoft.frequency.setValueAtTime(130, sealAt + 0.005 * inv);
      latchSoft.frequency.exponentialRampToValueAtTime(52, sealAt + dur(0.08));
      latchSoftG.gain.setValueAtTime(0.09 * sc, sealAt + 0.005 * inv);
      latchSoftG.gain.exponentialRampToValueAtTime(0.001, sealAt + dur(0.095));
      latchSoft.connect(latchSoftG);
      latchSoftG.connect(dest);
      latchSoft.start(sealAt + 0.005 * inv);
      latchSoft.stop(sealAt + dur(0.11));
    }
  }

  public playHarshForceCloseSound(volumeScale = 1.0, timeScale = 1.0, pan = 0) {
    this.init();
    const dest = this.getExtTarget(pan);
    if (!this.ctx || !dest || this.muted || volumeScale <= 0.02 || !this.canSpawnVoice(1.2, 2)) return;
    const sc = Math.max(0.02, Math.min(1.2, volumeScale));
    const ts = Math.max(1, Math.min(20, timeScale));
    const inv = 1 / ts;
    const dur = (sec: number) => Math.max(0.004, sec * inv);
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
      gain.gain.linearRampToValueAtTime(0.18 * sc, t + dur(0.01));
      gain.gain.setValueAtTime(0.15 * sc, t + dur(0.11));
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
      hg.gain.setValueAtTime(0.12 * sc, hStart);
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
    boomSubG.gain.setValueAtTime(0.32 * sc, lockAt);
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
    metalClackG.gain.setValueAtTime(0.18 * sc, lockAt + 0.005 * inv);
    metalClackG.gain.exponentialRampToValueAtTime(0.001, lockAt + dur(0.13));
    metalClack.connect(metalClackG);
    metalClackG.connect(dest);
    metalClack.start(lockAt + 0.005 * inv);
    metalClack.stop(lockAt + dur(0.15));
  }

  public playCrashBoom(volumeScale = 1.0, pan = 0) {
    this.init();
    const dest = this.getExtTarget(pan);
    if (!this.ctx || !dest || this.muted || !this.canSpawnVoice(1.4, 3)) return;
    const sc = Math.max(0.1, Math.min(1.5, volumeScale));
    const now = this.ctx.currentTime;

    const subOsc = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(95, now);
    subOsc.frequency.exponentialRampToValueAtTime(18, now + 1.2);
    subGain.gain.setValueAtTime(0.85 * sc, now);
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
    metalGain.gain.setValueAtTime(0.65 * sc, now);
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
      ng.gain.setValueAtTime(0.72 * sc, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.95);
      crashNoise.connect(bp);
      bp.connect(ng);
      ng.connect(dest);
      crashNoise.start(now);
      crashNoise.stop(now + 1.0);
    }
  }

  public playEmergencyAlarm() {
    this.init();
    const dest = this.getIntTarget(0);
    if (!this.ctx || !dest || this.muted || !this.canSpawnVoice(0.5, 3)) return;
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

  public playDoorBlockedBeep(volumeScale = 1.0, timeScale = 1.0, pan = 0) {
    this.init();
    const dest = this.getExtTarget(pan);
    if (!this.ctx || !dest || this.muted || volumeScale <= 0.02 || !this.canSpawnVoice(0.4, 2)) return;
    const sc = Math.max(0.02, Math.min(1, volumeScale));
    const ts = Math.max(1, Math.min(20, timeScale));
    const inv = 1 / ts;
    const dur = Math.max(0.005, 0.1 * inv);
    const now = this.ctx.currentTime;
    [0, 0.14 * inv, 0.28 * inv].forEach((offset, idx) => {
      if (!this.ctx) return;
      const t = now + offset;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(idx === 1 ? 660 : 880, t);
      gain.gain.setValueAtTime(0.16 * sc, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
      osc.connect(gain);
      gain.connect(dest);
      osc.start(t);
      osc.stop(t + dur + 0.004);
    });
  }

  public playPassingWhoosh(relativeSpeedMs: number, volumeScale = 1.0, pan = 0) {
    this.init();
    const dest = this.getExtTarget(pan);
    if (!this.ctx || !dest || this.muted || volumeScale <= 0.02 || !this.canSpawnVoice(0.45, 2)) return;
    const sc = Math.max(0.02, Math.min(1, volumeScale));
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const vol = Math.min(0.28, 0.08 + (relativeSpeedMs / 30) * 0.18) * sc;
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

  public playIdfmJingle() {
    this.init();
    const dest = this.getIntTarget(0);
    if (!this.ctx || !dest || this.muted || !this.canSpawnVoice(0.7, 3)) return;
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
    const dest = this.getIntTarget(0);
    if (!this.ctx || !dest || this.muted || !this.canSpawnVoice(0.8, 3)) return;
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
    const dest = this.getIntTarget(0);
    if (!this.ctx || !dest || this.muted || !this.canSpawnVoice(0.14, 2)) return;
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
    const dest = surface === 'SALOON' ? this.getIntTarget(0) : this.getExtTarget(0);
    if (!this.ctx || !dest || this.muted || !this.canSpawnVoice(0.06, 1)) return;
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
    const dest = this.getIntTarget(0);
    if (!this.ctx || !dest || this.muted || !this.canSpawnVoice(0.18, 2)) return;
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
    const dest = this.getIntTarget(0);
    if (!this.ctx || !dest || this.muted || !this.canSpawnVoice(0.18, 3)) return;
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
    const dest = this.getIntTarget(0);
    if (!this.ctx || !dest || this.muted || !this.canSpawnVoice(0.07, 3)) return;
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

  public playEmergencySiren(volumeScale = 1.0, pan = 0) {
    this.init();
    const dest = this.getExtTarget(pan);
    if (!this.ctx || !dest || this.muted || volumeScale <= 0.02 || !this.canSpawnVoice(1.3, 2)) return;
    const sc = Math.max(0.02, Math.min(1, volumeScale));
    const now = this.ctx.currentTime;
    for (let i = 0; i < 4; i++) {
      const t = now + i * 0.34;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(i % 2 === 0 ? 435 : 580, t);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.11 * sc, t + 0.04);
      g.gain.exponentialRampToValueAtTime(Math.max(0.002, 0.015 * sc), t + 0.32);
      osc.connect(g);
      g.connect(dest);
      osc.start(t);
      osc.stop(t + 0.33);
    }
  }

  public playPrecisionStopChime() {
    this.init();
    const dest = this.getIntTarget(0);
    if (!this.ctx || !dest || this.muted || !this.canSpawnVoice(0.3, 2)) return;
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

  public playPassengerAlarmBuzzer() {
    this.init();
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    [0, 0.22, 0.44].forEach((off) => {
      if (!this.ctx || !this.masterGain) return;
      const t = now + off;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(1020, t);
      g.gain.setValueAtTime(0.11, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.15);
    });
  }

  public speakAnnouncement(
    text: string,
    withJingle = true,
    forceRepeat = false,
    volumeScale = 1.0
  ) {
    const trimmed = text.trim();
    if (!trimmed) return;
    if (this.muted || !this.voiceEnabled || this.voiceVolume <= 0) return;

    const alreadyQueued = this.speechQueue.some((item) => item.text === trimmed);
    if (!forceRepeat && (trimmed === this.lastSpokenText || alreadyQueued)) return;
    this.lastSpokenText = trimmed;

    // File d'attente FIFO : aucune énonciation en cours n'est coupée
    if (this.speechQueue.length >= 6) {
      this.speechQueue.shift();
    }
    this.speechQueue.push({ text: trimmed, withJingle, volumeScale });
    this.processSpeechQueue();
  }

  private processSpeechQueue() {
    if (this.isSpeaking) return;
    const next = this.speechQueue.shift();
    if (!next) return;
    if (this.muted || !this.voiceEnabled || this.voiceVolume <= 0) {
      this.speechQueue = [];
      return;
    }

    this.isSpeaking = true;

    const finishCurrentAndAdvance = () => {
      if (this.speechWatchdogTimer !== null) {
        clearTimeout(this.speechWatchdogTimer);
        this.speechWatchdogTimer = null;
      }
      if (!this.isSpeaking) return;
      this.isSpeaking = false;
      this.activeUtterance = null;
      this.processSpeechQueue();
    };

    const startSpeech = () => {
      if (this.muted || !this.voiceEnabled || this.voiceVolume <= 0) {
        this.isSpeaking = false;
        this.speechQueue = [];
        return;
      }
      const hasSpeechApi =
        typeof window !== 'undefined' &&
        'speechSynthesis' in window &&
        typeof SpeechSynthesisUtterance !== 'undefined';

      if (!hasSpeechApi) {
        // Fallback timing (utile hors navigateur / tests headless)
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
        utter.volume = Math.max(0, Math.min(1, this.voiceVolume * next.volumeScale));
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
      this.playIdfmJingle();
      this.speechDelayTimer = setTimeout(() => {
        this.speechDelayTimer = null;
        startSpeech();
      }, 560);
    } else {
      startSpeech();
    }
  }
}

export const audioEngine = new TramAudioEngine();
