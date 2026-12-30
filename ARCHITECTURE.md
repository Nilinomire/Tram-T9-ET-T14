# ARCHITECTURE — Simulateur Tramway T9 / T14

Ce document sert de carte de référence pour tout développeur ou agent IA intervenant sur le dépôt. Il décrit l'organisation réelle du code, la circulation des données, la propriété de l'état et les zones sensibles.

---

## 1. Vue d'ensemble

- **Application** : simulateur de conduite de tramway et d'exploitation réseau en vue cabine 2D/3D projetée (Canvas HTML5 haute fréquence) avec poste de conduite interactif, mode marche à pied (cabines isolées, couloirs voyageurs, quais) et Poste de Commande Centralisé (PCC).
- **Lignes modélisées** :
  - **T9** (*Place d'Italie ↔ Aéroport d'Orly*, ~15,2 km, 27 stations, double voie urbaine, matériel **Citadis 405** de 45 m / 7 caisses / 6 paires de portes, alimentation 750 V CC). Identifiant interne de la station terminus sud : `'aeroport-orly-t4'`, mais **tout texte affiché/vocal utilise « Aéroport d'Orly »** (jamais « T4 »).
  - **T14** (*Réseau en Y centré sur Esbly* : branche Nord-Est **Esbly ↔ Crécy-la-Chapelle** 9,9 km en voie unique avec évitement à Couilly et 7 PN + branche Ouest **Esbly ↔ Marne-la-Vallée – Chessy** double voie / Val d'Europe), pôle **Esbly** à 3 voies / 2 quais (Voie 2 centrale réservée Crécy, Voies 1 & 3 alternées pour MLV–Chessy), exploitation simultanée des deux branches (`t14HubLogic.ts`, `T14PccSynopticMap.tsx`), matériel **Citadis Dualis** de 42 m / 4 caisses / 4 paires de portes.
- **Modes de jeu** :
  - **Carrière** (`CareerHubPanel.tsx`, `careerData.ts`, `careerScoring.ts`, `useCareerTracker.ts`) : 10 services scénarisés (7 sur T9, 3 sur T14 débloqués après T9-06), capital sécurité sur 12 points, éco-conduite (kWh consommés vs régénérés), prise de service au dépôt / relève à quai, contrôle qualité aléatoire (20 % des services).
  - **Bac à sable** (`SandboxModal.tsx`) : choix libre de la ligne, du sens, de la station de départ, de l'heure, de la météo (fixe ou évolutive), du niveau d'aléas, du rôle (`Conducteur en cabine` ou `Voyageur libre sur le quai`), ainsi qu'un lancement totalement aléatoire.
- **Plateforme et persistance** : SPA React 19 + TypeScript + Vite 8 + Tailwind CSS v4, servie en **PWA** (`vite-plugin-pwa`, bouton d'installation `PWAInstallButton.tsx`). La progression carrière et les préférences (audio, FOV, affichage) sont persistées exclusivement dans **`localStorage`** (pas de backend requis pour jouer).
- **Optimisation runtime** : la simulation complète peut tourner dans un **Web Worker** (`src/sim/worker/`) afin de laisser le thread principal disponible pour le rendu Canvas et l'interface React.

---

## 2. Carte des dossiers

```text
/
├── package.json              # Scripts dev / build / start / lint / test (tsx --test)
├── .gitignore                # Ignore déjà node_modules/, dist/, dev-dist/, .env*
├── ARCHITECTURE.md           # Ce document
└── src/
    ├── App.tsx               # Orchestrateur d'écrans (Briefing ↔ Cockpit) et réglages globaux
    ├── main.tsx              # Point d'entrée React
    ├── index.css             # Import Tailwind CSS et utilitaires
    ├── hooks/
    │   ├── useCareerTracker.ts   # Persistance localStorage de la carrière, XP, capital sécurité
    │   └── usePWAInstall.ts      # Gestion de l'événement beforeinstallprompt (PWA)
    ├── components/               # Interface React (HUD, pupitre, modales, menus)
    │   ├── BriefingScreen.tsx        # Écran d'accueil (onglets Carrière / Bac à sable)
    │   ├── CareerHubPanel.tsx        # Liste des services et progression conducteur
    │   ├── SandboxModal.tsx          # Configuration libre / aléatoire en jeu ou au lancement
    │   ├── CabCockpit.tsx            # Scène principale, boucle requestAnimationFrame, raccourcis clavier/tactile
    │   ├── SAEIVPanel.tsx            # Écran DDU/SAEIV du pupitre (Carte, TCMS, Portes, Annonces, PCC)
    │   ├── DoorSynopticPanel.tsx     # Schéma interactif des portes (G1/D1 cliquables pour sortir)
    │   ├── ManipulatorControl.tsx    # Manipulateur Traction / Frein / Urgence
    │   ├── SpeedometerDial.tsx       # Tachymètre et consignes de vitesse
    │   ├── WalkingControls.tsx       # Commandes épurées en mode marche / voyageur
    │   ├── PccControlModal.tsx       # Tableau PCC / Régulation IA (T9, T14, croisement T3a)
    │   ├── MissionSummaryModal.tsx   # Évaluation de fin de service (/100, éco-conduite, XP)
    │   ├── SettingsModal.tsx         # Paramètres audio, FOV, affichage
    │   └── PWAInstallButton.tsx      # Bouton d'installation PWA
    ├── renderers/                # Moteurs de rendu Canvas (aucune mutation de simulation)
    │   ├── CabViewRenderer.ts        # Chef d'orchestre 3D projeté, caméra quai, SIEL de quai
    │   ├── OverheadMapRenderer.ts    # Carte schématique vue de dessus (PCC / debug)
    │   ├── t14Renderer.ts            # Visuels spécifiques T14 Dualis (masque avant, PIS, décors)
    │   └── cab/                      # Sous-modules spécialisés appelés par CabViewRenderer
    │       ├── cabTypes.ts               # Types internes (Camera3D, ProjectedPoint, RainDrop)
    │       ├── cabPrimitives.ts          # Primitives 3D/2D (boîtes, quads texturés, PIS T9)
    │       ├── passenger3D.ts            # Voyageurs 3D articulés (debout et assis sur sièges)
    │       ├── skyAndSceneryRenderer.ts  # Ciel, nuages, décor urbain, terminus (dont Orly)
    │       ├── trackAndSignalsRenderer.ts# Voies, caténaires, signaux R17/R25/TIV, PN, aiguillages
    │       ├── stationsRenderer.ts       # Quais, abris, totems, Navigo, DAT, SIEL, voyageurs
    │       ├── tramVehiclesRenderer.ts   # Rame joueur, cabines isolées, PIS 3D épais, IA, route
    │       └── cabFrameAndHudRenderer.ts # Pluie/neige pare-brise, essuie-glaces, rétroviseurs
    └── sim/                      # Logique métier pure, moteur et Web Worker
        ├── tramEngine.ts             # Classe façade TramSimulationEngine + état global
        ├── types.ts                  # Types partagés de tout le simulateur
        ├── lineRegistry.ts           # Registre des lignes (T9, T14)
        ├── t9LineData.ts             # Géométrie, stations, signaux et zones vitesse T9
        ├── t14LineData.ts            # Géométrie, gares, PN et évitements T14
        ├── signalStateMachine.ts     # Machine à états feux R17/R25, détection, perturbation
        ├── collisionProcedure.ts     # Classification des 3 niveaux de collision et règles HLP
        ├── doorBlockingModel.ts      # Modèle probabiliste de blocage des portes
        ├── passengerDemandModel.ts   # Flux voyageurs selon l'heure (pointe / creux / nuit)
        ├── cabBulkhead.ts            # Géométrie cloison cabine, porte coulissante, pupitre/siège
        ├── careerData.ts             # Catalogue des missions Carrière
        ├── careerScoring.ts          # Calcul du barème /100, éco-conduite, inspecteur
        ├── snapshotUtils.ts          # Réconciliation structurelle de snapshots React
        ├── audioEngine.ts            # Moteur Web Audio + synthèse vocale + mode capture Worker
        ├── t14HubLogic.ts            # Logique pure du pôle d'Esbly (3 voies/2 quais) et flotte simultanée Y
        ├── immersionPhysics.ts       # Logique pure d'immersion (courbe, revêtement, tunnel, écho,inertie, secousses, délai traction)
        ├── displaySettings.ts        # FOV et options d'affichage (localStorage)
        ├── hapticUtility.ts          # Retour haptique mobile
        ├── *.test.ts                 # Suites unitaires (node:test / tsx — 66 tests couvrant métier, T14 et immersion)
        ├── data/                     # Textes et catalogues statiques
        │   ├── announcements.ts
        │   ├── incidentCatalog.ts
        │   ├── pccMessages.ts
        │   └── toastMessages.ts
        ├── modules/                  # Contrôleurs et managers métier délégués par tramEngine
        │   ├── constants.ts
        │   ├── passengerManager.ts
        │   ├── trafficManager.ts
        │   ├── weatherManager.ts
        │   ├── trackTopology.ts
        │   ├── physicsAndAutopilot.ts
        │   ├── doorController.ts
        │   ├── intersectionController.ts
        │   ├── aiTrafficController.ts
        │   ├── pccController.ts
        │   ├── scheduleSielController.ts
        │   ├── incidentController.ts
        │   ├── walkController.ts
        │   └── modules.test.ts
        └── worker/                   # Exécution hors thread principal
            ├── workerTypes.ts
            ├── frameExtractor.ts
            ├── simWorker.ts
            └── simWorkerProxy.ts
```

---

## 3. Flux d'une seconde de simulation

En régime normal (`×1`, 60 FPS), `CabCockpit.tsx` lance une boucle `requestAnimationFrame(tick)`. À chaque image :

1. **Entrée / avancement du temps** (`engine.update(dt)`)
   - En mode **Web Worker**, `simWorkerProxy.ts` envoie `STEP { dt, seq }` à `simWorker.ts`. (Aux vitesses rapides `>= ×12`, `tramEngine.update` découpe `dt * timeScale` en sous-pas de ~55 ms max ; sinon il exécute `steps = clamp(1..8, timeScale)` appels à `stepSimulation`).
2. **Ordre d'exécution dans `TramSimulationEngine.stepSimulation(dt)`** (`src/sim/tramEngine.ts`) :
   1. Mise à jour des compteurs (`simTimeSec`, `clockTimeSec`, `elapsedRunSec`, cooldowns, expiration toasts/messages PCC, application différée d'une consigne d'allure `SLOW`/`CATCHUP`).
   2. `weatherManager.update(...)` : cycle météo dynamique, éclairs/tonnerre (évènement audio).
   3. Animation essuie-glaces et approche avion d'Orly (coupée si `timeScale >= 12`).
   4. `stepCabDoorOpening(...)` : ouverture/fermeture coulissante fluide des portes de cloison Cab A et Cab B.
   5. Si `controlMode === 'WALKING'` → `stepWalkingSimulationImpl(this, dt)` (`walkController.ts`) : déplacements, collisions (quais, cloisons, pupitre, siège, rames), audio spatialisé à pied.
   6. `stepDrivingSimulationImpl(...)` (`physicsAndAutopilot.ts`) qui enchaîne :
      - `updatePlayerTramAutopilot(dt)` (si pilote auto actif)
      - `updateStationPassengers(paxDt)` (`scheduleSielController.ts`)
      - Physique longitudinale du tram joueur (traction, freinage, adhérence μ, éco-conduite, `updateCabMotionPhysics`)
      - `updateVisibleIncidents` & `spawnBackgroundRadioIncident` (`incidentController.ts`)
      - `updatePccRegulation` (`pccController.ts`)
      - `updateIntersections` & `updateT3aCrossing` (`intersectionController.ts`)
      - `updateOppositeTrams` & `updateAheadTrams` (`aiTrafficController.ts`)
      - `checkTramCollisions` (`incidentController.ts`)
      - `updateTerminusSwitch`, `updateOriginSwitch`, `updateOrlyDepotSignal` (`intersectionController.ts`)
      - `updateParallelTraffic` (`aiTrafficController.ts`)
      - `updateAiWalkingSpatialAudio`, `updateWalkingListenerPassingWhoosh`, `updateStationVoiceAnnouncements`
3. **Synchronisation Worker → thread principal** (`simWorker.ts`)
   - Après chaque `STEP` ou `CALL`, `frameExtractor.ts` construit une `WorkerRenderFrame` légère.
   - Le paquet `geometry` n'est envoyé que lorsque `geometryVersion` change (changement de ligne ou reconstruction de segments).
   - Les données SIEL complètes sont envoyées toutes les ~450 ms (ou immédiatement après une action critique liste `FULL_SIEL_METHODS`).
   - Le `snapshot` UI (`engine.getSnapshot()`) est émis au maximum toutes les ~220 ms (ou immédiatement après un appel non-caméra).
   - Les événements audio capturés par `audioEngine.drainWorkerEvents()` sont envoyés avec `STATE` puis rejoués côté thread principal.
4. **Rendu Canvas** (`CabCockpit.tsx`)
   - `cabRendererRef.current.render(...)` redessine la vue cabine / marche à chaque frame à partir du miroir `engine` (le proxy si Worker actif).
   - `renderSideDoorCamera(...)` est rafraîchie de façon adaptative (110 ms à l'arrêt / portes ouvertes, 180 ms en marche, 500 ms en accéléré) pour préserver les FPS mobiles.
5. **Interface React** (`CabCockpit.tsx` → `SAEIVPanel`, `DoorSynopticPanel`, `ManipulatorControl`, etc.)
   - `setSnapshot((prev) => reconcileSnapshot(prev, nextSnap))` est plafonné à **5–10 Hz** (intervalle `0.2 s` en mode normal, `0.1 s` en accéléré) ou sur `requestUiSync()` immédiat après action utilisateur.

---

## 4. Propriété de l'état

La source de vérité unique en mémoire est l'instance `TramSimulationEngine` (hébergée dans le Worker lorsqu'il est actif).

| Domaine / données | Propriétaire principal | Qui peut modifier |
| :--- | :--- | :--- |
| `tram` (position `s`, vitesse, traction, portes, cabines, serviceMode, énergie kWh) | `tramEngine.ts` | `physicsAndAutopilot.ts` (cinématique/énergie), `doorController.ts` (portes/voyageurs), `trackTopology.ts` (cabine/direction), `incidentController.ts` (avarie/collision), `pccController.ts` (mode service/arrêt) |
| `walk` (coordonnées `s/x/y`, angles, `insideTram`, `ridingTramId`) | `tramEngine.ts` | `walkController.ts` uniquement |
| `weather` (μ, pluie, brouillard, gel, mode, cible) | `WeatherManager` | `weatherManager.ts` (appelé par `tramEngine.ts` / `pccController.ts`) |
| `stations` (métadonnées, horaires, voyageurs en attente par sens) | `tramEngine.ts` | `scheduleSielController.ts`, `doorController.ts`, `aiTrafficController.ts`, `pccController.ts` (ajout manuel régulation) |
| `intersections`, `t3aTrams`, `terminusSwitch`, `originSwitch`, `orlyDepotSignal` | `tramEngine.ts` | `intersectionController.ts` (et réinitialisation via `trackTopology.ts` / `doorController.ts` pour sortie station) |
| `aheadTrams`, `oppositeTrams`, `parallelCars` | `tramEngine.ts` | `aiTrafficController.ts` (et `pccController.ts` pour régulation/terminus provisoires IA) |
| `pccRegulation`, `playerShortTurnStationId`, `pendingPlayerPaceMode`, `pccFastTramIds` | `tramEngine.ts` | `pccController.ts` (et application différée dans `tramEngine.stepSimulation`) |
| `visibleIncidents`, `activeRadioIncident` | `tramEngine.ts` | `incidentController.ts` (et réponse joueur via `pccController.ts` / `CabCockpit`) |
| `telemetry`, `sielCache`, `toast`, `pccMessage` | `tramEngine.ts` | `tramEngine.ts` + contrôleurs via ses méthodes utilitaires (`pushToast`, etc.) |
| Progression carrière, XP, missions complétées, capital sécurité | `useCareerTracker.ts` | `localStorage` via le hook React uniquement |
| Préférences affichage (FOV, qualité) et audio | `displaySettings.ts` / `audioEngine.ts` | `SettingsModal.tsx` (`localStorage`) |
| Caches de textures, animations visuelles PIS (`saloonPisClockSec`, `saloonPisStopBlend`) | `CabViewRenderer.ts` | `src/renderers/**` uniquement (aucun impact sur la simulation) |

---

## 5. Séparation simulation / rendu & protocole Worker

- **Règle d'isolation** : les moteurs de rendu (`src/renderers/**`) reçoivent `engine` uniquement en **lecture** pour projeter la scène sur Canvas. Ils maintiennent leurs propres caches visuels (`worldSignTextureCache`, `saloonPisTexCanvas`) et ne doivent jamais déclencher d'effets de bord métier.
- **Audio découplé** : dans le Worker, `audioEngine.setWorkerCaptureMode(true)` empêche tout appel Web Audio (inexistant hors DOM) et enfile des `AudioWorkerEvent` drainés puis rejoués par `simWorkerProxy.ts` sur le thread principal.
- **Protocole (`src/sim/worker/workerTypes.ts`)** :
  - **Entrant (`WorkerInboundMessage`)** :
    - `START_RUN` : initialise un service (ligne, direction, météo, heure, station, options bac à sable).
    - `STEP { dt, seq }` : avance la simulation d'un pas `dt`.
    - `CALL { method, args, lookTs? }` : appelle une méthode publique de `TramSimulationEngine`.
    - `SET_STATUS` : passe entre `BRIEFING`, `RUNNING`, `PAUSED`, `FINISHED`.
    - `GET_SIEL { stationId }` : demande ponctuelle des prochains passages d'une station.
  - **Sortant (`WorkerOutboundMessage`)** :
    - `STATE { seq?, lookTs?, frame, geometry?, snapshot?, audioEvents }`
    - `SIEL { stationId, info }`
    - `ERROR { message }`
- **Repli local (`simWorkerProxy.ts`)** : en environnement sans `Worker` (tests Node ou navigateur incompatible), le proxy exécute `TramSimulationEngine` en local de manière transparente.

---

## 6. Règles à ne jamais casser

1. **Aucune porte passagers ouverte en mouvement** : la sécurité traction/portes dans `doorController.ts` et `physicsAndAutopilot.ts` interdit d'ouvrir les portes tant que la rame n'est pas arrêtée et bloque le départ tant qu'une porte non isolée reste ouverte.
2. **Le rendu ne modifie jamais l'état de simulation** : modifier `engine` dans `src/renderers/` crée une désynchronisation immédiate avec le Web Worker et des bugs impossibles à reproduire.
3. **Pas de positions codées en dur hors des fichiers de ligne** : toutes les stations, distances PK, zones de vitesse, signaux et évitements proviennent de `t9LineData.ts`, `t14LineData.ts` et `lineRegistry.ts` afin de garantir la symétrie aller/retour et le bon fonctionnement des deux lignes.
4. **Identifiant interne Orly préservé, libellé propre** : garder `'aeroport-orly-t4'` dans le code et les données de route pour ne pas casser les références, mais n'afficher et ne prononcer que **« Aéroport d'Orly »**.
5. **Changement manuel de cabine sans téléportation** : dans `trackTopology.ts`, le repositionnement latéral `-3.6 / 0` et le saut vers `personalTpSt.s` restent réservés à `if (keepAutopilot)`.
6. **Collisions cabine et voyageurs 3D cohérents** : les hitboxes du pupitre et de la chaise viennent de `cabBulkhead.ts` (partagées entre `walkController.ts` et `tramVehiclesRenderer.ts`). Tout voyageur assis doit être affecté à un siège réel de `renderedSeats`.
7. **Textes 3D fixes dans le plan du monde** : girouettes, enseignes et panneaux doivent passer par `drawTexturedQuadCross` (jamais `ctx.fillText` face caméra) pour ne ni trembler ni suivre le regard.
8. **Pas de `shadowBlur` dans les boucles Canvas** : coûteux sur mobile et rendu logiciel CPU.
9. **Persistance locale uniquement (`localStorage`)** : ne pas introduire de base de données ou d'authentification distante non demandée.
10. **Throttling React** : ne pas déclencher `setState` à 60 FPS dans `CabCockpit.tsx` ; passer par `reconcileSnapshot` à 5–10 Hz.

---

## 7. Comment ajouter une fonctionnalité

Suivre cet ordre pour garder le code testable et compatible Worker :

1. **Types & données** : ajouter les champs/types nécessaires dans `src/sim/types.ts` (et éventuellement `t9LineData.ts` / `t14LineData.ts` ou `src/sim/data/`).
2. **Logique pure testable** : si la règle comporte un calcul métier (probabilité, score, machine à états), l'isoler dans un module pur (`src/sim/*.ts`) accompagné de son fichier `*.test.ts`.
3. **Intégration simulation** : implémenter la logique dans le contrôleur concerné de `src/sim/modules/` et exposer le wrapper sur `TramSimulationEngine` (`src/sim/tramEngine.ts`).
4. **Protocole Worker** : si un rendu ou une vue UI lit le nouveau champ, l'ajouter dans `WorkerRenderFrame` (`workerTypes.ts`), l'extraire dans `frameExtractor.ts`, le recopier dans `simWorkerProxy.ts` (et si besoin l'ajouter à `FULL_SIEL_METHODS` / `LOOK_ONLY_METHODS` dans `simWorker.ts`).
5. **Rendu Canvas** : dessiner en lecture seule dans le sous-module approprié de `src/renderers/cab/` (ou `t14Renderer.ts` / `OverheadMapRenderer.ts`).
6. **Interface React** : afficher l'information dans `src/components/` à partir de `snapshot` et appeler la méthode exposée par `engine`.
7. **Vérification** : exécuter `npm test`, `npm run lint` et `npm run build`.

---

## 8. Points fragiles et audit (Tâche 3)

### 8.1 Fichiers de plus de 3 000 lignes (mesures exactes avant ajout des en-têtes)

| Fichier | Lignes | Taille (octets) |
| :--- | ---: | ---: |
| `src/renderers/cab/tramVehiclesRenderer.ts` | 4 743 | 169 891 |
| `src/sim/modules/pccController.ts` | 4 508 | 184 869 |
| `src/sim/tramEngine.ts` | 4 348 | 158 703 |
| `src/renderers/CabViewRenderer.ts` | 3 748 | 139 456 |
| `src/sim/modules/aiTrafficController.ts` | 3 712 | 160 128 |
| `src/sim/audioEngine.ts` | 3 568 | 135 708 |
| `src/sim/modules/physicsAndAutopilot.ts` | 3 463 | 148 216 |
| `src/sim/modules/intersectionController.ts` | 3 246 | 130 550 |
| `src/components/PccControlModal.tsx` | 3 120 | 157 651 |

*(Total de ces 9 fichiers : 34 456 lignes / 1 385 172 octets.)*

### 8.2 Imports et dépendances entre `src/sim/modules/`

- **Architecture en étoile** : aucun contrôleur de `src/sim/modules/` n'importe directement un autre contrôleur métier (`doorController`, `pccController`, `aiTrafficController`, `intersectionController`, `incidentController`, `scheduleSielController`, `trackTopology`, `walkController`, `physicsAndAutopilot`). Toute orchestration passe par `engine: TramSimulationEngine`.
- **Dépendance circulaire RUNTIME détectée** :
  - `src/sim/tramEngine.ts` importe `physicsAndAutopilot.ts`, **et** `src/sim/modules/physicsAndAutopilot.ts` effectue un **import runtime** de `nextStationConn` depuis `../tramEngine` (`import { nextStationConn, type TramSimulationEngine } from '../tramEngine';`).
  - Les 8 autres contrôleurs (`aiTrafficController`, `doorController`, `incidentController`, `intersectionController`, `pccController`, `scheduleSielController`, `trackTopology`, `walkController`) n'ont qu'un **import de type uniquement** (`import type { TramSimulationEngine } from '../tramEngine'`), sans cycle d'exécution.
- **Modules « hub » qui importent presque tout le socle commun** : les 9 contrôleurs importent systématiquement le même bloc de base (`../audioEngine`, `../lineRegistry`, `../t9LineData`, `../signalStateMachine`, `../data/pccMessages`, `../data/announcements`, `../data/incidentCatalog`, `../data/toastMessages`, `./constants`, `./passengerManager`, `./trafficManager`, `./weatherManager`, `../types`). Cela alourdit la surface de couplage lors d'une modification du socle commun (notamment `types.ts` ou `t9LineData.ts`).
- **Helpers autonomes (zéro cycle)** : `constants.ts` (aucun import), `weatherManager.ts` (importe `types`), `passengerManager.ts` (importe `types`), `trafficManager.ts` (importe `signalStateMachine` et `types`).
- **Même remarque côté `src/renderers/cab/`** : la plupart des sous-modules importent directement la classe `TramSimulationEngine` (valeur) pour typage/signatures alors qu'ils n'en lisent que l'état ; à surveiller lors d'une future découpe.

### 8.3 Couverture de tests et zones non testées

- **Zones testées** (`npm test` → 7 fichiers, 37 tests passants) : `cabBulkhead.test.ts`, `careerScoring.test.ts`, `collisionProcedure.test.ts`, `doorBlockingModel.test.ts`, `passengerDemandModel.test.ts`, `signalStateMachine.test.ts`, `modules.test.ts` (weather, passenger, traffic, audio capture, worker proxy fallback, snapshotUtils).
- **Zones sans tests automatisés dédiés** : `pccController.ts` (régulation IA, TP sélectifs), `aiTrafficController.ts`, `intersectionController.ts` (détection multi-critères, T3a, tiroirs), `physicsAndAutopilot.ts`, `doorController.ts`, `walkController.ts`, `scheduleSielController.ts`, `incidentController.ts`, `trackTopology.ts` (symétrie aller/retour), ainsi que l'ensemble de `src/renderers/` et `src/components/`.

---

## 9. État des nettoyages (Tâche 4)

- **`.gitignore`** : `dev-dist/` y figure déjà (ligne 9). Aucune modification nécessaire.
- **`package.json`** : le script `"test": "tsx --test src/sim/*.test.ts"` y figure déjà (ligne 13). Aucune modification nécessaire.

---

## 10. Systèmes d'immersion, d'acoustique et de réalisme cabine

Centralisés dans le module pur testable **`src/sim/immersionPhysics.ts`** (couvert par **`src/sim/immersionPhysics.test.ts`**) et intégrés dans le moteur, le Web Worker, l'audio, les renderers et les composants React :

| Fonctionnalité | Module pur | Intégration runtime |
| :--- | :--- | :--- |
| **1. Crissement en courbe serrée** | `computeCurveSquealProfile` (pic à basse vitesse **3–26 km/h**, lubrification partielle pluie) | `audioEngine.ts` + courbure lissée `getSmoothCurvatureAt` dans `tramEngine.ts` & `simWorkerProxy.ts` |
| **2. Éclairage cabine adaptatif nuit/tunnel** | `computeTunnelFactor` | Assombrissement doux du pupitre (`CabCockpit.tsx`) et reflets colorés des voyants sur le bas du pare-brise (`cabFrameAndHudRenderer.ts`) |
| **3. Reflets intérieurs et voyageurs la nuit** | — | Reflets discrets des néons chauds de plafond, cloison vitrée et silhouettes voyageurs dans le pare-brise quand `effDaylight < 0.68` (`cabFrameAndHudRenderer.ts`) |
| **4. Respiration et micro-mouvements conducteur** | `computeDriverMicroMotion` (amplifié sous forte traction/freinage) | Oscillation subtile caméra cabine (`CabViewRenderer.ts`) et micro-tremblement du manche (`ManipulatorControl.tsx`) |
| **5. Ambiance sonore continue selon revêtement** | `classifyTrackSurface` & `computeRollingBedProfile` (`PAVE`, `BALLAST`, `BETON`, `GAZON`) | Couche de roulement continue (`railNoiseGain`, `railFilter.frequency/Q`) dans `audioEngine.ts` |
| **6. Tunnels et passages sous voûte** | `buildTunnelZonesForLine`, `findActiveTunnelZone`, `computeTunnelFactor` | T14 (`T14-A`, `T14-B`, `T14-C`) & T9 (Porte de Choisy, Aéroport d'Orly) : portails/voûtes 3D + plafonniers bloom (`CabViewRenderer.ts`), chute lumineuse franche, coupure pluie, résonance acoustique (`audioEngine.ts`) |
| **7. Gouttes et éclaboussures haute vitesse** | — | Traînées radiales chassées par le vent > 20 km/h (jusqu'à ~52 px) et balayage essuie-glaces (`cabFrameAndHudRenderer.ts`) |
| **8. Inertie ressort-amortisseur du tachymètre** | `stepNeedleInertia` | Oscillateur du 2nd ordre avec léger dépassement puis amortissement sur l'aiguille vitesse et l'effort (`SpeedometerDial.tsx`) |
| **9. Réaction physique des voyageurs debout** | `computePassengerJoltLean` | Inclinaison longitudinale/latérale (freinage, accélération, force centrifuge) et bras levé pour se tenir (`passenger3D.ts`, `tramVehiclesRenderer.ts`) |
| **10. Acoustique / écho des annonces sonores** | `computeAnnouncementAcoustics` (`TUNNEL`, `OPEN_PLATFORM`, `EMPTY_TRAM`, `FULL_TRAM`) | Bus de délai/réverbération léger sur `playIdfmJingle` et modulation timbre/débit dans `audioEngine.ts` |
| **11. Délai ~0,5 s au démarrage de traction uniquement** | `stepTractionEngagementDelay` (`TRACTION_START_DELAY_SEC = 0.5`) | Appliqué uniquement lors de la transition neutre/frein → traction dans `physicsAndAutopilot.ts` (clic contacteur audio, indicateur `…` sur `ManipulatorControl.tsx`). **Instantané** pour le freinage, le retour au neutre et toute ré-accélération en cours de traction. |

### Champs ajoutés au protocole Worker / Snapshot
- `SimulationSnapshot` (`src/sim/types.ts`), `WorkerRenderFrame` (`src/sim/worker/workerTypes.ts`), `frameExtractor.ts`, `snapshotUtils.ts`, `simWorkerProxy.ts` :
  - `tunnelFactor?: number` (`0..1`)
  - `activeTunnelLabel?: string | null`
  - `trackSurface?: 'PAVE' | 'BALLAST' | 'BETON' | 'GAZON'`
  - `tractionEngaging?: boolean`

### Rendu chromatique cabine & halos lumineux
- Les halos (`drawLightBloom` / `getGlowSprite` dans `CabViewRenderer.ts`) conservent fidèlement la teinte émise (`blue`, `red`, `amber`, `orange`, `green`, `cyan`, `yellow`, `warm`, `white`) via composition `'source-over'` + cœur `'screen'` sans voile blanc en cabine.

---

## 11. Signalisation R17 / R18 / SAC / R25 (Île-de-France / T9)

Référentiels réglementaires modélisés : **IISR 6e partie**, **Arrêté du 24 novembre 1967**, recommandations **CEREMA** et **STRMTG**, exploitation tramway **Île-de-France / T9**.

### 11.1 Optiques et ordres d'allumage (de haut en bas)
- **Tête R17** (`trackAndSignalsRenderer.ts`, `OverheadMapRenderer.ts`) :
  1. **Haut — Barre horizontale blanche** : arrêt absolu (équivalent feu rouge).
  2. **Milieu — Disque blanc** :
     - **Fixe** : arrêt si possible (équivalent feu jaune, 4 s à la fermeture automatique dans `getAutoCloseStage`).
     - **Clignotant (`FLASHING_DISC`, ~1,2 Hz)** : dérangement carrefour / armoire SLT — franchissement en marche à vue **≤ 10 km/h + feux de détresse**, **sans arrêt obligatoire**.
  3. **Bas — Barre verticale blanche** : voie libre tout droit (équivalent feu vert).
- **Signal éteint (`DARK`)** : perte d'alimentation générale (toutes optiques R17 et SAC éteintes) — **arrêt strict obligatoire (type Stop)**, **feux de détresse**, puis franchissement en marche à vue **≤ 10 km/h**.
- **Tête R18 / aiguillage (`drawTerminusSwitchSignalImpl`, `drawTiroirEntrySignalImpl`, `drawTiroirShuntSignalImpl`, `drawOrlyDepotSignalImpl`)** : barre rouge horizontale (fermé), barre verte verticale (voie directe), barre orange oblique gauche `\` ou droite `/` (itinéraire dévié verrouillé).

### 11.2 Caisson SAC (Système d'Aide à la Conduite)
- **Losange orange (`◇`)** : *prise en compte (PEC)* — rame détectée sur boucle inductive, demande de priorité enregistrée auprès du contrôleur SLT.
- **Point d'exclamation bleu (`!`)** : *annonce* — changement imminent (**3 s / 3× avant ouverture**, **4 s / 4× avant fermeture**).
- Les couleurs du mini-indicateur sur `OverheadMapRenderer.ts` sont désormais strictement alignées avec la tête 3D et la norme réelle (losange `#F97316` orange, `!` `#60A5FA` bleu).

### 11.3 Traversées piétonnes R25 et temps de dégagement STRMTG
- **Signal R25** : deux feux rouges superposés (silhouette piéton rouge + mention `STOP` clignotante), **jamais de bonhomme vert** ; caisson éteint au repos et **balise sonore** (capot haut-parleur modélisé sur le mât).
- **Temps de dégagement (`computeR17ClearanceSec`)** : basé sur la vitesse de référence **STRMTG = 10 m/s** (`(largeurCarrefour + longueurRame) / 10`).

### 11.4 Matrice d'orientation vérifiée de TOUS les signaux d'aiguillage T9
Les extrémités des barres obliques sont calculées par la fonction pure **`computeSwitchSignalBarEndpoints(faceDir, direction, barHalf)`** (`src/sim/signalStateMachine.ts`) :
- `faceDir = -1` (Cabine A, regard `+s`) : `+x` monde = droite écran.
- `faceDir = +1` (Cabine B, regard `-s`) : `+x` monde = gauche écran.

| Signal | Position `s` | `faceDir` | Géométrie réelle devant le mât | Aspect ouvert affiché |
| :--- | :--- | :---: | :--- | :--- |
| `terminusSwitch` | `termS - 76` | `-1` | `x: 0 → -3,6` (gauche) | Orange **`\`** (`LEFT`) / Vert **`\|`** |
| `originSwitch` | `origS + 54` | `+1` | `x: -3,6 → 0` (gauche vu Cab B) | Orange **`\`** (`LEFT`) / Vert **`\|`** |
| Bretelle provisoire Vo1 | `co.vo1SignalS` | `-1` | `x: 0 → -3,6` | Orange **`\`** (`LEFT`) / Vert **`\|`** |
| Bretelle provisoire Vo2 | `co.vo2SignalS` | `+1` | `x: -3,6 → 0` | Orange **`\`** (`LEFT`) / Vert **`\|`** |
| Entrée tiroir terminus | `physEndS + 11` | `-1` | T1 `x=0` droit ; T2 `0 → -3,6` gauche | T1 Vert **`\|`** ; T2 Orange **`\`** |
| Entrée tiroir origine | `origS - 57` | `+1` | T1 `x=-3,6` droit ; T2 `-3,6 → 0` gauche | T1 Vert **`\|`** ; T2 Orange **`\`** |
| Sortie tiroir terminus T1 | `physEndS + 90` | `+1` | `s: +90 → +52` droit sur `x=0` | Vert **`\|`** (`STRAIGHT`) |
| Sortie tiroir terminus T2 | `physEndS + 90` | `+1` | `s: +86 → +52` converge `-3,6 → 0` (gauche Cab B) | Orange **`\`** (`LEFT`) |
| Sortie tiroir origine T1 | `origS - 144` | `-1` | `s: -144 → -106` droit sur `x=-3,6` | Vert **`\|`** (`STRAIGHT`) |
| Sortie tiroir origine T2 | `origS - 144` | `-1` | `s: -140 → -106` converge `0 → -3,6` (gauche Cab A) | Orange **`\`** (`LEFT`) |
| Dépôt d'Orly (Sud) | `orlyS + 168` | `-1` | Dépôt `0 → +4,0` (droite) ; Ligne droite | Dépôt Orange **`/`** ; Ligne Vert **`\|`** |
| Dépôt d'Orly (Nord) | `orlyS - 220` | `+1` | Dépôt `-3,6 → -7,6` (droite Cab B) ; Ligne droite | Dépôt Orange **`/`** ; Ligne Vert **`\|`** |

### 11.5 Détails d'immersion signalisation ajoutés
- Socles béton et casquettes pare-soleil 3D sur les mâts R17 et signaux d'aiguillage.
- Plaques d'identification déterministes style réseau T9 (`formatR17SignalPlaqueId` : `C-xx.1`, `S-xx.2`, `E-xx.1`, `G-xx.1`, `R25-xx.1`).
- Lignes d'effet de signal blanches et boucles inductives de détection dessinées entre les rails devant les mâts R17/R25.
- Armoires SLT de régulation carrefour avec voyant d'alimentation (vert nominal, ambre dérangement `FLASHING_DISC`, éteint en panne `DARK`).
- Voyants bleus de contrôle de lame verrouillée sur les moteurs d'aiguillage au sol.
- Capot de balise sonore piétonne sur les mâts R25.
- Contrôle réglementaire automatique (`evaluateR17FaultPassageRule`) + rappel unique à l'approche + affichage dynamique sur `SAEIVPanel.tsx`.
