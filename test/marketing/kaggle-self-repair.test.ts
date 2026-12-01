/**
 * Self-repair of the Kaggle GPU workers: a job that fails because its worker's own setup broke (a corrupt model file,
 * a broken ComfyUI, a missing package) goes back in the queue instead of failing; the warm session is told to repair
 * itself, or is replaced by a fresh one; broken files in the account's model cache get the cache rebuilt from fresh
 * downloads. The notebook side (Python) is checked for syntax at the end.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { describe, it } from 'node:test';

import { MarketingRenderService } from '../../src/marketing/application/features/kaggle/service/marketing-render.service';
import {
  buildImageWorkerNotebook,
  buildVoiceWorkerNotebook,
  buildWorkerNotebook,
  buildWorkerSessionNotebook,
  MAX_JOB_REPAIRS,
  MAX_SESSION_REPAIRS,
  repairPlanFor,
  signMarketingWorkerToken,
  WORKER_NOTEBOOK_VERSION,
} from '../../src/marketing/application/features/kaggle/utils';
import { EKaggleAccountStatus, ERenderJobKind, ERenderJobStatus } from '../../src/marketing/application/shared';

interface Job {
  id: string;
  kind: ERenderJobKind;
  status: ERenderJobStatus;
  workerId: string;
  attempts: number;
  progress?: number;
  stageMessage?: string;

  payload: any;
  [key: string]: unknown;
}

function harness(options: { hfToken?: string } = {}) {
  process.env.MARKETING_WORKER_SECRET = 'test-worker-secret';
  const jobs = new Map<string, Job>();
  let nextId = 1;
  const accounts: Record<string, any>[] = [
    {
      username: 'acct-a',
      status: EKaggleAccountStatus.Ready,
      gpuHoursLeft: 30,
      quotaCheckedAt: new Date(),
      modelsDataset: 'acct-a/byajbazaar-models-old',
      modelsAttemptAt: null,
    },
  ];
  const health: { action: string; data: Record<string, unknown> }[] = [];
  const scheduled: Record<string, unknown>[] = [];
  const claimed: string[] = [];
  const busy = () =>
    [...jobs.values()].filter((j) => [ERenderJobStatus.Starting, ERenderJobStatus.Running].includes(j.status));
  const jobsRepo = {
    create: async (data: any): Promise<Job> => {
      const job: Job = { id: `j${nextId++}`, createdAt: new Date(), updatedAt: new Date(), attempts: 0, ...data };
      jobs.set(job.id, job);
      return job;
    },
    update: async (id: string, patch: any): Promise<Job> => {
      const job: Job = { ...jobs.get(id)!, ...patch, updatedAt: new Date() };
      jobs.set(id, job);
      return job;
    },
    updateIfBusy: async (id: string, patch: any) => jobsRepo.update(id, patch),
    findById: async (id: string) => jobs.get(id) ?? null,
    listSessions: async () => busy().filter((j) => j.kind === ERenderJobKind.Worker),
    claimNextForSession: async (session: Job) => {
      claimed.push(session.id);
      return null;
    },
    countWaiting: async () => [...jobs.values()].filter((j) => j.status === ERenderJobStatus.Waiting).length,
    findOpenFor: async (filter: { kind?: ERenderJobKind; workerId?: string }) =>
      [...jobs.values()].find(
        (j) =>
          (!filter.kind || j.kind === filter.kind) &&
          (!filter.workerId || j.workerId === filter.workerId) &&
          [ERenderJobStatus.Waiting, ERenderJobStatus.Starting, ERenderJobStatus.Running].includes(j.status),
      ) ?? null,
    listBatch: async () => [],
  };
  const accountsRepo = {
    list: async () => accounts,
    find: async (username: string) => accounts.find((a) => a.username === username) ?? null,
    update: async (username: string, patch: any) => {
      Object.assign(
        accounts.find((a) => a.username === username),
        patch,
      );
    },
    recordOutcome: async () => undefined,
  };
  const service = new MarketingRenderService(
    {
      publicApiBaseUrl: 'https://api.example.com',
      websocketUrl: 'wss://ws.example.com',
      huggingFaceToken: options.hfToken ?? 'hf_x',
    } as never,
    jobsRepo as never,
    accountsRepo as never,
    { findById: async () => null } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    { existsAsync: async () => false, removeAsync: async () => true } as never,
    {} as never,
    {
      workers: async () => accounts.map((a) => ({ id: a.username, concurrency: 2, provider: 'kaggle' })),
      gpuQuota: async () => ({ hoursLeft: 30 }),
      modelCacheTarget: async (id: string) => ({ provider: 'kaggle', username: id, key: 'k' }),
    } as never,
    { schedule: async (message: Record<string, unknown>) => void scheduled.push(message) } as never,
    {} as never,
    { voiceover: async () => undefined, photoshootJob: async () => undefined } as never,
    { kaggle: async () => ({ warmIdleMinutes: 30, autoRecover: true }) } as never,
    { record: async (e: any) => void health.push({ action: e.action, data: e.data }) } as never,
    {} as never,
    { info: () => undefined, warn: () => undefined, error: () => undefined } as never,
    {} as never, // photo reels (not used here)
  );

  /** A running warm session on acct-a with a video job in it. */
  const sessionWithJob = async (sessionExtra: Record<string, unknown> = {}, jobExtra: Record<string, unknown> = {}) => {
    const session = await jobsRepo.create({
      kind: ERenderJobKind.Worker,
      workerId: 'acct-a',
      status: ERenderJobStatus.Running,
      payload: {
        clips: [],
        session: { state: 'busy', notebookVersion: WORKER_NOTEBOOK_VERSION, ...sessionExtra },
      },
    });
    const job = await jobsRepo.create({
      kind: ERenderJobKind.Campaign,
      workerId: 'acct-a',
      status: ERenderJobStatus.Running,
      progress: 40,
      ...jobExtra,
      payload: { clips: [{ key: 'scene-1' }], sessionJobId: session.id, ...((jobExtra.payload as object) ?? {}) },
    });
    await jobsRepo.update(session.id, {
      payload: { ...session.payload, session: { ...session.payload.session, currentJobId: job.id } },
    });
    return { session: jobs.get(session.id)!, job: jobs.get(job.id)! };
  };
  const fail = (job: Job, message: string) =>
    service.handleWorkerEvent({
      jobId: job.id,
      token: signMarketingWorkerToken(job.id),
      status: 'failed',
      message,
    } as never);
  const poll = (session: Job, extra: Record<string, unknown> = {}) =>
    service.nextForSession({
      sessionId: session.id,
      token: signMarketingWorkerToken(session.id),
      remainingSeconds: 40_000,
      ...extra,
    } as never);
  return { service, jobs, accounts, health, scheduled, claimed, sessionWithJob, fail, poll, jobsRepo };
}

describe('repairPlanFor: which failures are about the worker itself', () => {
  const cases: [string, string | null][] = [
    ['Model download failed: Error while deserializing header: HeaderTooLarge', 'models'],
    [
      'Setup failed: safetensors_rust.SafetensorError: Error while deserializing header: MetadataIncompleteBuffer',
      'models',
    ],
    ['RuntimeError: PytorchStreamReader failed reading zip archive: failed finding central directory', 'models'],
    ['Could not download models/unet/Wan2.2-I2V-A14B-HighNoise-Q5_K_M.gguf', 'models'],
    ['Image worker setup failed: RuntimeError: ComfyUI exited: Traceback … No module named "comfy"', 'engine'],
    ["ComfyUI (a) exited: python: can't open file '/tmp/ComfyUI/main.py'", 'engine'],
    ['RuntimeError: Could not download ComfyUI: fatal: unable to access', 'engine'],
    ['ComfyUI has no UnetLoaderGGUF node — the ComfyUI checkout is too old', 'engine'],
    ["ModuleNotFoundError: No module named 'kornia'", 'packages'],
    ['ImportError: cannot import name "Qwen3VLForConditionalGeneration"', 'packages'],
    ['RuntimeError: CUDA error: an illegal memory access was encountered', 'session'],
    // Not the worker's setup: repairing would not help.
    ["Hugging Face refused FLUX.2 [klein] 9B (HTTP 403): the token's account must accept the licence", null],
    ['MARKETING_HF_TOKEN is not set: FLUX.2 [klein] 9B is gated on Hugging Face', null],
    ['torch.OutOfMemoryError: CUDA out of memory. Tried to allocate 2.00 GiB', null],
    ['Scene 2 failed the quality check: black frames', null],
    ['The job has no product photo', null],
    ['', null],
  ];
  for (const [message, kind] of cases) {
    it(`${kind ?? 'not repairable'}: ${message.slice(0, 70) || '(empty)'}`, () => {
      assert.equal(repairPlanFor(message)?.kind ?? null, kind);
    });
  }
});

describe('a job whose worker setup broke', () => {
  it('goes back in the queue; the session repairs itself at its next poll, then takes work again', async () => {
    const h = harness();
    const { session, job } = await h.sessionWithJob();
    assert.equal(await h.fail(job, 'Model download failed: Error while deserializing header: HeaderTooLarge'), true);

    const requeued = h.jobs.get(job.id);
    assert.equal(requeued.status, ERenderJobStatus.Waiting, 'not failed');
    assert.equal(requeued.payload.repairs, 1);
    assert.equal(requeued.payload.sessionJobId, null);
    assert.equal(requeued.attempts, 1);
    assert.match(requeued.stageMessage, /Repairing the GPU worker: a model file is broken/);
    assert.equal(h.jobs.get(session.id).status, ERenderJobStatus.Running, 'the session lives on');
    assert.deepEqual(
      { ...h.jobs.get(session.id).payload.session.repair, at: undefined },
      { kind: 'models', reason: 'a model file is broken', pipeline: 'video', at: undefined },
    );
    assert.deepEqual(
      h.health.map((e) => [e.action, e.data.repair, e.data.freshSession]),
      [['KAGGLE_SELF_REPAIR', 'models', false]],
    );
    assert.ok(h.scheduled.some((m) => m.step === 'dispatch'));

    // Next poll (the worker also reports the job's error): the repair order, before any work.
    const answer = await h.poll(session, { jobError: 'RuntimeError: Model download failed' });
    assert.deepEqual(answer, {
      repair: { kind: 'models', reason: 'a model file is broken', pipeline: 'video' },
      pollSeconds: 1,
    });
    assert.equal(h.claimed.length, 0, 'no work handed out with the order');
    const state = h.jobs.get(session.id).payload.session;
    assert.equal(state.repair, null);
    assert.equal(state.repairs, 1);
    assert.equal(state.pipeline, null);
    assert.equal(h.jobs.get(job.id).status, ERenderJobStatus.Waiting, 'the late error report does not fail the job');

    // Repaired: the session asks for work again.
    const after = await h.poll(session);
    assert.equal((after as { repair?: unknown }).repair, undefined);
    assert.deepEqual(h.claimed, [session.id]);
  });

  it('the error arriving with the poll (before the failure event) still gets the repair order in that poll', async () => {
    const h = harness();
    const { session, job } = await h.sessionWithJob();
    const answer = await h.poll(session, { jobError: "RuntimeError: ComfyUI (a) exited: can't open file 'main.py'" });
    assert.deepEqual(answer, {
      repair: { kind: 'engine', reason: 'ComfyUI is broken', pipeline: 'video' },
      pollSeconds: 1,
    });
    assert.equal(h.jobs.get(job.id).status, ERenderJobStatus.Waiting);
    assert.equal(h.claimed.length, 0);
  });

  it('a failure that is not about the worker fails the job as before', async () => {
    const h = harness();
    const { session, job } = await h.sessionWithJob();
    await h.fail(job, "Hugging Face refused FLUX.2 [klein] 9B (HTTP 403): the token's account must accept the licence");
    assert.equal(h.jobs.get(job.id).status, ERenderJobStatus.Failed);
    assert.equal(h.jobs.get(session.id).payload.session.repair, undefined);
    assert.equal(h.health.length, 0);
  });

  it(`a session repaired ${MAX_SESSION_REPAIRS} times already is replaced by a fresh one`, async () => {
    const h = harness();
    const { session, job } = await h.sessionWithJob({ repairs: MAX_SESSION_REPAIRS });
    await h.fail(job, "ModuleNotFoundError: No module named 'kornia'");
    assert.equal(h.jobs.get(job.id).status, ERenderJobStatus.Waiting);
    assert.match(h.jobs.get(job.id).stageMessage, /GPU worker replaced with a fresh one/);
    assert.equal(h.jobs.get(session.id).status, ERenderJobStatus.Failed, 'closed: its slot frees up');
    assert.deepEqual(await h.poll(h.jobs.get(session.id)), { stop: true, reason: 'the session was closed' });
    assert.equal(h.health[0].data.freshSession, true);
  });

  it('a broken GPU state needs a fresh session straight away', async () => {
    const h = harness();
    const { session, job } = await h.sessionWithJob();
    await h.fail(job, 'RuntimeError: CUDA error: an illegal memory access was encountered');
    assert.equal(h.jobs.get(job.id).status, ERenderJobStatus.Waiting);
    assert.equal(h.jobs.get(session.id).status, ERenderJobStatus.Failed);
  });

  it(`a job is retried after ${MAX_JOB_REPAIRS} repairs at most, then fails`, async () => {
    const h = harness();
    const { job } = await h.sessionWithJob({}, { payload: { repairs: MAX_JOB_REPAIRS } });
    await h.fail(job, 'Error while deserializing header: HeaderTooLarge');
    assert.equal(h.jobs.get(job.id).status, ERenderJobStatus.Failed);
  });
});

describe('broken files in the model cache', () => {
  const report = (h: ReturnType<typeof harness>, session: Job, cacheBroken: number) =>
    h.service.handleWorkerEvent({
      jobId: session.id,
      token: signMarketingWorkerToken(session.id),
      stage: 'sessionReady',
      message: 'ready',
      modelsCached: true,
      cacheBroken,
    } as never);

  it('the account stops using its cache at once and a fresh rebuild is queued (once)', async () => {
    const h = harness();
    const { session } = await h.sessionWithJob();
    await report(h, session, 2);
    const account = h.accounts[0];
    assert.equal(account.modelsDataset, null, 'new sessions no longer mount it (they download instead)');
    const setups = [...h.jobs.values()].filter((j) => j.kind === ERenderJobKind.Setup);
    assert.equal(setups.length, 1);
    assert.deepEqual(setups[0].payload, { clips: [], cacheOnly: true, rebuildCache: true });
    assert.equal(setups[0].status, ERenderJobStatus.Waiting);
    assert.deepEqual(
      h.health.map((e) => [e.action, e.data.broken, e.data.queued]),
      [['KAGGLE_MODEL_CACHE_REBUILD', 2, true]],
    );
    // Another session reports the same: no second build.
    await report(h, session, 2);
    assert.equal([...h.jobs.values()].filter((j) => j.kind === ERenderJobKind.Setup).length, 1);
  });

  it('the rebuild job builds from fresh downloads even though the dataset exists', async () => {
    const h = harness();
    const setup = await h.jobsRepo.create({
      kind: ERenderJobKind.Setup,
      workerId: 'acct-a',
      status: ERenderJobStatus.Waiting,
      payload: { clips: [], cacheOnly: true, rebuildCache: true },
    });
    h.accounts[0].modelsDataset = null;
    const cache = (await (h.service as any).modelCacheFor(setup)) as { rebuild?: boolean; dataset: string };
    assert.equal(cache.rebuild, true);
    assert.match(cache.dataset, /^acct-a\/byajbazaar-models-/);
    // Without the flag and with the current dataset recorded: nothing to build (unchanged behaviour).
    h.accounts[0].modelsDataset = cache.dataset;
    assert.equal(
      await (h.service as any).modelCacheFor({ ...setup, payload: { clips: [], cacheOnly: true } }),
      undefined,
    );
  });

  it('the regular cache check also builds fresh (a dataset that "exists" may be the broken one)', async () => {
    const h = harness();
    h.accounts[0].modelsDataset = null;
    await (h.service as any).queueModelCaches(['acct-a']);
    const [setup] = [...h.jobs.values()];
    assert.deepEqual(setup.payload, { clips: [], cacheOnly: true, rebuildCache: true });
  });
});

describe('the notebooks (Python)', () => {
  const python = (label: string, nb: unknown): string => {
    const source = (nb as { cells: { cell_type: string; source: string }[] }).cells
      .filter((c) => c.cell_type === 'code')
      .map((c) => c.source)
      .join('\n');
    const r = spawnSync('python3', ['-c', 'import ast,sys; ast.parse(sys.stdin.read())'], { input: source });
    assert.equal(r.status, 0, `${label}: ${String(r.stderr)}`);
    return source;
  };
  const clip = { key: 'scene-1', imageUrl: 'https://x', prompt: 'p', uploadUrl: 'https://x', seconds: 5 };

  it('every notebook that downloads models checks the files and replaces a half-cloned ComfyUI', () => {
    const notebooks: [string, unknown][] = [
      [
        'image',
        buildImageWorkerNotebook({
          jobId: 'j',
          token: 't',
          wsUrl: 'wss://x',
          type: 'campaign',
          mode: 'exact',
          title: 'T',
          targets: [{ index: 0, kind: 'scene', prompt: 'p', uploadUrl: 'https://x', width: 720, height: 1280 }],
        } as never),
      ],
      [
        'video',
        buildWorkerNotebook({ jobId: 'j', token: 't', wsUrl: 'wss://x', kind: 'campaign', clips: [clip] } as never),
      ],
      [
        'voice',
        buildVoiceWorkerNotebook({ jobId: 'j', token: 't', wsUrl: 'wss://x', voiceoverId: 'v', text: 'hi' } as never),
      ],
    ];
    for (const [label, nb] of notebooks) {
      const code = python(label, nb);
      assert.match(code, /def model_file_problem\(/, label);
      assert.match(code, /problem = download_problem\(part, /, `${label}: a finished download is checked`);
      assert.match(code, /trust_model_file\(dst\)/, `${label}: a whole download is never re-downloaded in a loop`);
      assert.match(code, /if comfy_checkout\(COMFY_DIR\):/, label);
      assert.doesNotMatch(code, /if not os\.path\.isdir\(COMFY_DIR\):/, `${label}: the old half-clone trap`);
    }
  });

  it('the account setup checks what goes into the cache and can rebuild it', () => {
    const code = python(
      'setup',
      buildWorkerNotebook({
        jobId: 'j',
        token: 't',
        wsUrl: 'wss://x',
        kind: 'setup',
        modelCache: { provider: 'kaggle', dataset: 'u/d', comfy: [], hf: [], rebuild: true },
      } as never),
    );
    assert.match(code, /REBUILD = bool\(CACHE and CACHE\.get\("rebuild"\)\)/);
    assert.match(code, /if state != "ready" or REBUILD:/);
    assert.match(code, /"--delete-old-versions"/);
    assert.match(code, /"size": os\.path\.getsize/);
    assert.match(code, /force_download=True/);
  });

  it('the warm worker checks its cache at boot and can repair itself on order', () => {
    const nb = buildWorkerSessionNotebook({
      jobId: 'j',
      token: 't',
      apiBaseUrl: 'https://x',
      wsUrl: 'wss://x',
      sessionSeconds: 3600,
      provider: 'kaggle',
    } as never);
    const code = python('worker', nb);
    assert.match(code, /problem = model_file_problem\(src, f\.get\("size"\), name=f\.get\("path"\)\)/);
    assert.match(code, /cacheBroken/);
    assert.match(code, /if answer\.get\("repair"\):[\s\S]*?repair_session\(answer\["repair"\]\)/);
    assert.match(code, /def repair_session\(order\):/);
    assert.match(WORKER_NOTEBOOK_VERSION, /self-repair/, 'running workers are replaced by the new notebook');
  });
});
