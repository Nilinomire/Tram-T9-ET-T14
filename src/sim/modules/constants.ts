/**
 * Rôle : Centralise les constantes physiques partagées par les modules de simulation (gravité, limites, seuils).
 * Lit : Aucune dépendance.
 * Modifie : Aucun état (constantes pures en lecture seule).
 * Ne doit pas : Importer des modules de simulation, de rendu, d'audio ou d'interface React.
 */
export const GRAVITY = 9.81;
export const EMPTY_MASS_KG = 56000;
export const TRAM_LENGTH_M = 45;
export const MAX_TRACTION_N = 92000;
export const MAX_SERVICE_BRAKE_N = 108000;
export const MAX_EMERGENCY_BRAKE_N = 185000;
export const CAR_COLORS = [
  '#E2E8F0',
  '#334155',
  '#1D4ED8',
  '#DC2626',
  '#475569',
  '#0D9488',
  '#D97706',
];
