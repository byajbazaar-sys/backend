/**
 * Self-repair of the Kaggle GPU workers: which failures come from a worker's own setup (and so are worth repairing
 * and trying again) rather than from the job (a bad photo, a gated model, a quality check) — see
 * docs/MARKETING_KAGGLE_PIPELINE.md § 7 "Self-repair".
 *
 * - models: a model file is corrupt or half-written → the session checks every model file, deletes broken ones (or,
 *   when none looks broken, that work's models) and the next job downloads them fresh.
 * - engine: ComfyUI did not start / is broken → a fresh ComfyUI checkout (models kept), installs run again.
 * - packages: a Python package is missing or broken → as engine (fresh checkout, installs run again).
 * - session: the GPU / CUDA state of the process is broken → nothing inside it can fix that: a fresh Kaggle session.
 */
export type KaggleRepairKind = 'models' | 'engine' | 'packages' | 'session';

export interface KaggleRepairPlan {
  kind: KaggleRepairKind;
  /** Short reason for logs and the admin activity log. */
  reason: string;
}

/** Repairs (and retries) of one job before it fails for good. */
export const MAX_JOB_REPAIRS = 2;
/** In-place repairs of one warm session; after that it is replaced by a fresh session. */
export const MAX_SESSION_REPAIRS = 2;

/** Not the worker's setup: repairing would not help (or the job handles it itself). */
const NOT_REPAIRABLE = [
  /Hugging Face refused/i,
  /MARKETING_HF_TOKEN/,
  /has no product photo/i,
  /out of memory/i,
  /quality check/i,
  /no longer exists/i,
  /cancelled by/i,
];

const PATTERNS: [KaggleRepairKind, string, RegExp][] = [
  [
    'session',
    'the GPU is in a broken state',
    /CUDA error: (an illegal memory access|unspecified launch failure|misaligned address|device-side assert)|CUBLAS_STATUS_(EXECUTION_FAILED|INTERNAL_ERROR)|CUDNN_STATUS_(EXECUTION_FAILED|INTERNAL_ERROR)|NCCL error|CUDA driver version is insufficient|no CUDA-capable device/i,
  ],
  [
    'models',
    'a model file is broken',
    /HeaderTooLarge|Error while deserializing header|MetadataIncompleteBuffer|incomplete metadata|SafetensorError|safetensors_rust|invalid load key|PytorchStreamReader failed|failed finding central directory|file might be corrupted|is not a zip file|Unable to load weights|not a valid GGUF|GGUF (file|magic)|Ran out of input|unexpected EOF|EOFError|Could not download (?!ComfyUI)|came out broken/i,
  ],
  [
    'engine',
    'ComfyUI is broken',
    /ComfyUI( \([a-z]+\))? exited|ComfyUI install failed|Could not download ComfyUI|ComfyUI has no \w+ node|Could not install \w|can't open file '[^']*main\.py'|No such file or directory: '\/tmp\/ComfyUI|IMPORT FAILED|Cannot import .* module for custom nodes/i,
  ],
  [
    'packages',
    'a Python package is missing or broken',
    /ModuleNotFoundError|No module named|ImportError|cannot import name|undefined symbol|returned non-zero exit status \d+.*pip|pip.*returned non-zero exit status/i,
  ],
];

/**
 * What to repair for a job failure message (the notebook's failure event, or the error the session caught), or null
 * when the failure is not about the worker's setup.
 */
export function repairPlanFor(message: string | null | undefined): KaggleRepairPlan | null {
  const text = String(message ?? '');
  if (!text.trim() || NOT_REPAIRABLE.some((re) => re.test(text))) return null;
  for (const [kind, reason, re] of PATTERNS) if (re.test(text)) return { kind, reason };
  return null;
}
