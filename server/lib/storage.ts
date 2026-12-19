import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand, ListObjectsV2Command, HeadObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { mkdir, readFile, writeFile, rm, readdir, stat } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import type { Readable } from 'node:stream';

/** Armazenamento de arquivos. Em produção: bucket S3 (Railway). Em desenvolvimento/teste: pasta local. */
export interface Storage {
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<Buffer | null>;
  exists(key: string): Promise<boolean>;
  delete(key: string): Promise<void>;
  list(prefix?: string): Promise<string[]>;
  /** Link temporário para baixar (null = servir pelo próprio servidor). */
  signedUrl(key: string, seconds?: number): Promise<string | null>;
}

export interface S3Config {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
}

async function streamToBuffer(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of stream) chunks.push(Buffer.from(c));
  return Buffer.concat(chunks);
}

export function s3Storage(cfg: S3Config): Storage {
  const s3 = new S3Client({
    endpoint: cfg.endpoint,
    region: cfg.region || 'auto',
    forcePathStyle: cfg.forcePathStyle,
    credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
  });
  const Bucket = cfg.bucket;
  return {
    async put(key, body, contentType) {
      await s3.send(new PutObjectCommand({ Bucket, Key: key, Body: body, ContentType: contentType }));
    },
    async get(key) {
      try {
        const r = await s3.send(new GetObjectCommand({ Bucket, Key: key }));
        return await streamToBuffer(r.Body as Readable);
      } catch (e: any) {
        if (e?.name === 'NoSuchKey' || e?.$metadata?.httpStatusCode === 404) return null;
        throw e;
      }
    },
    async exists(key) {
      try {
        await s3.send(new HeadObjectCommand({ Bucket, Key: key }));
        return true;
      } catch (e: any) {
        if (e?.name === 'NotFound' || e?.$metadata?.httpStatusCode === 404) return false;
        throw e;
      }
    },
    async delete(key) {
      await s3.send(new DeleteObjectCommand({ Bucket, Key: key }));
    },
    async list(prefix = '') {
      const keys: string[] = [];
      let token: string | undefined;
      do {
        const r = await s3.send(new ListObjectsV2Command({ Bucket, Prefix: prefix, ContinuationToken: token }));
        for (const o of r.Contents ?? []) if (o.Key) keys.push(o.Key);
        token = r.IsTruncated ? r.NextContinuationToken : undefined;
      } while (token);
      return keys;
    },
    async signedUrl(key, seconds = 300) {
      return getSignedUrl(s3, new GetObjectCommand({ Bucket, Key: key }), { expiresIn: seconds });
    },
  };
}

export function localStorage(root: string): Storage {
  const safe = (key: string) => {
    const p = join(root, key);
    if (relative(root, p).startsWith('..')) throw new Error('caminho inválido');
    return p;
  };
  async function walk(dir: string): Promise<string[]> {
    const out: string[] = [];
    let entries: string[] = [];
    try {
      entries = await readdir(dir);
    } catch {
      return out;
    }
    for (const e of entries) {
      const p = join(dir, e);
      if ((await stat(p)).isDirectory()) out.push(...(await walk(p)));
      else out.push(relative(root, p));
    }
    return out;
  }
  return {
    async put(key, body) {
      const p = safe(key);
      await mkdir(dirname(p), { recursive: true });
      await writeFile(p, body);
    },
    async get(key) {
      try {
        return await readFile(safe(key));
      } catch {
        return null;
      }
    },
    async exists(key) {
      try {
        await stat(safe(key));
        return true;
      } catch {
        return false;
      }
    },
    async delete(key) {
      await rm(safe(key), { force: true });
    },
    async list(prefix = '') {
      return (await walk(root)).filter((k) => k.startsWith(prefix)).sort();
    },
    async signedUrl() {
      return null;
    },
  };
}

/** Usa uma "pasta" de outro armazenamento como se fosse um armazenamento separado. */
export function prefixedStorage(inner: Storage, prefix: string): Storage {
  const p = (k: string) => prefix + k;
  return {
    put: (k, b, t) => inner.put(p(k), b, t),
    get: (k) => inner.get(p(k)),
    exists: (k) => inner.exists(p(k)),
    delete: (k) => inner.delete(p(k)),
    list: async (pre = '') => (await inner.list(p(pre))).map((k) => k.slice(prefix.length)),
    signedUrl: (k, s) => inner.signedUrl(p(k), s),
  };
}
