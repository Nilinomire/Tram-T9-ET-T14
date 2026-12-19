import { useState } from 'react';
import { BriefingScreen } from './components/BriefingScreen';
import { CabCockpit } from './components/CabCockpit';
import { OfflineIndicator } from './components/PWAInstallButton';
import { audioEngine } from './sim/audioEngine';
import { Direction, LineId, M7BranchMode, M7DepotId, PlayerRole, RealismLevel, WeatherMode } from './sim/types';

export default function App() {
  const [inService, setInService] = useState(false);
  const [lineId, setLineId] = useState<LineId>('T9');
  const [direction, setDirection] = useState<Direction>('SOUTHBOUND');
  const [weatherMode, setWeatherMode] = useState<WeatherMode>('DYNAMIC');
  const [startStationIdx, setStartStationIdx] = useState(0);
  const [startMinuteOfDay, setStartMinuteOfDay] = useState(480); // 08:00 par défaut
  const [realismLevel, setRealismLevel] = useState<RealismLevel>('REALISTIC');
  const [playerRole, setPlayerRole] = useState<PlayerRole>('DRIVER');
  const [fastClockEnabled, setFastClockEnabled] = useState(false);
  const [m7BranchMode, setM7BranchMode] = useState<M7BranchMode>('AUTO');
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
