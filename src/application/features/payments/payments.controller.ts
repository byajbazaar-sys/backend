import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { Identity, IIdentity, RolesGuard, UserAuthGuard } from '@shared-libs';
import { plainToInstance } from 'class-transformer';
import { Request } from 'express';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { SubscriptionUserProfileData } from './domain';
import {
  ApplyCouponRequestModel,
  ApplyCouponResponseModel,
  CancelSubscriptionRequestModel,
  CheckoutPlanResponseModel,
  CreateSubscriptionRequestModel,
  CreateSubscriptionResponseModel,
  PaymentResponseModel,
  PublicPricingResponseModel,
  SubscriptionStatusResponseModel,
  WebhookAckResponseModel,
} from './models';
import { USERS_REPOSITORY, IUsersRepository } from '../users';
import { IPaymentsService, PAYMENTS_SERVICE, IWebhookService, WEBHOOK_SERVICE } from './service';

@ApiTags('payments')
@Controller('payments')
export class PaymentsController {
  constructor(
    @Inject(PAYMENTS_SERVICE) private readonly paymentsService: IPaymentsService,
    @Inject(WEBHOOK_SERVICE) private readonly webhookService: IWebhookService,
    @Inject(USERS_REPOSITORY) private readonly usersRepo: IUsersRepository,
    @InjectPinoLogger(PaymentsController.name) private readonly logger: PinoLogger,
  ) {}

  /** No sign-in: the website (home, pricing, SEO) and apps show these prices. */
  @Get('pricing')
  @UseGuards(ThrottlerGuard)
  @Header('Cache-Control', 'public, max-age=60, s-maxage=60')
  @ApiOperation({ summary: 'Current subscription prices (public)' })
  @ApiOkResponse({ type: PublicPricingResponseModel })
  async getPublicPricing(): Promise<PublicPricingResponseModel> {
    return this.paymentsService.getPublicPricing();
  }

  @Get('subscription/plans')
  @ApiBearerAuth('user')
  @UseGuards(ThrottlerGuard, UserAuthGuard, RolesGuard)
  @ApiOperation({ summary: 'List active subscription plans for checkout' })
  @ApiOkResponse({ type: [CheckoutPlanResponseModel] })
  async listCheckoutPlans(): Promise<CheckoutPlanResponseModel[]> {
    return this.paymentsService.listCheckoutPlans();
  }

  @Post('subscription/create')
  @ApiBearerAuth('user')
  @UseGuards(ThrottlerGuard, UserAuthGuard, RolesGuard)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create Razorpay subscription (monthly or yearly)' })
  @ApiOkResponse({ type: CreateSubscriptionResponseModel })
  async createSubscription(
    @Body() body: CreateSubscriptionRequestModel,
    @Identity() identity: IIdentity,
  ): Promise<CreateSubscriptionResponseModel> {
    const user = await this.usersRepo.findById(identity.userId);
    const name = [user?.firstName, user?.lastName].filter(Boolean).join(' ') || user?.email || '';
    return this.paymentsService.createSubscription(
      identity.userId,
      body,
      plainToInstance(SubscriptionUserProfileData, {
        email: user?.email || identity.email || '',
        name,
        phone: user?.phoneNumber,
      }),
    );
  }

  @Get('subscription/status')
  @ApiBearerAuth('user')
  @UseGuards(ThrottlerGuard, UserAuthGuard, RolesGuard)
  @ApiOperation({ summary: 'Get current subscription status' })
  @ApiOkResponse({ type: SubscriptionStatusResponseModel })
  async getStatus(@Identity() identity: IIdentity): Promise<SubscriptionStatusResponseModel> {
    // The plan of the shop being worked in (an extra shop / invited member: the owner's plan).
    return this.paymentsService.getStatus(identity.userId, identity.actorUserId ?? identity.userId);
  }

  @Post('subscription/cancel')
  @ApiBearerAuth('user')
  @UseGuards(ThrottlerGuard, UserAuthGuard, RolesGuard)
  @ApiOperation({ summary: 'Cancel subscription' })
  @ApiOkResponse({ type: SubscriptionStatusResponseModel })
  async cancel(
    @Body() body: CancelSubscriptionRequestModel,
    @Identity() identity: IIdentity,
  ): Promise<SubscriptionStatusResponseModel> {
    return this.paymentsService.cancel(identity.userId, body);
  }

  @Post('subscription/resume')
  @ApiBearerAuth('user')
  @UseGuards(ThrottlerGuard, UserAuthGuard, RolesGuard)
  @ApiOperation({ summary: 'Resume paused / cancel-at-period-end subscription' })
  @ApiOkResponse({ type: SubscriptionStatusResponseModel })
  async resume(@Identity() identity: IIdentity): Promise<SubscriptionStatusResponseModel> {
    return this.paymentsService.resume(identity.userId);
  }

  @Post('subscription/apply-coupon')
  @ApiBearerAuth('user')
  @UseGuards(ThrottlerGuard, UserAuthGuard, RolesGuard)
  @ApiOperation({ summary: 'Preview / validate a coupon for subscription' })
  @ApiOkResponse({ type: ApplyCouponResponseModel })
  async applyCoupon(
    @Body() body: ApplyCouponRequestModel,
    @Identity() identity: IIdentity,
  ): Promise<ApplyCouponResponseModel> {
    return this.paymentsService.applyCoupon(identity.userId, body);
  }

  @Post('webhook')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Razorpay webhook receiver (signature verified)' })
  @ApiHeader({ name: 'x-razorpay-signature', required: true })
  @ApiOkResponse({ type: WebhookAckResponseModel })
  async webhook(
    @Req() req: Request & { rawBody?: Buffer },
    @Headers('x-razorpay-signature') signature: string,
  ): Promise<WebhookAckResponseModel> {
    const rawBody =
      req.rawBody?.toString('utf8') || (typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {}));

    try {
      const result = await this.webhookService.handleWebhook(rawBody, signature);
      return plainToInstance(WebhookAckResponseModel, result, { excludeExtraneousValues: true });
    } catch (err) {
      this.logger.error({ err }, 'Webhook endpoint failure');
      throw err;
    }
  }

  @Get()
  @ApiBearerAuth('user')
  @UseGuards(ThrottlerGuard, UserAuthGuard, RolesGuard)
  @ApiOperation({ summary: 'List payments for current user' })
  @ApiOkResponse({ type: [PaymentResponseModel] })
  async listPayments(
    @Identity() identity: IIdentity,
    @Query('page') page?: number,
    @Query('pageSize') pageSize?: number,
  ): Promise<PaymentResponseModel[]> {
    return this.paymentsService.listPayments(identity.userId, page, pageSize);
  }
}
