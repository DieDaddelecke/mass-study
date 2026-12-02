import type { GeneratorWeights, Settings } from './types.js';

/** Defaults of the generator weights (values in use before they became settings). */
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
});

/** Generator weights of the settings, each unset or invalid value from the defaults. */
export function resolveGenerator(settings: Pick<Settings, 'generator'>): GeneratorWeights {
  const out = { ...DEFAULT_GENERATOR_WEIGHTS };
  for (const [k, v] of Object.entries(settings.generator ?? {}))
    if (k in out && typeof v === 'number' && Number.isFinite(v) && v >= 0)
      out[k as keyof GeneratorWeights] = v;
  return out;
}
