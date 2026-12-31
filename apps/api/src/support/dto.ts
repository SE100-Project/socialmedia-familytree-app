import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CalendarType, MemberStatus, SupportTicketCategory, SupportTicketStatus } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { CursorPaginationDto } from '../common/pagination.dto';
import { PERSON_NAME_INVALID_MESSAGE, PERSON_NAME_REGEX } from '../common/person-name';

const trimString = () =>
  Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value));

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const isPresent = (_: unknown, value: unknown) => value !== undefined;

export const TICKET_LIST_SCOPES = ['mine', 'managed', 'technical'] as const;

export class CreateSupportTicketDto {
  @ApiProperty({ enum: SupportTicketCategory })
  @IsEnum(SupportTicketCategory, { message: 'Loại lỗi không hợp lệ' })
  category: SupportTicketCategory;

  @ApiProperty({ example: 'Sai ngày mất của cụ Nguyễn Văn A' })
  @trimString()
  @IsString()
  @IsNotEmpty({ message: 'Vui lòng nhập tiêu đề' })
  @MaxLength(200, { message: 'Tiêu đề không được vượt quá 200 ký tự' })
  title: string;

  @ApiProperty({ description: 'Mô tả lỗi và dữ liệu cần sửa' })
  @trimString()
  @IsString()
  @IsNotEmpty({ message: 'Vui lòng mô tả lỗi và dữ liệu cần sửa' })
  @MaxLength(3000, { message: 'Mô tả không được vượt quá 3000 ký tự' })
  description: string;

  @ApiProperty({ description: 'Lý do cần Kỹ thuật viên can thiệp' })
  @trimString()
  @IsString()
  @IsNotEmpty({ message: 'Vui lòng nhập lý do cần hỗ trợ' })
  @MaxLength(1000, { message: 'Lý do không được vượt quá 1000 ký tự' })
  reason: string;

  @ApiPropertyOptional({ description: 'Hồ sơ liên quan; bắt buộc khi category = PROFILE_DATA' })
  @ValidateIf(
    (dto: CreateSupportTicketDto, value) =>
      dto.category === SupportTicketCategory.PROFILE_DATA || (value !== undefined && value !== null),
  )
  @IsUUID('all', { message: 'Vui lòng chọn hồ sơ cần sửa' })
  targetProfileId?: string | null;
}

export class TicketNoteDto {
  @ApiProperty({ description: 'Lý do, nội dung bổ sung hoặc kết quả xử lý' })
  @trimString()
  @IsString()
  @IsNotEmpty({ message: 'Vui lòng nhập nội dung' })
  @MaxLength(2000, { message: 'Nội dung không được vượt quá 2000 ký tự' })
  note: string;
}

/** Chỉ các trường không ảnh hưởng quan hệ huyết thống, chi, đời hay trạng thái sống. */
export class CorrectProfileDto extends TicketNoteDto {
  @ApiProperty({ description: 'correctableProfile.updatedAt đang xem, để phát hiện sửa đè' })
  @IsISO8601({}, { message: 'expectedUpdatedAt phải đúng định dạng ISO 8601' })
  expectedUpdatedAt: string;

  @ApiPropertyOptional()
  @ValidateIf(isPresent)
  @trimString()
  @IsString()
  @IsNotEmpty({ message: 'Họ tên thành viên không được để trống' })
  @MaxLength(120)
  @Matches(PERSON_NAME_REGEX, { message: PERSON_NAME_INVALID_MESSAGE })
  fullName?: string;

  @ApiPropertyOptional({ example: '1930-05-01' })
  @ValidateIf(isPresent)
  @Matches(DATE_ONLY, { message: 'Ngày sinh phải có dạng YYYY-MM-DD' })
  birthDate?: string;

  @ApiPropertyOptional({ example: '2001-08-15' })
  @ValidateIf(isPresent)
  @Matches(DATE_ONLY, { message: 'Ngày mất phải có dạng YYYY-MM-DD' })
  deathDate?: string;

  @ApiPropertyOptional({ enum: CalendarType })
  @ValidateIf(isPresent)
  @IsEnum(CalendarType, { message: 'Loại lịch ngày mất phải là SOLAR hoặc LUNAR' })
  deathCalendar?: CalendarType;
}

export class ListSupportTicketsQueryDto extends CursorPaginationDto {
  @ApiPropertyOptional({
    enum: TICKET_LIST_SCOPES,
    default: 'mine',
    description:
      'mine: phiếu của tôi; managed: phiếu tôi có thẩm quyền xác nhận; technical: phiếu cho Kỹ thuật viên',
  })
  @IsOptional()
  @IsIn(TICKET_LIST_SCOPES, { message: 'scope phải là mine, managed hoặc technical' })
  scope?: (typeof TICKET_LIST_SCOPES)[number];

  @ApiPropertyOptional({ enum: SupportTicketStatus })
  @IsOptional()
  @IsEnum(SupportTicketStatus, { message: 'Trạng thái phiếu không hợp lệ' })
  status?: SupportTicketStatus;
}

export class TicketEntryDto {
  @ApiProperty() id: string;
  @ApiProperty({ example: 'CONFIRMED' }) action: string;
  @ApiProperty() actorName: string;
  @ApiProperty({ nullable: true, type: String }) note: string | null;
  @ApiProperty() createdAt: string;
}

export class CorrectableProfileDto {
  @ApiProperty() id: string;
  @ApiProperty({ enum: MemberStatus }) status: MemberStatus;
  @ApiProperty() fullName: string;
  @ApiProperty({ nullable: true, type: String }) birthDate: string | null;
  @ApiProperty({ nullable: true, type: String }) deathDate: string | null;
  @ApiProperty({ nullable: true, enum: CalendarType }) deathCalendar: CalendarType | null;
  @ApiProperty() updatedAt: string;
}

export const TICKET_ACTIONS = [
  'confirm',
  'reject',
  'cancel',
  'accept',
  'needs-further',
  'supplement',
  'profile-correction',
  'resolve',
] as const;
export type TicketAction = (typeof TICKET_ACTIONS)[number];

export class SupportTicketViewDto {
  @ApiProperty() id: string;
  @ApiProperty({ enum: SupportTicketCategory }) category: SupportTicketCategory;
  @ApiProperty() title: string;
  @ApiProperty() description: string;
  @ApiProperty() reason: string;
  @ApiProperty({ enum: SupportTicketStatus }) status: SupportTicketStatus;
  @ApiProperty() requesterName: string;
  @ApiProperty({ nullable: true, type: String }) targetProfileId: string | null;
  @ApiProperty({ nullable: true, type: String }) targetProfileName: string | null;
  @ApiProperty() createdAt: string;
  @ApiProperty() updatedAt: string;
  @ApiProperty({ type: [TicketEntryDto] }) entries: TicketEntryDto[];
  @ApiProperty({
    enum: TICKET_ACTIONS,
    isArray: true,
    description: 'Thao tác người đang xem được làm lúc này; tên trùng với đường dẫn API',
  })
  availableActions: TicketAction[];
  @ApiProperty({
    nullable: true,
    type: CorrectableProfileDto,
    description: 'Chỉ có với Kỹ thuật viên đang xử lý phiếu có hồ sơ Đã mất',
  })
  correctableProfile: CorrectableProfileDto | null;
}
