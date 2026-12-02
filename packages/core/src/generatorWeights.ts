import type { GeneratorSteps, GeneratorWeights, Settings } from './types.js';

/**
 * Defaults of the generator weights (values in use before they became settings). The core and
 * access-side weights reproduce the placement before the generator diagram: cores evenly
 * spaced, the access on the north side unless the far side must stay blind.
 */
export const DEFAULT_GENERATOR_WEIGHTS: Readonly<GeneratorWeights> = Object.freeze({
  deadArea: 2.5,
  facadeFail: 1,
  orientationFail: 1,
  accessFail: 1,
  facadeRatioFail: 0.5,
  inMargin: 0.3,
  overLimit: 3,
  coreStep: 0.5,
  extraCoresAbove: 1.15,
  splitGain: 0.02,
  hallDepth: 1.4,
  mixDeviation: 1,
  coreEven: 1,
  coreInnerCorner: 0,
  accessNorth: 1,
  accessCourtyard: 0,
  accessStreet: 0,
  accessBlind: 3,
});

/** Generator weights of the settings, each unset or invalid value from the defaults. */
export function resolveGenerator(settings: Pick<Settings, 'generator'>): GeneratorWeights {
  const out = { ...DEFAULT_GENERATOR_WEIGHTS };
  for (const [k, v] of Object.entries(settings.generator ?? {}))
    if (k in out && typeof v === 'number' && Number.isFinite(v) && v >= 0)
      out[k as keyof GeneratorWeights] = v;
  return out;
}

/** All steps of the generator on. */
export const DEFAULT_GENERATOR_STEPS: Readonly<GeneratorSteps> = Object.freeze({
  darkCornerCore: true,
  splitForMix: true,
  extraCores: true,
  balanceProgramme: true,
  stackOutdoors: true,
});

/** Steps of the generator: those set to false are bypassed. */
export function resolveGeneratorSteps(settings: Pick<Settings, 'generatorSteps'>): GeneratorSteps {
  const out = { ...DEFAULT_GENERATOR_STEPS };
  for (const [k, v] of Object.entries(settings.generatorSteps ?? {}))
    if (k in out && typeof v === 'boolean') out[k as keyof GeneratorSteps] = v;
  return out;
}
