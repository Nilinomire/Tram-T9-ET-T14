import { useState } from 'react';
import { BriefingScreen } from './components/BriefingScreen';
import { CabCockpit } from './components/CabCockpit';
import { OfflineIndicator } from './components/PWAInstallButton';
import { audioEngine } from './sim/audioEngine';
import { Direction, LineId, M7BranchMode, M7DepotId, PlayerRole, RealismLevel, WeatherMode } from './sim/types';

interface InitialBootParams {
  autostart: boolean;
  lineId: LineId;
  direction: Direction;
  m7BranchMode: M7BranchMode;
  startStationIdx: number;
  playerRole: PlayerRole;
}

function readInitialBootParams(): InitialBootParams {
  const defaults: InitialBootParams = {
    autostart: false,
    lineId: 'T9',
    direction: 'SOUTHBOUND',
    m7BranchMode: 'AUTO',
    startStationIdx: 0,
    playerRole: 'DRIVER',
  };
  if (typeof window === 'undefined') return defaults;
  const params = new URLSearchParams(window.location.search);
  const rawAutostart = params.get('autostart')?.toUpperCase() ?? '';
  const autostart = rawAutostart === '1' || rawAutostart === 'TRUE' || rawAutostart === 'T9' || rawAutostart === 'T14' || rawAutostart === 'M7';
  const lineId: LineId =
    rawAutostart === 'M7' || params.get('line')?.toUpperCase() === 'M7'
      ? 'M7'
      : rawAutostart === 'T14' || params.get('line')?.toUpperCase() === 'T14'
        ? 'T14'
        : 'T9';
  const rawDir = params.get('dir')?.toUpperCase();
  const direction: Direction = rawDir === 'NORTHBOUND' ? 'NORTHBOUND' : 'SOUTHBOUND';
  const rawBranch = params.get('branch')?.toUpperCase();
  const m7BranchMode: M7BranchMode =
    rawBranch === 'VILLEJUIF' ? 'VILLEJUIF' : rawBranch === 'IVRY' ? 'IVRY' : 'AUTO';
  const rawStation = Number.parseInt(params.get('station') ?? '', 10);
  const startStationIdx = Number.isFinite(rawStation) && rawStation >= 0 ? rawStation : 0;
  const rawRole = params.get('role')?.toUpperCase();
  const playerRole: PlayerRole = rawRole === 'PASSENGER' ? 'PASSENGER' : 'DRIVER';

  return { autostart, lineId, direction, m7BranchMode, startStationIdx, playerRole };
}

export default function App() {
  const [boot] = useState<InitialBootParams>(() => readInitialBootParams());
  const [inService, setInService] = useState(boot.autostart);
  const [lineId, setLineId] = useState<LineId>(boot.lineId);
  const [direction, setDirection] = useState<Direction>(boot.direction);
  const [weatherMode, setWeatherMode] = useState<WeatherMode>('DYNAMIC');
  const [startStationIdx, setStartStationIdx] = useState(boot.startStationIdx);
  const [startMinuteOfDay, setStartMinuteOfDay] = useState(480); // 08:00 par défaut
  const [realismLevel, setRealismLevel] = useState<RealismLevel>('REALISTIC');
  const [playerRole, setPlayerRole] = useState<PlayerRole>(boot.playerRole);
  const [fastClockEnabled, setFastClockEnabled] = useState(false);
  const [m7BranchMode, setM7BranchMode] = useState<M7BranchMode>(boot.m7BranchMode);
  const [m7StartDepot, setM7StartDepot] = useState<M7DepotId | null>(null);

  const handleStart = () => {
    audioEngine.init();
    setInService(true);
  };

  return (
    <>
      {inService ? (
        <CabCockpit
          initialLineId={lineId}
          initialDirection={direction}
          initialWeather={weatherMode}
          startStationIdx={startStationIdx}
          initialStartMinuteOfDay={startMinuteOfDay}
          realismLevel={realismLevel}
          initialRole={playerRole}
          fastClockEnabled={fastClockEnabled}
          initialM7BranchMode={m7BranchMode}
          initialM7StartDepot={m7StartDepot}
          onExitToBriefing={() => setInService(false)}
        />
      ) : (
        <BriefingScreen
          lineId={lineId}
          direction={direction}
          weatherMode={weatherMode}
          startStationIdx={startStationIdx}
          startMinuteOfDay={startMinuteOfDay}
          realismLevel={realismLevel}
          playerRole={playerRole}
          fastClockEnabled={fastClockEnabled}
          m7BranchMode={m7BranchMode}
          m7StartDepot={m7StartDepot}
          onChangeLine={setLineId}
          onChangeDirection={setDirection}
          onChangeWeather={setWeatherMode}
          onChangeStartIdx={setStartStationIdx}
          onChangeStartMinute={setStartMinuteOfDay}
          onChangeRealismLevel={setRealismLevel}
          onChangePlayerRole={setPlayerRole}
          onChangeFastClock={setFastClockEnabled}
          onChangeM7BranchMode={setM7BranchMode}
          onChangeM7StartDepot={setM7StartDepot}
          onStart={handleStart}
        />
      )}
      <OfflineIndicator />
    </>
  );
}
