/**
 * Reel motions chosen by the jeweller: checked like the AI's own motions (the jewellery stays still, no people), turned
 * into the same camera move for the prompt and the worker's keyframes, saved for later — and nothing changes for reels
 * made without one (the default motions that already work).
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { describe, it } from 'node:test';

import {
  MarketingReelMotionsService,
  requireReelMotion,
} from '../../src/marketing/application/features/campaigns/service/marketing-reel-motions.service';
import {
  buildSceneVideoPrompt,
  parseReelMotion,
  reelMotionCameraText,
  reelMotionWorkerSpec,
  safeMotion,
} from '../../src/marketing/application/features/campaigns/utils';
import { MarketingRenderService } from '../../src/marketing/application/features/kaggle/service/marketing-render.service';
import { CELL_RENDER_AND_MERGE } from '../../src/marketing/application/features/kaggle/utils/reel-worker.notebook';
import {
  EAssetStatus,
  ERenderJobKind,
  MAX_SAVED_REEL_MOTIONS,
  REEL_CAMERA_MOVES,
  ReelMotion,
  SavedReelMotion,
} from '../../src/marketing/application/shared';

describe('reel motion: checking what the jeweller chose', () => {
  it('accepts every camera move and strength; normal is the default strength', () => {
    for (const camera of REEL_CAMERA_MOVES) {
      assert.deepEqual(parseReelMotion({ camera }), { motion: { camera, strength: 'normal', ambience: null } });
    }
    assert.deepEqual(
      parseReelMotion({ camera: 'circle-clockwise', strength: 'strong', ambience: '  rose petals drifting. ' }),
      {
        motion: { camera: 'circle-clockwise', strength: 'strong', ambience: 'rose petals drifting' },
      },
    );
  });

  it('refuses what would warp the piece or bring people in — the same rules as the AI motions', () => {
    const problem = (raw: unknown) =>
      'problem' in parseReelMotion(raw) ? (parseReelMotion(raw) as { problem: string }).problem : null;
    assert.match(String(problem({ camera: 'orbit' })), /Unknown camera move/);
    assert.match(String(problem({ camera: 'push-in', strength: 'wild' })), /Unknown motion strength/);
    assert.match(
      String(problem({ camera: 'push-in', ambience: 'the necklace slowly rotating' })),
      /camera does the moving/,
    );
    assert.match(String(problem({ camera: 'push-in', ambience: 'a hand placing the ring' })), /camera does the moving/);
    assert.match(String(problem({ camera: 'push-in', ambience: 'a bride smiling' })), /jewellery only/);
    assert.match(String(problem({ camera: 'push-in', ambience: 'दीया की रोशनी' })), /English words/);
    assert.match(String(problem({ camera: 'push-in', ambience: 'x'.repeat(81) })), /under 80/);
    assert.equal(problem({ camera: 'push-in', ambience: 'diya light flickering, marigold petals drifting' }), null);
    assert.throws(() => requireReelMotion({ camera: 'spin' }), /Unknown camera move/);
  });

  it('the camera sentence and the keyframe spec describe the same move', () => {
    const cases: [ReelMotion['camera'], string, ReturnType<typeof reelMotionWorkerSpec>['move'], boolean, number][] = [
      ['push-in', 'push-in', 'push', false, 0],
      ['pull-back', 'pull back', 'push', true, 0],
      ['slide-left', 'dolly to the left', 'dolly', true, 0],
      ['slide-right', 'dolly to the right', 'dolly', false, 0],
      ['tilt-down', 'tilt down', 'tilt', false, 0],
      ['tilt-up', 'tilt up', 'tilt', true, 0],
      ['crane-down', 'crane down', 'crane', false, 0],
      ['crane-up', 'crane up', 'crane', true, 0],
      // The circle is drawn over the finished frames; the clip itself is the gentle push-in.
      ['circle-clockwise', 'push-in', 'push', false, 1],
      ['circle-anticlockwise', 'push-in', 'push', false, -1],
    ];
    for (const [camera, words, move, reverse, circle] of cases) {
      const motion: ReelMotion = { camera, strength: 'normal' };
      assert.ok(reelMotionCameraText(motion).includes(words), `${camera}: ${reelMotionCameraText(motion)}`);
      assert.deepEqual(reelMotionWorkerSpec(motion), { move, reverse, circle, amount: 1 });
      assert.doesNotMatch(reelMotionCameraText(motion), /rotat|orbit|spin|circle/i, 'the prompt never asks to turn it');
    }
    assert.equal(reelMotionWorkerSpec({ camera: 'push-in', strength: 'subtle' }).amount, 0.6);
    assert.equal(reelMotionWorkerSpec({ camera: 'push-in', strength: 'strong' }).amount, 1.35);
    assert.match(reelMotionCameraText({ camera: 'tilt-up', strength: 'subtle' }), /^very slow, subtle camera tilt up/);
  });
});

describe('reel motion: the video prompt', () => {
  const scene = 'on a black velvet bust under a soft spotlight';
  const motion = 'slow camera tilt down onto the still piece, sparkling highlights';

  it('without a chosen motion it is exactly the prompt reels are made with today', () => {
    const prompt = buildSceneVideoPrompt(motion, scene);
    assert.equal(buildSceneVideoPrompt(motion, scene, null), prompt);
    assert.ok(
      prompt.includes(
        `CAMERA: ${safeMotion(motion, false)}, smooth and steady, easing in and out, ending calm. The jewellery stays identical`,
      ),
    );
    assert.doesNotMatch(prompt, /AMBIENCE| {2}/);
  });

  it("with one, the jeweller's camera replaces the scene's and the ambience is added", () => {
    const chosen: ReelMotion = { camera: 'slide-left', strength: 'normal', ambience: 'marigold petals drifting' };
    const prompt = buildSceneVideoPrompt(motion, scene, {
      camera: reelMotionCameraText(chosen),
      ambience: chosen.ambience,
    });
    assert.match(prompt, /CAMERA: slow sideways camera dolly to the left past the jewellery, smooth and steady/);
    assert.match(
      prompt,
      /AMBIENCE: marigold petals drifting, soft and gentle around the still piece\. The jewellery stays/,
    );
    assert.doesNotMatch(prompt, /tilt down/);
  });
});

describe('reel motion: saved motions', () => {
  function service() {
    const rows: SavedReelMotion[] = [];
    let id = 0;
    const repo = {
      listForUser: async (userId: string) => rows.filter((r) => r.userId === userId),
      findForUser: async (rid: string, userId: string) => rows.find((r) => r.id === rid && r.userId === userId) ?? null,
      countForUser: async (userId: string) => rows.filter((r) => r.userId === userId).length,
      create: async (m: Omit<SavedReelMotion, 'id'>) => {
        const row = { ...m, id: `m${++id}` } as SavedReelMotion;
        rows.push(row);
        return row;
      },
      update: async (rid: string, userId: string, patch: Partial<SavedReelMotion>) => {
        const row = rows.find((r) => r.id === rid && r.userId === userId);
        if (row) Object.assign(row, patch);
        return row ?? null;
      },
      delete: async (rid: string, userId: string) => {
        const i = rows.findIndex((r) => r.id === rid && r.userId === userId);
        if (i >= 0) rows.splice(i, 1);
        return i >= 0;
      },
    };
    return { svc: new MarketingReelMotionsService(repo as never), rows };
  }

  it('saves, lists, renames and deletes — only the owner’s', async () => {
    const { svc } = service();
    const saved = await svc.save('u1', {
      name: ' Slow  diya circle ',
      camera: 'circle-clockwise',
      strength: 'subtle',
      ambience: 'diya light flickering',
    });
    assert.deepEqual(
      { name: saved.name, camera: saved.camera, strength: saved.strength, ambience: saved.ambience },
      { name: 'Slow diya circle', camera: 'circle-clockwise', strength: 'subtle', ambience: 'diya light flickering' },
    );
    assert.equal((await svc.list('u2')).length, 0, 'another jeweller sees none');
    await assert.rejects(svc.update('u2', saved.id, { name: 'x', camera: 'push-in' }), /not found/);
    const renamed = await svc.update('u1', saved.id, { name: 'Festive circle', camera: 'circle-anticlockwise' });
    assert.equal(renamed.name, 'Festive circle');
    assert.equal(renamed.ambience, null);
    await assert.rejects(svc.remove('u2', saved.id), /not found/);
    await svc.remove('u1', saved.id);
    assert.equal((await svc.list('u1')).length, 0);
  });

  it('refuses a duplicate name, a bad motion, an empty name, and more than the limit', async () => {
    const { svc } = service();
    await svc.save('u1', { name: 'Push', camera: 'push-in' });
    await assert.rejects(svc.save('u1', { name: 'push', camera: 'tilt-up' }), /already have a motion called/);
    await assert.rejects(
      svc.save('u1', { name: 'Spin', camera: 'push-in', ambience: 'the ring spinning' }),
      /camera does the moving/,
    );
    await assert.rejects(svc.save('u1', { name: '   ', camera: 'push-in' }), /Give the motion a name/);
    for (let i = 1; i < MAX_SAVED_REEL_MOTIONS; i++) await svc.save('u1', { name: `m${i}`, camera: 'push-in' });
    await assert.rejects(svc.save('u1', { name: 'one more', camera: 'push-in' }), /up to 30 motions/);
  });
});

describe('reel motion: what the render job carries', () => {
  function harness(campaignMotion: ReelMotion | null, sceneMotion: (ReelMotion | null)[]) {
    const created: { payload: { clips: Record<string, unknown>[] } }[] = [];
    const campaign = {
      id: 'c1',
      userId: 'u1',
      style: 'studio',
      quality: 'hd',
      videoEngine: 'detailed',
      motion: campaignMotion,
    };
    const scenes = sceneMotion.map((motion, index) => ({
      id: `s${index}`,
      campaignId: 'c1',
      index,
      imagePrompt: 'on a black velvet bust under a soft spotlight',
      motionPrompt: 'slow camera tilt down onto the still piece, sparkling highlights',
      imageKey: `img${index}.png`,
      imageStatus: EAssetStatus.Ready,
      videoStatus: EAssetStatus.Pending,
      motion,
    }));
    const none = {} as never;
    const svc = new MarketingRenderService(
      none,
      {
        findOpenFor: async () => null,
        listOpenFor: async () => [],
        create: async (job: { payload: { clips: Record<string, unknown>[] } }) => {
          created.push(job);
          return { id: `j${created.length}`, ...job };
        },
      } as never,
      none,
      { findById: async () => campaign, update: async () => campaign } as never,
      { listForCampaign: async () => scenes, update: async () => null } as never,
      none,
      none,
      { find: async () => null } as never,
      none,
      none,
      none,
      { schedule: async () => undefined } as never,
      none,
      { campaign: async () => undefined } as never,
      none,
      none,
      none,
      { info: () => undefined, warn: () => undefined } as never,
      none,
    );
    return { svc, created, kind: ERenderJobKind.Campaign };
  }
  const clipsOf = (created: { payload: { clips: Record<string, unknown>[] } }[]) =>
    created.flatMap((j) => j.payload.clips);

  it('no motion chosen: the clip is exactly as before (no motion field, the scene’s own move)', async () => {
    const { svc, created } = harness(null, [null, null]);
    await svc.queueCampaignRender('c1');
    for (const clip of clipsOf(created)) {
      assert.equal('motion' in clip, false);
      assert.equal(
        clip.prompt,
        buildSceneVideoPrompt(
          'slow camera tilt down onto the still piece, sparkling highlights',
          'on a black velvet bust under a soft spotlight',
        ),
      );
    }
  });

  it("the campaign's motion goes to every scene; a scene's own motion wins for that scene", async () => {
    const { svc, created } = harness({ camera: 'circle-clockwise', strength: 'strong', ambience: null }, [
      null,
      { camera: 'slide-left', strength: 'subtle', ambience: 'soft smoke drifting' },
    ]);
    await svc.queueCampaignRender('c1');
    const [first, second] = clipsOf(created);
    assert.deepEqual(first.motion, { move: 'push', reverse: false, circle: 1, amount: 1.35 });
    assert.match(first.prompt as string, /CAMERA: steady, more pronounced camera push-in towards the jewellery/);
    assert.deepEqual(second.motion, { move: 'dolly', reverse: true, circle: 0, amount: 0.6 });
    assert.match(second.prompt as string, /dolly to the left[\s\S]*AMBIENCE: soft smoke drifting/);
  });
});

describe('reel motion: the reel worker', () => {
  it('uses the chosen move for the keyframes and adds the circle only after the product lock and the quality check', () => {
    const py = CELL_RENDER_AND_MERGE;
    assert.match(py, /def keyframe_rects\(size, move, focus, with_model, reverse=False, amount=1\.0\):/);
    assert.match(py, /if k != 1\.0:/, 'the default distances are untouched');
    assert.match(py, /chosen = clip\.get\("motion"\) or \{\}/);
    assert.match(py, /rects = keyframe_rects\(still\.size, move, focus, with_model, reverse, amount\)/);
    const lock = py.indexOf('frames, locked = lock_product(frames, prep["still"]');
    const gate = py.indexOf('score, problems = clip_qa(');
    const circle = py.indexOf('frames = circle_camera(frames, prep["circle"]');
    const encode = py.indexOf('encode_frames(grade_frames(frames), best["fps"], reel, polish=True)');
    assert.ok(lock > 0 && gate > lock && circle > gate && encode > circle, 'lock → quality check → circle → encode');
  });

  it('is valid Python', () => {
    const run = spawnSync('python3', ['-c', 'import ast,sys; ast.parse(sys.stdin.read())'], {
      input: CELL_RENDER_AND_MERGE.replace('__VIDEO_MODEL_NAMES__', '{}'),
      encoding: 'utf8',
    });
    if (run.error) return; // no Python on this machine
    assert.equal(run.status, 0, run.stderr);
  });
});
