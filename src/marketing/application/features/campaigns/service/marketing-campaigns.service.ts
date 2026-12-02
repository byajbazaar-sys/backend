import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { BrandView } from './brand-view';
import { CampaignView } from './campaign-view';
import { CreateCampaignInput } from './create-campaign-input';
import { requireReelMotion } from './marketing-reel-motions.service';
import {
  MarketingBrand,
  MarketingCampaign,
  MarketingScene,
  RenderJob,
  BUSY_RENDER_STATUSES,
  CAMPAIGN_SCENES,
  EAssetStatus,
  ECampaignStatus,
  ERenderJobKind,
  MARKETING_QUALITIES,
  MARKETING_STYLES,
  MarketingQuality,
  MarketingStyle,
  IMarketingBrandsRepository,
  MARKETING_BRANDS_REPOSITORY,
  IMarketingCampaignsRepository,
  MARKETING_CAMPAIGNS_REPOSITORY,
  IMarketingCatalog,
  MARKETING_CATALOG,
  IMarketingFileStorage,
  MARKETING_FILE_STORAGE,
  IMarketingScenesRepository,
  MARKETING_SCENES_REPOSITORY,
  IRenderJobsRepository,
  RENDER_JOBS_REPOSITORY,
  IMarketingScheduledPostsRepository,
  MARKETING_SCHEDULED_POSTS_REPOSITORY,
  MarketingEvents,
  MarketingScheduler,
  MarketingKeys,
  resolveImageMode,
  productMaskKey,
  ProductPhotosInput,
  ResolvedProduct,
  resolveProductBatch,
  resolveProductPhotos,
  storeReferences,
} from '../../../shared';
import { MarketingBrandingService } from '../../branding/marketing-branding.service';
import { MarketingRenderService, kaggleBatchStatus } from '../../kaggle';

const MAX_ACTIVE_PER_USER = 2;
/**
 * An in-progress campaign with no open render job and no activity for this long can no longer finish (its queue step
 * or the job it waited for was lost): it is settled instead of showing "in progress" forever. Queue steps run within
 * seconds, so this only catches real orphans.
 */
const ORPHAN_GRACE_MS = 20 * 60 * 1000;
const ACTIVE_CAMPAIGN_STATUSES: ECampaignStatus[] = [
  ECampaignStatus.Planning,
  ECampaignStatus.WaitingGpu,
  ECampaignStatus.Rendering,
];
const toTime = (value?: Date | string | null): number => (value ? new Date(value).getTime() || 0 : 0);

@Injectable()
export class MarketingCampaignsService {
  constructor(
    @Inject(MARKETING_CAMPAIGNS_REPOSITORY) private readonly campaigns: IMarketingCampaignsRepository,
    @Inject(MARKETING_SCENES_REPOSITORY) private readonly scenes: IMarketingScenesRepository,
    @Inject(MARKETING_BRANDS_REPOSITORY) private readonly brands: IMarketingBrandsRepository,
    @Inject(RENDER_JOBS_REPOSITORY) private readonly jobs: IRenderJobsRepository,
    @Inject(MARKETING_SCHEDULED_POSTS_REPOSITORY) private readonly scheduledPosts: IMarketingScheduledPostsRepository,
    @Inject(MARKETING_FILE_STORAGE) private readonly storage: IMarketingFileStorage,
    @Inject(MARKETING_CATALOG) private readonly catalog: IMarketingCatalog,
    private readonly render: MarketingRenderService,
    private readonly scheduler: MarketingScheduler,
    private readonly events: MarketingEvents,
    private readonly branding: MarketingBrandingService,
    @InjectPinoLogger(MarketingCampaignsService.name) private readonly logger: PinoLogger,
  ) {}

  // ---------------------------------------------------------------- campaigns

  /** One campaign for one product (an inventory item with all its photos, or an uploaded photo) + its references. */
  async create(userId: string, input: CreateCampaignInput): Promise<CampaignView> {
    const settings = this.settingsOf(input);
    // The photos first, so nothing is created for a bad input.
    const product = await resolveProductPhotos(this.catalog, userId, input);
    return this.createFor(userId, product, settings);
  }

  /**
   * One campaign per product (several inventory items, each with its own photos — never mixed), same settings. Every
   * product's photos are checked before any campaign is created.
   */
  async createMany(
    userId: string,
    input: Omit<CreateCampaignInput, 'inventoryItemId' | 'image' | 'references' | 'title'> & {
      products: ProductPhotosInput[];
    },
  ): Promise<CampaignView[]> {
    const settings = this.settingsOf(input);
    const products = await resolveProductBatch(this.catalog, userId, input.products ?? []);
    const views: CampaignView[] = [];
    for (const product of products) views.push(await this.createFor(userId, product, settings));
    return views;
  }

  private settingsOf(input: Pick<CreateCampaignInput, 'style' | 'quality' | 'imageMode' | 'videoEngine' | 'motion'>) {
    return {
      style: (MARKETING_STYLES as readonly string[]).includes(input.style ?? '')
        ? (input.style as MarketingStyle)
        : ('studio' as MarketingStyle),
      quality: (MARKETING_QUALITIES as readonly string[]).includes(input.quality ?? '')
        ? (input.quality as MarketingQuality)
        : ('hd' as MarketingQuality),
      imageMode: resolveImageMode(input.imageMode),
      videoEngine: input.videoEngine === 'fast' ? 'fast' : 'detailed',
      motion: input.motion ? requireReelMotion(input.motion) : null,
    };
  }

  private async createFor(
    userId: string,
    product: ResolvedProduct,
    settings: ReturnType<MarketingCampaignsService['settingsOf']>,
  ): Promise<CampaignView> {
    const inventoryItemId = product.item?.id ?? null;
    const campaign = await this.campaigns.create({
      userId,
      title: product.title.slice(0, 255),
      sourceType: inventoryItemId ? 'inventory' : 'upload',
      inventoryItemId,
      sourceImageKey: '',
      referenceImageKeys: [],
      ...settings,
      status: ECampaignStatus.Planning,
      progress: 1,
      stageMessage: 'Queued',
    });
    let sourceImageKey = '';
    let referenceImageKeys: string[];
    try {
      // writeAsync stores under the real image type's extension (an inventory JPEG becomes source.jpg) and returns
      // that key — record it, or the photo can't be read back later.
      sourceImageKey = await this.storage.writeAsync(
        MarketingKeys.source(userId, campaign.id, product.main.ext),
        product.main.data,
        `image/${product.main.ext === 'jpg' ? 'jpeg' : product.main.ext}`,
      );
      referenceImageKeys = await storeReferences(
        this.storage,
        (n, ext) => MarketingKeys.reference(userId, campaign.id, n, ext),
        product.references,
      );
    } catch (err) {
      if (sourceImageKey) await this.storage.removeAsync(sourceImageKey).catch(() => false);
      await this.campaigns.delete(campaign.id);
      throw err;
    }
    if (product.skipped) {
      this.logger.info({ campaign: campaign.id, skipped: product.skipped }, 'Some item photos could not be used');
    }
    const saved = await this.campaigns.update(campaign.id, { sourceImageKey, referenceImageKeys });
    await this.events.campaign(saved, true);
    await this.scheduler.schedule({ step: 'plan', campaignId: campaign.id });
    return this.view(saved, false);
  }

  async list(userId: string): Promise<CampaignView[]> {
    const listed = await this.campaigns.listForUser(userId, 30);
    const campaigns = await Promise.all(listed.map((campaign) => this.reconcileFinishedCampaign(campaign)));
    const jobs = await this.jobs.latestForCampaigns(campaigns.map((c) => c.id));
    // With scenes: each scene clip and image is its own library item (the feed, and the Instagram schedule picker,
    // list them). Without them only campaigns with an older merged film showed up as reels there.
    return Promise.all(
      campaigns.map((c) =>
        this.view(
          c,
          true,
          jobs.filter((j) => j.campaignId === c.id),
        ),
      ),
    );
  }

  async get(userId: string, id: string): Promise<CampaignView> {
    const campaign = await this.reconcileFinishedCampaign(await this.owned(userId, id));
    return this.view(campaign, true, await this.jobs.latestForCampaigns([campaign.id]));
  }

  /**
   * Settles a campaign that still says it is in progress but cannot finish any more, so it never shows "in progress"
   * forever:
   *  - every scene has finished (the final status update was missed), or
   *  - nothing is working on it: no open render job for it (nor the brand logo job it may wait for) and no activity
   *    for ORPHAN_GRACE_MS — e.g. the plan step was lost, or the logo job failed while the campaign waited for it.
   *    Unfinished scenes are marked failed so the user can make them again.
   */
  private async reconcileFinishedCampaign(campaign: MarketingCampaign): Promise<MarketingCampaign> {
    if (!ACTIVE_CAMPAIGN_STATUSES.includes(campaign.status)) return campaign;

    let scenes = await this.scenes.listForCampaign(campaign.id);
    const settled = (s: MarketingScene): boolean =>
      s.videoStatus === EAssetStatus.Ready || s.videoStatus === EAssetStatus.Failed;
    let error = campaign.error ?? null;

    if (scenes.length === 0 || !scenes.every(settled)) {
      if (!(await this.isOrphaned(campaign))) return campaign;
      error = 'This reel stopped before it finished. Make the scenes again to retry.';
      this.logger.warn({ campaignId: campaign.id, status: campaign.status }, 'Settling an orphaned campaign');
      for (const scene of scenes.filter((s) => !settled(s))) {
        await this.scenes.update(scene.id, {
          imageStatus: scene.imageStatus === EAssetStatus.Ready ? EAssetStatus.Ready : EAssetStatus.Failed,
          videoStatus: EAssetStatus.Failed,
          error: scene.error ?? error,
        });
      }
      scenes = await this.scenes.listForCampaign(campaign.id);
    }

    const ready = scenes.filter((scene) => scene.videoStatus === EAssetStatus.Ready).length;
    const status =
      ready > 0 && ready === scenes.length
        ? ECampaignStatus.Completed
        : ready > 0
          ? ECampaignStatus.Partial
          : ECampaignStatus.Failed;
    const updated = await this.campaigns.update(campaign.id, {
      status,
      progress: ready > 0 ? 100 : campaign.progress,
      stageMessage:
        status === ECampaignStatus.Completed
          ? 'Ready'
          : scenes.length
            ? `${ready}/${scenes.length} videos ready`
            : 'Failed',
      error: status === ECampaignStatus.Completed ? null : error,
      completedAt: new Date(),
    });
    if (updated) await this.events.campaign(updated, true);
    return updated ?? campaign;
  }

  /** No render job can still finish this campaign, and nothing has happened to it for a while. */
  private async isOrphaned(campaign: MarketingCampaign): Promise<boolean> {
    if (await this.jobs.findOpenFor({ campaignId: campaign.id })) return false;
    // A campaign waits for its shop's brand logo (image: an IMAGES job without a campaign; video: a LOGO job).
    const userJobs = await this.jobs.listOpenFor({ userId: campaign.userId });
    const logoJob = (job: RenderJob): boolean =>
      job.kind === ERenderJobKind.Logo ||
      (job.kind === ERenderJobKind.Images && job.payload?.imageGeneration?.type === 'logo');
    if (userJobs.some(logoJob)) return false;
    const jobs = await this.jobs.latestForCampaigns([campaign.id]);
    const lastActivity = Math.max(
      toTime(campaign.updatedAt),
      toTime(campaign.createdAt),
      ...jobs.map((job) => Math.max(toTime(job.updatedAt), toTime(job.finishedAt))),
    );
    return Date.now() - lastActivity > ORPHAN_GRACE_MS;
  }

  async remove(userId: string, id: string): Promise<void> {
    const campaign = await this.owned(userId, id);
    if (await this.scheduledPosts.hasOpenForSource(userId, 'campaign', id)) {
      throw new ConflictException('Cancel this campaign’s scheduled Instagram posts before deleting it.');
    }
    const open = await this.jobs.listOpenFor({ campaignId: id });
    if (open.some((job) => BUSY_RENDER_STATUSES.includes(job.status))) {
      throw new ConflictException('This campaign is rendering right now. Delete it once it finishes.');
    }
    const scenes = await this.scenes.listForCampaign(id);
    const keys = [
      campaign.sourceImageKey,
      ...(campaign.referenceImageKeys ?? []),
      campaign.mergedVideoKey,
      ...scenes.flatMap((s) => [s.imageKey, s.imageKey && productMaskKey(s.imageKey), s.videoKey]),
    ].filter((k): k is string => !!k);
    await Promise.all(keys.map((k) => this.storage.removeAsync(k).catch(() => false)));
    await this.campaigns.delete(id); // scenes and render jobs cascade
  }

  /**
   * Regenerate one scene: `image` = new Kaggle-generated scene image then a new video; `video` = new video from the
   * current image. Both re-merge the film.
   */
  /**
   * `motion`: this scene's camera move from now on (null = back to the campaign's; undefined = unchanged).
   */
  async regenerateScene(
    userId: string,
    id: string,
    index: number,
    target: 'image' | 'video',
    motion?: unknown,
  ): Promise<CampaignView> {
    const campaign = await this.owned(userId, id);
    if (await this.scheduledPosts.hasOpenForSource(userId, 'campaign', id)) {
      throw new ConflictException('Cancel this campaign’s scheduled Instagram posts before regenerating its media.');
    }
    if (!Number.isInteger(index) || index < 0 || index >= CAMPAIGN_SCENES)
      throw new BadRequestException('Unknown scene');
    if (campaign.status === ECampaignStatus.Planning)
      throw new ConflictException('The scenes are still being prepared.');
    const scene = await this.scenes.findByIndex(id, index);
    if (!scene) throw new NotFoundException('Scene not found');
    const videoJobs = await this.jobs.listOpenFor({ campaignId: id, kind: ERenderJobKind.Campaign });
    if (videoJobs.some((job) => BUSY_RENDER_STATUSES.includes(job.status))) {
      throw new ConflictException('This campaign is rendering right now. Try again when it finishes.');
    }
    const imageJob = await this.jobs.findOpenFor({ campaignId: id, kind: ERenderJobKind.Images });
    if (imageJob) {
      throw new ConflictException('This campaign is generating images right now. Try again when it finishes.');
    }
    // Checked before anything changes; the new video (and every later one of this scene) uses it.
    const sceneMotion = motion === undefined ? undefined : motion === null ? null : requireReelMotion(motion);

    if (target === 'image') {
      await this.scenes.update(scene.id, {
        imageStatus: EAssetStatus.Generating,
        videoStatus: EAssetStatus.Pending,
        ...(sceneMotion !== undefined ? { motion: sceneMotion } : {}),
      });
      await this.scheduler.schedule({ step: 'image', campaignId: id, sceneIndex: index, render: true });
    } else {
      if (scene.imageStatus !== EAssetStatus.Ready) throw new BadRequestException('Regenerate the image first.');
      if (sceneMotion !== undefined) await this.scenes.update(scene.id, { motion: sceneMotion });
      const queued = await this.render.queueCampaignRender(id, [index]);
      if (!queued) throw new ConflictException('Could not queue the video. Try again in a moment.');
    }
    const updated = await this.campaigns.update(id, { status: ECampaignStatus.WaitingGpu, completedAt: null });
    await this.events.campaign(updated, true);
    return this.view(updated, true, await this.jobs.latestForCampaigns([updated.id]));
  }

  // ---------------------------------------------------------------- brand kit

  async brand(userId: string): Promise<BrandView> {
    let brand = await this.brands.find(userId);
    if (!brand) {
      brand = await this.brands.upsert({
        userId,
        businessName: (await this.catalog.businessName(userId).catch(() => null))?.trim() || 'Jewellers',
        logoImageStatus: EAssetStatus.Pending,
        logoVideoStatus: EAssetStatus.Pending,
      });
    }
    return this.brandView(brand);
  }

  /** The owner's brand-kit switches (logo on exported photos). */
  async updateBrandSettings(userId: string, settings: { logoOverlay: boolean }): Promise<BrandView> {
    await this.brand(userId);
    await this.brands.upsert({ userId, logoOverlay: settings.logoOverlay });
    return this.brand(userId);
  }

  async regenerateBrand(userId: string, target: 'image' | 'video' | 'both'): Promise<BrandView> {
    const brand = await this.brand(userId);
    if (target !== 'image' && (await this.jobs.findOpenFor({ userId, kind: ERenderJobKind.Logo }))) {
      throw new ConflictException('The logo video is already being made.');
    }
    if (target === 'video' && brand.logoImageStatus !== EAssetStatus.Ready) {
      throw new BadRequestException('Create the logo first.');
    }
    if (target !== 'video') await this.brands.upsert({ userId, logoImageStatus: EAssetStatus.Generating });
    await this.scheduler.schedule({ step: 'logo', userId, target });
    return this.brand(userId);
  }

  // ---------------------------------------------------------------- views

  private async owned(userId: string, id: string): Promise<MarketingCampaign> {
    const campaign = await this.campaigns.findForUser(id, userId);
    if (!campaign) throw new NotFoundException('Campaign not found');
    return campaign;
  }

  private url(key?: string | null): Promise<string | undefined> {
    return key
      ? this.storage
          .getUrlAsync(key)
          .then((u) => u ?? undefined)
          .catch(() => undefined)
      : Promise.resolve(undefined);
  }

  private async view(campaign: MarketingCampaign, withScenes: boolean, jobs?: RenderJob[]): Promise<CampaignView> {
    const scenes = await this.scenes.listForCampaign(campaign.id);
    const cover = scenes.find((s) => s.imageStatus === EAssetStatus.Ready && s.imageKey);
    const [sourceImageUrl, mergedVideoUrl, coverImageUrl, references] = await Promise.all([
      this.url(campaign.sourceImageKey),
      this.url(campaign.mergedVideoKey),
      this.url(cover?.imageKey),
      Promise.all((campaign.referenceImageKeys ?? []).map((key) => this.url(key))),
    ]);
    const view: CampaignView = {
      ...campaign,
      sourceImageUrl,
      referenceImageUrls: references.filter((u): u is string => !!u),
      mergedVideoUrl,
      coverImageUrl,
      coverSceneIndex: cover?.index,
    };
    // One status per notebook, even when its scenes run as parallel jobs on several accounts.
    const imageJob = kaggleBatchStatus(jobs?.filter((j) => j.kind === ERenderJobKind.Images) ?? []);
    const videoJob = kaggleBatchStatus(jobs?.filter((j) => j.kind === ERenderJobKind.Campaign) ?? []);
    if (imageJob) view.imageJob = imageJob;
    if (videoJob) view.videoJob = videoJob;
    if (withScenes) {
      view.scenes = await Promise.all(
        scenes.map(async (s) => ({
          ...s,
          imageUrl: s.imageStatus === EAssetStatus.Ready ? await this.url(s.imageKey) : undefined,
          videoUrl: s.videoStatus === EAssetStatus.Ready ? await this.url(s.videoKey) : undefined,
        })),
      );
    }
    return view;
  }

  private async brandView(brand: MarketingBrand): Promise<BrandView> {
    const [logoImageUrl, logoVideoUrl, overlay, preview] = await Promise.all([
      brand.logoImageStatus === EAssetStatus.Ready ? this.url(brand.logoImageKey) : undefined,
      brand.logoVideoStatus === EAssetStatus.Ready ? this.url(brand.logoVideoKey) : undefined,
      this.branding.logoView(brand.userId).catch(() => null),
      this.branding.preview(brand.userId).catch(() => null),
    ]);
    return {
      ...brand,
      logoImageUrl,
      logoVideoUrl,
      logoOverlay: brand.logoOverlay !== false,
      overlayLogoUrl: overlay?.url,
      overlayLogoSource: overlay?.source,
      overlayLogoPreview: preview?.dataUrl,
      overlayLogoCard: preview?.card,
    };
  }

  capacity(): ReturnType<MarketingRenderService['capacity']> {
    return this.render.capacity();
  }
}
