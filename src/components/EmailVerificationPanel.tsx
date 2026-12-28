import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Mail,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { validateGmailEmail } from '../shared/validation';
import {
  RESEND_COOLDOWN_SECONDS,
  checkFirebaseEmailVerified,
  getResendCooldownRemaining,
  isFirebaseClientConfigured,
  mapFirebaseAuthError,
  sendFirebaseEmailVerificationLink,
  verifyEmailWithGooglePopup,
} from '../lib/firebase';
import { useLanguage } from '../lib/i18n';

export interface VerifiedEmailPayload {
  email: string;
  idToken: string;
  provider: 'password' | 'google.com';
}

interface EmailVerificationPanelProps {
  email: string;
  password?: string;
  allowEmailInput?: boolean;
  mode: 'register' | 'link' | 'reverify';
  verifiedEmail?: string | null;
  onEmailChange?: (email: string) => void;
  onVerified: (payload: VerifiedEmailPayload) => Promise<void> | void;
  disabled?: boolean;
  compact?: boolean;
}

export function EmailVerificationPanel({
  email,
  password,
  allowEmailInput = false,
  mode,
  verifiedEmail = null,
  onEmailChange,
  onVerified,
  disabled = false,
  compact = false,
}: EmailVerificationPanelProps) {
  const { isEn, tr } = useLanguage();
  const cleanEmail = email.trim().toLowerCase();
  const isAlreadyMatched =
    Boolean(verifiedEmail) && verifiedEmail!.trim().toLowerCase() === cleanEmail;

  const [cooldown, setCooldown] = useState(() =>
    cleanEmail ? getResendCooldownRemaining(cleanEmail) : 0,
  );
  const [linkSent, setLinkSent] = useState(false);
  const [sending, setSending] = useState(false);
  const [checking, setChecking] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [verifyPass, setVerifyPass] = useState('');
  const [showPassPrompt, setShowPassPrompt] = useState(false);

  const firebaseReady = isFirebaseClientConfigured();

  // Sync cooldown whenever email changes
  useEffect(() => {
    setCooldown(cleanEmail ? getResendCooldownRemaining(cleanEmail) : 0);
    setError(null);
    setStatusMsg(null);
  }, [cleanEmail]);

  // Live 1s countdown for 60s resend cooldown
  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => {
      setCooldown((prev) => {
        if (cleanEmail) {
          return getResendCooldownRemaining(cleanEmail);
        }
        return Math.max(0, prev - 1);
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldown, cleanEmail]);

  const validateTargetEmail = (): string | null => {
    const check = validateGmailEmail(cleanEmail);
    if (!check.valid) {
      setError(check.error || tr('Địa chỉ Gmail không hợp lệ.', 'Invalid Gmail address.'));
      return null;
    }
    return cleanEmail;
  };

  const handleSendLink = async () => {
    setError(null);
    setStatusMsg(null);
    const target = validateTargetEmail();
    if (!target) return;

    if (!firebaseReady) {
      setError(
        tr(
          'Firebase Authentication chưa được cấu hình trên hệ thống này.',
          'Firebase Authentication is not configured on this instance.',
        ),
      );
      return;
    }

    const remaining = getResendCooldownRemaining(target);
    if (remaining > 0) {
      setCooldown(remaining);
      return;
    }

    setSending(true);
    try {
      const effectivePass = verifyPass.length >= 8 ? verifyPass : password;
      const result = await sendFirebaseEmailVerificationLink(target, effectivePass);
      if (result.alreadyVerified && result.idToken) {
        await onVerified({ email: target, idToken: result.idToken, provider: 'password' });
        setStatusMsg(
          tr('Email đã được xác thực thành công!', 'Your email has been verified!'),
        );
        return;
      }
      setLinkSent(true);
      setCooldown(RESEND_COOLDOWN_SECONDS);
      setStatusMsg(
        tr(
          `Đã gửi liên kết xác thực tới ${target}. Hãy mở hộp thư (kể cả Spam/Quảng cáo), nhấn liên kết rồi bấm "Kiểm tra xác thực".`,
          `Verification link sent to ${target}. Open your inbox (check Spam/Promotions), click the link, then select "Check verification".`,
        ),
      );
    } catch (err) {
      const code =
        typeof err === 'object' && err && 'code' in err ? String((err as { code?: unknown }).code) : '';
      if (code === 'auth/email-already-in-use') {
        setShowPassPrompt(true);
      }
      setError(mapFirebaseAuthError(err, isEn));
    } finally {
      setSending(false);
    }
  };

  const handleCheckVerification = async () => {
    setError(null);
    setStatusMsg(null);
    const target = validateTargetEmail();
    if (!target) return;

    setChecking(true);
    try {
      const result = await checkFirebaseEmailVerified(target);
      if (!result.verified || !result.idToken) {
        setError(
          tr(
            'Hệ thống chưa nhận được xác nhận từ email của bạn. Vui lòng nhấn liên kết trong hộp thư rồi thử lại.',
            'Your email is not verified yet. Please click the verification link in your inbox and try again.',
          ),
        );
        return;
      }
      await onVerified({ email: target, idToken: result.idToken, provider: 'password' });
      setStatusMsg(
        tr('Đã xác thực email qua Firebase thành công!', 'Email verified via Firebase!'),
      );
    } catch (err) {
      setError(mapFirebaseAuthError(err, isEn));
    } finally {
      setChecking(false);
    }
  };

  const handleGoogleVerify = async () => {
    setError(null);
    setStatusMsg(null);
    if (!firebaseReady) {
      setError(
        tr(
          'Firebase Authentication chưa được cấu hình trên hệ thống này.',
          'Firebase Authentication is not configured on this instance.',
        ),
      );
      return;
    }

    setGoogleBusy(true);
    try {
      const result = await verifyEmailWithGooglePopup();
      const check = validateGmailEmail(result.email);
      if (!check.valid) {
        setError(
          tr(
            'Vui lòng chọn tài khoản có đuôi @gmail.com để xác thực.',
            'Please choose a @gmail.com Google account to verify.',
          ),
        );
        return;
      }
      if (mode === 'reverify' && cleanEmail && result.email !== cleanEmail) {
        setError(
          tr(
            `Bạn đang xác thực ${cleanEmail}, nhưng cửa sổ Google chọn ${result.email}. Hãy chọn đúng tài khoản hoặc dùng mục "Liên kết Gmail khác".`,
            `You are verifying ${cleanEmail}, but Google returned ${result.email}. Select the matching account or use "Link a different Gmail".`,
          ),
        );
        return;
      }
      if (allowEmailInput && onEmailChange) {
        onEmailChange(result.email);
      }
      await onVerified({ email: result.email, idToken: result.idToken, provider: 'google.com' });
      setStatusMsg(
        tr(
          `Đã xác thực ${result.email} bằng Google thành công!`,
          `Verified ${result.email} via Google!`,
        ),
      );
    } catch (err) {
      setError(mapFirebaseAuthError(err, isEn));
    } finally {
      setGoogleBusy(false);
    }
  };

  const busy = disabled || sending || checking || googleBusy;

  if (isAlreadyMatched) {
    return (
      <div
        data-testid="email-verified-banner"
        className="rounded-2xl border border-emerald-500/25 bg-emerald-50 p-4 text-sm text-emerald-900 dark:border-emerald-400/25 dark:bg-emerald-950/35 dark:text-emerald-200"
      >
        <div className="flex items-start gap-2.5">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <div className="min-w-0">
            <p className="font-semibold">
              {tr('Email đã xác thực qua Firebase', 'Email verified with Firebase')}
            </p>
            <p className="mt-0.5 break-all text-xs opacity-90">{verifiedEmail}</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="email-verification-panel"
      className={`rounded-2xl border border-black/[0.08] bg-[#F8FAFC] ${compact ? 'p-3.5' : 'p-4'} space-y-3.5 dark:border-white/10 dark:bg-white/[0.04]`}
    >
      <div className="flex items-start gap-2.5">
        <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#0A66FF]/10 text-[#0A66FF] dark:bg-[#0A66FF]/20 dark:text-[#60A5FA]">
          <ShieldCheck className="h-4 w-4" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-[#111827] dark:text-white">
            {mode === 'link'
              ? tr('Xác thực trước khi liên kết Gmail', 'Verify Gmail before linking')
              : mode === 'reverify'
                ? tr('Xác thực email hiện tại', 'Verify your current email')
                : tr('Xác thực Gmail qua Firebase', 'Verify Gmail with Firebase')}
          </p>
          <p className="mt-0.5 text-xs leading-relaxed text-[#4B5563] dark:text-slate-400">
            {mode === 'link'
              ? tr(
                  'Chỉ những địa chỉ Gmail đã xác thực qua Firebase mới được liên kết vào tài khoản của bạn.',
                  'Only Gmail addresses verified via Firebase can be linked to your account.',
                )
              : tr(
                  `Xác thực ${cleanEmail || 'Gmail'} để bảo vệ tài khoản và gỡ bỏ thời hạn xóa tự động 30 ngày. Bạn có thể gửi lại liên kết sau mỗi 60 giây.`,
                  `Verify ${cleanEmail || 'your Gmail'} to protect your account and remove the 30-day expiry timer. You can resend the link every 60 seconds.`,
                )}
          </p>
        </div>
      </div>

      {allowEmailInput && (
        <div>
          <label
            htmlFor={`verify-email-input-${mode}`}
            className="block text-xs font-medium text-[#374151] dark:text-slate-300"
          >
            {tr('Địa chỉ Gmail', 'Gmail address')}
          </label>
          <input
            id={`verify-email-input-${mode}`}
            type="email"
            value={email}
            onChange={(e) => onEmailChange?.(e.target.value)}
            placeholder="name@gmail.com"
            disabled={busy}
            className="mt-1.5 w-full rounded-xl border border-black/[0.12] bg-white px-3.5 py-2.5 text-sm text-[#111827] focus:border-[#0A66FF] focus:outline-none dark:border-white/15 dark:bg-white/[0.06] dark:text-white"
          />
        </div>
      )}

      {showPassPrompt && (
        <div>
          <label
            htmlFor={`verify-fb-pass-${mode}`}
            className="block text-xs font-medium text-[#374151] dark:text-slate-300"
          >
            {tr(
              'Mật khẩu phiên xác thực Firebase (nếu đã tạo trước đó)',
              'Firebase verification password (if previously created)',
            )}
          </label>
          <input
            id={`verify-fb-pass-${mode}`}
            type="password"
            value={verifyPass}
            onChange={(e) => setVerifyPass(e.target.value)}
            placeholder={tr('Tối thiểu 8 ký tự', 'At least 8 characters')}
            className="mt-1 w-full rounded-xl border border-black/[0.12] bg-white px-3 py-2 text-xs text-[#111827] focus:border-[#0A66FF] focus:outline-none dark:border-white/15 dark:bg-white/[0.06] dark:text-white"
          />
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl bg-[#FEF2F2] px-3 py-2.5 text-xs text-[#B91C1C] dark:bg-red-950/40 dark:text-red-200"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="leading-relaxed">{error}</span>
        </div>
      )}

      {statusMsg && (
        <div className="rounded-xl bg-[#EFF6FF] px-3 py-2.5 text-xs leading-relaxed text-[#1D4ED8] dark:bg-blue-950/40 dark:text-blue-200">
          {statusMsg}
        </div>
      )}

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <button
          type="button"
          data-testid="send-verification-btn"
          disabled={busy || cooldown > 0 || !cleanEmail}
          onClick={() => void handleSendLink()}
          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full bg-[#0A66FF] px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-[#0052D6] disabled:cursor-not-allowed disabled:opacity-55"
        >
          {sending ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Mail className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          <span>
            {cooldown > 0
              ? tr(`Gửi lại sau ${cooldown}s`, `Resend in ${cooldown}s`)
              : linkSent
                ? tr('Gửi lại email xác thực', 'Resend verification email')
                : tr('Gửi email xác thực', 'Send verification email')}
          </span>
        </button>

        {(linkSent || cooldown > 0) && (
          <button
            type="button"
            data-testid="check-verification-btn"
            disabled={busy || !cleanEmail}
            onClick={() => void handleCheckVerification()}
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full border border-[#0A66FF]/30 bg-white px-4 py-2.5 text-xs font-semibold text-[#0A66FF] transition-colors hover:bg-[#EFF6FF] disabled:opacity-55 dark:border-blue-400/30 dark:bg-white/[0.06] dark:text-blue-300 dark:hover:bg-white/10"
          >
            {checking ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{tr('Kiểm tra xác thực', 'Check verification')}</span>
          </button>
        )}
      </div>

      <div className="flex items-center gap-2.5">
        <div className="h-px flex-1 bg-black/[0.08] dark:bg-white/10" />
        <span className="text-[11px] font-medium uppercase tracking-wide text-[#6B7280] dark:text-slate-400">
          {tr('hoặc', 'or')}
        </span>
        <div className="h-px flex-1 bg-black/[0.08] dark:bg-white/10" />
      </div>

      <button
        type="button"
        data-testid="verify-with-google-btn"
        disabled={busy}
        onClick={() => void handleGoogleVerify()}
        className="inline-flex w-full items-center justify-center gap-2 rounded-full border border-black/[0.12] bg-white px-4 py-2.5 text-xs font-semibold text-[#111827] transition-colors hover:bg-[#F9FAFB] disabled:opacity-55 dark:border-white/15 dark:bg-white/[0.08] dark:text-white dark:hover:bg-white/15"
      >
        {googleBusy ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
        ) : (
          <svg className="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
            <path
              fill="#4285F4"
              d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
            />
            <path
              fill="#34A853"
              d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
            />
            <path
              fill="#FBBC05"
              d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
            />
            <path
              fill="#EA4335"
              d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
            />
          </svg>
        )}
        <span>
          {tr('Xác thực nhanh bằng Google', 'Verify instantly with Google')}
        </span>
      </button>
    </div>
  );
}
