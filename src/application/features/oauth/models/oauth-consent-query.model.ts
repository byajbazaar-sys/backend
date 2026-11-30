import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

export class OAuthConsentQueryModel {
  @ApiProperty({ description: 'The signed authorization request from /oauth/authorize (the consent page URL).' })
  @IsString()
  @MinLength(20)
  @MaxLength(4096)
  request: string;
}
