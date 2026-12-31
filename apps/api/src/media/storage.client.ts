import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  Inject,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

const CONNECTION_TIMEOUT_MS = 3_000;
const DEFAULT_IDLE_TIMEOUT_MS = 15_000;
const MAX_ATTEMPTS = 2;

export const STORAGE_IDLE_TIMEOUT_MS = Symbol('STORAGE_IDLE_TIMEOUT_MS');

export interface StorageObjectMetadata {
  contentLength: number | null;
  contentType: string | null;
}

/**
 * Lớp bọc S3-compatible (MinIO ở local Docker, Cloudflare R2 / AWS S3 ở production).
 * Tách riêng internalClient (API gọi trong mạng Docker) và publicClient (ký Presigned URL cho trình duyệt).
 */
@Injectable()
export class StorageClient {
  private readonly logger = new Logger(StorageClient.name);
  private readonly bucket: string;
  private readonly internalClient: S3Client | null;
  private readonly publicClient: S3Client | null;

  constructor(
    private readonly config: ConfigService,
    @Optional()
    @Inject(STORAGE_IDLE_TIMEOUT_MS)
    idleTimeoutMs: number = DEFAULT_IDLE_TIMEOUT_MS,
  ) {
    const endpoint = this.config.get<string>('STORAGE_ENDPOINT')?.trim();
    const publicEndpoint = this.config.get<string>('STORAGE_PUBLIC_ENDPOINT')?.trim() || endpoint;
    const region = this.config.get<string>('STORAGE_REGION')?.trim() || 'us-east-1';
    const accessKeyId = this.config.get<string>('STORAGE_ACCESS_KEY')?.trim();
    const secretAccessKey = this.config.get<string>('STORAGE_SECRET_KEY')?.trim();
    const forcePathStyle =
      (this.config.get<string>('STORAGE_FORCE_PATH_STYLE') ?? 'true').toLowerCase() !== 'false';

    this.bucket = this.config.get<string>('STORAGE_BUCKET')?.trim() || 'giapha-media';

    if (!endpoint || !accessKeyId || !secretAccessKey) {
      this.logger.warn(
        'Chưa cấu hình đầy đủ STORAGE_ENDPOINT / STORAGE_ACCESS_KEY / STORAGE_SECRET_KEY. Chức năng tải tệp sẽ tạm khóa.',
      );
      this.internalClient = null;
      this.publicClient = null;
      return;
    }

    const credentials = { accessKeyId, secretAccessKey };
    const baseOptions = {
      region,
      credentials,
      forcePathStyle,
      // Tránh AWS SDK v3.729+ tự gắn x-amz-checksum-crc32 vào Presigned PUT URL gây lỗi 403/CORS với MinIO & Cloudflare R2
      requestChecksumCalculation: 'WHEN_REQUIRED' as const,
      responseChecksumValidation: 'WHEN_REQUIRED' as const,
      // Mặc định SDK chờ vô hạn: kho lưu trữ bị treo thì yêu cầu của người dùng cũng treo theo
      maxAttempts: MAX_ATTEMPTS,
      requestHandler: {
        connectionTimeout: CONNECTION_TIMEOUT_MS,
        socketTimeout: idleTimeoutMs,
      },
    };
    this.internalClient = new S3Client({
      ...baseOptions,
      endpoint,
    });
    this.publicClient =
      publicEndpoint === endpoint
        ? this.internalClient
        : new S3Client({
            ...baseOptions,
            endpoint: publicEndpoint,
          });
  }

  private requireInternal(): S3Client {
    if (!this.internalClient) {
      throw new ServiceUnavailableException(
        'Dịch vụ lưu trữ tệp (Object Storage) chưa được cấu hình trên máy chủ',
      );
    }
    return this.internalClient;
  }

  private requirePublic(): S3Client {
    if (!this.publicClient) {
      throw new ServiceUnavailableException(
        'Dịch vụ lưu trữ tệp (Object Storage) chưa được cấu hình trên máy chủ',
      );
    }
    return this.publicClient;
  }

  async presignPutObject(params: {
    key: string;
    contentType: string;
    contentLength: number;
    expiresInSeconds: number;
  }): Promise<string> {
    const cmd = new PutObjectCommand({
      Bucket: this.bucket,
      Key: params.key,
      ContentType: params.contentType,
      ContentLength: params.contentLength,
    });
    return getSignedUrl(this.requirePublic(), cmd, {
      expiresIn: params.expiresInSeconds,
    });
  }

  async presignGetObject(params: {
    key: string;
    expiresInSeconds: number;
    responseContentDisposition?: string;
  }): Promise<string> {
    const cmd = new GetObjectCommand({
      Bucket: this.bucket,
      Key: params.key,
      ...(params.responseContentDisposition
        ? { ResponseContentDisposition: params.responseContentDisposition }
        : {}),
    });
    return getSignedUrl(this.requirePublic(), cmd, {
      expiresIn: params.expiresInSeconds,
    });
  }

  async headObject(key: string): Promise<StorageObjectMetadata | null> {
    try {
      const res = await this.requireInternal().send(
        new HeadObjectCommand({
          Bucket: this.bucket,
          Key: key,
        }),
      );
      return {
        contentLength: typeof res.ContentLength === 'number' ? res.ContentLength : null,
        contentType: res.ContentType ?? null,
      };
    } catch (err: unknown) {
      const status = (err as { $metadata?: { httpStatusCode?: number } })?.$metadata
        ?.httpStatusCode;
      const name = (err as { name?: string })?.name;
      if (status === 404 || name === 'NotFound' || name === 'NoSuchKey') {
        return null;
      }
      throw err;
    }
  }

  async getObjectBuffer(key: string): Promise<Buffer> {
    const res = await this.requireInternal().send(
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
      }),
    );
    if (!res.Body) {
      throw new Error('Không đọc được nội dung tệp từ Object Storage');
    }
    const bytes = await res.Body.transformToByteArray();
    return Buffer.from(bytes);
  }

  async getObjectRange(key: string, start: number, endInclusive: number): Promise<Buffer> {
    const res = await this.requireInternal().send(
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Range: `bytes=${start}-${endInclusive}`,
      }),
    );
    if (!res.Body) {
      throw new Error('Không đọc được nội dung tệp từ Object Storage');
    }
    const bytes = await res.Body.transformToByteArray();
    return Buffer.from(bytes);
  }

  async putObjectBuffer(key: string, body: Buffer, contentType: string): Promise<void> {
    await this.requireInternal().send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        ContentLength: body.byteLength,
      }),
    );
  }

  /** Không ném lỗi. Trả `false` khi chưa xóa được để nơi gọi biết mà xóa lại sau. */
  async deleteObject(key: string): Promise<boolean> {
    try {
      await this.requireInternal().send(
        new DeleteObjectCommand({
          Bucket: this.bucket,
          Key: key,
        }),
      );
      return true;
    } catch (err) {
      this.logger.warn(`Không xóa được object ${key}: ${(err as Error).message}`);
      return false;
    }
  }
}
