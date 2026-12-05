import nodemailer from 'nodemailer';

export interface EmailProviderStatus {
  provider: 'resend' | 'smtp' | 'on_screen';
  configured: boolean;
  from_address: string | null;
}

export interface SendOtpResult {
  delivered: boolean;
  provider: 'resend' | 'smtp' | 'on_screen';
  error?: string;
}

export function getEmailProviderStatus(): EmailProviderStatus {
  const resendKey = String(process.env.RESEND_API_KEY || '').trim();
  const smtpHost = String(process.env.SMTP_HOST || '').trim();
  const smtpUser = String(process.env.SMTP_USER || '').trim();
  const smtpPass = String(process.env.SMTP_PASS || '').trim();
  const fromAddr = String(process.env.EMAIL_FROM || smtpUser || '').trim() || null;

  if (resendKey) {
    return {
      provider: 'resend',
      configured: true,
      from_address: fromAddr || 'onboarding@resend.dev',
    };
  }
  if (smtpHost && smtpUser && smtpPass) {
    return {
      provider: 'smtp',
      configured: true,
      from_address: fromAddr || smtpUser,
    };
  }
  return {
    provider: 'on_screen',
    configured: false,
    from_address: null,
  };
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => {
    const map: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    };
    return map[ch] || ch;
  });
}

export async function sendOtpEmail(params: {
  toEmail: string | null | undefined;
  toName: string;
  otp: string;
  roleLabel: string;
}): Promise<SendOtpResult> {
  const status = getEmailProviderStatus();
  const toEmail = String(params.toEmail || '').trim();
  if (!toEmail || !status.configured) {
    return { delivered: false, provider: 'on_screen' };
  }

  const subject = `LUMOVIR CRM Login OTP: ${params.otp}`;
  const textBody = [
    `Hello ${params.toName},`,
    '',
    `Your one-time verification code (OTP) for LUMOVIR CRM (${params.roleLabel}) is: ${params.otp}`,
    'This code expires in 10 minutes. Do not share this code with anyone.',
  ].join('\n');

  const htmlBody = `
    <div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;padding:20px;border:1px solid #E2E8F0;border-radius:10px;">
      <h2 style="color:#0B3D91;margin:0 0 10px;">LUMOVIR CRM Verification Code</h2>
      <p style="color:#334155;font-size:14px;">Hello <strong>${escapeHtml(params.toName)}</strong> (${escapeHtml(params.roleLabel)}),</p>
      <div style="background:#FFFBEB;border:1px solid #FCD34D;border-radius:8px;padding:16px;text-align:center;margin:16px 0;">
        <div style="font-size:12px;color:#64748B;text-transform:uppercase;letter-spacing:1px;">One-Time Passcode</div>
        <div style="font-family:monospace;font-size:28px;font-weight:700;letter-spacing:6px;color:#0B3D91;margin-top:4px;">${escapeHtml(params.otp)}</div>
      </div>
      <p style="color:#64748B;font-size:12px;">Valid for 10 minutes. If you did not request this sign-in, contact your LUMOVIR Owner immediately.</p>
    </div>
  `;

  if (status.provider === 'resend') {
    const resendKey = String(process.env.RESEND_API_KEY || '').trim();
    const fromHeader = status.from_address?.includes('<')
      ? status.from_address
      : `LUMOVIR CRM <${status.from_address || 'onboarding@resend.dev'}>`;
    try {
      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: fromHeader,
          to: [toEmail],
          subject,
          html: htmlBody,
          text: textBody,
        }),
      });
      if (!resp.ok) {
        return { delivered: false, provider: 'resend', error: `Resend HTTP ${resp.status}` };
      }
      return { delivered: true, provider: 'resend' };
    } catch (err: any) {
      return { delivered: false, provider: 'resend', error: err?.message || 'Resend error' };
    }
  }

  try {
    const port = Number(process.env.SMTP_PORT || 587);
    const transporter = nodemailer.createTransport({
      host: String(process.env.SMTP_HOST || '').trim(),
      port,
      secure: port === 465,
      auth: {
        user: String(process.env.SMTP_USER || '').trim(),
        pass: String(process.env.SMTP_PASS || '').trim(),
      },
    });
    await transporter.sendMail({
      from: status.from_address || String(process.env.SMTP_USER || ''),
      to: toEmail,
      subject,
      text: textBody,
      html: htmlBody,
    });
    return { delivered: true, provider: 'smtp' };
  } catch (err: any) {
    return { delivered: false, provider: 'smtp', error: err?.message || 'SMTP error' };
  }
}
