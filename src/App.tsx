import { useState } from 'react';
import { BriefingScreen } from './components/BriefingScreen';
import { CabCockpit } from './components/CabCockpit';
import { OfflineIndicator } from './components/PWAInstallButton';
import { audioEngine } from './sim/audioEngine';
import {
  CareerMissionDef,
  CareerProfile,
  loadCareerProfile,
  resetCareerProfile,
  saveCareerProfile,
} from './sim/careerData';
import { Direction, LineId, PlayerRole, RealismLevel, WeatherMode } from './sim/types';

export default function App() {
  const [inService, setInService] = useState(false);
  const [gameMode, setGameMode] = useState<'CAREER' | 'SANDBOX'>('CAREER');
  const [careerProfile, setCareerProfile] = useState<CareerProfile>(() => loadCareerProfile());
  const [activeCareerMission, setActiveCareerMission] = useState<CareerMissionDef | null>(null);

  const [lineId, setLineId] = useState<LineId>('T9');
  const [direction, setDirection] = useState<Direction>('SOUTHBOUND');
  const [weatherMode, setWeatherMode] = useState<WeatherMode>('DYNAMIC');
  const [startStationIdx, setStartStationIdx] = useState(0);
  const [startMinuteOfDay, setStartMinuteOfDay] = useState(480); // 08:00 par défaut
  const [realismLevel, setRealismLevel] = useState<RealismLevel>('REALISTIC');
  const [playerRole, setPlayerRole] = useState<PlayerRole>('DRIVER');
  const [fastClockEnabled, setFastClockEnabled] = useState(false);

  const handleStartSandbox = () => {
    audioEngine.init();
    setActiveCareerMission(null);
    setGameMode('SANDBOX');
    setInService(true);
  };

  const handleStartCareerMission = (mission: CareerMissionDef) => {
    audioEngine.init();
    setLineId(mission.lineId);
    setDirection(mission.direction);
    setWeatherMode(mission.weatherMode);
    setStartStationIdx(mission.startStationIdx);
    setStartMinuteOfDay(mission.startMinuteOfDay);
    setRealismLevel(mission.realismLevel);
    setPlayerRole('DRIVER');
    setFastClockEnabled(false);
    setActiveCareerMission(mission);
    setGameMode('CAREER');
    setInService(true);
  };

  const handleUpdateDriverName = (name: string) => {
    setCareerProfile((prev) => {
      const next = { ...prev, driverName: name };
      saveCareerProfile(next);
      return next;
    });
  };

  const handleResetCareerProfile = () => {
    const fresh = resetCareerProfile();
    setCareerProfile(fresh);
  };

  const handleCompleteCareerEvaluation = (updatedProfile: CareerProfile) => {
    saveCareerProfile(updatedProfile);
    setCareerProfile(updatedProfile);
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
          careerMission={activeCareerMission}
          careerProfile={careerProfile}
          onCompleteCareerEvaluation={handleCompleteCareerEvaluation}
          onExitToBriefing={() => {
            setInService(false);
            setActiveCareerMission(null);
          }}
        />
      ) : (
        <BriefingScreen
          gameMode={gameMode}
          onChangeGameMode={setGameMode}
          careerProfile={careerProfile}
          onUpdateDriverName={handleUpdateDriverName}
          onResetCareerProfile={handleResetCareerProfile}
          onStartCareerMission={handleStartCareerMission}
          lineId={lineId}
          direction={direction}
          weatherMode={weatherMode}
          startStationIdx={startStationIdx}
          startMinuteOfDay={startMinuteOfDay}
          realismLevel={realismLevel}
          playerRole={playerRole}
          fastClockEnabled={fastClockEnabled}
          onChangeLine={setLineId}
          onChangeDirection={setDirection}
          onChangeWeather={setWeatherMode}
          onChangeStartIdx={setStartStationIdx}
          onChangeStartMinute={setStartMinuteOfDay}
          onChangeRealismLevel={setRealismLevel}
          onChangePlayerRole={setPlayerRole}
          onChangeFastClock={setFastClockEnabled}
          onStart={handleStartSandbox}
        />
      )}
      <OfflineIndicator />
    </>
  );
}
