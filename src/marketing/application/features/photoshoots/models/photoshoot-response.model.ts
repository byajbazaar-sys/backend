import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose, Type } from 'class-transformer';

import { PhotoshootPieceResponseModel } from './photoshoot-piece-response.model';
import { PhotoshootShotResponseModel } from './photoshoot-shot-response.model';
import { KaggleJobStatusResponseModel } from '../../../shared';
import { CustomerErrorText } from '../../../shared/utils/customer-text';

export class PhotoshootResponseModel {
  @Expose() @ApiProperty() id: string;
  @Expose() @ApiProperty() title: string;
  @Expose() @ApiPropertyOptional() inventoryItemId?: string;
  @Expose() @ApiProperty({ enum: ['GENERATING', 'READY', 'PARTIAL', 'FAILED'] }) status: string;
  @Expose() @ApiProperty() setting: string;
  @Expose() @ApiProperty() model: string;
  @Expose() @ApiProperty() outfit: string;
  @Expose() @ApiProperty() aspect: string;
  @Expose() @ApiProperty({ enum: ['exact', 'ai'] }) imageMode: string;
  @Expose()
  @Type(() => PhotoshootPieceResponseModel)
  @ApiProperty({ type: PhotoshootPieceResponseModel })
  piece: PhotoshootPieceResponseModel;
  @Expose() @ApiPropertyOptional() sourceImageUrl?: string;
  @Expose()
  @ApiPropertyOptional({ type: [String], description: "The product's other photos (references), in order" })
  referenceImageUrls?: string[];
  @Expose() @CustomerErrorText() @ApiPropertyOptional() error?: string;
  @Expose() @ApiProperty() createdAt: Date;
  @Expose()
  @Type(() => PhotoshootShotResponseModel)
  @ApiProperty({ type: [PhotoshootShotResponseModel] })
  shots: PhotoshootShotResponseModel[];
  @Expose()
  @Type(() => KaggleJobStatusResponseModel)
  @ApiPropertyOptional({ type: KaggleJobStatusResponseModel, description: 'Latest Kaggle image-notebook run' })
  imageJob?: KaggleJobStatusResponseModel;
}
