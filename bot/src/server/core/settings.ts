export type BluetySettings = {
  workerUrl: string;
  workerSecret: string;
  minKarma: number;
  modelName: string;
};

export const DEFAULT_MIN_KARMA = 20;
export const DEFAULT_MODEL_NAME = 'qwen3-32b';

export type SettingGetter = (name: string) => Promise<unknown>;

function asString(value: unknown, fallback = ''): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number') return String(value);
  return fallback;
}

function asNonNegativeInt(value: unknown, fallback: number): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  return Math.trunc(parsed);
}

/** Read app settings (subreddit: workerUrl, modelName, minKarma; global: workerSecret). */
export async function loadSettings(get: SettingGetter): Promise<BluetySettings> {
  const [workerUrl, workerSecret, minKarma, modelName] = await Promise.all([
    get('workerUrl'),
    get('workerSecret'),
    get('minKarma'),
    get('modelName'),
  ]);
  return {
    workerUrl: asString(workerUrl).replace(/\/+$/, ''),
    workerSecret: asString(workerSecret),
    minKarma: asNonNegativeInt(minKarma, DEFAULT_MIN_KARMA),
    modelName: asString(modelName) || DEFAULT_MODEL_NAME,
  };
}
