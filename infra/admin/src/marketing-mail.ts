import nodemailer from "nodemailer";
import type { SmtpPort } from "./marketing-input";

export type SmtpSettings = {
  host: string;
  port: SmtpPort;
  username: string;
  password: string;
};

export type OutboundMessage = {
  from: string;
  to: string;
  subject: string;
  text: string;
  html?: string;
  replyTo?: string;
};

export type Mailer = {
  verify(settings: SmtpSettings): Promise<void>;
  send(settings: SmtpSettings, message: OutboundMessage): Promise<void>;
};

function transportFor(settings: SmtpSettings) {
  return nodemailer.createTransport({
    host: settings.host,
    port: settings.port,
    secure: settings.port === 465,
    auth: {
      user: settings.username,
      pass: settings.password,
    },
    connectionTimeout: 4000,
    greetingTimeout: 4000,
    socketTimeout: 4000,
    disableFileAccess: true,
    disableUrlAccess: true,
    requireTLS: settings.port === 587,
  });
}

export function createSmtpMailer(): Mailer {
  return {
    async verify(settings) {
      const transport = transportFor(settings);
      try {
        await transport.verify();
      } finally {
        transport.close();
      }
    },
    async send(settings, message) {
      const transport = transportFor(settings);
      try {
        await transport.sendMail(message);
      } finally {
        transport.close();
      }
    },
  };
}
