import { PrismaService } from '../prisma/prisma.service';

const MAX_JOB_MS = 10 * 60 * 1000;

/**
 * Chạy tác vụ nền khi không có tiến trình API nào khác đang chạy cùng tác vụ. Trả `null` nếu đã có.
 *
 * Khóa sống theo giao dịch nên tự nhả khi tiến trình chết. Khóa chỉ để đỡ làm trùng việc:
 * từng tác vụ vẫn phải tự an toàn khi chạy đồng thời, vì sau MAX_JOB_MS khóa bị nhả dù việc chưa xong.
 */
export async function runAsLeader<T>(
  prisma: PrismaService,
  jobName: string,
  job: () => Promise<T>,
): Promise<{ result: T } | null> {
  const outcome: { done: { result: T } | null } = { done: null };
  try {
    await prisma.$transaction(
      async (tx) => {
        const [row] = await tx.$queryRaw<Array<{ locked: boolean }>>`
          SELECT pg_try_advisory_xact_lock(hashtext('background_job'), hashtext(${jobName}::text)) AS "locked"
        `;
        if (row?.locked) outcome.done = { result: await job() };
      },
      { timeout: MAX_JOB_MS },
    );
  } catch (err) {
    // Việc đã làm xong, chỉ giao dịch giữ khóa bị đóng trước: không phải lỗi của tác vụ
    if (!outcome.done) throw err;
  }
  return outcome.done;
}
