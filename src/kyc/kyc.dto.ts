import { ApiProperty } from '@nestjs/swagger';
import { IdType } from '@prisma/client';
import { IsBase64, IsEnum, Matches, MaxLength } from 'class-validator';

export class IdentityDto {
  @ApiProperty({ enum: IdType, example: 'BVN' })
  @IsEnum(IdType)
  idType!: IdType;

  @ApiProperty({
    example: '22222222222',
    description:
      '11-digit BVN or NIN (sandbox: BVN 22222222222, NIN 70123456789)',
  })
  @Matches(/^\d{11}$/, { message: 'idNumber must be 11 digits' })
  idNumber!: string;
}

export class SelfieDto {
  @ApiProperty({
    example: '22222222222',
    description: 'The same BVN/NIN used in the identity step',
  })
  @Matches(/^\d{11}$/, { message: 'idNumber must be 11 digits' })
  idNumber!: string;

  @ApiProperty({
    description:
      'Selfie as a base64 string (JPEG/PNG, no data: prefix). Not stored.',
  })
  @IsBase64()
  @MaxLength(4_000_000)
  selfieImage!: string;
}
