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
  CreateVendorRequestModel,
  ListVendorsQueryModel,
  UpdateVendorRequestModel,
  VendorResponseModel,
  VendorsOverviewResponseModel,
  VendorsPagedResponseModel,
} from './models';
import { VendorsService } from './service';
import { pagedMeta } from './utils';

const toModel = (value: unknown): VendorResponseModel =>
  plainToInstance(VendorResponseModel, value, { excludeExtraneousValues: true });

@ApiTags('vendors')
@ApiBearerAuth('user')
@UseGuards(ThrottlerGuard, UserAuthGuard, RolesGuard)
@Controller('vendors')
export class VendorsController {
  constructor(private readonly vendors: VendorsService) {}

  @Get('overview')
  @ApiOperation({ summary: 'Totals across vendors and purchases (outstanding, open, overdue) and filter values' })
  @ApiOkResponse({ type: VendorsOverviewResponseModel })
  async overview(@Identity() identity: IIdentity): Promise<VendorsOverviewResponseModel> {
    const overview = await this.vendors.overview(identity.userId);
    return plainToInstance(VendorsOverviewResponseModel, overview, { excludeExtraneousValues: true });
  }

  @Get()
  @ApiOperation({ summary: 'List vendors with balances, search, filters and sorting' })
  @ApiOkResponse({ type: VendorsPagedResponseModel })
  async list(
    @Query() query: ListVendorsQueryModel,
    @Identity() identity: IIdentity,
  ): Promise<VendorsPagedResponseModel> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const result = await this.vendors.list(identity.userId, query);
    return { items: result.items.map(toModel), meta: pagedMeta(page, limit, result.total) };
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Add a vendor' })
  @ApiOkResponse({ type: VendorResponseModel })
  async create(@Body() body: CreateVendorRequestModel, @Identity() identity: IIdentity): Promise<VendorResponseModel> {
    return toModel(await this.vendors.create(identity.userId, body, identity.actorUserId ?? identity.userId));
  }

  @Get(':id')
  @ApiOkResponse({ type: VendorResponseModel })
  async get(@Param('id', ParseUUIDPipe) id: string, @Identity() identity: IIdentity): Promise<VendorResponseModel> {
    return toModel(await this.vendors.get(identity.userId, id));
  }

  @Patch(':id')
  @ApiOkResponse({ type: VendorResponseModel })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateVendorRequestModel,
    @Identity() identity: IIdentity,
  ): Promise<VendorResponseModel> {
    return toModel(await this.vendors.update(identity.userId, id, body));
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a vendor without purchases (others: mark inactive)' })
  async delete(@Param('id', ParseUUIDPipe) id: string, @Identity() identity: IIdentity): Promise<void> {
    await this.vendors.delete(identity.userId, id);
  }
}
