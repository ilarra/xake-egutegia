import type { EmailBatchResult, EmailMessage, EmailSendResult, EmailSender } from './types';

const RESEND_SINGLE_URL = 'https://api.resend.com/emails';
const RESEND_BATCH_URL = 'https://api.resend.com/emails/batch';
const RESEND_USER_AGENT = 'xake-app-newsletter/1.0';

function toResendPayload(
  from: string,
  msg: EmailMessage,
  defaultReplyTo?: string,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    from,
    to: [msg.to],
    subject: msg.subject,
    html: msg.html,
    text: msg.text,
  };
  const replyTo = (msg.replyTo ?? defaultReplyTo ?? '').trim();
  if (replyTo) {
    payload.reply_to = replyTo;
  }
  if (msg.headers && Object.keys(msg.headers).length > 0) {
    payload.headers = msg.headers;
  }
  return payload;
}

export function createResendSender(
  apiKey: string,
  from: string,
  fetchImpl: typeof fetch = fetch,
  defaultReplyTo?: string,
): EmailSender {
  return {
    async sendOne(message: EmailMessage): Promise<EmailSendResult> {
      if (!apiKey) {
        return { ok: false, error: 'Missing RESEND_API_KEY' };
      }
      try {
        const res = await fetchImpl(RESEND_SINGLE_URL, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
            'User-Agent': RESEND_USER_AGENT,
          },
          body: JSON.stringify(toResendPayload(from, message, defaultReplyTo)),
        });
        if (!res.ok) {
          const errText = await res.text().catch(() => '');
          return { ok: false, error: `Resend HTTP ${res.status}: ${errText.slice(0, 200)}` };
        }
        const data = (await res.json()) as { id?: string };
        return { ok: true, id: data.id };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    },

    async sendBatch(messages: EmailMessage[], idempotencyKey?: string): Promise<EmailBatchResult> {
      if (messages.length === 0) {
        return { results: [] };
      }
      if (!apiKey) {
        return { results: messages.map(() => ({ ok: false, error: 'Missing RESEND_API_KEY' })) };
      }
      try {
        const headers: Record<string, string> = {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'User-Agent': RESEND_USER_AGENT,
          'x-batch-validation': 'permissive',
        };
        if (idempotencyKey) {
          headers['Idempotency-Key'] = idempotencyKey;
        }
        const res = await fetchImpl(RESEND_BATCH_URL, {
          method: 'POST',
          headers,
          body: JSON.stringify(messages.map((m) => toResendPayload(from, m, defaultReplyTo))),
        });
        if (!res.ok) {
          const errText = await res.text().catch(() => '');
          const error = `Resend batch HTTP ${res.status}: ${errText.slice(0, 200)}`;
          return { results: messages.map(() => ({ ok: false, error })) };
        }
        const body = (await res.json()) as {
          data?: Array<{ id?: string }>;
          errors?: Array<{ index?: number; message?: string }>;
        };
        const items = Array.isArray(body.data) ? body.data : [];
        const failedByIndex = new Map<number, string>();
        if (Array.isArray(body.errors)) {
          for (const err of body.errors) {
            if (typeof err.index === 'number') {
              failedByIndex.set(err.index, err.message || 'Resend batch item validation failed');
            }
          }
        }

        // In permissive mode, `data` contains only succeeded items in order, skipping failed indices.
        const results: EmailSendResult[] = [];
        let dataCursor = 0;
        for (let i = 0; i < messages.length; i += 1) {
          const errMsg = failedByIndex.get(i);
          if (errMsg !== undefined) {
            results.push({ ok: false, error: errMsg });
            continue;
          }
          const id = items[dataCursor]?.id;
          dataCursor += 1;
          results.push(
            id ? { ok: true, id } : { ok: false, error: 'Missing message id in Resend batch response' },
          );
        }
        return { results };
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        return { results: messages.map(() => ({ ok: false, error })) };
      }
    },
  };
}
