export type AiStyle = 'aggressive' | 'defensive' | 'balanced';

export interface AiTuning {
  backtrackPenalty: number;
  openingBookEnabled: boolean;
  openingBookMaxPly: number;
  hardBand: number;
  hardOpeningBand: number;
  hardOpeningFallbackBand: number;
  hardCandidateCap: number;
  mediumBand: number;
  mediumNoise: number;
  aiStyle: AiStyle;
}

export const DEFAULT_AI_TUNING: AiTuning = {
  backtrackPenalty: 45,
  openingBookEnabled: true,
  openingBookMaxPly: 10,
  hardBand: 6,
  hardOpeningBand: 70,
  hardOpeningFallbackBand: 140,
  hardCandidateCap: 2,
  mediumBand: 18,
  mediumNoise: 8,
  aiStyle: 'balanced',
};

/** Keep the default (70) opening-variety setting focused on the best two hard-mode moves. */
export function resolveHardCandidateCap(openingVariety: number): number {
  // Moving the slider above its default explicitly trades strength for variety.
  if (openingVariety >= 90) return 4;
  if (openingVariety >= 75) return 3;
  return DEFAULT_AI_TUNING.hardCandidateCap;
}
