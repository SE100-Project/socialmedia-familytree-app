import { PrismaService } from '../prisma/prisma.service';
import { runAsLeader } from './leader-lock';

describe('runAsLeader (PostgreSQL)', () => {
  // Hai PrismaService là hai nhóm kết nối riêng, như hai tiến trình API
  const first = new PrismaService();
  const second = new PrismaService();

  afterAll(async () => {
    await first.$disconnect();
    await second.$disconnect();
  });

  it('tiến trình thứ hai bỏ qua khi tiến trình đầu đang chạy, và chạy được sau khi xong', async () => {
    let started!: () => void;
    let finish!: () => void;
    const isStarted = new Promise<void>((resolve) => (started = resolve));
    const canFinish = new Promise<void>((resolve) => (finish = resolve));
    const running = runAsLeader(first, 'test_job', async () => {
      started();
      await canFinish;
      return 'first';
    });
    await isStarted;

    const skipped = jest.fn();
    await expect(runAsLeader(second, 'test_job', skipped)).resolves.toBeNull();
    expect(skipped).not.toHaveBeenCalled();
    await expect(runAsLeader(second, 'other_job', async () => 'other')).resolves.toEqual({
      result: 'other',
    });

    finish();
    await expect(running).resolves.toEqual({ result: 'first' });
    await expect(runAsLeader(second, 'test_job', async () => 'second')).resolves.toEqual({
      result: 'second',
    });
  });

  it('tác vụ lỗi thì báo lỗi ra ngoài và nhả khóa', async () => {
    await expect(
      runAsLeader(first, 'test_job_error', async () => {
        throw new Error('hỏng');
      }),
    ).rejects.toThrow('hỏng');
    await expect(runAsLeader(second, 'test_job_error', async () => 1)).resolves.toEqual({
      result: 1,
    });
  });

  it('việc đã xong mà giao dịch giữ khóa bị đóng thì vẫn trả kết quả', async () => {
    const prisma = {
      $transaction: async (run: (tx: unknown) => Promise<void>) => {
        await run({ $queryRaw: async () => [{ locked: true }] });
        throw new Error('Transaction already closed');
      },
    } as unknown as PrismaService;
    await expect(runAsLeader(prisma, 'test_job', async () => 'xong')).resolves.toEqual({
      result: 'xong',
    });
  });
});
