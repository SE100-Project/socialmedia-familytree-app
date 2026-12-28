import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { REACTION_KINDS, ReactionKindDto } from './feed-constants';

export class PutReactionDto {
  @ApiPropertyOptional({
    enum: REACTION_KINDS,
    nullable: true,
    description: 'Loại cảm xúc (LOVE | LIKE | CARE | JOY), truyền null để gỡ cảm xúc',
  })
  @IsOptional()
  @IsIn(REACTION_KINDS, { message: 'Loại cảm xúc không hợp lệ (LOVE, LIKE, CARE, JOY)' })
  kind?: ReactionKindDto | null;
}

export class CommentReactionResultDto {
  @ApiProperty({ format: 'uuid' })
  postId!: string;

  @ApiProperty({ format: 'uuid' })
  commentId!: string;

  @ApiPropertyOptional({ enum: REACTION_KINDS, nullable: true })
  myReaction!: ReactionKindDto | null;

  @ApiProperty()
  reactionCount!: number;

  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'number' },
  })
  reactionCounts!: Record<string, number>;
}

export class ReactionResultDto {
  @ApiProperty({ format: 'uuid' })
  postId!: string;

  @ApiPropertyOptional({ enum: REACTION_KINDS, nullable: true })
  myReaction!: ReactionKindDto | null;

  @ApiProperty()
  reactionCount!: number;

  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'number' },
  })
  reactionCounts!: Record<string, number>;
}
