import { Injectable, Module, OnModuleDestroy, ServiceUnavailableException } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';

@Injectable()
export class Mail implements OnModuleDestroy {
  private readonly transporter?: Transporter;
  private readonly from = process.env.SMTP_FROM;

  constructor() {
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

  async send(to: string, subject: string, text: string) {
    if (!this.transporter) throw new ServiceUnavailableException('Поштовий сервіс недоступний.');
    try {
      const result = await this.transporter.sendMail({ from: this.from, to, subject, text });
      if (result.accepted?.length !== 1) throw new Error();
    } catch {
      throw new ServiceUnavailableException('Поштовий сервіс не прийняв лист. Спробуйте пізніше.');
    }
  }

  onModuleDestroy() { this.transporter?.close(); }
}

@Module({ providers: [Mail], exports: [Mail] })
export class MailModule {}
