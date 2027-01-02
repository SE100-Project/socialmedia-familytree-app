import { BadRequestException, HttpStatus, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { HttpExceptionFilter } from './http-exception.filter';

describe('HttpExceptionFilter (NFR-08)', () => {
  let filter: HttpExceptionFilter;

  beforeEach(() => {
    filter = new HttpExceptionFilter();
  });

  afterEach(() => jest.restoreAllMocks());

  const createMockArgumentsHost = (url = '/api/test') => {
    const mockJson = jest.fn();
    const mockStatus = jest.fn().mockReturnValue({ json: mockJson });
    const mockResponse = { status: mockStatus };
    const mockRequest = { url, method: 'GET' };

    const mockHost = {
      switchToHttp: () => ({
        getResponse: () => mockResponse,
        getRequest: () => mockRequest,
      }),
    } as any;

    return { mockHost, mockStatus, mockJson };
  };

  it('chuẩn hóa lỗi HttpException (400 Bad Request)', () => {
    const { mockHost, mockStatus, mockJson } = createMockArgumentsHost();
    const exception = new BadRequestException('Dữ liệu không hợp lệ');

    filter.catch(exception, mockHost);

    expect(mockStatus).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    expect(mockJson).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: HttpStatus.BAD_REQUEST,
        error: 'Bad Request',
        code: 'Bad Request',
        message: 'Dữ liệu không hợp lệ',
        path: '/api/test',
      }),
    );
  });

  it('chuẩn hóa lỗi chưa xác định thành 500 Internal Server Error', () => {
    const { mockHost, mockStatus, mockJson } = createMockArgumentsHost();
    const exception = new Error('Unexpected crash');

    filter.catch(exception, mockHost);

    expect(mockStatus).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(mockJson).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
        error: 'Internal Server Error',
        path: '/api/test',
      }),
    );
  });

  it.each([
    ['P2002', 409],
    ['P2003', 400],
    ['P2025', 404],
    ['P2034', 409],
    ['P2010', 500],
  ])('lỗi Prisma %s trả HTTP %i, không lộ tên bảng hay cột', (code, status) => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { mockHost, mockStatus, mockJson } = createMockArgumentsHost();
    filter.catch(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed on phone', {
        code,
        clientVersion: 'test',
        meta: { modelName: 'Account', target: ['phone'] },
      }),
      mockHost,
    );
    expect(mockStatus).toHaveBeenCalledWith(status);
    expect(JSON.stringify(mockJson.mock.calls)).not.toMatch(/Account|phone|constraint/);
    if (status < 500) {
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]).toHaveLength(1);
    }
  });

  it('lỗi nội bộ có status 4xx nhưng không có expose: true vẫn trả 500', () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { mockHost, mockStatus } = createMockArgumentsHost();
    filter.catch(Object.assign(new Error('internal client error'), { status: 400 }), mockHost);
    expect(mockStatus).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
  });

  it('không đưa query string vào phản hồi và log', () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { mockHost, mockJson } = createMockArgumentsHost('/api/profiles?search=Nguyen%20Van%20A');
    filter.catch(new Error('hỏng'), mockHost);
    expect(mockJson.mock.calls[0][0].path).toBe('/api/profiles');
    expect(JSON.stringify(error.mock.calls)).not.toContain('Nguyen');
  });

  it('bỏ qua ghi phản hồi nếu response.headersSent đã là true (vd SSE)', () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const mockStatus = jest.fn();
    const mockHost = {
      switchToHttp: () => ({
        getResponse: () => ({ headersSent: true, status: mockStatus }),
        getRequest: () => ({ url: '/api/notifications/stream', method: 'GET' }),
      }),
    } as any;

    filter.catch(new Error('stream aborted'), mockHost);
    expect(mockStatus).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('vẫn ghi log lỗi khi giá trị ném ra không phải thể hiện Error', () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { mockHost, mockStatus } = createMockArgumentsHost();
    filter.catch('raw string throw', mockHost);
    expect(mockStatus).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(error).toHaveBeenCalledTimes(1);
  });
});

