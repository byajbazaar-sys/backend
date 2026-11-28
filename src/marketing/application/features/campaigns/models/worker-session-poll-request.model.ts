import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, MaxLength, Min } from 'class-validator';

/** A warm Kaggle worker session asking for its next job (also its heartbeat). Authorised by the session token. */
export class WorkerSessionPollRequestModel {
  @ApiProperty() @IsUUID() sessionId: string;
  @ApiProperty() @IsString() @MaxLength(200) token: string;
  @ApiProperty({ description: 'Kaggle session seconds left' }) @IsInt() @Min(0) remainingSeconds: number;
  @ApiPropertyOptional({ enum: ['image', 'video', 'video-fast'], nullable: true })
  @IsOptional()
  @IsIn(['image', 'video', 'video-fast'])
  pipeline?: 'image' | 'video' | 'video-fast' | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsUUID() finishedJobId?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString() @MaxLength(500) jobError?: string | null;
  @ApiPropertyOptional({ description: 'Speaking for ByajBazaar AI right now (takes voice jobs only)' })
  @IsOptional()
  @IsBoolean()
  aiVoiceHot?: boolean;
  @ApiPropertyOptional({ description: 'The ByajBazaar AI voice lane on the worker (engine, timings, last error)' })
  @IsOptional()
  @IsObject()
  aiVoice?: Record<string, unknown> | null;
}
