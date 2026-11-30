import { ApiProperty } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class OAuthConsentApproveRequestModel {
  @ApiProperty({ description: 'The signed authorization request shown on the consent page.' })
  @IsString()
  @MinLength(20)
  @MaxLength(4096)
  request: string;

  @ApiProperty({ description: 'The shop the app may work in (one the person owns or is a member of).' })
  @IsUUID()
  shopId: string;

  @ApiProperty({ type: [String], example: ['inventory:read', 'inventory:write'] })
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  scopes: string[];
}
