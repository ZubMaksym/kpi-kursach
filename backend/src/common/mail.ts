import { apiError } from './http-errors';
import { Injectable, Module, OnModuleDestroy } from '@nestjs/common';
import nodemailer, { type SendMailOptions, type Transporter } from 'nodemailer';
import { Gmail } from './gmail';

@Injectable()
export class Mail implements OnModuleDestroy {
  private readonly transporter?: Transporter;
  private readonly gmail?: Gmail;
  private readonly from = process.env.SMTP_FROM;

  constructor() {
    const { GMAIL_FROM: from, GMAIL_CLIENT_ID: clientId, GMAIL_CLIENT_SECRET: clientSecret,
      GMAIL_REFRESH_TOKEN: refreshToken } = process.env;
    if (from || clientId || clientSecret || refreshToken) {
      if (from && clientId && clientSecret && refreshToken) {
        this.gmail = new Gmail({ from, clientId, clientSecret, refreshToken });
      }
      return;
    }
    if (process.env.SMTP_HOST && this.from) {
      this.transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT || 587),
        secure: process.env.SMTP_SECURE === 'true',
        requireTLS: process.env.SMTP_REQUIRE_TLS === 'true',
        auth: process.env.SMTP_USER ? {
          user: process.env.SMTP_USER, pass: process.env.SMTP_PASS || '',
        } : undefined,
        pool: true,
        maxConnections: 2,
        connectionTimeout: 5000,
        greetingTimeout: 5000,
        socketTimeout: 10000,
      });
    }
  }

  async send(to: string, subject: string, text: string, options?: Pick<SendMailOptions, 'html' | 'attachments'>) {
    if (!this.gmail && !this.transporter) throw apiError(503, 'MAIL_UNAVAILABLE', 'The mail service is unavailable.');
    const message = { to, subject, text, ...options };
    try {
      if (this.gmail) {
        await this.gmail.send(message);
        return;
      }
      const result = await this.transporter?.sendMail({ ...message, from: this.from });
      if (result?.accepted?.length !== 1) throw new Error();
    } catch {
      throw apiError(503, 'MAIL_SEND_FAILED', 'The mail service did not accept the message. Try again later.');
    }
  }

  onModuleDestroy() { this.transporter?.close(); }
}

@Module({ providers: [Mail], exports: [Mail] })
export class MailModule {}
