/**
 * A warm GPU worker that does not boot (Kaggle keeps it queued, the notebook fails, or it cannot reach the API) is
 * found within minutes by its boot watch and — when it was started for ByajBazaar AI's Hindi voice — replaced on
 * another account. It used to sit in "starting" for 25 minutes (and the assistant showed "Hindi voice warming up"),
 * because nothing looked at it until the next dispatch.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  laneStatus,
  MarketingRenderService,
} from '../../src/marketing/application/features/kaggle/service/marketing-render.service';
import {
  BOOT_CHECK_MS,
  BOOT_QUEUED_MAX_MS,
  BOOT_SILENT_MAX_MS,
  bootCheck,
  sessionStart,
  signMarketingWorkerToken,
  WORKER_NOTEBOOK_VERSION,
  STARTING_MAX_MS,
  inReadyWindow,
  READY_HANDOVER_SECONDS,
} from '../../src/marketing/application/features/kaggle/utils';
import { ERenderJobKind, ERenderJobStatus, EKaggleAccountStatus } from '../../src/marketing/application/shared';

const MIN = 60_000;

describe('bootCheck (is a booting warm worker stuck?)', () => {
  it('waits while Kaggle is still getting it going', () => {
    assert.deepEqual(bootCheck({ ageMs: 2 * MIN, reported: false, state: 'error' }), { stuck: false });
    assert.deepEqual(bootCheck({ ageMs: BOOT_QUEUED_MAX_MS - 1, reported: false, state: 'queued' }), { stuck: false });
    assert.deepEqual(bootCheck({ ageMs: BOOT_SILENT_MAX_MS - 1, reported: false, state: 'running' }), { stuck: false });
    assert.deepEqual(bootCheck({ ageMs: 20 * MIN, reported: true, state: 'running' }), { stuck: false });
    assert.deepEqual(bootCheck({ ageMs: 20 * MIN, reported: false, state: 'unknown' }), { stuck: false });
  });

  it('gives up on a session Kaggle keeps queued, and rests the account', () => {
    assert.deepEqual(bootCheck({ ageMs: BOOT_QUEUED_MAX_MS, reported: false, state: 'queued' }), {
      stuck: true,
      rest: true,
      reason: 'Kaggle kept the session queued (no GPU free on the account)',
    });
  });

  it('says why: notebook error, cancelled, ended, or no internet', () => {
    const error = bootCheck({ ageMs: BOOT_CHECK_MS, reported: false, state: 'error', failureMessage: 'pip failed' });
    assert.deepEqual(error, {
      stuck: true,
      rest: true,
      reason: 'Kaggle stopped the notebook with an error: pip failed',
    });
    assert.deepEqual(bootCheck({ ageMs: BOOT_CHECK_MS, reported: false, state: 'cancelled' }), {
      stuck: true,
      rest: false,
      reason: 'The Kaggle session was cancelled',
    });
    assert.match(
      (bootCheck({ ageMs: BOOT_CHECK_MS, reported: false, state: 'complete' }) as { reason: string }).reason,
      /without reaching ByajBazaar/,
    );
    assert.match(
      (bootCheck({ ageMs: BOOT_SILENT_MAX_MS, reported: false, state: 'running' }) as { reason: string }).reason,
      /never reached ByajBazaar.*internet/,
    );
  });

  it('closes anything still not up after STARTING_MAX_MS (no rest when Kaggle could not be asked)', () => {
    assert.deepEqual(bootCheck({ ageMs: STARTING_MAX_MS, reported: true, state: 'unknown' }), {
      stuck: true,
      rest: false,
      reason: 'The warm GPU worker never reported in',
    });
  });

  it('a replacement keeps the time the assistant first asked', () => {
    const since = '2026-11-28T13:08:00.000Z';
    const start = sessionStart({
      status: ERenderJobStatus.Starting,
      startedAt: '2026-11-28T13:20:00.000Z',
      payload: { session: { state: 'starting', forAssistant: { since } } },
    });
    assert.equal(start?.toISOString(), since);
  });
});

// ------------------------------------------------------------------ the render service with in-memory fakes

interface Job {
  id: string;
  kind?: ERenderJobKind;
  status: ERenderJobStatus;
  workerId: string;
  slot?: number;
  error?: string | null;
  startedAt?: Date;
  createdAt?: Date;
  updatedAt?: Date;
  payload: {
    session: {
      forAssistant: { since: string; attempt: number } | null;
      reportedAt?: string;
      notebookVersion?: string | null;
      aiVoice?: unknown;
    };
  };
}

function harness(kaggleStates: Record<string, 'queued' | 'running' | 'error' | 'complete'> = {}) {
  process.env.MARKETING_WORKER_SECRET = 'test-worker-secret';
  process.env.AI_VOICE_GATEWAY_URL = 'wss://voice.example.com';
  process.env.AI_VOICE_TICKET_SECRET = 'x'.repeat(40);
  const jobs = new Map<string, Job>();
  let nextId = 1;
  const accounts = ['acct-a', 'acct-b', 'acct-c'].map((username) => ({
    username,
    status: EKaggleAccountStatus.Ready as EKaggleAccountStatus,
    setupAttemptAt: null as Date | null,
    gpuHoursLeft: 30,
    quotaCheckedAt: new Date(),
    cooldownUntil: null as Date | null,
    lastAssignedAt: null as Date | null,
    lastError: null as string | null,
    modelsDataset: null,
  }));
  const pushes: string[] = [];
  /** The notebooks pushed (their session cell carries the job JSON). */
  const notebooks: { cells: { source: string }[] }[] = [];
  const kaggleSettings = {
    warmIdleMinutes: 30,
    autoRecover: true,
    alwaysReady: { enabled: false, from: '10:00', to: '21:00' },
  };
  /** Set to make every notebook push fail with this Kaggle message. */
  const pushError = { message: '' };
  const scheduled: { message: Record<string, unknown>; options?: Record<string, unknown> }[] = [];
  const logs: string[] = [];
  const busy = () =>
    [...jobs.values()].filter((j) => [ERenderJobStatus.Starting, ERenderJobStatus.Running].includes(j.status));
  const jobsRepo = {
    create: async (data: Omit<Job, 'id'>) => {
      const job: Job = { id: `s${nextId++}`, createdAt: new Date(), updatedAt: new Date(), ...data };
      jobs.set(job.id, job);
      return job;
    },
    update: async (id: string, patch: Partial<Job>) => {
      const job = { ...jobs.get(id)!, ...patch, updatedAt: new Date() };
      jobs.set(id, job);
      return job;
    },
    findById: async (id: string) => jobs.get(id) ?? null,
    listSessions: async () => busy().filter((j) => j.kind === ERenderJobKind.Worker),
    countBusyByWorker: async () =>
      busy().reduce<Record<string, number>>((acc, j) => ({ ...acc, [j.workerId]: (acc[j.workerId] ?? 0) + 1 }), {}),
    busySlots: async (workerId: string) =>
      busy()
        .filter((j) => j.workerId === workerId)
        .map((j) => j.slot),
    countWaiting: async () => 0,
    claimNextForSession: async () => null,
    findOpenFor: async (filter: { kind?: ERenderJobKind; workerId?: string }) =>
      [...jobs.values()].find(
        (j) =>
          (!filter.kind || j.kind === filter.kind) &&
          (!filter.workerId || j.workerId === filter.workerId) &&
          [ERenderJobStatus.Waiting, ERenderJobStatus.Starting, ERenderJobStatus.Running].includes(j.status),
      ) ?? null,
  };
  const accountsRepo = {
    list: async () => accounts,
    find: async (username: string) => accounts.find((a) => a.username === username) ?? null,
    update: async (username: string, patch: Record<string, unknown>) => {
      Object.assign(accounts.find((a) => a.username === username)!, patch);
    },
    upsert: async (patch: { username: string } & Record<string, unknown>) => {
      const account = accounts.find((a) => a.username === patch.username)!;
      Object.assign(account, patch);
      return account;
    },
    transition: async (username: string, from: EKaggleAccountStatus[], patch: Record<string, unknown>) => {
      const account = accounts.find((a) => a.username === username)!;
      if (!from.includes(account.status)) return false;
      Object.assign(account, patch);
      return true;
    },
  };
  const pool = {
    workers: async () => accounts.map((a) => ({ id: a.username, concurrency: 2, provider: 'kaggle' })),
    pushNotebook: async (workerId: string, kernel: { name: string }, notebook?: { cells: { source: string }[] }) => {
      if (notebook) notebooks.push(notebook);
      if (pushError.message) throw new Error(pushError.message);
      pushes.push(workerId);
      return { ref: `${workerId}/${kernel.name}`, url: '' };
    },
    gpuQuota: async () => ({ hoursLeft: 30 }),
    sessionStatus: async (workerId: string) => ({ state: kaggleStates[workerId] ?? 'running' }),
  };
  const scheduler = {
    schedule: async (message: Record<string, unknown>, options?: Record<string, unknown>) => {
      scheduled.push({ message, options });
    },
  };
  const logger = {
    info: (_: unknown, msg: string) => logs.push(msg),
    warn: (_: unknown, msg: string) => logs.push(msg),
    error: (_: unknown, msg: string) => logs.push(msg),
  };
  const config = {
    publicApiBaseUrl: 'https://api.example.com',
    websocketUrl: 'wss://ws.example.com',
    kaggleSessionHours: 12,
  };
  const activity = { record: async () => undefined };
  const none = {} as never;
  const service = new MarketingRenderService(
    config as never,
    jobsRepo as never,
    accountsRepo as never,
    none,
    none,
    none,
    none,
    none,
    none,
    none,
    pool as never,
    scheduler as never,
    none,
    none,
    { kaggle: async () => kaggleSettings } as never,
    activity as never,
    none,
    logger as never,
    {} as never, // photo reels (not used here)
  );
  /** Makes a session look `minutes` old. */
  const age = (id: string, minutes: number) => {
    const job = jobs.get(id)!;
    job.startedAt = new Date(Date.now() - minutes * MIN);
    job.updatedAt = new Date(Date.now() - minutes * MIN);
  };
  return { service, jobs, accounts, pushes, pushError, scheduled, logs, age, notebooks, kaggleSettings };
}

describe('the warm worker boot watch', () => {
  it('a worker started for the assistant is watched from its start', async () => {
    const h = harness();
    assert.equal(await h.service.warmForAssistant(), 'starting');
    const [session] = [...h.jobs.values()];
    assert.equal(session.status, ERenderJobStatus.Starting);
    assert.equal(session.payload.session.forAssistant.attempt, 1);
    assert.deepEqual(
      h.scheduled.map((s) => [s.message.step, s.message.renderJobId, s.options?.delaySeconds]),
      [['watch', session.id, BOOT_CHECK_MS / 1000]],
    );
  });

  it('queued on Kaggle too long: the account rests and the next account boots a replacement', async () => {
    const h = harness({ 'acct-a': 'queued' });
    await h.service.warmForAssistant();
    const first = [...h.jobs.values()][0];
    const firstAccount = first.workerId;
    const since = first.payload.session.forAssistant.since;
    h.age(first.id, 9);
    await h.service.watch(first.id);

    const closed = h.jobs.get(first.id)!;
    assert.equal(closed.status, ERenderJobStatus.Failed);
    assert.equal(closed.error, 'Kaggle kept the session queued (no GPU free on the account)');
    const rested = h.accounts.find((a) => a.username === firstAccount)!;
    assert.ok(rested.cooldownUntil && rested.cooldownUntil.getTime() > Date.now());
    assert.match(String(rested.lastError), /queued/);

    const replacement = [...h.jobs.values()].find((j) => j.id !== first.id)!;
    assert.equal(replacement.status, ERenderJobStatus.Starting);
    assert.notEqual(replacement.workerId, firstAccount);
    assert.deepEqual(replacement.payload.session.forAssistant, { since, attempt: 2 });
    assert.ok(h.logs.includes('Warm GPU worker did not boot'));
  });

  it('still booting normally: re-armed, nothing else happens', async () => {
    const h = harness({ 'acct-a': 'queued', 'acct-b': 'queued', 'acct-c': 'queued' });
    await h.service.warmForAssistant();
    const first = [...h.jobs.values()][0];
    h.age(first.id, 4);
    await h.service.watch(first.id);
    assert.equal(h.jobs.get(first.id)!.status, ERenderJobStatus.Starting);
    assert.equal(h.pushes.length, 1);
    assert.equal(h.scheduled.filter((s) => s.message.step === 'watch').length, 2);
    assert.ok(h.logs.includes('Warm GPU worker still booting'));
  });

  it('reported in (sessionBooting) but not ready yet: not mistaken for "no internet"', async () => {
    const h = harness();
    await h.service.warmForAssistant();
    const first = [...h.jobs.values()][0];
    const token = signMarketingWorkerToken(first.id);
    await h.service.handleWorkerEvent({ jobId: first.id, token, stage: 'sessionBooting', message: 'booting' } as never);
    assert.ok(h.jobs.get(first.id)!.payload.session.reportedAt);
    assert.equal(h.jobs.get(first.id)!.payload.session.forAssistant.attempt, 1); // kept
    h.age(first.id, 12);
    await h.service.watch(first.id);
    assert.equal(h.jobs.get(first.id)!.status, ERenderJobStatus.Starting);
    assert.ok(h.logs.includes('Warm GPU worker reported in'));
  });

  it('gives up after a few tries', async () => {
    const h = harness({ 'acct-a': 'error', 'acct-b': 'error', 'acct-c': 'error' });
    await h.service.warmForAssistant();
    for (let i = 0; i < 5; i++) {
      const open = [...h.jobs.values()].find((j) => j.status === ERenderJobStatus.Starting);
      if (!open) break;
      h.age(open.id, 4);
      await h.service.watch(open.id);
    }
    assert.equal(h.pushes.length, 3);
    assert.ok([...h.jobs.values()].every((j) => j.status === ERenderJobStatus.Failed));
    assert.ok(h.logs.includes('Assistant voice: giving up on a GPU worker for now'));
  });

  it('a marketing worker that does not boot is not re-started for the assistant', async () => {
    const h = harness({ 'acct-a': 'complete' });
    const session = await (
      h.service as unknown as { startSession(a: string, s: number): Promise<boolean> }
    ).startSession('acct-a', 1);
    assert.equal(session, true);
    const [first] = [...h.jobs.values()];
    h.age(first.id, 4);
    await h.service.watch(first.id);
    assert.equal(h.jobs.get(first.id)!.status, ERenderJobStatus.Failed);
    assert.equal(h.pushes.length, 1);
  });
});

describe('workers on an older notebook', () => {
  const poll = (h: ReturnType<typeof harness>, id: string, extra: Record<string, unknown> = {}) =>
    h.service.nextForSession({
      sessionId: id,
      token: signMarketingWorkerToken(id),
      remainingSeconds: 40_000,
      ...extra,
    } as never);

  it('new sessions are stamped with the notebook version and keep working', async () => {
    const h = harness();
    await h.service.warmForAssistant();
    const [session] = [...h.jobs.values()];
    assert.equal(session.payload.session.notebookVersion, WORKER_NOTEBOOK_VERSION);
    const answer = await poll(h, session.id, {
      aiVoice: {
        engine: 'ready',
        connected: true,
        warmSeconds: 41.27,
        firstAudioSeconds: 3.2,
        spoken: 2,
        failed: 0,
        lastReply: {
          chars: 253,
          parts: 3,
          generateSeconds: 9.456,
          convertSeconds: 0.31,
          sendSeconds: 0.08,
          totalSeconds: 9.9,
          t3: '98 tokens, stopped at the end of the text',
          x: 1,
        },
        readySeconds: 212.4,
        boot: { comfy_requirements: 40, voice_packages: 95.4, voice: 20, unknown: 3, analyst: -1 },
      },
    });
    assert.equal((answer as { stop?: boolean }).stop, undefined);
    assert.equal(h.jobs.get(session.id)!.status, ERenderJobStatus.Running);
    assert.deepEqual(h.jobs.get(session.id)!.payload.session.aiVoice, {
      engine: 'ready',
      connected: true,
      warmSeconds: 41.3,
      firstAudioSeconds: 3.2,
      spoken: 2,
      failed: 0,
      error: null,
      lastReply: {
        chars: 253,
        parts: 3,
        generateSeconds: 9.5,
        convertSeconds: 0.3,
        sendSeconds: 0.1,
        totalSeconds: 9.9,
        t3: '98 tokens, stopped at the end of the text',
      },
      readySeconds: 212.4,
      boot: { comfy_requirements: 40, voice_packages: 95, voice: 20 },
    });
  });

  it('a session from before the last deploy is stopped, and the assistant gets a new worker at once', async () => {
    const h = harness();
    await h.service.warmForAssistant();
    const [old] = [...h.jobs.values()];
    old.status = ERenderJobStatus.Running;
    old.payload.session.notebookVersion = undefined; // started by the previous API version
    const answer = await poll(h, old.id, { aiVoiceHot: true });
    assert.equal((answer as { stop?: boolean }).stop, true);
    assert.match(String((answer as { reason?: string }).reason), /older worker notebook/);
    assert.equal(h.jobs.get(old.id)!.status, ERenderJobStatus.Done);
    const replacement = [...h.jobs.values()].find((j) => j.id !== old.id)!;
    assert.equal(replacement.status, ERenderJobStatus.Starting);
    assert.equal(replacement.payload.session.notebookVersion, WORKER_NOTEBOOK_VERSION);
    assert.ok(h.logs.includes('Warm GPU worker replaced: older notebook'));
  });

  it('an old marketing-only session is stopped without starting one for the assistant', async () => {
    const h = harness();
    await (h.service as unknown as { startSession(a: string, s: number): Promise<boolean> }).startSession('acct-a', 1);
    const [old] = [...h.jobs.values()];
    old.payload.session.notebookVersion = 'older';
    await poll(h, old.id);
    assert.equal(h.jobs.get(old.id)!.status, ERenderJobStatus.Done);
    assert.equal(h.pushes.length, 1);
  });

  it('laneStatus keeps only known, bounded fields', () => {
    assert.equal(laneStatus(null), null);
    assert.equal(laneStatus('x'), null);
    assert.deepEqual(laneStatus({ engine: 'cold', spoken: -3, failed: 1.9, error: 'e'.repeat(500), extra: 1 }), {
      engine: 'cold',
      connected: false,
      warmSeconds: null,
      firstAudioSeconds: null,
      spoken: 0,
      failed: 1,
      error: 'e'.repeat(300),
      lastReply: null,
      readySeconds: null,
      boot: null,
    });
  });
});

describe('accounts stuck "setting up"', () => {
  const dispatches = (h: ReturnType<typeof harness>) => h.scheduled.filter((s) => s.message.step === 'dispatch');

  it('setting up with no setup job left: the setup starts again (it used to stay "setting up" for hours)', async () => {
    const h = harness();
    const stuck = h.accounts[0];
    stuck.status = EKaggleAccountStatus.SettingUp;
    stuck.setupAttemptAt = new Date(Date.now() - 335 * MIN);
    await h.service.syncAccounts();
    assert.equal(stuck.status, EKaggleAccountStatus.SettingUp);
    assert.ok(stuck.setupAttemptAt.getTime() > Date.now() - MIN, 'a fresh attempt');
    const setup = [...h.jobs.values()].filter((j) => j.kind === ERenderJobKind.Setup);
    assert.deepEqual(
      setup.map((j) => [j.workerId, j.status]),
      [[stuck.username, ERenderJobStatus.Waiting]],
    );
    assert.ok(h.logs.includes('Kaggle account was setting up without a setup job — starting its setup again'));

    // With its setup job waiting, nothing changes.
    await h.service.syncAccounts();
    assert.equal([...h.jobs.values()].filter((j) => j.kind === ERenderJobKind.Setup).length, 1);
  });

  it("a setup job sent back by Kaggle's session limit is tried again (setups are not counted as waiting work)", async () => {
    const h = harness();
    const account = h.accounts[0];
    account.status = EKaggleAccountStatus.SettingUp;
    const job = await (h.service as unknown as { jobs: { create(data: unknown): Promise<Job> } }).jobs.create({
      kind: ERenderJobKind.Setup,
      workerId: account.username,
      status: ERenderJobStatus.Starting,
      payload: { clips: [] },
      progress: 0,
      attempts: 0,
    });
    h.pushError.message = 'Maximum batch GPU session count of 2 reached';
    const started = await (
      h.service as unknown as { startJob(j: Job, w: string, s: number): Promise<boolean> }
    ).startJob(job, account.username, 0);
    assert.equal(started, false);
    assert.equal(h.jobs.get(job.id)!.status, ERenderJobStatus.Waiting);
    assert.equal(dispatches(h).length, 1, 'a dispatch is scheduled to try it again');
  });

  it('the assistant asking for a worker nudges a setup that has not moved', async () => {
    const h = harness();
    h.accounts[2].status = EKaggleAccountStatus.SettingUp;
    h.accounts[2].setupAttemptAt = new Date(Date.now() - 30 * MIN);
    assert.equal(await h.service.warmForAssistant(), 'starting', 'the other accounts still start a worker');
    assert.equal(dispatches(h).length, 1);

    const fresh = harness();
    fresh.accounts[2].status = EKaggleAccountStatus.SettingUp;
    fresh.accounts[2].setupAttemptAt = new Date();
    await fresh.service.warmForAssistant();
    assert.equal(dispatches(fresh).length, 0, 'a setup that just started is left alone');
  });
});

describe('always ready (a warm worker kept up during set hours, so nothing waits for a boot)', () => {
  /** A UTC time that is hh:mm in India (UTC+5:30). */
  const ist = (hh: number, mm = 0) => new Date(Date.UTC(2026, 11, 1, hh, mm) - 330 * MIN);
  const window = (from: string, to: string, enabled = true) => ({ enabled, from, to });

  it('the window is India time; it can run past midnight; from = to is all day; off or malformed = never', () => {
    assert.equal(inReadyWindow(window('10:00', '21:00'), ist(10, 0)), true);
    assert.equal(inReadyWindow(window('10:00', '21:00'), ist(20, 59)), true);
    assert.equal(inReadyWindow(window('10:00', '21:00'), ist(21, 0)), false);
    assert.equal(inReadyWindow(window('10:00', '21:00'), ist(9, 59)), false);
    assert.equal(inReadyWindow(window('22:00', '02:00'), ist(23, 30)), true);
    assert.equal(inReadyWindow(window('22:00', '02:00'), ist(1, 59)), true);
    assert.equal(inReadyWindow(window('22:00', '02:00'), ist(12, 0)), false);
    assert.equal(inReadyWindow(window('00:00', '00:00'), ist(4, 0)), true);
    assert.equal(inReadyWindow(window('10:00', '21:00', false), ist(12, 0)), false);
    assert.equal(inReadyWindow(window('25:00', '21:00'), ist(12, 0)), false);
    assert.equal(inReadyWindow(undefined, ist(12, 0)), false);
  });

  it('outside the window (or turned off) nothing starts', async () => {
    const h = harness();
    assert.equal(await h.service.keepReady(ist(12)), 'off', 'off by default');
    h.kaggleSettings.alwaysReady = window('10:00', '21:00');
    assert.equal(await h.service.keepReady(ist(22)), 'off');
    assert.equal(h.pushes.length, 0);
  });

  it('in the window: one worker starts, booting its voice engine first; while it boots or runs, no second one', async () => {
    const h = harness();
    h.kaggleSettings.alwaysReady = window('10:00', '21:00');
    assert.equal(await h.service.keepReady(ist(12)), 'starting');
    assert.equal(h.pushes.length, 1);
    const session = h.notebooks[0].cells.map((c) => c.source).join('\n');
    assert.match(session, /voiceFirst\\?":true/, 'the boot installs and copies the voice engine first');
    const [worker] = [...h.jobs.values()];
    assert.equal(worker.payload.session.forAssistant, null);
    assert.equal(await h.service.keepReady(ist(12, 1)), 'ready', 'booting counts');
    worker.status = ERenderJobStatus.Running;
    (worker.payload.session as { remainingSeconds?: number }).remainingSeconds = 5 * 3600;
    assert.equal(await h.service.keepReady(ist(15)), 'ready');
    assert.equal(h.pushes.length, 1);
    assert.ok(h.logs.includes('Warm GPU worker started for always ready'));
  });

  it('before Kaggle ends the session (12 h), the replacement boots while the old one still works', async () => {
    const h = harness();
    h.kaggleSettings.alwaysReady = window('10:00', '21:00');
    await h.service.keepReady(ist(10));
    const [old] = [...h.jobs.values()];
    old.status = ERenderJobStatus.Running;
    (old.payload.session as { remainingSeconds?: number }).remainingSeconds = READY_HANDOVER_SECONDS - 60;
    assert.equal(await h.service.keepReady(ist(20)), 'starting');
    assert.equal(h.pushes.length, 2);
    assert.equal(h.jobs.get(old.id)!.status, ERenderJobStatus.Running, 'the old one is not stopped for it');
  });

  it('the kept worker is not sent home for idling, and keeps its voice engine loaded; outside the window it is', async () => {
    const h = harness();
    h.kaggleSettings.alwaysReady = window('00:00', '00:00'); // all day
    await h.service.keepReady();
    const [worker] = [...h.jobs.values()];
    worker.status = ERenderJobStatus.Running;
    Object.assign(worker.payload.session, {
      state: 'idle',
      idleSince: new Date(Date.now() - 3 * 60 * MIN).toISOString(),
    });
    const poll = () =>
      h.service.nextForSession({
        sessionId: worker.id,
        token: signMarketingWorkerToken(worker.id),
        remainingSeconds: 40_000,
      } as never) as Promise<{ stop?: boolean; aiVoiceKeepSeconds?: number }>;
    const kept = await poll();
    assert.equal(kept.stop, undefined, 'idle 3 h, still up');
    assert.equal(kept.aiVoiceKeepSeconds, 600);
    h.kaggleSettings.alwaysReady = window('00:00', '00:00', false);
    assert.equal((await poll()).stop, true, 'the usual idle rule again');
  });
});
