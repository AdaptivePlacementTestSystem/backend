import { describe, it, expect, vi } from 'vitest';
import { SmtpMailAdapter, escapeHtml } from './smtp-mail.adapter';

const configWith = (values: Record<string, unknown>) =>
  ({ get: (key: string) => values[key] }) as any;

describe('escapeHtml', () => {
  it('escape các ký tự HTML nguy hiểm', () => {
    expect(escapeHtml(`<img src=x onerror="a('b')">&`)).toBe(
      '&lt;img src=x onerror=&quot;a(&#39;b&#39;)&quot;&gt;&amp;',
    );
  });
});

describe('SmtpMailAdapter khi chưa cấu hình SMTP', () => {
  it('môi trường dev: báo lỗi khi thiếu SMTP và không log OTP hoặc mật khẩu', async () => {
    const adapter = new SmtpMailAdapter(configWith({ nodeEnv: 'development' }));
    const warn = vi.spyOn((adapter as any).logger, 'warn');
    await expect(
      adapter.sendMail({ to: 'a@b.com', subject: 's', text: 'OTP 123456' }),
    ).rejects.toThrow(/SMTP/);
    expect(warn.mock.calls.flat().join(' ')).not.toContain('123456');
  });

  it('production: ném lỗi, không nuốt im lặng và không log nội dung', async () => {
    const adapter = new SmtpMailAdapter(configWith({ nodeEnv: 'production' }));
    const warn = vi.spyOn((adapter as any).logger, 'warn');

    await expect(
      adapter.sendMail({ to: 'a@b.com', subject: 's', text: 'OTP 123456' }),
    ).rejects.toThrow(/SMTP/);
    expect(warn.mock.calls.flat().join(' ')).not.toContain('123456');
  });
});

describe('SmtpMailAdapter khi gửi lỗi', () => {
  it('ném lỗi của transporter để use-case xử lý', async () => {
    const adapter = new SmtpMailAdapter(
      configWith({ 'mail.user': 'u', 'mail.pass': 'p' }),
    );
    (adapter as any).transporter = {
      sendMail: vi.fn().mockRejectedValue(new Error('smtp refused')),
    };

    await expect(
      adapter.sendMail({ to: 'a@b.com', subject: 's' }),
    ).rejects.toThrow('smtp refused');
  });

  it('escape tên người dùng trong email mật khẩu tạm', async () => {
    const adapter = new SmtpMailAdapter(
      configWith({ 'mail.user': 'u', 'mail.pass': 'p' }),
    );
    const send = vi.fn().mockResolvedValue({});
    (adapter as any).transporter = { sendMail: send };

    await adapter.sendTemporaryPassword(
      'a@b.com',
      '<script>alert(1)</script>',
      'Tmp@Pass123',
    );

    const { html } = send.mock.calls[0][0];
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  });

  it('hiển thị đúng link đăng nhập từ frontendUrl (bỏ dấu / thừa) và mã sinh viên', async () => {
    const adapter = new SmtpMailAdapter(
      configWith({
        'mail.user': 'u',
        'mail.pass': 'p',
        frontendUrl: 'https://apt.example.edu.vn///',
      }),
    );
    const send = vi.fn().mockResolvedValue({});
    (adapter as any).transporter = { sendMail: send };

    await adapter.sendTemporaryPassword(
      'sv@example.edu.vn',
      'Nguyễn Văn A',
      'Tmp@Pass123',
      '22110001',
    );

    const { subject, html, text } = send.mock.calls[0][0];
    expect(subject).toContain('Thông tin tài khoản & hướng dẫn đăng nhập');
    expect(html).toContain('https://apt.example.edu.vn/login');
    expect(html).not.toContain('apt.example.edu.vn///login');
    expect(html).toContain('22110001');
    expect(text).toContain('https://apt.example.edu.vn/login');
    expect(text).toContain('Mã sinh viên: 22110001');
  });

  it('không hiển thị dòng Mã sinh viên khi gửi cho tài khoản không có studentCode', async () => {
    const adapter = new SmtpMailAdapter(
      configWith({ 'mail.user': 'u', 'mail.pass': 'p' }),
    );
    const send = vi.fn().mockResolvedValue({});
    (adapter as any).transporter = { sendMail: send };

    await adapter.sendTemporaryPassword(
      'gv@example.edu.vn',
      'Trần Thị B',
      'Tmp@Pass456',
    );

    const { html, text } = send.mock.calls[0][0];
    expect(html).not.toContain('Mã sinh viên');
    expect(text).not.toContain('Mã sinh viên');
  });

  it('gửi email OTP với định dạng HTML/text và escape email', async () => {
    const adapter = new SmtpMailAdapter(
      configWith({ 'mail.user': 'u', 'mail.pass': 'p' }),
    );
    const send = vi.fn().mockResolvedValue({});
    (adapter as any).transporter = { sendMail: send };

    await adapter.sendPasswordResetOtp('user+<1>@example.com', '654321');

    const { subject, html, text } = send.mock.calls[0][0];
    expect(subject).toBe('[Adaptive Placement Test] Mã OTP đặt lại mật khẩu');
    expect(html).toContain('654321');
    expect(html).toContain('10 phút');
    expect(html).toContain('user+&lt;1&gt;@example.com');
    expect(text).toContain('654321');
    expect(text).toContain('10 phút');
  });
});
