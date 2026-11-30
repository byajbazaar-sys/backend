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
  Put,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ThrottlerGuard } from '@nestjs/throttler';
import { Identity, IIdentity, RolesGuard, UserAuthGuard } from '@shared-libs';
import { plainToInstance } from 'class-transformer';

import {
  CreateVendorCatalogueEntryRequestModel,
  ListVendorCatalogueQueryModel,
  ReorderVendorCatalogueImagesRequestModel,
  UpdateVendorCatalogueEntryRequestModel,
  VendorCatalogueEntryResponseModel,
  VendorCataloguePagedResponseModel,
  VendorCatalogueRateResponseModel,
} from './models';
import { VendorCatalogueService } from './service';
import { pagedMeta } from './utils';

const IMAGE_UPLOAD = { limits: { fileSize: 10 * 1024 * 1024 } };
const toModel = (value: unknown): VendorCatalogueEntryResponseModel =>
  plainToInstance(VendorCatalogueEntryResponseModel, value, { excludeExtraneousValues: true });
const flag = (value: string | undefined): boolean => value === 'true' || value === '1';

@ApiTags('vendors')
@ApiBearerAuth('user')
@UseGuards(ThrottlerGuard, UserAuthGuard, RolesGuard)
@Controller('vendors/:vendorId/catalogue')
export class VendorCatalogueController {
  constructor(private readonly catalogue: VendorCatalogueService) {}

  @Get()
  @ApiOperation({ summary: "A vendor's catalogue with photos, rates and stock links" })
  @ApiOkResponse({ type: VendorCataloguePagedResponseModel })
  async list(
    @Param('vendorId', ParseUUIDPipe) vendorId: string,
    @Query() query: ListVendorCatalogueQueryModel,
    @Identity() identity: IIdentity,
  ): Promise<VendorCataloguePagedResponseModel> {
    const result = await this.catalogue.list(identity.userId, vendorId, query);
    return { items: result.items.map(toModel), meta: pagedMeta(query.page ?? 1, query.limit ?? 50, result.total) };
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOkResponse({ type: VendorCatalogueEntryResponseModel })
  async create(
    @Param('vendorId', ParseUUIDPipe) vendorId: string,
    @Body() body: CreateVendorCatalogueEntryRequestModel,
    @Identity() identity: IIdentity,
  ): Promise<VendorCatalogueEntryResponseModel> {
    const actor = identity.actorUserId ?? identity.userId;
    return toModel(await this.catalogue.create(identity.userId, vendorId, body, actor));
  }

  @Get(':entryId')
  @ApiOkResponse({ type: VendorCatalogueEntryResponseModel })
  async get(
    @Param('vendorId', ParseUUIDPipe) vendorId: string,
    @Param('entryId', ParseUUIDPipe) entryId: string,
    @Identity() identity: IIdentity,
  ): Promise<VendorCatalogueEntryResponseModel> {
    return toModel(await this.catalogue.get(identity.userId, vendorId, entryId));
  }

  @Patch(':entryId')
  @ApiOperation({ summary: 'Change an entry; a new rate is added to its rate history' })
  @ApiOkResponse({ type: VendorCatalogueEntryResponseModel })
  async update(
    @Param('vendorId', ParseUUIDPipe) vendorId: string,
    @Param('entryId', ParseUUIDPipe) entryId: string,
    @Body() body: UpdateVendorCatalogueEntryRequestModel,
    @Identity() identity: IIdentity,
  ): Promise<VendorCatalogueEntryResponseModel> {
    const actor = identity.actorUserId ?? identity.userId;
    return toModel(await this.catalogue.update(identity.userId, vendorId, entryId, body, actor));
  }

  @Delete(':entryId')
  async delete(
    @Param('vendorId', ParseUUIDPipe) vendorId: string,
    @Param('entryId', ParseUUIDPipe) entryId: string,
    @Identity() identity: IIdentity,
  ): Promise<void> {
    await this.catalogue.delete(identity.userId, vendorId, entryId);
  }

  @Get(':entryId/rates')
  @ApiOperation({ summary: 'Rate history of an entry, newest first' })
  @ApiOkResponse({ type: [VendorCatalogueRateResponseModel] })
  async rates(
    @Param('vendorId', ParseUUIDPipe) vendorId: string,
    @Param('entryId', ParseUUIDPipe) entryId: string,
    @Identity() identity: IIdentity,
  ): Promise<VendorCatalogueRateResponseModel[]> {
    const rates = await this.catalogue.rates(identity.userId, vendorId, entryId);
    return plainToInstance(VendorCatalogueRateResponseModel, rates, { excludeExtraneousValues: true });
  }

  @Post(':entryId/images')
  @ApiOperation({ summary: 'Add a photo (up to 8; the first is the cover)' })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('image', IMAGE_UPLOAD))
  @ApiOkResponse({ type: VendorCatalogueEntryResponseModel })
  async addImage(
    @Param('vendorId', ParseUUIDPipe) vendorId: string,
    @Param('entryId', ParseUUIDPipe) entryId: string,
    @UploadedFile() image: Express.Multer.File,
    @Body('asCover') asCover: string | undefined,
    @Identity() identity: IIdentity,
  ): Promise<VendorCatalogueEntryResponseModel> {
    return toModel(await this.catalogue.addImage(identity.userId, vendorId, entryId, image, flag(asCover)));
  }

  @Delete(':entryId/images/:imageId')
  @ApiOkResponse({ type: VendorCatalogueEntryResponseModel })
  async removeImage(
    @Param('vendorId', ParseUUIDPipe) vendorId: string,
    @Param('entryId', ParseUUIDPipe) entryId: string,
    @Param('imageId') imageId: string,
    @Identity() identity: IIdentity,
  ): Promise<VendorCatalogueEntryResponseModel> {
    return toModel(await this.catalogue.removeImage(identity.userId, vendorId, entryId, imageId));
  }

  @Put(':entryId/images/order')
  @ApiOkResponse({ type: VendorCatalogueEntryResponseModel })
  async reorderImages(
    @Param('vendorId', ParseUUIDPipe) vendorId: string,
    @Param('entryId', ParseUUIDPipe) entryId: string,
    @Body() body: ReorderVendorCatalogueImagesRequestModel,
    @Identity() identity: IIdentity,
  ): Promise<VendorCatalogueEntryResponseModel> {
    return toModel(await this.catalogue.reorderImages(identity.userId, vendorId, entryId, body.imageIds));
  }
}
