import React from 'react';
import { triggerHaptic } from '../../sim/hapticUtility';

interface SquareCabSwitchProps {
  label: string;
  subLabel?: string;
  active?: boolean;
  tone?: 'neutral' | 'sky' | 'emerald' | 'amber' | 'red';
  icon?: React.ReactNode;
  onClick: () => void;
  title?: string;
  compact?: boolean;
}

const TONE_CLASSES: Record<NonNullable<SquareCabSwitchProps['tone']>, { active: string; led: string }> = {
  neutral: {
    active: 'border-slate-300/80 bg-[#263348] text-white shadow-[0_0_8px_rgba(226,232,240,0.28)]',
    led: 'bg-slate-200 shadow-[0_0_5px_rgba(226,232,240,0.8)]',
  },
  sky: {
    active: 'border-sky-400/90 bg-[#0F2C44] text-sky-100 shadow-[0_0_10px_rgba(56,189,248,0.38)]',
    led: 'bg-sky-400 shadow-[0_0_6px_rgba(56,189,248,0.95)]',
  },
  emerald: {
    active: 'border-emerald-400/90 bg-[#0F3328] text-emerald-100 shadow-[0_0_10px_rgba(52,211,153,0.4)]',
    led: 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.95)]',
  },
  amber: {
    active: 'border-amber-400/90 bg-[#3B260A] text-amber-100 shadow-[0_0_10px_rgba(251,191,36,0.4)]',
    led: 'bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.95)]',
  },
  red: {
    active: 'border-rose-400/95 bg-[#45111A] text-rose-100 shadow-[0_0_12px_rgba(244,63,94,0.48)]',
    led: 'bg-red-500 shadow-[0_0_6px_rgba(239,68,68,0.95)]',
  },
};

export const SquareCabSwitch: React.FC<SquareCabSwitchProps> = ({
  label,
  subLabel,
  active = false,
  tone = 'sky',
  icon,
  onClick,
  title,
  compact = false,
}) => {
  const t = TONE_CLASSES[tone];
  return (
    <button
      type="button"
      title={title ?? label}
      aria-pressed={active}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        triggerHaptic('CONTROL');
        onClick();
      }}
      onContextMenu={(e) => e.preventDefault()}
      className={`group relative flex touch-none select-none flex-col items-center justify-center rounded-[5px] border transition-all duration-75 active:translate-y-[1.5px] ${
        compact ? 'h-[34px] min-w-[40px] px-1' : 'h-[40px] min-w-[48px] px-1.5'
      } ${
        active
          ? t.active
          : 'border-slate-700/90 bg-[#1B2536] text-slate-300 shadow-[0_2px_0_#0A101A,inset_0_1px_0_rgba(255,255,255,0.1)] hover:border-slate-500 hover:bg-[#233044]'
      }`}
    >
      {/* Internal LED indicator pip */}
      <span
        className={`absolute right-1 top-1 h-1.5 w-1.5 rounded-full transition-colors ${
          active ? t.led : 'bg-slate-600/80'
        }`}
      />
      {icon && <span className="pointer-events-none leading-none">{icon}</span>}
      <span className="pointer-events-none mt-0.5 truncate font-mono-tabular text-[8.5px] font-bold uppercase leading-none tracking-tight">
        {label}
      </span>
      {subLabel && (
        <span className="pointer-events-none text-[7px] font-medium leading-none text-slate-400">
          {subLabel}
        </span>
      )}
    </button>
  );
};

interface RoundPushButtonProps {
  label: string;
  variant: 'red' | 'yellow';
  onClick: () => void;
  sizePx?: number;
  title?: string;
}

export const RoundCabPushButton: React.FC<RoundPushButtonProps> = ({
  label,
  variant,
  onClick,
  sizePx = 30,
  title,
}) => {
  const isRed = variant === 'red';
  return (
    <div
      className="flex flex-col items-center gap-0.5 select-none"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-center rounded-full border border-slate-600/80 bg-[#0F1622] p-[3px] shadow-[inset_0_2px_3px_rgba(0,0,0,0.85)]">
        <button
          type="button"
          title={title ?? label}
          aria-label={label}
          onClick={(e) => {
            e.stopPropagation();
            triggerHaptic('HORN');
            onClick();
          }}
          onContextMenu={(e) => e.preventDefault()}
          style={{
            width: sizePx,
            height: sizePx,
            background: isRed
              ? 'radial-gradient(circle at 32% 28%, #FB7185 0%, #DC2626 55%, #7F1D1D 100%)'
              : 'radial-gradient(circle at 32% 28%, #FEF08A 0%, #EAB308 55%, #854D0E 100%)',
          }}
          className="cursor-pointer touch-none rounded-full border border-black/50 shadow-[0_2px_4px_rgba(0,0,0,0.7),inset_0_1px_1px_rgba(255,255,255,0.4)] transition-transform active:translate-y-[1.5px] active:scale-95"
        />
      </div>
      <span className="font-mono-tabular text-[7.5px] font-bold uppercase tracking-wide text-slate-300">
        {label}
      </span>
    </div>
  );
};

interface EmergencyMushroomButtonProps {
  isEmergencyBrake: boolean;
  onEmergencyBrake: () => void;
  onReleaseEmergency: () => void;
  sizePx?: number;
  compact?: boolean;
}

export const EmergencyMushroomButton: React.FC<EmergencyMushroomButtonProps> = ({
  isEmergencyBrake,
  onEmergencyBrake,
  onReleaseEmergency,
  sizePx = 42,
  compact = false,
}) => {
  return (
    <div
      className="flex flex-col items-center gap-0.5 select-none"
      onPointerDown={(e) => e.stopPropagation()}
    >
      {/* Yellow protective collar like reference image */}
      <div
        className={`flex items-center justify-center rounded-full border-2 border-amber-500/80 shadow-[0_3px_6px_rgba(0,0,0,0.65),inset_0_1px_2px_rgba(255,255,255,0.3)] ${
          isEmergencyBrake ? 'bg-amber-400 animate-pulse' : 'bg-[#EAB308]'
        }`}
        style={{ padding: compact ? 4 : 5 }}
      >
        <button
          type="button"
          title={
            isEmergencyBrake
              ? 'Réarmer le Freinage d’Urgence (FU)'
              : 'Arrêt d’Urgence — Coup de poing (FU)'
          }
          aria-label={isEmergencyBrake ? 'Réarmer FU' : 'Arrêt d’urgence'}
          onClick={(e) => {
            e.stopPropagation();
            if (isEmergencyBrake) {
              triggerHaptic('VALIDATION');
              onReleaseEmergency();
            } else {
              triggerHaptic('EMERGENCY');
              onEmergencyBrake();
            }
          }}
          onContextMenu={(e) => e.preventDefault()}
          style={{
            width: sizePx,
            height: sizePx,
            background: isEmergencyBrake
              ? 'radial-gradient(circle at 35% 30%, #EF4444 0%, #991B1B 65%, #450A0A 100%)'
              : 'radial-gradient(circle at 32% 28%, #F87171 0%, #DC2626 52%, #7F1D1D 100%)',
          }}
          className={`flex cursor-pointer touch-none items-center justify-center rounded-full border-2 border-rose-200/45 font-mono-tabular text-[8px] font-black text-white shadow-[0_3px_5px_rgba(0,0,0,0.75),inset_0_2px_3px_rgba(255,255,255,0.35)] transition-transform active:translate-y-[2px] active:scale-95 ${
            isEmergencyBrake ? 'translate-y-[1.5px] ring-2 ring-white/80' : ''
          }`}
        >
          {isEmergencyBrake ? 'RAZ' : 'URG'}
        </button>
      </div>
      <span className="font-mono-tabular text-[7.5px] font-extrabold uppercase tracking-wider text-amber-300">
        {isEmergencyBrake ? 'RÉARMER FU' : 'ARRÊT URG.'}
      </span>
    </div>
  );
};
