import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose } from 'class-transformer';

import type { AiVoiceLaneStatus } from '../../../shared';

export class KaggleWarmWorkerHealthModel {
  @ApiProperty({ description: 'Live warm sessions on the account' }) @Expose() sessions: number;
  @ApiProperty({ enum: ['starting', 'idle', 'busy'] }) @Expose() state: 'starting' | 'idle' | 'busy';
  @ApiPropertyOptional() @Expose() idleMinutes: number | null;
  @ApiProperty() @Expose() jobsRun: number;
  @ApiPropertyOptional({ description: 'Mounted the private model dataset (no downloads)' })
  @Expose()
  modelsCached: boolean | null;
  @ApiPropertyOptional({ description: 'Kaggle session hours left' }) @Expose() hoursLeft: number | null;
  @ApiPropertyOptional({ description: 'Pipeline loaded on the GPUs: image or video' }) @Expose() pipeline:
    | string
    | null;
  @ApiPropertyOptional() @Expose() kernelRef: string | null;
  @ApiPropertyOptional() @Expose() startedAt: Date | null;
  @ApiPropertyOptional({ description: 'Worker notebook version (null = older than versioning)' })
  @Expose()
  notebookVersion?: string | null;
  @ApiPropertyOptional({
    description:
      'ByajBazaar AI voice lane: engine (off/cold/starting/ready/paused), connected, warmSeconds, ' +
      'firstAudioSeconds, spoken, failed, error, lastReply (chars, parts, generate / convert / send / total seconds), readySeconds (boot → voice speaking), boot (seconds to each boot step)',
  })
  @Expose()
  aiVoice?: AiVoiceLaneStatus | null;
  @ApiPropertyOptional({ description: 'Booting: Kaggle state of the notebook (queued = waiting for a GPU)' })
  @Expose()
  kaggleState?: string;
  @ApiPropertyOptional() @Expose() kaggleMessage?: string | null;
  @ApiPropertyOptional({ description: 'Booting: when the notebook first reached the API' })
  @Expose()
  reportedAt?: string | null;
  @ApiPropertyOptional({ description: 'Booting: started for ByajBazaar AI voice' }) @Expose() forAssistant?: boolean;
}
