import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import {
  AcademicAdviceMailParams,
  IMailPort,
  SendMailOptions,
} from '../../domain/ports/mail.port';

/** Escape ký tự HTML để dữ liệu người dùng không chèn được thẻ vào email. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

@Injectable()
export class SmtpMailAdapter implements IMailPort {
  private readonly logger = new Logger(SmtpMailAdapter.name);
  private transporter: nodemailer.Transporter | null = null;
  private readonly from: string;
  private readonly loginUrl: string;

  constructor(private readonly configService: ConfigService) {
    const host =
      this.configService.get<string>('mail.host') ?? 'smtp.gmail.com';
    const port = this.configService.get<number>('mail.port') ?? 465;
    const secure = this.configService.get<boolean>('mail.secure') ?? true;
    const user = this.configService.get<string>('mail.user');
    const pass = this.configService.get<string>('mail.pass');
    this.from =
      this.configService.get<string>('mail.from') ??
      'Adaptive Placement Test System <noreply@apt.edu.vn>';
    const corsOrigins = this.configService.get<string[]>('corsOrigins');
    const baseUrl = (
      this.configService.get<string>('frontendUrl') ??
      corsOrigins?.[0] ??
      'http://localhost:3000'
    ).replace(/\/+$/, '');
    this.loginUrl = `${baseUrl}/login`;

    if (user && pass) {
      this.transporter = nodemailer.createTransport({
        host,
        port,
        secure,
        auth: { user, pass },
      });
      this.logger.log(
        `SmtpMailAdapter đã khởi tạo SMTP transporter (${host}:${port})`,
      );
    } else {
      this.logger.warn(
        'SmtpMailAdapter: Chưa cấu hình mail.user hoặc mail.pass. Không thể gửi email.',
      );
    }
  }

  async sendMail(options: SendMailOptions): Promise<boolean> {
    if (!this.transporter) {
      throw new Error('SMTP chưa được cấu hình (thiếu mail.user/mail.pass)');
    }

    // D6 (#134): gửi ngay trong request; lỗi được ném lên để use-case quyết định
    // (forgot-password bắt và chỉ log để giữ phản hồi 202 đồng nhất).
    await this.transporter.sendMail({
      from: this.from,
      to: options.to,
      replyTo: options.replyTo,
      subject: options.subject,
      text: options.text,
      html: options.html,
    });
    this.logger.log('Email đã được gửi');
    return true;
  }

  /** Khung HTML dùng chung cho email hệ thống (khớp bảng màu globals.css của frontend). */
  private wrapEmailLayout(params: {
    badge: string;
    title: string;
    preheader: string;
    bodyHtml: string;
  }): string {
    return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(params.title)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f8f9ff;font-family:'Be Vietnam Pro',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#0b1c30;-webkit-font-smoothing:antialiased;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${escapeHtml(params.preheader)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f8f9ff;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;background-color:#ffffff;border:1px solid #dbe1ff;border-radius:16px;overflow:hidden;box-shadow:0 4px 16px rgba(0,23,75,0.06);">
          <tr>
            <td style="background:linear-gradient(135deg,#003ea8 0%,#2563eb 100%);background-color:#2563eb;padding:24px 32px;">
              <div style="display:inline-block;padding:4px 10px;border-radius:999px;background-color:rgba(255,255,255,0.18);color:#eeefff;font-size:11px;font-weight:600;letter-spacing:0.06em;text-transform:uppercase;margin-bottom:10px;">
                ${escapeHtml(params.badge)}
              </div>
              <h1 style="margin:0;color:#ffffff;font-size:20px;line-height:28px;font-weight:700;letter-spacing:-0.01em;">
                ${escapeHtml(params.title)}
              </h1>
              <p style="margin:4px 0 0;color:#dbe1ff;font-size:13px;line-height:18px;">
                Adaptive Placement Test System
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:28px 32px 24px;color:#0b1c30;font-size:15px;line-height:23px;">
              ${params.bodyHtml}
            </td>
          </tr>
          <tr>
            <td style="padding:18px 32px;background-color:#eff4ff;border-top:1px solid #dbe1ff;">
              <p style="margin:0;color:#434655;font-size:12px;line-height:18px;">
                Trân trọng,<br />
                <strong style="color:#00174b;">Adaptive Placement Test System</strong> — Hệ thống kiểm tra tiếng Anh thích ứng
              </p>
              <p style="margin:6px 0 0;color:#737686;font-size:11px;line-height:16px;">
                Đây là email tự động, vui lòng không trả lời trực tiếp email này.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
  }

  async sendPasswordResetOtp(email: string, otp: string): Promise<boolean> {
    const safeEmail = escapeHtml(email);
    const safeOtp = escapeHtml(otp);
    const subject = '[Adaptive Placement Test] Mã OTP đặt lại mật khẩu';
    const html = this.wrapEmailLayout({
      badge: 'Bảo mật tài khoản',
      title: 'Mã OTP đặt lại mật khẩu',
      preheader: `Mã OTP của bạn có hiệu lực trong 10 phút.`,
      bodyHtml: `
        <p style="margin:0 0 14px;">Xin chào,</p>
        <p style="margin:0 0 18px;color:#434655;">
          Hệ thống đã nhận được yêu cầu đặt lại mật khẩu cho tài khoản <strong style="color:#0b1c30;">${safeEmail}</strong>.
        </p>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#eff4ff;border:1px solid #b4c5ff;border-radius:12px;margin:0 0 18px;">
          <tr>
            <td align="center" style="padding:20px 16px;">
              <div style="font-size:12px;font-weight:600;color:#003ea8;letter-spacing:0.06em;text-transform:uppercase;margin-bottom:8px;">
                Mã OTP của bạn
              </div>
              <div style="font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,'Liberation Mono',monospace;font-size:32px;font-weight:700;letter-spacing:8px;color:#0053db;line-height:38px;padding-left:8px;">
                ${safeOtp}
              </div>
              <div style="margin-top:8px;font-size:12px;color:#434655;">
                Hiệu lực trong <strong style="color:#0b1c30;">10 phút</strong>
              </div>
            </td>
          </tr>
        </table>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f8f9ff;border-left:3px solid #2563eb;border-radius:0 8px 8px 0;">
          <tr>
            <td style="padding:12px 14px;font-size:13px;line-height:20px;color:#434655;">
              <strong style="color:#0b1c30;">Lưu ý:</strong>
              <ul style="margin:6px 0 0;padding-left:18px;">
                <li style="margin-bottom:4px;">Nhập mã này trên trang đặt lại mật khẩu để tiếp tục.</li>
                <li style="margin-bottom:4px;">Không chia sẻ mã OTP cho bất kỳ ai.</li>
                <li>Nếu bạn không thực hiện yêu cầu này, vui lòng bỏ qua email này.</li>
              </ul>
            </td>
          </tr>
        </table>
      `,
    });
    const text = [
      'Xin chào,',
      '',
      `Hệ thống đã nhận được yêu cầu đặt lại mật khẩu cho tài khoản ${email}.`,
      '',
      `Mã OTP của bạn: ${otp} (hiệu lực trong 10 phút)`,
      '',
      'Lưu ý:',
      '- Nhập mã này trên trang đặt lại mật khẩu để tiếp tục.',
      '- Không chia sẻ mã OTP cho bất kỳ ai.',
      '- Nếu bạn không thực hiện yêu cầu này, vui lòng bỏ qua email này.',
      '',
      'Trân trọng,',
      'Adaptive Placement Test System',
    ].join('\n');

    return this.sendMail({ to: email, subject, text, html });
  }

  async sendTemporaryPassword(
    email: string,
    fullName: string,
    tempPassword: string,
    studentCode?: string,
  ): Promise<boolean> {
    const safeEmail = escapeHtml(email);
    const safeFullName = escapeHtml(fullName);
    const safePassword = escapeHtml(tempPassword);
    const safeStudentCode = studentCode ? escapeHtml(studentCode) : undefined;
    const safeLoginUrl = escapeHtml(this.loginUrl);

    const subject =
      '[Adaptive Placement Test] Thông tin tài khoản & hướng dẫn đăng nhập';
    const html = this.wrapEmailLayout({
      badge: 'Thông tin tài khoản',
      title: 'Tài khoản của bạn đã sẵn sàng',
      preheader: 'Đăng nhập và đổi mật khẩu trước khi kỳ thi diễn ra.',
      bodyHtml: `
        <p style="margin:0 0 12px;">Xin chào <strong>${safeFullName}</strong>,</p>
        <p style="margin:0 0 18px;color:#434655;">
          Tài khoản của bạn trên <strong style="color:#0b1c30;">Adaptive Placement Test</strong> đã được tạo.
        </p>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#eff4ff;border:1px solid #dbe1ff;border-radius:12px;margin:0 0 18px;">
          <tr>
            <td style="padding:16px 20px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="font-size:14px;line-height:22px;">
                <tr>
                  <td style="padding:4px 0;color:#434655;width:130px;">Email</td>
                  <td style="padding:4px 0;color:#0b1c30;font-weight:600;word-break:break-all;">${safeEmail}</td>
                </tr>
                ${
                  safeStudentCode
                    ? `<tr>
                  <td style="padding:4px 0;color:#434655;">Mã sinh viên</td>
                  <td style="padding:4px 0;color:#0b1c30;font-weight:600;">${safeStudentCode}</td>
                </tr>`
                    : ''
                }
                <tr>
                  <td style="padding:6px 0 4px;color:#434655;">Mật khẩu tạm</td>
                  <td style="padding:6px 0 4px;">
                    <span style="display:inline-block;padding:3px 10px;border-radius:6px;background-color:#ffffff;border:1px solid #b4c5ff;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,'Liberation Mono',monospace;font-size:15px;font-weight:700;color:#003ea8;letter-spacing:0.04em;">${safePassword}</span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px;">
          <tr>
            <td align="center">
              <a href="${safeLoginUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:12px 28px;background-color:#2563eb;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;border-radius:10px;">
                Đăng nhập ngay
              </a>
            </td>
          </tr>
          <tr>
            <td align="center" style="padding-top:8px;font-size:12px;color:#737686;word-break:break-all;">
              ${safeLoginUrl}
            </td>
          </tr>
        </table>
        <div style="margin:0 0 14px;">
          <div style="font-size:14px;font-weight:700;color:#0b1c30;margin-bottom:8px;">Cần làm trước kỳ thi:</div>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="font-size:14px;line-height:21px;color:#434655;">
            <tr>
              <td valign="top" style="width:28px;padding:2px 0;">
                <span style="display:inline-block;width:20px;height:20px;line-height:20px;text-align:center;border-radius:999px;background-color:#dbe1ff;color:#003ea8;font-size:12px;font-weight:700;">1</span>
              </td>
              <td style="padding:2px 0 8px;">Đăng nhập bằng thông tin trên và <strong style="color:#0b1c30;">đổi mật khẩu mới</strong> (bắt buộc ở lần đầu).</td>
            </tr>
            <tr>
              <td valign="top" style="width:28px;padding:2px 0;">
                <span style="display:inline-block;width:20px;height:20px;line-height:20px;text-align:center;border-radius:999px;background-color:#dbe1ff;color:#003ea8;font-size:12px;font-weight:700;">2</span>
              </td>
              <td style="padding:2px 0;">Kiểm tra lại thông tin cá nhân trên hệ thống.</td>
            </tr>
          </table>
        </div>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#fef3c7;border-left:3px solid #d97706;border-radius:0 8px 8px 0;">
          <tr>
            <td style="padding:11px 14px;font-size:13px;line-height:19px;color:#78350f;">
              <strong>Lưu ý:</strong> Không chia sẻ mật khẩu, đảm bảo mạng ổn định khi thi. Nếu gặp lỗi đăng nhập, vui lòng liên hệ quản trị viên.
            </td>
          </tr>
        </table>
      `,
    });
    const textLines = [
      `Xin chào ${fullName},`,
      '',
      'Tài khoản của bạn trên Adaptive Placement Test đã được tạo:',
      `- Email: ${email}`,
      ...(studentCode ? [`- Mã sinh viên: ${studentCode}`] : []),
      `- Mật khẩu tạm: ${tempPassword}`,
      `- Đăng nhập tại: ${this.loginUrl}`,
      '',
      'Cần làm trước kỳ thi:',
      '1. Đăng nhập bằng thông tin trên và đổi mật khẩu mới (bắt buộc ở lần đầu).',
      '2. Kiểm tra lại thông tin cá nhân trên hệ thống.',
      '',
      'Lưu ý: Không chia sẻ mật khẩu, đảm bảo mạng ổn định khi thi. Nếu gặp lỗi đăng nhập, vui lòng liên hệ quản trị viên.',
      '',
      'Trân trọng,',
      'Adaptive Placement Test System',
    ];

    return this.sendMail({
      to: email,
      subject,
      text: textLines.join('\n'),
      html,
    });
  }

  async sendAcademicAdvice(params: AcademicAdviceMailParams): Promise<boolean> {
    const safeStudentName = escapeHtml(params.studentName);
    const safeStudentCode = escapeHtml(params.studentCode);
    const safeSenderName = escapeHtml(params.senderName);
    const safeSenderRole = escapeHtml(params.senderRoleLabel);
    const safeSenderEmail = params.senderEmail
      ? escapeHtml(params.senderEmail)
      : undefined;
    const safeMessageHtml = escapeHtml(params.message).replace(
      /\r?\n/g,
      '<br />',
    );
    const safeSubject = params.subject.trim();
    const subjectLine = safeSubject.startsWith('[')
      ? safeSubject
      : `[Tư vấn học thuật] ${safeSubject}`;

    const summaryBlock = params.latestSummary
      ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#eff4ff;border:1px solid #dbe1ff;border-radius:12px;margin:0 0 18px;">
          <tr>
            <td style="padding:14px 18px;font-size:13px;line-height:20px;color:#434655;">
              <div style="font-size:11px;font-weight:700;color:#003ea8;letter-spacing:0.06em;text-transform:uppercase;margin-bottom:6px;">
                Kết quả đánh giá gần nhất
              </div>
              <div>
                Trình độ CEFR: <strong style="color:#0b1c30;">${escapeHtml(params.latestSummary.cefrLabel)}</strong>
                &nbsp;•&nbsp;
                Năng lực Rasch: <strong style="color:#0b1c30;">θ = ${params.latestSummary.theta >= 0 ? '+' : ''}${params.latestSummary.theta.toFixed(2)} (±${params.latestSummary.standardError.toFixed(2)})</strong>
              </div>
            </td>
          </tr>
        </table>`
      : '';

    const html = this.wrapEmailLayout({
      badge: 'Tư vấn học thuật',
      title: safeSubject,
      preheader: `Thư tư vấn học thuật từ ${params.senderName} (${params.senderRoleLabel}).`,
      bodyHtml: `
        <p style="margin:0 0 12px;">
          Xin chào <strong>${safeStudentName}</strong>
          <span style="color:#434655;font-size:13px;">(MSSV: ${safeStudentCode})</span>,
        </p>
        ${summaryBlock}
        <div style="margin:0 0 20px;padding:16px 18px;background-color:#f8f9ff;border-left:3px solid #2563eb;border-radius:0 10px 10px 0;color:#0b1c30;font-size:14px;line-height:22px;">
          ${safeMessageHtml}
        </div>
        <div style="margin:0;padding-top:12px;border-top:1px solid #e5e7eb;font-size:13px;line-height:20px;color:#434655;">
          Người gửi: <strong style="color:#0b1c30;">${safeSenderName}</strong> (${safeSenderRole})${
            safeSenderEmail
              ? `<br />Email liên hệ: <a href="mailto:${safeSenderEmail}" style="color:#2563eb;text-decoration:none;">${safeSenderEmail}</a>`
              : ''
          }
        </div>
      `,
    });

    const textLines = [
      `Xin chào ${params.studentName} (MSSV: ${params.studentCode}),`,
      '',
      ...(params.latestSummary
        ? [
            `Kết quả gần nhất: CEFR ${params.latestSummary.cefrLabel} | θ = ${params.latestSummary.theta >= 0 ? '+' : ''}${params.latestSummary.theta.toFixed(2)} (±${params.latestSummary.standardError.toFixed(2)})`,
            '',
          ]
        : []),
      params.message,
      '',
      `Người gửi: ${params.senderName} (${params.senderRoleLabel})`,
      ...(params.senderEmail ? [`Email liên hệ: ${params.senderEmail}`] : []),
      '',
      'Adaptive Placement Test System',
    ];

    return this.sendMail({
      to: params.to,
      replyTo: params.senderEmail,
      subject: subjectLine,
      text: textLines.join('\n'),
      html,
    });
  }
}
