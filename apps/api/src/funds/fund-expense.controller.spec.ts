import 'reflect-metadata';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
import { FundExpenseController } from './fund-expense.controller';

describe('FundExpenseController Contract & Swagger Routes (B2-11 / UC-32)', () => {
  it('đăng ký đầy đủ 6 endpoint chi quỹ, đảo/điều chỉnh và tải chứng từ đúng thứ tự route', () => {
    const controllerPath = Reflect.getMetadata(PATH_METADATA, FundExpenseController);
    expect(controllerPath).toBe('funds');

    const proto = FundExpenseController.prototype;
    const methods = Object.getOwnPropertyNames(proto).filter((name) => name !== 'constructor');
    const routes = methods.map((name) => ({
      name,
      path: Reflect.getMetadata(PATH_METADATA, proto[name as keyof FundExpenseController]),
      method: Reflect.getMetadata(METHOD_METADATA, proto[name as keyof FundExpenseController]),
    }));

    expect(routes).toEqual(
      expect.arrayContaining([
        { name: 'recordExpense', path: ':fundId/expenses', method: RequestMethod.POST },
        {
          name: 'reverseTransaction',
          path: ':fundId/transactions/:transactionId/reverse',
          method: RequestMethod.POST,
        },
        {
          name: 'adjustTransaction',
          path: ':fundId/transactions/:transactionId/adjust',
          method: RequestMethod.POST,
        },
        {
          name: 'getTransactionAdjustmentHistory',
          path: ':fundId/transactions/:transactionId/adjustments',
          method: RequestMethod.GET,
        },
        {
          name: 'getVoucherDownloadUrl',
          path: ':fundId/transactions/:transactionId/vouchers/:voucherId/download',
          method: RequestMethod.GET,
        },
        {
          name: 'getTransactionDetail',
          path: ':fundId/transactions/:transactionId',
          method: RequestMethod.GET,
        },
      ]),
    );

    const adjustmentsIdx = routes.findIndex((r) => r.name === 'getTransactionAdjustmentHistory');
    const downloadIdx = routes.findIndex((r) => r.name === 'getVoucherDownloadUrl');
    const detailIdx = routes.findIndex((r) => r.name === 'getTransactionDetail');
    expect(adjustmentsIdx).toBeLessThan(detailIdx);
    expect(downloadIdx).toBeLessThan(detailIdx);
  });
});
