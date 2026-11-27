import nodemailer from 'nodemailer';

export interface MailAttachment {
  filename: string;
  content: Buffer;
  contentType: string;
}

export interface SendMailInput {
  to: string;
  subject: string;
  text: string;
  replyTo?: string;
  attachments?: MailAttachment[];
}

export type SendMailResult =
  | { ok: true; messageId: string; provider: 'smtp' | 'resend' }
  | { ok: false; configured: boolean; error: string };

export interface Mailer {
  isConfigured(): boolean;
  getProviderName(): 'smtp' | 'resend' | null;
  sendMail(input: SendMailInput): Promise<SendMailResult>;
}

class EnvMailer implements Mailer {
  getProviderName(): 'smtp' | 'resend' | null {
    const provider = (process.env.MAIL_PROVIDER || '').trim().toLowerCase();
    if (provider === 'resend' && process.env.RESEND_API_KEY?.trim()) {
      return 'resend';
    }
    if (
      provider === 'smtp' &&
      process.env.SMTP_HOST?.trim() &&
      process.env.SMTP_USER?.trim() &&
      process.env.SMTP_PASS?.trim()
    ) {
      return 'smtp';
    }
    return null;
  }

  isConfigured(): boolean {
    return this.getProviderName() !== null;
  }

  async sendMail(input: SendMailInput): Promise<SendMailResult> {
    const provider = this.getProviderName();
    if (!provider) {
      return {
        ok: false,
        configured: false,
        error: 'Email delivery is not configured on this server (MAIL_PROVIDER unset).',
      };
    }

    const from = process.env.MAIL_FROM?.trim() || 'CentricLabs <noreply@ngomanewealth.co.za>';

    if (provider === 'smtp') {
      try {
        const port = Number(process.env.SMTP_PORT) || 587;
        const secure = process.env.SMTP_SECURE === 'true' || port === 465;
        const transporter = nodemailer.createTransport({
          host: process.env.SMTP_HOST!.trim(),
          port,
          secure,
          auth: {
            user: process.env.SMTP_USER!.trim(),
            pass: process.env.SMTP_PASS!.trim(),
          },
        });
        const info = await transporter.sendMail({
          from,
          to: input.to,
          replyTo: input.replyTo,
          subject: input.subject,
          text: input.text,
          attachments: input.attachments?.map((a) => ({
            filename: a.filename,
            content: a.content,
            contentType: a.contentType,
          })),
        });
        return { ok: true, messageId: info.messageId || 'smtp-sent', provider: 'smtp' };
      } catch (err) {
        return {
          ok: false,
          configured: true,
          error: err instanceof Error ? err.message : 'SMTP delivery failed.',
        };
      }
    }

    // Resend HTTP API
    try {
      const apiKey = process.env.RESEND_API_KEY!.trim();
      const bodyPayload: Record<string, unknown> = {
        from,
        to: [input.to],
        subject: input.subject,
        text: input.text,
      };
      if (input.replyTo) bodyPayload.reply_to = input.replyTo;
      if (input.attachments && input.attachments.length > 0) {
        bodyPayload.attachments = input.attachments.map((a) => ({
          filename: a.filename,
          content: a.content.toString('base64'),
        }));
      }

      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(bodyPayload),
      });
      const json = (await resp.json().catch(() => ({}))) as { id?: string; message?: string };
      if (!resp.ok) {
        return {
          ok: false,
          configured: true,
          error: json.message || `Resend returned HTTP ${resp.status}`,
        };
      }
      return { ok: true, messageId: json.id || 'resend-sent', provider: 'resend' };
    } catch (err) {
      return {
        ok: false,
        configured: true,
        error: err instanceof Error ? err.message : 'Resend delivery failed.',
      };
    }
  }
}

export const mailer: Mailer = new EnvMailer();
