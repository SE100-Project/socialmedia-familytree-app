import { ApiError } from '../lib/api';
import { getTodayVietnamDateKey } from '../lib/date';
import type { MemberProfile, Relationship } from '../lib/genealogy-api';

/** Dữ liệu mẫu cho ghi nhận ly hôn và khôi phục hôn nhân, theo đúng quy tắc của máy chủ. */

interface MarriageDb {
  profiles: MemberProfile[];
  relationships: Relationship[];
}

interface PreparedMarriageRequest {
  subjectId: string;
  branchId: string | null;
  before: { relationship: Relationship };
  proposed: Record<string, unknown>;
}

function isMarriageOperation(
  operation: unknown,
): operation is 'RECORD_DIVORCE' | 'RESTORE_MARRIAGE' {
  return operation === 'RECORD_DIVORCE' || operation === 'RESTORE_MARRIAGE';
}

function findPair(db: MarriageDb, clanId: string, relationshipId: unknown) {
  const rel = db.relationships.find((r) => r.id === relationshipId);
  const from = db.profiles.find((p) => p.id === rel?.fromId && p.clanId === clanId);
  const to = db.profiles.find((p) => p.id === rel?.toId && p.clanId === clanId);
  if (!rel || !from || !to) {
    throw new ApiError('Không tìm thấy quan hệ phả hệ trong dòng họ', 404);
  }
  if (from.status === 'REMOVED' || to.status === 'REMOVED') {
    throw new ApiError(
      'Không thể thay đổi hoặc kết thúc quan hệ của hồ sơ đã xóa mềm để bảo toàn cấu trúc cây',
      400,
    );
  }
  return { rel, from, to };
}

function assertAllowed(operation: string, rel: Relationship, endDate: string | null) {
  const isDivorce = operation === 'RECORD_DIVORCE';
  if (rel.type !== 'SPOUSE') {
    throw new ApiError(
      isDivorce
        ? 'Chỉ ghi nhận ly hôn cho quan hệ vợ chồng'
        : 'Chỉ khôi phục hôn nhân cho quan hệ vợ chồng',
      400,
    );
  }
  if (!rel.active) throw new ApiError('Quan hệ phả hệ đã được kết thúc trước đó', 400);
  if (!isDivorce) {
    if (rel.endReason !== 'DIVORCED') {
      throw new ApiError('Hai người đang có quan hệ hôn nhân', 409);
    }
    return;
  }
  if (rel.endReason) throw new ApiError('Quan hệ này đã được ghi nhận ly hôn', 409);
  if (endDate && rel.startDate && endDate < rel.startDate.slice(0, 10)) {
    throw new ApiError('Ngày ly hôn không được trước ngày kết hôn', 400);
  }
  if (endDate && endDate > getTodayVietnamDateKey()) {
    throw new ApiError('Ngày ly hôn không được lớn hơn ngày hiện tại', 400);
  }
}

/** Trả về null khi đề nghị không phải về hôn nhân. */
export function prepareMarriageRequest(
  db: MarriageDb,
  clanId: string,
  body: { type: string; subjectId?: string; proposed: Record<string, unknown> },
): PreparedMarriageRequest | null {
  const operation = body.proposed?.operation;
  if (body.type !== 'ADD_RELATIVE' || !isMarriageOperation(operation)) return null;
  const { rel, from, to } = findPair(db, clanId, body.proposed.relationshipId);
  if (body.subjectId && body.subjectId !== from.id && body.subjectId !== to.id) {
    throw new ApiError('subjectId phải khớp với một trong hai hồ sơ của quan hệ phả hệ', 400);
  }
  const endDate = typeof body.proposed.endDate === 'string' ? body.proposed.endDate : null;
  assertAllowed(operation, rel, endDate);
  return {
    subjectId: body.subjectId ?? from.id,
    branchId: from.branchId === to.branchId ? from.branchId : null,
    before: {
      relationship: { ...rel, endReason: rel.endReason ?? null, endDate: rel.endDate ?? null },
    },
    proposed: {
      operation,
      relationshipId: rel.id,
      ...(operation === 'RECORD_DIVORCE' ? { endDate } : {}),
    },
  };
}

/** Áp dụng khi được duyệt. Trả về false khi đề nghị không phải về hôn nhân. */
export function applyMarriageRequest(
  db: MarriageDb,
  clanId: string,
  request: { type: string; proposed: Record<string, unknown> },
): boolean {
  const { operation, relationshipId } = request.proposed;
  if (request.type !== 'ADD_RELATIVE' || !isMarriageOperation(operation)) return false;
  const { rel } = findPair(db, clanId, relationshipId);
  const endDate = typeof request.proposed.endDate === 'string' ? request.proposed.endDate : null;
  assertAllowed(operation, rel, endDate);
  if (operation === 'RECORD_DIVORCE') {
    rel.endReason = 'DIVORCED';
    rel.endDate = endDate ? `${endDate}T00:00:00.000Z` : null;
  } else {
    rel.endReason = null;
    rel.endDate = null;
  }
  return true;
}
