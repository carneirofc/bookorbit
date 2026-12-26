import { Injectable } from '@nestjs/common';
import * as nodemailer from 'nodemailer';
import type SMTPTransport from 'nodemailer/lib/smtp-transport';
import type { Transporter } from 'nodemailer';

const SMTP_CONNECT_TIMEOUT_MS = 30_000;
const SMTP_IDLE_TIMEOUT_MS = 300_000;

export interface SmtpConfig {
  host: string;
  port: number;
  username?: string | null;
  password?: string | null;
  fromName?: string | null;
  fromAddress?: string | null;
  auth: boolean;
  ssl: boolean;
  startTls: boolean;
  tlsRejectUnauthorized: boolean;
}

@Injectable()
export class EmailTransportService {
  buildTransporter(config: SmtpConfig): Transporter {
    const secure = config.ssl || config.port === 465;
    const requireTls = !secure && (config.startTls || config.port === 587);
    const username = config.username ?? undefined;
    const password = config.password ?? undefined;
    const auth = config.auth && username !== undefined && password !== undefined ? { user: username, pass: password } : undefined;
    const options: SMTPTransport.Options = {
      host: config.host,
      port: config.port,
      secure,
      requireTLS: requireTls,
      connectionTimeout: SMTP_CONNECT_TIMEOUT_MS,
      greetingTimeout: SMTP_CONNECT_TIMEOUT_MS,
      socketTimeout: SMTP_IDLE_TIMEOUT_MS,
      ...(auth ? { auth } : {}),
      ...(!config.tlsRejectUnauthorized ? { tls: { rejectUnauthorized: false } } : {}),
    };

    return nodemailer.createTransport(options);
  }

  async verifyTransporter(transporter: Transporter): Promise<void> {
    await transporter.verify();
  }
}
