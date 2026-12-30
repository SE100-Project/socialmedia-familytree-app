import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CalendarType, ProfileRequestType, RequestStatus } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsISO8601,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { CursorPaginationDto } from '../common/pagination.dto';

const trimString = () =>
  Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));

export type ProfileUpdateRequestScope = 'mine' | 'inbox' | 'all';

export class CreateProfileUpdateRequestDto {
  @ApiProperty({
    enum: ProfileRequestType,
    example: ProfileRequestType.EDIT_PROFILE,
    description:
      'Loại đề nghị cập nhật phả hệ: ADD_CHILD, ADD_SPOUSE, ADD_RELATIVE, EDIT_PROFILE, REMOVE_PROFILE, MARK_DECEASED',
  })
  @IsEnum(ProfileRequestType, { message: 'Loại yêu cầu cập nhật phả hệ không hợp lệ' })
  type: ProfileRequestType;

  @ApiPropertyOptional({
    example: '550e8400-e29b-41d4-a716-446655440001',
    description:
      'ID hồ sơ đích hoặc hồ sơ gốc tham chiếu (bắt buộc với ADD_CHILD, ADD_SPOUSE, EDIT_PROFILE, REMOVE_PROFILE, MARK_DECEASED)',
  })
  @IsOptional()
  @IsUUID('all', { message: 'subjectId phải là UUID hợp lệ' })
  subjectId?: string;

  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    example: {
      fullName: 'Nguyễn Minh Quân',
      bio: 'Cập nhật tiểu sử theo gia phả bản mới',
      expectedUpdatedAt: '2026-10-25T08:00:00.000Z',
    },
    description:
      'Dữ liệu đề nghị thay đổi tương ứng theo type (hồ sơ mới, trường cần sửa, khóa lạc quan). Với ADD_RELATIVE hỗ trợ 6 thao tác qua trường operation: CREATE_PROFILE, CREATE_RELATIONSHIP, UPDATE_RELATIONSHIP, DEACTIVATE_RELATIONSHIP, RECORD_DIVORCE ({ operation: "RECORD_DIVORCE", relationshipId, endDate?: "YYYY-MM-DD" | null }) và RESTORE_MARRIAGE ({ operation: "RESTORE_MARRIAGE", relationshipId }).',
  })
  @IsObject({ message: 'proposed phải là một đối tượng JSON hợp lệ' })
  proposed: Record<string, unknown>;

  @ApiProperty({
    example: 'Bổ sung ngày sinh theo bản gia phả giấy của chi trưởng',
    description: 'Lý do gửi đề nghị cập nhật phả hệ (bắt buộc)',
  })
  @trimString()
  @IsString({ message: 'Lý do phải là chuỗi văn bản' })
  @IsNotEmpty({ message: 'Vui lòng nhập lý do đề nghị cập nhật phả hệ' })
  @MaxLength(1000, { message: 'Lý do không được vượt quá 1000 ký tự' })
  reason: string;
}

export class ListProfileUpdateRequestsQueryDto extends CursorPaginationDto {
  @ApiPropertyOptional({
    enum: ['mine', 'inbox', 'all'],
    description:
      'Phạm vi xem: mine (yêu cầu tôi tạo), inbox (hàng đợi duyệt trong phạm vi quản lý), all (cả hai theo quyền)',
  })
  @IsOptional()
  @IsIn(['mine', 'inbox', 'all'], { message: 'scope phải là mine, inbox hoặc all' })
  scope?: ProfileUpdateRequestScope;

  @ApiPropertyOptional({ enum: RequestStatus, description: 'Lọc theo trạng thái yêu cầu' })
  @IsOptional()
  @IsEnum(RequestStatus, { message: 'Trạng thái yêu cầu không hợp lệ' })
  status?: RequestStatus;

  @ApiPropertyOptional({ enum: ProfileRequestType, description: 'Lọc theo loại yêu cầu' })
  @IsOptional()
  @IsEnum(ProfileRequestType, { message: 'Loại yêu cầu không hợp lệ' })
  type?: ProfileRequestType;

  @ApiPropertyOptional({ description: 'Lọc theo chi đích' })
  @IsOptional()
  @IsUUID('all', { message: 'branchId phải là UUID hợp lệ' })
  branchId?: string;

  @ApiPropertyOptional({ description: 'Lọc theo hồ sơ đối tượng' })
  @IsOptional()
  @IsUUID('all', { message: 'subjectId phải là UUID hợp lệ' })
  subjectId?: string;
}

export class ApproveProfileUpdateRequestDto {
  @ApiPropertyOptional({
    example: 'Đã đối chiếu minh chứng gia phả và xác nhận chính xác',
    description: 'Ghi chú quyết định phê duyệt (tùy chọn)',
  })
  @IsOptional()
  @trimString()
  @IsString()
  @MaxLength(1000, { message: 'Ghi chú phê duyệt không được vượt quá 1000 ký tự' })
  reason?: string;
}

export class RejectProfileUpdateRequestDto {
  @ApiProperty({
    example: 'Thiếu thông tin ngày sinh và minh chứng đối chiếu với chi trưởng',
    description: 'Lý do từ chối yêu cầu (bắt buộc theo BR-12 / UC-13)',
  })
  @trimString()
  @IsString({ message: 'Lý do từ chối phải là chuỗi văn bản' })
  @IsNotEmpty({ message: 'Vui lòng nhập lý do từ chối' })
  @MaxLength(1000, { message: 'Lý do từ chối không được vượt quá 1000 ký tự' })
  reason: string;
}

export class EscalateProfileUpdateRequestDto {
  @ApiProperty({
    example: 'Thay đổi liên quan đến nhiều chi, đề nghị Trưởng họ xem xét phê duyệt',
    description: 'Lý do chuyển cấp lên Trưởng họ (bắt buộc)',
  })
  @trimString()
  @IsString({ message: 'Lý do chuyển cấp phải là chuỗi văn bản' })
  @IsNotEmpty({ message: 'Vui lòng nhập lý do chuyển cấp lên Trưởng họ' })
  @MaxLength(1000, { message: 'Lý do chuyển cấp không được vượt quá 1000 ký tự' })
  reason: string;
}

export class CreateRequestMessageDto {
  @ApiProperty({
    example: 'Vui lòng bổ sung ảnh chụp trang gia phả hoặc năm sinh của thành viên này',
    description: 'Nội dung trao đổi / yêu cầu bổ sung minh chứng',
  })
  @trimString()
  @IsString({ message: 'Nội dung trao đổi phải là chuỗi văn bản' })
  @IsNotEmpty({ message: 'Nội dung trao đổi không được để trống' })
  @MaxLength(2000, { message: 'Nội dung trao đổi không được vượt quá 2000 ký tự' })
  content: string;

  @ApiPropertyOptional({
    example: true,
    description: 'Đánh dấu người duyệt đang yêu cầu người gửi bổ sung minh chứng',
  })
  @IsOptional()
  @IsBoolean({ message: 'requestAdditionalInfo phải là giá trị boolean' })
  requestAdditionalInfo?: boolean;
}

export class CreateDeathRecordRequestDto {
  @ApiProperty({
    example: '550e8400-e29b-41d4-a716-446655440001',
    description: 'ID hồ sơ thành viên cần ghi nhận qua đời (UC-14)',
  })
  @IsUUID('all', { message: 'profileId phải là UUID hợp lệ' })
  profileId: string;

  @ApiProperty({
    example: '2026-06-01',
    description: 'Ngày mất (ISO 8601 YYYY-MM-DD, không vượt quá ngày hiện tại)',
  })
  @trimString()
  @IsISO8601({}, { message: 'Ngày mất phải đúng định dạng ISO 8601' })
  deathDate: string;

  @ApiPropertyOptional({
    enum: CalendarType,
    default: CalendarType.SOLAR,
    example: CalendarType.LUNAR,
    description: 'Loại lịch ngày mất (SOLAR hoặc LUNAR)',
  })
  @IsOptional()
  @IsEnum(CalendarType, { message: 'Loại lịch ngày mất phải là SOLAR hoặc LUNAR' })
  deathCalendar?: CalendarType;

  @ApiPropertyOptional({
    nullable: true,
    example: 'Nghĩa trang gia tộc Đặng Giang, Thái Bình',
    description: 'Nơi an táng (tùy chọn, phục vụ UI-15 & lưu vết lịch giỗ)',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @trimString()
  @IsString({ message: 'Nơi an táng phải là chuỗi văn bản' })
  @MaxLength(300, { message: 'Nơi an táng không được vượt quá 300 ký tự' })
  burialPlace?: string | null;

  @ApiPropertyOptional({
    example: '2026-10-25T08:00:00.000Z',
    description: 'Phiên bản updatedAt cơ sở của hồ sơ để khóa lạc quan (tùy chọn)',
  })
  @IsOptional()
  @IsISO8601({}, { message: 'expectedUpdatedAt phải đúng định dạng ISO 8601' })
  expectedUpdatedAt?: string;

  @ApiProperty({
    example: 'Gia đình báo tin buồn và cung cấp giấy chứng tử để cập nhật phả hệ',
    description: 'Lý do / căn cứ gửi đề nghị ghi nhận qua đời (bắt buộc)',
  })
  @trimString()
  @IsString({ message: 'Lý do phải là chuỗi văn bản' })
  @IsNotEmpty({ message: 'Vui lòng nhập lý do đề nghị ghi nhận qua đời' })
  @MaxLength(1000, { message: 'Lý do không được vượt quá 1000 ký tự' })
  reason: string;
}

export class ListDeathRecordRequestsQueryDto extends CursorPaginationDto {
  @ApiPropertyOptional({
    enum: ['mine', 'inbox', 'all'],
    description: 'Phạm vi xem: mine (yêu cầu tôi tạo), inbox (hàng đợi duyệt), all (cả hai theo quyền)',
  })
  @IsOptional()
  @IsIn(['mine', 'inbox', 'all'], { message: 'scope phải là mine, inbox hoặc all' })
  scope?: ProfileUpdateRequestScope;

  @ApiPropertyOptional({ enum: RequestStatus, description: 'Lọc theo trạng thái yêu cầu' })
  @IsOptional()
  @IsEnum(RequestStatus, { message: 'Trạng thái yêu cầu không hợp lệ' })
  status?: RequestStatus;

  @ApiPropertyOptional({ description: 'Lọc theo chi đích' })
  @IsOptional()
  @IsUUID('all', { message: 'branchId phải là UUID hợp lệ' })
  branchId?: string;

  @ApiPropertyOptional({ description: 'Lọc theo hồ sơ thành viên' })
  @IsOptional()
  @IsUUID('all', { message: 'subjectId phải là UUID hợp lệ' })
  subjectId?: string;
}
