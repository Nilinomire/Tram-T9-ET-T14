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
import { buildRouteForLine } from './sim/lineRegistry';
import { Direction, LineId, PlayerRole, RealismLevel, T14MissionCode, WeatherMode } from './sim/types';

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
  const [initialProvisionalTerminusId, setInitialProvisionalTerminusId] = useState<string | null>(null);
  const [t14MissionCode, setT14MissionCode] = useState<T14MissionCode>('T14-A');
  const [t14ExpressMode, setT14ExpressMode] = useState(false);

  const handleStartSandbox = () => {
    audioEngine.init();
    setInitialProvisionalTerminusId(null);
    setActiveCareerMission(null);
    setGameMode('SANDBOX');
    setInService(true);
  };

  const handleStartRandomSandbox = () => {
    audioEngine.init();
    const lines: LineId[] = ['T9', 'T14'];
    const pickedLine = lines[Math.floor(Math.random() * lines.length)];
    const pickedDir: Direction = Math.random() < 0.5 ? 'SOUTHBOUND' : 'NORTHBOUND';
    const t14Missions: T14MissionCode[] = ['T14-A', 'T14-B', 'T14-C'];
    const pickedT14Mission = t14Missions[Math.floor(Math.random() * t14Missions.length)];
    const pickedT14Express = pickedLine === 'T14' && pickedT14Mission === 'T14-A' && Math.random() < 0.4;
    const routeStations = buildRouteForLine(pickedLine, pickedDir, 0, pickedT14Mission, pickedT14Express).stations;
    const maxStart = Math.max(0, routeStations.length - 3);
    const pickedStartIdx = Math.floor(Math.random() * (maxStart + 1));
    // 55% de chance d'avoir un terminus provisoire aléatoire avant le bout de ligne
    let pickedEndId: string | null = null;
    if (Math.random() < 0.55 && pickedStartIdx + 2 < routeStations.length - 1) {
      const minEnd = pickedStartIdx + 2;
      const maxEnd = routeStations.length - 2;
      const endIdx = minEnd + Math.floor(Math.random() * (maxEnd - minEnd + 1));
      pickedEndId = routeStations[endIdx]?.id ?? null;
    }
    const pickedHourMin = 300 + Math.floor(Math.random() * 1110); // 05:00 à 23:30
    const pickedWeather: WeatherMode = 'DYNAMIC';
    const difficulties: RealismLevel[] = ['CALM', 'REALISTIC', 'INTENSE'];
    const pickedDifficulty = difficulties[Math.floor(Math.random() * difficulties.length)];

    setLineId(pickedLine);
    setDirection(pickedDir);
    setT14MissionCode(pickedT14Mission);
    setT14ExpressMode(pickedT14Express);
    setStartStationIdx(pickedStartIdx);
    setInitialProvisionalTerminusId(pickedEndId);
    setStartMinuteOfDay(pickedHourMin);
    setWeatherMode(pickedWeather);
    setRealismLevel(pickedDifficulty);
    setPlayerRole('DRIVER');
    setFastClockEnabled(false);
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
          initialProvisionalTerminusId={initialProvisionalTerminusId}
          initialT14MissionCode={t14MissionCode}
          initialT14ExpressMode={t14ExpressMode}
          careerMission={activeCareerMission}
          careerProfile={careerProfile}
          onCompleteCareerEvaluation={handleCompleteCareerEvaluation}
          onExitToBriefing={() => {
            setInService(false);
            setActiveCareerMission(null);
            setInitialProvisionalTerminusId(null);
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
          t14MissionCode={t14MissionCode}
          t14ExpressMode={t14ExpressMode}
          onChangeT14MissionCode={setT14MissionCode}
          onChangeT14ExpressMode={setT14ExpressMode}
          onStart={handleStartSandbox}
          onStartRandomSandbox={handleStartRandomSandbox}
        />
      )}
      <OfflineIndicator />
    </>
  );
}
