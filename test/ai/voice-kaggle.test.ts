/**
 * ByajBazaar AI's Hindi voice on the warm Kaggle workers (ChatterBox): which replies go there and how they are written
 * for the voice, the workers' gateway token, the "assistant first" dispatch arithmetic, the pre-warm when a voice
 * session starts, and the worker notebook's voice lane (structure + Python syntax).
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';

import { assistant, owner } from './fakes';
import { AiConfig } from '../../src/ai/ai.config';
import type { IAiVoiceGpu } from '../../src/ai/application';
import { AiQueueController, toJob } from '../../src/ai/application/controllers/ai-jobs.controllers';
import { AiJobsService } from '../../src/ai/application/services/ai-jobs.service';
import { AiVoiceSessionsService, hindiAmount, mayReplyInHindi, speechFor, toHindiSpeech } from '../../src/ai/voice';
import {
  assistantVoiceLink,
  assistantVoiceSessions,
  buildWorkerSessionNotebook,
  workersNeeded,
} from '../../src/marketing/application/features/kaggle/utils';
import { CHATTERBOX_ALIGNMENT_PY } from '../../src/marketing/application/features/kaggle/utils/chatterbox-alignment.notebook';
import {
  CHATTERBOX_NODE,
  voiceEngineSource,
} from '../../src/marketing/application/features/kaggle/utils/voice-worker.notebook';

process.env.AI_VOICE_GATEWAY_URL = 'wss://voice.test';
process.env.AI_VOICE_TICKET_SECRET = 's'.repeat(48);
process.env.AI_VOICE_GATEWAY_KEY = 'k'.repeat(48);

describe('which voice speaks a reply', () => {
  const plan = (text: string, multilingual = true) =>
    speechFor(text, { speakReplies: true, maxChars: 400, multilingual });

  it('Hindi script → ChatterBox on Kaggle, with numbers as Hindi words', () => {
    const p = plan('चाँदी की पायल, 5 ग्राम, 70% शुद्धता — ₹1,500।');
    assert.equal(p.engine, 'chatterbox');
    assert.equal(p.language, 'hi');
    assert.equal(p.text, 'चाँदी की पायल, पाँच ग्राम, सत्तर प्रतिशत शुद्धता — एक हज़ार पाँच सौ रुपये।');
  });

  it('English → Cloudflare; Gujarati and Latin Hinglish stay text; Hindi without the Kaggle lane stays text', () => {
    assert.equal(plan('Saved. Silver Payal, 5 g.').engine, 'aura');
    assert.equal(plan('પાયલ સાચવી').reason, 'not_english');
    assert.equal(plan('Payal ka weight batayein?').reason, 'not_english');
    assert.equal(plan('पायल सेव हो गई।', false).reason, 'not_english');
  });

  it('Indian amounts and grams the way they are said', () => {
    assert.equal(hindiAmount(150000), 'एक लाख पचास हज़ार');
    assert.equal(hindiAmount(15500), 'पंद्रह हज़ार पाँच सौ');
    assert.equal(hindiAmount(25000000), 'दो करोड़ पचास लाख');
    assert.equal(
      toHindiSpeech('₹1,50,000 का लोन, 2.5 ग्राम, 22K', 400),
      'एक लाख पचास हज़ार रुपये का लोन, ढाई ग्राम, बाईस कैरेट',
    );
  });
});

describe('warm workers and the assistant', () => {
  it('each worker gets the gateway lane URL and a signed token (none when voice is off)', () => {
    const session = randomUUID();
    const link = assistantVoiceLink(session, 'kaggle-user', 40_000)!;
    assert.equal(link.url, 'wss://voice.test/v1/tts-workers');
    const [v, payload, signature] = link.token.split('.');
    assert.equal(v, 'v1');
    assert.equal(signature, createHmac('sha256', 's'.repeat(48)).update(`v1.${payload}`).digest('base64url'));
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString()) as Record<string, unknown>;
    assert.deepEqual([claims.kind, claims.wid, claims.acct], ['tts-worker', session, 'kaggle-user']);
    process.env.AI_VOICE_KAGGLE_TTS = 'false';
    assert.equal(assistantVoiceLink(session, 'kaggle-user', 40_000), null);
    delete process.env.AI_VOICE_KAGGLE_TTS;
  });

  it('a worker speaking for the assistant only counts for voice jobs: image / video work gets its own worker', () => {
    assert.equal(workersNeeded({ waitingVoice: 0, waitingOther: 1, freeHot: 1, freeCold: 0 }), 1);
    assert.equal(workersNeeded({ waitingVoice: 1, waitingOther: 0, freeHot: 1, freeCold: 0 }), 0);
    assert.equal(workersNeeded({ waitingVoice: 1, waitingOther: 1, freeHot: 0, freeCold: 2 }), 0);
    assert.equal(workersNeeded({ waitingVoice: 2, waitingOther: 1, freeHot: 1, freeCold: 1 }), 1);
  });

  const voiceSessions = (jobs: unknown, prefs = assistant().preferences) =>
    new AiVoiceSessionsService(
      new AiConfig(),
      {
        create: async (input: {
          shopId: string;
          actorUserId: string;
          conversationId: string | null;
          expiresAt: Date;
        }) => ({
          id: randomUUID(),
          ...input,
          status: 'open' as const,
          endReason: null,
          createdAt: new Date(),
          endedAt: null,
          lastActivityAt: null,
          audioMs: 0,
          partialAudioMs: 0,
          sttRequests: 0,
          sttLatencyMs: 0,
          sttErrors: 0,
          ttsChars: 0,
          ttsRequests: 0,
          ttsLatencyMs: 0,
          ttsErrors: 0,
          turns: 0,
        }),
        listOpen: async () => [],
        totals: async () => ({ sessions: 0, audioMs: 0, partialAudioMs: 0, ttsChars: 0, turns: 0 }),
      } as never,
      prefs,
      assistant().audit,
      jobs as never,
    );

  it('starting a voice session readies the Hindi voice and tells the app where it stands', async () => {
    const asked: Date[] = [];
    const state = { state: 'starting' as const, since: new Date().toISOString(), typicalSeconds: 240 };
    const grant = await voiceSessions({
      prepareHindiVoice: async (now: Date) => (asked.push(now), state),
    }).start(owner(), {});
    assert.equal(asked.length, 1);
    assert.deepEqual(grant.hindiVoice, state);
  });

  it('… but not for people whose replies are English (no GPU worker started for them)', async () => {
    const a = assistant();
    await a.preferences.save(owner().actorUserId, { language: 'en' });
    let asked = 0;
    const grant = await voiceSessions({ prepareHindiVoice: async () => (asked++, null) }, a.preferences).start(
      owner(),
      {},
    );
    assert.equal(asked, 0);
    assert.equal(grant.hindiVoice, null);
  });

  it('which reply settings can need the Hindi voice', () => {
    const p = (language: string, speechLanguage = 'auto', speakReplies = true) =>
      mayReplyInHindi({ language, speechLanguage, speakReplies } as never);
    assert.equal(p('hi'), true);
    assert.equal(p('auto'), true);
    assert.equal(p('auto', 'mr'), true);
    assert.equal(p('auto', 'en'), false);
    assert.equal(p('en'), false);
    assert.equal(p('hinglish'), false);
    assert.equal(p('hi', 'auto', false), false);
  });
});

describe('the Hindi voice warm-up (voice.prewarm)', () => {
  const quiet = { info() {}, warn() {}, error() {}, debug() {} };
  const jobsService = (gpu: Partial<IAiVoiceGpu>, queue: { enabled: boolean; enqueue?: unknown }) =>
    new AiJobsService(
      new AiConfig(),
      {} as never,
      queue as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      gpu as IAiVoiceGpu,
      quiet as never,
    );

  it('the queue delivery runs the prewarm job (it used to run `undefined` and fail every time)', async () => {
    assert.deepEqual(toJob({ type: 'voice.prewarm' } as never), { type: 'voice.prewarm' });
    const ran: unknown[] = [];
    const controller = new AiQueueController(
      { run: async (job: unknown) => (ran.push(job), 'starting') } as never,
      { verify: async () => true } as never,
      quiet as never,
    );
    assert.deepEqual(await controller.deliver({ header: () => 'sig' } as never, { type: 'voice.prewarm' } as never), {
      ok: true,
    });
    assert.deepEqual(ran, [{ type: 'voice.prewarm' }]);
  });

  it('no worker up or booting → one is asked for (queued, once a minute) and the app sees "starting"', async () => {
    const queued: unknown[] = [];
    const jobs = jobsService(
      { status: async () => ({ state: 'idle', since: null }) },
      { enabled: true, enqueue: async (job: unknown, options: unknown) => queued.push([job, options]) },
    );
    const now = new Date('2026-11-28T10:00:30Z');
    const state = await jobs.prepareHindiVoice(now);
    assert.deepEqual(state, { state: 'starting', since: now.toISOString(), typicalSeconds: 240 });
    assert.deepEqual(queued, [
      [{ type: 'voice.prewarm' }, { deduplicationId: `ai-voice-prewarm-${Math.floor(now.getTime() / 60_000)}` }],
    ]);
  });

  it('a worker already up or booting → nothing is started; none can start → "unavailable"', async () => {
    const since = new Date('2026-11-28T09:58:00Z');
    let queued = 0;
    const queue = { enabled: true, enqueue: async () => void queued++ };
    const up = await jobsService({ status: async () => ({ state: 'running', since }) }, queue).prepareHindiVoice();
    assert.deepEqual(up, { state: 'warm', since: since.toISOString(), typicalSeconds: 240 });
    const boot = await jobsService({ status: async () => ({ state: 'starting', since }) }, queue).prepareHindiVoice();
    assert.equal(boot.state, 'starting');
    assert.equal(boot.since, since.toISOString());
    const none = await jobsService(
      { status: async () => ({ state: 'unavailable', since: null, reason: 'resting' }) },
      queue,
    ).prepareHindiVoice();
    assert.equal(none.state, 'unavailable');
    assert.equal(queued, 0);
  });

  it('a failed status check still asks for a worker; a failed queue says "unavailable" (voice itself still works)', async () => {
    let queued = 0;
    const asked = await jobsService(
      {
        status: async () => {
          throw new Error('db down');
        },
      },
      { enabled: true, enqueue: async () => void queued++ },
    ).prepareHindiVoice();
    assert.equal(asked.state, 'starting');
    assert.equal(queued, 1);
    const failed = await jobsService(
      { status: async () => ({ state: 'idle', since: null }) },
      {
        enabled: true,
        enqueue: async () => {
          throw new Error('QStash publish failed (500)');
        },
      },
    ).prepareHindiVoice();
    assert.equal(failed.state, 'unavailable');
  });

  it('which warm sessions can speak for the assistant', () => {
    const now = Date.parse('2026-11-28T10:00:00Z');
    const ago = (ms: number) => new Date(now - ms).toISOString();
    const session = (status: string, state: string, updatedMsAgo: number, hotUntil: string | null = null) => ({
      id: `${status}-${state}-${updatedMsAgo}`,
      status,
      startedAt: ago(updatedMsAgo + 60_000),
      updatedAt: ago(updatedMsAgo),
      payload: { session: { state, aiVoiceHotUntil: hotUntil } },
    });
    const { running, booting } = assistantVoiceSessions(
      [
        session('RUNNING', 'idle', 30_000), // polling: yes
        session('RUNNING', 'idle', 10 * 60_000), // stopped polling: gone
        session('RUNNING', 'busy', 60_000), // image / video job: its voice engine is down
        session('RUNNING', 'busy', 60_000, new Date(now + 60_000).toISOString()), // speaking for the assistant: yes
        session('STARTING', 'starting', 2 * 60_000), // booting: yes
        session('STARTING', 'starting', 40 * 60_000), // never reported in: stuck
      ],
      now,
    );
    assert.deepEqual(
      running.map((s) => s.id),
      ['RUNNING-idle-30000', 'RUNNING-busy-60000'],
    );
    assert.equal(running[1].payload.session.aiVoiceHotUntil !== null, true);
    assert.deepEqual(
      booting.map((s) => s.id),
      ['STARTING-starting-120000'],
    );
  });
});

describe('the warm worker notebook', () => {
  const cells = (aiVoice?: { url: string; token: string }) =>
    (
      buildWorkerSessionNotebook({
        jobId: randomUUID(),
        token: 't',
        apiBaseUrl: 'https://api.test',
        wsUrl: 'wss://ws.test',
        sessionSeconds: 40_000,
        provider: 'kaggle',
        ...(aiVoice ? { aiVoice } : {}),
      }) as { cells: { cell_type: string; source: string }[] }
    ).cells
      .filter((c) => c.cell_type === 'code')
      .map((c) => c.source);

  it('has the AI voice lane, reports assistant demand at every poll, and stops heavy work from racing it', () => {
    const code = cells({ url: 'wss://voice.test/v1/tts-workers', token: 'v1.a.b' }).join('\n');
    assert.match(code, /def ai_lane\(\)/);
    assert.match(code, /"front": True/, 'assistant prompts go first in the voice engine');
    assert.match(code, /"aiVoiceHot": ai_voice_hot\(\)/);
    assert.match(code, /with WORKER\["voice_lock"\]/);
    assert.match(code, /FL_ChatterboxMultilingualTTS/);
  });

  it('reports the voice engine ready only once its model is loaded (a warm-up line spoken)', () => {
    const code = cells({ url: 'wss://voice.test/v1/tts-workers', token: 'v1.a.b' }).join('\n');
    // A cold engine spent the gateway's whole first-audio wait loading the model: every Hindi reply was dropped.
    assert.match(code, /def ai_warm\(\)/);
    assert.match(code, /AI\["warm_pid"\] = voice\["proc"\]\.pid/);
    assert.doesNotMatch(code, /"engineReady": ai_engine_ready\(\)/);
    assert.equal((code.match(/"engineReady": ai_voice_ready\(\)/g) ?? []).length, 2, 'hello and status');
    assert.match(code, /if not ai_voice_ready\(\):\n\s+ai_send\(\{"type": "error"/, 'no reply on a cold engine');
    assert.match(code, /"aiVoice": ai_voice_diag\(\)/, 'the lane state goes with every poll');
    // One prompt per part, sent as soon as it is spoken: a long reply's first audio does not wait for the rest.
    assert.match(code, /for index, part in enumerate\(parts\):[\s\S]*?"tts": ai_node\(/);
    assert.doesNotMatch(code, /graph\[f"tts\{i\}"\]/);
    assert.match(code, /AI_FIRST_PART, AI_PART_LIMIT, AI_MAX_PARTS = 80, 160, 100/, 'the whole reply, not 10 parts');
    // The first part stays short even when it holds several short sentences (they were merged up to 160 characters,
    // and the first audio waited for all of them). Same rule as the gateway's splitReply.
    assert.match(code, /limit = AI_PART_LIMIT if parts else AI_FIRST_PART/);
    assert.doesNotMatch(code, /limit = AI_FIRST_PART if not parts and not current else AI_PART_LIMIT/);
    // Where a reply's time goes (generating / MP3 conversion / sending), reported with the lane state.
    assert.match(code, /"error": None, "lastReply": None\}/);
    assert.match(code, /timing\["generateSeconds"\] \+= time\.time\(\) - part_started/);
    assert.match(code, /timing\["convertSeconds"\] \+= time\.time\(\) - mark/);
    assert.match(code, /AI\["diag"\]\["lastReply"\] = /);
    // ChatterBox Multilingual ran every sentence to 1000 speech tokens (40-60 s on a T4): capped by the text length,
    // patched into the node before the engine starts.
    assert.match(code, /def patch_chatterbox\(\)/);
    // Measured: Hindi speech is ~1.8 tokens per character; the cap leaves ~40 % on top (it used to allow ~2x plus
    // 60 tokens, and every sentence ran to it, ending in made-up words).
    assert.match(code, /max_new_tokens=min\(1000, 30 \+ int\(2\.5 \* len\(text\)\)\)/);
    // A sentence stops when its text is spoken: the official multilingual alignment analyser, written into the node.
    assert.match(code, /BB_INFERENCE_PY = json\.loads\(/);
    assert.match(code, /from \.bb_inference import install as _bb_install/);
    assert.match(code, /patch_chatterbox\(\) {2}# before the engine imports the node/);
    // The ChatterBox node turns its own errors into a one-sample silent clip: that is a failure, not speech.
    assert.equal((code.match(/< AI_MIN_AUDIO_BYTES/g) ?? []).length, 2, 'checked for the warm-up and for replies');
  });

  it('is valid Python with and without the lane (checked with python3 when available)', (t) => {
    const probe = spawnSync('python3', ['--version']);
    if (probe.error) {
      t.skip('python3 not installed');
      return;
    }
    for (const variant of [cells(), cells({ url: 'wss://voice.test/v1/tts-workers', token: 'v1.a.b' })]) {
      for (const source of variant) {
        const result = spawnSync('python3', ['-c', 'import ast,sys; ast.parse(sys.stdin.read())'], { input: source });
        assert.equal(result.status, 0, result.stderr.toString());
      }
    }
  });
});

describe('ChatterBox alignment stop (bb_inference.py, written into the node on the workers)', () => {
  it('uses the official multilingual heads, asks only those layers for attention, and cleans up after each sentence', () => {
    const py = CHATTERBOX_ALIGNMENT_PY;
    assert.match(py, /ALIGNED_HEADS = \[\(12, 15\), \(13, 11\), \(9, 2\)\]/);
    // The prompt pass runs exactly as the node runs it; the one-token steps ask no layer for attention weights
    // (the node asked all 30 on every token: the slow attention path).
    assert.match(py, /past_key_values=None, use_cache=True, output_attentions=True/);
    assert.match(py, /past_key_values=past, output_attentions=False/);
    assert.match(py, /finally:\n\s+spy\.remove\(\)/, 'hooks removed after every sentence');
    // Never worse than the node: its own inference on any failure.
    assert.match(py, /except Exception as exc:[\s\S]*?return original\(self, \*\*kwargs\)/);
    assert.match(py, /print\(f"BB T3: /, 'each sentence says how it ended (reported in admin health)');
    assert.doesNotMatch(py, /`|\$\{/, 'safe inside the String.raw template');
  });

  it('is valid Python', () => {
    const run = spawnSync('python3', ['-c', 'import ast,sys; ast.parse(sys.stdin.read())'], {
      input: CHATTERBOX_ALIGNMENT_PY,
      encoding: 'utf8',
    });
    if (run.error) return; // no Python on this machine
    assert.equal(run.status, 0, run.stderr);
  });
});

describe('warm worker boot: the voice engine first when it is wanted', () => {
  const build = (voiceFirst: boolean) =>
    (
      buildWorkerSessionNotebook({
        jobId: 'j1',
        token: 't',
        apiBaseUrl: 'https://api.test',
        sessionSeconds: 3600,
        aiVoice: { url: 'wss://voice.test/v1/tts-workers', token: 'v1.a.b' },
        ...(voiceFirst ? { voiceFirst: true } : {}),
      }) as { cells: { cell_type: string; source: string }[] }
    ).cells
      .map((c) => c.source)
      .join('\n');

  it('installs the voice node at boot (the engine then only starts), in the engine’s own repo', () => {
    const code = build(true);
    assert.match(code, /def boot_voice_packages\(\)/);
    assert.match(code, /\(comfy, voice, image\) if VOICE_FIRST else \(image, comfy, voice\)/);
    assert.match(
      voiceEngineSource(),
      /boot_wait\("voice_packages", "Installing the voice engine", 4\)\s+if not os\.path\.isdir\(NODE_DIR\):\s+subprocess\.run\(\["git", "clone"[^\n]*\n\s+if not WORKER\.get\("voice_installed"\):/,
      'the engine waits for the boot before it clones or installs anything',
    );
    assert.ok(voiceEngineSource().includes(`NODE_REPO = "${CHATTERBOX_NODE.repo}"`), 'same repo as the engine');
    assert.ok(voiceEngineSource().includes(`custom_nodes/${CHATTERBOX_NODE.dir}"`), 'same folder as the engine');
    assert.match(code, /voiceFirst\\?":true/);
    assert.doesNotMatch(build(false), /voiceFirst\\?":true/);
  });

  it('keeps the engine loaded in the always-ready hours and reports where a cold start goes', () => {
    const code = build(false);
    assert.match(code, /wanted = ai_voice_hot\(\) or AI\.get\("keep_until", 0\) > time\.time\(\)/);
    assert.match(code, /if answer\.get\("aiVoiceKeepSeconds"\) and WORKER\.get\("ai_voice"\):/);
    assert.match(code, /AI\["diag"\]\["readySeconds"\] = /);
    assert.match(code, /"boot": dict\(WORKER\.get\("boot_times"\) or \{\}\)/);
  });
});
