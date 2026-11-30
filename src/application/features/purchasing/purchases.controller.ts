import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ThrottlerGuard } from '@nestjs/throttler';
import { Identity, IIdentity, RolesGuard, UserAuthGuard } from '@shared-libs';
import { plainToInstance } from 'class-transformer';

import {
  CancelPurchaseRequestModel,
  CreatePurchaseRequestModel,
  ListPurchasesQueryModel,
  PurchasePaymentRequestModel,
  PurchaseResponseModel,
  PurchasesPagedResponseModel,
  ReceivePurchaseRequestModel,
  UpdatePurchaseRequestModel,
} from './models';
import { PurchasesService } from './service';
import { pagedMeta } from './utils';

const toModel = (value: unknown): PurchaseResponseModel =>
  plainToInstance(PurchaseResponseModel, value, { excludeExtraneousValues: true });
const actorOf = (identity: IIdentity): string => identity.actorUserId ?? identity.userId;

@ApiTags('purchases')
@ApiBearerAuth('user')
@UseGuards(ThrottlerGuard, UserAuthGuard, RolesGuard)
@Controller('purchases')
export class PurchasesController {
  constructor(private readonly purchases: PurchasesService) {}

  @Get()
  @ApiOperation({ summary: 'Purchase history with search, filters and sorting' })
  @ApiOkResponse({ type: PurchasesPagedResponseModel })
  async list(
    @Query() query: ListPurchasesQueryModel,
    @Identity() identity: IIdentity,
  ): Promise<PurchasesPagedResponseModel> {
    const result = await this.purchases.list(identity.userId, query);
    return { items: result.items.map(toModel), meta: pagedMeta(query.page ?? 1, query.limit ?? 20, result.total) };
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a purchase (optionally received in full and / or with a payment)' })
  @ApiOkResponse({ type: PurchaseResponseModel })
  async create(
    @Body() body: CreatePurchaseRequestModel,
    @Identity() identity: IIdentity,
  ): Promise<PurchaseResponseModel> {
    return toModel(await this.purchases.create(identity.userId, body, actorOf(identity)));
  }

  @Get(':id')
  @ApiOkResponse({ type: PurchaseResponseModel })
  async get(@Param('id', ParseUUIDPipe) id: string, @Identity() identity: IIdentity): Promise<PurchaseResponseModel> {
    return toModel(await this.purchases.get(identity.userId, id));
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Change a purchase (lines only until delivery starts)' })
  @ApiOkResponse({ type: PurchaseResponseModel })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdatePurchaseRequestModel,
    @Identity() identity: IIdentity,
  ): Promise<PurchaseResponseModel> {
    return toModel(await this.purchases.update(identity.userId, id, body));
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel a purchase nothing was received or paid for' })
  @ApiOkResponse({ type: PurchaseResponseModel })
  async cancel(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CancelPurchaseRequestModel,
    @Identity() identity: IIdentity,
  ): Promise<PurchaseResponseModel> {
    return toModel(await this.purchases.cancel(identity.userId, id, body));
  }

  @Post(':id/receipts')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Record a delivery (all or part); linked stock grows by the pieces received' })
  @ApiOkResponse({ type: PurchaseResponseModel })
  async receive(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ReceivePurchaseRequestModel,
    @Identity() identity: IIdentity,
  ): Promise<PurchaseResponseModel> {
    return toModel(await this.purchases.receive(identity.userId, id, body, actorOf(identity)));
  }

  @Post(':id/payments')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Record a payment to the vendor (all or part of the balance)' })
  @ApiOkResponse({ type: PurchaseResponseModel })
  async addPayment(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: PurchasePaymentRequestModel,
    @Identity() identity: IIdentity,
  ): Promise<PurchaseResponseModel> {
    return toModel(await this.purchases.addPayment(identity.userId, id, body, actorOf(identity)));
  }

  @Delete(':id/payments/:paymentId')
  @ApiOperation({ summary: 'Remove a payment entered by mistake' })
  @ApiOkResponse({ type: PurchaseResponseModel })
  async deletePayment(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
    @Identity() identity: IIdentity,
  ): Promise<PurchaseResponseModel> {
    return toModel(await this.purchases.deletePayment(identity.userId, id, paymentId));
  }
}
