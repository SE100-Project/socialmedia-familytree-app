import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const PRISMA_DIR = resolve(__dirname, '../../prisma');
const SCHEMA_PATH = resolve(PRISMA_DIR, 'schema.prisma');
const FK_MIGRATION_PATH = resolve(
  PRISMA_DIR,
  'migrations/20261227100000_add_missing_fk_indexes/migration.sql',
);

function extractModelBlock(schema: string, modelName: string): string {
  const regex = new RegExp(`model\\s+${modelName}\\s+\\{([\\s\\S]*?)\\n\\}`);
  const match = regex.exec(schema);
  if (!match) {
    throw new Error(`Không tìm thấy model ${modelName} trong schema.prisma`);
  }
  return match[1];
}

const SYNCED_INDEXES_FROM_MIGRATIONS: Array<{ model: string; directive: string }> = [
  { model: 'RoleAssignment', directive: '@@index([clanId, validTo])' },
  {
    model: 'Invitation',
    directive:
      '@@index([targetProfileId, status, createdAt(sort: Desc), id(sort: Desc)], map: "Invitation_targetProfileId_status_createdAt_idx")',
  },
  {
    model: 'Invitation',
    directive:
      '@@index([targetId, status, createdAt(sort: Desc), id(sort: Desc)], map: "Invitation_targetId_status_createdAt_idx")',
  },
  { model: 'ProfileUpdateRequest', directive: '@@index([clanId, status])' },
  { model: 'ProfileUpdateRequest', directive: '@@index([requesterId])' },
  { model: 'ApprovalDecision', directive: '@@index([approverId])' },
  { model: 'Post', directive: '@@index([authorId])' },
  { model: 'Comment', directive: '@@index([authorId])' },
  { model: 'ElectionVote', directive: '@@index([clanId])' },
  { model: 'ContributionRequest', directive: '@@index([campaignId, status])' },
  { model: 'ContributionRequest', directive: '@@index([requesterId])' },
];

const DROPPED_INDEXES: Array<{ model: string; directive: string }> = [
  { model: 'Notification', directive: '@@index([channel, sentAt])' },
  { model: 'Post', directive: '@@index([clanId, branchId, createdAt])' },
];

const MISSING_FK_INDEXES: Array<{ model: string; column: string }> = [
  { model: 'Attachment', column: 'contributionRequestId' },
  { model: 'Attachment', column: 'fundTransactionId' },
  { model: 'ElectionSession', column: 'selectedCandidateId' },
  { model: 'ElectionSession', column: 'confirmedById' },
  { model: 'ElectionVote', column: 'voterAccountId' },
  { model: 'ElectionVote', column: 'candidateProfileId' },
  { model: 'ElectionVote', column: 'branchId' },
  { model: 'Event', column: 'branchId' },
  { model: 'Invitation', column: 'senderId' },
  { model: 'Reaction', column: 'accountId' },
  { model: 'CommentReaction', column: 'accountId' },
  { model: 'RequestMessage', column: 'accountId' },
  { model: 'SupportTicket', column: 'branchId' },
  { model: 'SupportTicket', column: 'assigneeId' },
  { model: 'SupportTicket', column: 'confirmedById' },
  { model: 'SupportTicket', column: 'targetProfileId' },
  { model: 'SupportTicketEntry', column: 'actorId' },
  { model: 'ProfileUpdateRequest', column: 'subjectId' },
  { model: 'FundTransaction', column: 'createdById' },
];

describe('Prisma schema sync & missing FK indexes (PR 2B)', () => {
  const schema = readFileSync(SCHEMA_PATH, 'utf8');
  const fkMigrationSql = readFileSync(FK_MIGRATION_PATH, 'utf8');

  it('đồng bộ đủ 11 index từ migrations 20261025044238 & 20261215000000 vào schema.prisma', () => {
    for (const { model, directive } of SYNCED_INDEXES_FROM_MIGRATIONS) {
      expect(extractModelBlock(schema, model)).toContain(directive);
    }
  });

  it('đã gỡ 2 index cũ bị DROP trong migration 20261025044238 khỏi schema.prisma', () => {
    for (const { model, directive } of DROPPED_INDEXES) {
      expect(extractModelBlock(schema, model)).not.toContain(directive);
    }
  });

  it('MemberProfile.branch khai báo onDelete: Restrict khớp với migration 20261025044238', () => {
    const memberProfileBlock = extractModelBlock(schema, 'MemberProfile');
    expect(memberProfileBlock).toMatch(
      /branch\s+Branch\?\s+@relation\(fields:\s*\[branchId\],\s*references:\s*\[id\],\s*onDelete:\s*Restrict\)/,
    );
  });

  it('Comment.updatedAt khai báo @default(now()) @updatedAt khớp với migration 20261222100100', () => {
    const commentBlock = extractModelBlock(schema, 'Comment');
    expect(commentBlock).toMatch(/updatedAt\s+DateTime\s+@default\(now\(\)\)\s+@updatedAt/);
  });

  it('khớp 1-1 toàn bộ 19 FK index giữa schema.prisma và migration 20261227100000_add_missing_fk_indexes', () => {
    const expectedSqlIndexes = new Set<string>();

    for (const { model, column } of MISSING_FK_INDEXES) {
      const block = extractModelBlock(schema, model);
      expect(block).toContain(`@@index([${column}])`);

      const indexName = `${model}_${column}_idx`;
      expectedSqlIndexes.add(indexName);

      const createPattern = new RegExp(
        `CREATE INDEX IF NOT EXISTS "${indexName}"\\s+ON "${model}"\\("${column}"\\);`,
      );
      expect(fkMigrationSql).toMatch(createPattern);
    }

    const declaredInSql = Array.from(
      fkMigrationSql.matchAll(/CREATE INDEX IF NOT EXISTS "([^"]+)"/g),
      (m) => m[1],
    );
    expect(declaredInSql.length).toBe(MISSING_FK_INDEXES.length);
    expect(new Set(declaredInSql)).toEqual(expectedSqlIndexes);
  });
});
