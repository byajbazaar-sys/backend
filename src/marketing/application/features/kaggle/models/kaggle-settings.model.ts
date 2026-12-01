import { ApiProperty } from '@nestjs/swagger';
import { Expose, Type } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, Matches, Max, Min, ValidateNested } from 'class-validator';

const CLOCK = /^([01]?\d|2[0-3]):[0-5]\d$/;

export class AlwaysReadySettingsModel {
  @ApiProperty({ description: 'Keep one warm GPU worker up (voice engine loaded) during the window' })
  @Expose()
  @IsBoolean()
  enabled: boolean;

  @ApiProperty({ example: '10:00', description: 'India time, HH:MM' })
  @Expose()
  @Matches(CLOCK)
  from: string;

  @ApiProperty({ example: '21:00', description: 'India time, HH:MM (before "from" = past midnight)' })
  @Expose()
  @Matches(CLOCK)
  to: string;
}

export class KaggleSettingsModel {
  @ApiProperty({
    description:
      'Fix stuck renders automatically: retry failed account setups after 30 min, move renders Kaggle keeps queued or that never boot to another account',
  })
  @Expose()
  @IsBoolean()
  autoRecover: boolean;

  @ApiProperty({
    description:
      'Minutes a warm GPU worker with nothing to do stays alive (models loaded, next job starts at once) before it stops to save GPU quota. 0 = stop as soon as the queue is empty.',
    minimum: 0,
    maximum: 240,
  })
  @Expose()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(240)
  warmIdleMinutes: number;

  @ApiProperty({
    type: AlwaysReadySettingsModel,
    description:
      'Always ready: one warm GPU worker kept up during these hours (India time), so reels and Hindi replies never wait for a boot. Uses GPU hours for the whole window.',
  })
  @Expose()
  @IsOptional()
  @ValidateNested()
  @Type(() => AlwaysReadySettingsModel)
  alwaysReady?: AlwaysReadySettingsModel;
}
