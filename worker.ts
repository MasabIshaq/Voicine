import { onRequest as handleApiRequest } from './functions/api/[[route]]';
import { onRequestGet as handleV12Apk } from './functions/Voicine_v12.apk';
import { onRequestGet as handleV13Apk } from './functions/Voicine_v13.apk';

interface R2BucketLike {
  get(key: string): Promise<any>;
  head(key: string): Promise<any>;
  put(key: string, value: any, options?: any): Promise<any>;
  delete(key: string | string[]): Promise<void>;
  createMultipartUpload(key: string, options?: any): Promise<any>;
  resumeMultipartUpload(key: string, uploadId: string): any;
}

interface KVNamespaceLike {
  get(key: string, type?: 'text' | 'json'): Promise<any>;
  put(key: string, value: string): Promise<void>;
}

interface AssetsBinding {
  fetch(input: RequestInfo | URL): Promise<Response>;
}

interface WorkerEnv {
  ASSETS?: AssetsBinding;
  VOICINE_KV?: KVNamespaceLike;
  APKS_BUCKET?: R2BucketLike;
  ADMIN_PASSCODE?: string;
  SESSION_SECRET?: string;
}

interface ExecutionContextLike {
  waitUntil(promise: Promise<unknown>): void;
}

export default {
  async fetch(request: Request, env: WorkerEnv, ctx: ExecutionContextLike): Promise<Response> {
    const url = new URL(request.url);
    const pathname = url.pathname;

    if (pathname === '/api' || pathname.startsWith('/api/')) {
      return handleApiRequest({
        request,
        env,
        waitUntil: (promise: Promise<unknown>) => ctx.waitUntil(promise),
      });
    }

    const method = request.method.toUpperCase();
    if (pathname === '/Voicine_v13.apk' && (method === 'GET' || method === 'HEAD')) {
      return handleV13Apk({
        request,
        env,
        waitUntil: (promise: Promise<unknown>) => ctx.waitUntil(promise),
      });
    }

    if (pathname === '/Voicine_v12.apk' && (method === 'GET' || method === 'HEAD')) {
      return handleV12Apk({
        request,
        env,
        waitUntil: (promise: Promise<unknown>) => ctx.waitUntil(promise),
      });
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response('Not Found', { status: 404 });
  },
};
