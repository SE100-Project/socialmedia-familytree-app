import { ConsoleLogger } from '@nestjs/common';
import { currentRequestId } from './request-context';
import { isDevOrTestEnv } from './runtime-env';

/** Máy chủ thật ghi mỗi dòng log là một JSON kèm `requestId`; môi trường phát triển giữ dạng chữ dễ đọc. */
export class AppLogger extends ConsoleLogger {
  constructor() {
    super({ json: !isDevOrTestEnv() });
  }

  protected override getJsonLogObject(
    message: unknown,
    options: Parameters<ConsoleLogger['getJsonLogObject']>[1],
  ) {
    const requestId = currentRequestId();
    return { ...super.getJsonLogObject(message, options), ...(requestId ? { requestId } : {}) };
  }
}
