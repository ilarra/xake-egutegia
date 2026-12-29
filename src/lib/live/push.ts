import { sendNotification } from 'web-push';
import type { LivePushPayload } from './types';

const DEFAULT_VAPID_SUBJECT = 'mailto:xakeegutegia@gmail.com';
const PUSH_TTL_SECONDS = 3600;
const PUSH_TIMEOUT_MS = 10_000;
const BASE64URL_RE = /^[A-Za-z0-9\-_]+$/;

function isValidBase64UrlLength(value: string, expectedBytes: number): boolean {
  if (!BASE64URL_RE.test(value)) return false;
  return Buffer.from(value, 'base64url').byteLength === expectedBytes;
}

function isValidVapidSubject(subject: string): boolean {
  return subject.startsWith('mailto:') || subject.startsWith('https://');
}

function sanitizeErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const redacted = raw.replace(/https?:\/\/\S+/gi, '[redacted-url]').trim();
  return redacted.length > 200 ? redacted.slice(0, 200) : redacted;
}

export interface VapidConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

export interface PushSendResult {
  ok: boolean;
  statusCode?: number;
  gone?: boolean;
  error?: string;
}

export interface WebPushSender {
  send(
    sub: { endpoint: string; p256dh: string; auth: string },
    payload: LivePushPayload,
  ): Promise<PushSendResult>;
}

export function readVapidConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
): VapidConfig | null {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = env.VAPID_PRIVATE_KEY?.trim();
  if (!publicKey || !privateKey) {
    return null;
  }
  if (!isValidBase64UrlLength(publicKey, 65) || !isValidBase64UrlLength(privateKey, 32)) {
    return null;
  }
  const subject = env.VAPID_SUBJECT?.trim() || DEFAULT_VAPID_SUBJECT;
  if (!isValidVapidSubject(subject)) {
    return null;
  }
  return { publicKey, privateKey, subject };
}

export function createWebPushSender(
  config: VapidConfig,
  sendNotificationFn: typeof sendNotification = sendNotification,
): WebPushSender {
  return {
    async send(sub, payload) {
      try {
        const res = await sendNotificationFn(
          {
            endpoint: sub.endpoint,
            keys: {
              p256dh: sub.p256dh,
              auth: sub.auth,
            },
          },
          JSON.stringify(payload),
          {
            TTL: PUSH_TTL_SECONDS,
            urgency: 'high',
            timeout: PUSH_TIMEOUT_MS,
            vapidDetails: {
              subject: config.subject,
              publicKey: config.publicKey,
              privateKey: config.privateKey,
            },
          },
        );
        return typeof res?.statusCode === 'number'
          ? { ok: true, statusCode: res.statusCode }
          : { ok: true };
      } catch (err) {
        const statusCode =
          typeof err === 'object' &&
          err !== null &&
          'statusCode' in err &&
          typeof err.statusCode === 'number'
            ? err.statusCode
            : undefined;
        const gone = statusCode === 404 || statusCode === 410;
        const error = sanitizeErrorMessage(err);
        return statusCode !== undefined
          ? { ok: false, statusCode, gone, error }
          : { ok: false, gone, error };
      }
    },
  };
}
