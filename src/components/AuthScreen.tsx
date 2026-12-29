import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  ShieldCheck,
} from 'lucide-react';
import type { PublicUser, SystemCapabilities } from '../shared/types';
import {
  validateDisplayName,
  validateGmailEmail,
  validatePassword,
  validatePasswordMatch,
  validateUsername,
} from '../shared/validation';
import { apiRequest, setAuthToken } from '../lib/api';
import {
  isFirebaseClientConfigured,
  mapFirebaseAuthError,
  verifyEmailWithGooglePopup,
} from '../lib/firebase';
import { useLanguage } from '../lib/i18n';
import { BrandLogo, MoonWordmark } from './BrandLogo';
import { EmailVerificationPanel } from './EmailVerificationPanel';

export type AuthMode = 'login' | 'register' | 'forgot' | 'admin-claim' | 'appeal';

interface AuthScreenProps {
  initialMode: AuthMode;
  capabilities: SystemCapabilities | null;
  onAuthenticated: (user: PublicUser) => void;
  onBackHome: () => void;
}

const TOTAL_STEPS = 6;

export function AuthScreen({
  initialMode,
  capabilities,
  onAuthenticated,
  onBackHome,
}: AuthScreenProps) {
  const { lang, isEn, tr, toggleLang } = useLanguage();
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [step, setStep] = useState(1);
  const [direction, setDirection] = useState<'forward' | 'back'>('forward');

  // Shared form state
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  // Login state
  const [loginId, setLoginId] = useState('');
  const [loginPass, setLoginPass] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const firebaseReady = isFirebaseClientConfigured();

  // 6-step registration state
  const [isGuest, setIsGuest] = useState(false);
  const [regEmail, setRegEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [usernameStatus, setUsernameStatus] = useState<{
    checking: boolean;
    available: boolean | null;
    message?: string;
  }>({ checking: false, available: null });
  const [regPassword, setRegPassword] = useState('');
  const [regConfirm, setRegConfirm] = useState('');
  const [verifiedFirebaseToken, setVerifiedFirebaseToken] = useState<string | null>(null);
  const [verifiedEmail, setVerifiedEmail] = useState<string | null>(null);
  const [skippedVerification, setSkippedVerification] = useState(false);

  // Forgot password
  const [forgotEmail, setForgotEmail] = useState('');

  // Admin claim
  const [adminPasscode, setAdminPasscode] = useState('');
  const [adminDisplay, setAdminDisplay] = useState('Moon Admin');
  const [adminUsername, setAdminUsername] = useState('MoonAdmin');
  const [adminPassword, setAdminPassword] = useState('');
  const [adminConfirm, setAdminConfirm] = useState('');

  // Suspension & Appeal state
  const [suspendedInfo, setSuspendedInfo] = useState<{
    reason?: string | null;
    until?: string | null;
  } | null>(null);
  const [appealId, setAppealId] = useState('');
  const [appealPassword, setAppealPassword] = useState('');
  const [appealEmail, setAppealEmail] = useState('');
  const [appealReason, setAppealReason] = useState('');
  const [appealEvidence, setAppealEvidence] = useState('');

  useEffect(() => {
    setMode(initialMode);
    setError(null);
    setInfo(null);
  }, [initialMode]);

  // Live username availability check on step 4
  useEffect(() => {
    if (mode !== 'register' || step !== 4) return;
    const trimmed = username.trim();
    if (!trimmed) {
      setUsernameStatus({ checking: false, available: null });
      return;
    }
    const localCheck = validateUsername(trimmed);
    if (!localCheck.valid) {
      setUsernameStatus({ checking: false, available: false, message: localCheck.error });
      return;
    }
    const timer = setTimeout(async () => {
      setUsernameStatus({ checking: true, available: null });
      try {
        const res = await apiRequest<{ available: boolean; error?: string }>(
          `/api/auth/check-username?username=${encodeURIComponent(trimmed)}`,
        );
        setUsernameStatus({
          checking: false,
          available: res.available,
          message:
            res.error ||
            (res.available
              ? tr('Tên @ hợp lệ và có thể sử dụng.', 'This @handle is valid and available.')
              : undefined),
        });
      } catch {
        setUsernameStatus({ checking: false, available: null });
      }
    }, 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [username, mode, step, lang]);

  const goStep = (next: number) => {
    setError(null);
    setDirection(next >= step ? 'forward' : 'back');
    setStep(next);
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuspendedInfo(null);
    if (!loginId.trim() || !loginPass) {
      setError(
        tr(
          'Vui lòng nhập Gmail hoặc tên @ và mật khẩu.',
          'Please enter your Gmail or @handle and password.',
        ),
      );
      return;
    }
    setLoading(true);
    try {
      const resp = await fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'MoonStudio',
        },
        body: JSON.stringify({ identifier: loginId.trim(), password: loginPass }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        user?: PublicUser;
        token?: string;
        error?: string;
        suspended?: boolean;
        suspendedUntil?: string | null;
        suspensionReason?: string | null;
      };
      if (!resp.ok) {
        if (resp.status === 403 && data.suspended) {
          setSuspendedInfo({
            reason: data.suspensionReason || null,
            until: data.suspendedUntil || null,
          });
          setAppealId(loginId.trim());
          setAppealPassword(loginPass);
        }
        setError(data.error || tr('Đăng nhập thất bại.', 'Sign in failed.'));
        return;
      }
      if (data.token) setAuthToken(data.token);
      if (data.user) onAuthenticated(data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : tr('Đăng nhập thất bại.', 'Sign in failed.'));
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setSuspendedInfo(null);
    setGoogleLoading(true);
    try {
      const result = await verifyEmailWithGooglePopup();
      const resp = await fetch('/api/auth/firebase-login', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'MoonStudio',
        },
        body: JSON.stringify({ firebaseIdToken: result.idToken }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        user?: PublicUser;
        token?: string;
        error?: string;
        suspended?: boolean;
        suspendedUntil?: string | null;
        suspensionReason?: string | null;
      };
      if (!resp.ok) {
        if (resp.status === 403 && data.suspended) {
          setSuspendedInfo({
            reason: data.suspensionReason || null,
            until: data.suspendedUntil || null,
          });
        }
        setError(data.error || tr('Đăng nhập Google thất bại.', 'Google sign-in failed.'));
        return;
      }
      if (data.token) setAuthToken(data.token);
      if (data.user) onAuthenticated(data.user);
    } catch (err) {
      setError(mapFirebaseAuthError(err, isEn));
    } finally {
      setGoogleLoading(false);
    }
  };

  const handleAppealSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    if (!appealId.trim() || !appealPassword || appealReason.trim().length < 10) {
      setError(
        tr(
          'Vui lòng nhập tài khoản, mật khẩu xác minh và lý do kháng cáo (tối thiểu 10 ký tự).',
          'Please enter your account, verification password, and appeal reason (at least 10 characters).',
        ),
      );
      return;
    }
    setLoading(true);
    try {
      const res = await apiRequest<{ ok: boolean; appeal: { id: string } }>('/api/appeals', {
        method: 'POST',
        body: JSON.stringify({
          identifier: appealId.trim(),
          password: appealPassword,
          contactEmail: appealEmail.trim() || undefined,
          reason: appealReason.trim(),
          evidence: appealEvidence.trim() || undefined,
        }),
      });
      setInfo(
        tr(
          `Đã gửi kháng cáo thành công (Mã: ${res.appeal.id}). Quản trị viên sẽ xem xét và phản hồi.`,
          `Appeal submitted (ID: ${res.appeal.id}). An administrator will review it and respond.`,
        ),
      );
      setAppealReason('');
      setAppealEvidence('');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : tr('Không thể gửi kháng cáo.', 'Unable to submit appeal.'),
      );
    } finally {
      setLoading(false);
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    const check = validateGmailEmail(forgotEmail);
    if (!check.valid) {
      setError(check.error || tr('Gmail không hợp lệ.', 'Invalid Gmail address.'));
      return;
    }
    setLoading(true);
    try {
      const res = await apiRequest<{ message: string }>('/api/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email: forgotEmail.trim() }),
      });
      setInfo(res.message);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : tr('Không thể gửi yêu cầu.', 'Unable to submit request.'),
      );
    } finally {
      setLoading(false);
    }
  };

  const handleNextStep = async () => {
    setError(null);
    if (step === 1) {
      if (!isGuest) {
        const check = validateGmailEmail(regEmail);
        if (!check.valid) {
          setError(check.error || tr('Gmail không hợp lệ.', 'Invalid Gmail address.'));
          return;
        }
      }
      goStep(2);
      return;
    }
    if (step === 2) {
      goStep(3);
      return;
    }
    if (step === 3) {
      const check = validateDisplayName(displayName);
      if (!check.valid) {
        setError(check.error || tr('Tên hiển thị không hợp lệ.', 'Invalid display name.'));
        return;
      }
      goStep(4);
      return;
    }
    if (step === 4) {
      const check = validateUsername(username);
      if (!check.valid) {
        setError(check.error || tr('Tên @ không hợp lệ.', 'Invalid @handle.'));
        return;
      }
      if (usernameStatus.available === false) {
        setError(
          usernameStatus.message ||
            tr('Tên @ này đã được sử dụng.', 'This @handle is already taken.'),
        );
        return;
      }
      goStep(5);
      return;
    }
    if (step === 5) {
      const check = validatePassword(regPassword);
      if (!check.valid) {
        setError(check.error || tr('Mật khẩu không hợp lệ.', 'Invalid password.'));
        return;
      }
      goStep(6);
      return;
    }
    if (step === 6) {
      const match = validatePasswordMatch(regPassword, regConfirm);
      if (!match.valid) {
        setError(match.error || tr('Mật khẩu không trùng khớp.', 'Passwords do not match.'));
        return;
      }
      setLoading(true);
      try {
        const cleanRegEmail = regEmail.trim().toLowerCase();
        const matchingVerifiedToken =
          !isGuest && verifiedFirebaseToken && verifiedEmail === cleanRegEmail
            ? verifiedFirebaseToken
            : undefined;
        const res = await apiRequest<{ user: PublicUser; token: string }>('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({
            email: isGuest ? undefined : regEmail.trim(),
            isGuest,
            displayName: displayName.trim(),
            username: username.trim(),
            password: regPassword,
            confirmPassword: regConfirm,
            firebaseIdToken: matchingVerifiedToken,
          }),
        });
        setAuthToken(res.token);
        onAuthenticated(res.user);
      } catch (err) {
        setError(err instanceof Error ? err.message : tr('Đăng ký thất bại.', 'Registration failed.'));
      } finally {
        setLoading(false);
      }
    }
  };

  const handleAdminClaimSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const pCheck = validatePassword(adminPassword);
    if (!pCheck.valid) {
      setError(pCheck.error || tr('Mật khẩu chưa đạt yêu cầu.', 'Password does not meet requirements.'));
      return;
    }
    const mCheck = validatePasswordMatch(adminPassword, adminConfirm);
    if (!mCheck.valid) {
      setError(mCheck.error || tr('Mật khẩu xác nhận không khớp.', 'Passwords do not match.'));
      return;
    }
    setLoading(true);
    try {
      const res = await apiRequest<{ user: PublicUser; token: string }>('/api/auth/admin-claim', {
        method: 'POST',
        body: JSON.stringify({
          passcode: adminPasscode.trim() || undefined,
          displayName: adminDisplay.trim(),
          username: adminUsername.trim(),
          password: adminPassword,
          confirmPassword: adminConfirm,
        }),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : tr('Không thể thiết lập Admin.', 'Unable to claim Admin.'),
      );
    } finally {
      setLoading(false);
    }
  };

  const stepTitles = [
    tr('Nhập Gmail hoặc bỏ qua', 'Enter Gmail or skip'),
    tr('Xác thực email', 'Email verification'),
    tr('Tên hiển thị', 'Display name'),
    tr('Chọn tên @', 'Choose your @handle'),
    tr('Tạo mật khẩu', 'Create a password'),
    tr('Xác nhận mật khẩu', 'Confirm password'),
  ];

  const animClass = direction === 'forward' ? 'animate-moon-slide-in' : 'animate-moon-slide-back';

  return (
    <div className="min-h-screen bg-[#F5F5F7] px-6 py-10 flex flex-col text-[#111827] dark:bg-[#0B0F17] dark:text-slate-100">
      <div className="mx-auto flex w-full max-w-md items-center justify-between">
        <button
          type="button"
          onClick={onBackHome}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[#4B5563] transition-colors hover:text-[#111827] dark:text-slate-300 dark:hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>{tr('Trang chủ', 'Home')}</span>
        </button>
        <div className="flex items-center gap-3">
          <button
            type="button"
            data-testid="auth-lang-toggle"
            onClick={toggleLang}
            aria-label={isEn ? 'Chuyển sang Tiếng Việt' : 'Switch to English'}
            className="rounded-full border border-black/[0.1] bg-white px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-[#374151] transition-colors hover:bg-black/[0.04] dark:border-white/15 dark:bg-white/[0.06] dark:text-slate-200 dark:hover:bg-white/10"
          >
            {isEn ? 'EN' : 'VI'}
          </button>
          <div className="flex items-center gap-2 text-sm">
            <BrandLogo size={24} />
            <MoonWordmark />
          </div>
        </div>
      </div>

      <div className="mx-auto mt-10 w-full max-w-[440px] flex-1">
        <div className="moon-card rounded-[28px] p-8 md:p-9 animate-moon-scale">
          {/* Login */}
          {mode === 'login' && (
            <form onSubmit={handleLoginSubmit} className="space-y-5">
              <div>
                <h1 className="font-display text-2xl font-semibold tracking-tight text-[#111827] dark:text-white">
                  {tr('Đăng nhập', 'Sign in')}
                </h1>
                <p className="mt-1.5 text-sm text-[#6B7280] dark:text-slate-400">
                  {tr(
                    'Truy cập các máy CloudPhone của bạn trên Moon Studio.',
                    'Access your Moon Studio CloudPhone instances.',
                  )}
                </p>
              </div>

              {error && (
                <div
                  role="alert"
                  className="space-y-2 rounded-2xl bg-[#FEF2F2] px-4 py-3 text-sm text-[#B91C1C]"
                >
                  <p>{error}</p>
                  {suspendedInfo && (
                    <div className="space-y-1.5 border-t border-red-200 pt-2 text-xs text-[#7F1D1D]">
                      {suspendedInfo.reason && (
                        <p>
                          {tr('Lý do:', 'Reason:')} {suspendedInfo.reason}
                        </p>
                      )}
                      {suspendedInfo.until && (
                        <p>
                          {tr('Hết hạn tạm khóa:', 'Suspension ends:')}{' '}
                          {new Date(suspendedInfo.until).toLocaleString(isEn ? 'en-US' : 'vi-VN')}
                        </p>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setError(null);
                          setInfo(null);
                          setMode('appeal');
                        }}
                        className="mt-1 inline-flex items-center rounded-full bg-[#B91C1C] px-3.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#991B1B]"
                      >
                        {tr('Gửi kháng cáo tài khoản', 'Submit account appeal')}
                      </button>
                    </div>
                  )}
                </div>
              )}

              <div>
                <label
                  htmlFor="login-identifier"
                  className="block text-xs font-medium text-[#374151] dark:text-slate-300"
                >
                  {tr('Gmail hoặc tên @', 'Gmail or @handle')}
                </label>
                <input
                  id="login-identifier"
                  type="text"
                  autoComplete="username"
                  value={loginId}
                  onChange={(e) => setLoginId(e.target.value)}
                  placeholder={tr('ten@gmail.com hoặc robx_VN', 'name@gmail.com or robx_VN')}
                  className="mt-1.5 w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2.5 text-sm text-[#111827] transition-colors focus:border-[#0A66FF] focus:bg-white focus:outline-none dark:border-white/15 dark:bg-white/[0.06] dark:text-white dark:focus:bg-white/[0.1]"
                />
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="login-password"
                    className="block text-xs font-medium text-[#374151] dark:text-slate-300"
                  >
                    {tr('Mật khẩu', 'Password')}
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setInfo(null);
                      setMode('forgot');
                    }}
                    className="text-xs font-medium text-[#0A66FF] hover:underline"
                  >
                    {tr('Quên mật khẩu?', 'Forgot password?')}
                  </button>
                </div>
                <div className="relative mt-1.5">
                  <input
                    id="login-password"
                    type={showPass ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={loginPass}
                    onChange={(e) => setLoginPass(e.target.value)}
                    placeholder={tr('Nhập mật khẩu', 'Enter your password')}
                    className="w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2.5 pr-10 text-sm text-[#111827] transition-colors focus:border-[#0A66FF] focus:bg-white focus:outline-none dark:border-white/15 dark:bg-white/[0.06] dark:text-white dark:focus:bg-white/[0.1]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass((v) => !v)}
                    aria-label={
                      showPass
                        ? tr('Ẩn mật khẩu', 'Hide password')
                        : tr('Hiện mật khẩu', 'Show password')
                    }
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#6B7280] hover:text-[#111827]"
                  >
                    {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="flex w-full items-center justify-center gap-2 rounded-full bg-[#0A66FF] py-3 text-sm font-medium text-white transition-all hover:bg-[#0052D6] active:scale-[0.99] disabled:opacity-60"
              >
                {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                <span>{tr('Đăng nhập', 'Sign in')}</span>
              </button>

              {firebaseReady || capabilities?.firebaseConfigured ? (
                <div className="space-y-3">
                  <div className="flex items-center gap-2.5">
                    <div className="h-px flex-1 bg-black/[0.08] dark:bg-white/10" />
                    <span className="text-[11px] font-medium uppercase tracking-wide text-[#6B7280] dark:text-slate-400">
                      {tr('hoặc', 'or')}
                    </span>
                    <div className="h-px flex-1 bg-black/[0.08] dark:bg-white/10" />
                  </div>
                  <button
                    type="button"
                    data-testid="login-google-firebase-btn"
                    disabled={loading || googleLoading}
                    onClick={() => void handleGoogleSignIn()}
                    className="flex w-full items-center justify-center gap-2.5 rounded-full border border-black/[0.12] bg-white py-2.5 text-sm font-medium text-[#111827] transition-colors hover:bg-[#F9FAFB] disabled:opacity-60 dark:border-white/15 dark:bg-white/[0.06] dark:text-white dark:hover:bg-white/10"
                  >
                    {googleLoading ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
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
                    <span>{tr('Tiếp tục với Google', 'Continue with Google')}</span>
                  </button>
                </div>
              ) : null}

              <div className="border-t border-black/[0.06] pt-4 text-center text-sm text-[#6B7280] dark:border-white/10 dark:text-slate-400">
                {tr('Chưa có tài khoản?', 'No account yet?')}{' '}
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setStep(1);
                    setMode('register');
                  }}
                  className="font-medium text-[#0A66FF] hover:underline"
                >
                  {tr('Đăng ký ngay', 'Create one')}
                </button>
              </div>
              <div className="text-center">
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setInfo(null);
                    setMode('appeal');
                  }}
                  className="text-xs font-medium text-[#6B7280] hover:text-[#111827] dark:text-slate-400 dark:hover:text-white"
                >
                  {tr('Tài khoản bị tạm khóa? Gửi kháng cáo', 'Account suspended? Submit an appeal')}
                </button>
              </div>
              {capabilities && !capabilities.adminClaimed && (
                <div className="text-center">
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setMode('admin-claim');
                    }}
                    className="text-xs font-medium text-[#4B5563] hover:text-[#111827] dark:text-slate-400 dark:hover:text-white"
                  >
                    {tr('Thiết lập tài khoản Admin lần đầu', 'First-time Admin setup')}
                  </button>
                </div>
              )}
            </form>
          )}

          {/* 6-step Registration Wizard */}
          {mode === 'register' && (
            <div className="space-y-6">
              <div>
                <div className="flex items-center justify-between text-xs font-medium text-[#6B7280] dark:text-slate-400">
                  <span>
                    {tr('Bước', 'Step')} {step} / {TOTAL_STEPS}
                  </span>
                  <span className="tabular-nums">{Math.round((step / TOTAL_STEPS) * 100)}%</span>
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-black/[0.06] dark:bg-white/10">
                  <div
                    className="h-full rounded-full bg-[#0A66FF] transition-all duration-300"
                    style={{ width: `${(step / TOTAL_STEPS) * 100}%` }}
                  />
                </div>
                <h1 className="mt-4 font-display text-2xl font-semibold tracking-tight text-[#111827] dark:text-white">
                  {stepTitles[step - 1]}
                </h1>
              </div>

              {error && (
                <div
                  role="alert"
                  className="rounded-2xl bg-[#FEF2F2] px-4 py-3 text-sm text-[#B91C1C]"
                >
                  {error}
                </div>
              )}

              <div key={step} className={animClass}>
                {step === 1 && (
                  <div className="space-y-4">
                    <p className="text-sm text-[#4B5563] dark:text-slate-300">
                      {tr(
                        'Chỉ chấp nhận địa chỉ email có đuôi ',
                        'Only email addresses ending in ',
                      )}
                      <span className="font-mono text-[#111827] dark:text-white">@gmail.com</span>
                      {tr(
                        '. Bạn cũng có thể bỏ qua để tạo tài khoản khách.',
                        ' are accepted. You can also skip to create a guest account.',
                      )}
                    </p>
                    <div>
                      <label
                        htmlFor="reg-email"
                        className="block text-xs font-medium text-[#374151] dark:text-slate-300"
                      >
                        {tr('Địa chỉ Gmail', 'Gmail address')}
                      </label>
                      <input
                        id="reg-email"
                        type="email"
                        disabled={isGuest}
                        value={regEmail}
                        onChange={(e) => {
                          setRegEmail(e.target.value);
                          setVerifiedFirebaseToken(null);
                          setVerifiedEmail(null);
                          setSkippedVerification(false);
                        }}
                        placeholder={tr('ten@gmail.com', 'name@gmail.com')}
                        className="mt-1.5 w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2.5 text-sm text-[#111827] focus:border-[#0A66FF] focus:bg-white focus:outline-none dark:border-white/15 dark:bg-white/[0.06] dark:text-white dark:focus:bg-white/[0.1] disabled:opacity-50"
                      />
                    </div>
                    <label className="flex cursor-pointer items-start gap-3 rounded-2xl bg-[#F5F5F7] p-3.5 text-sm text-[#374151] dark:bg-white/[0.05] dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={isGuest}
                        onChange={(e) => {
                          setIsGuest(e.target.checked);
                          if (e.target.checked) {
                            setRegEmail('');
                            setVerifiedFirebaseToken(null);
                            setVerifiedEmail(null);
                            setSkippedVerification(false);
                          }
                          setError(null);
                        }}
                        className="mt-0.5 h-4 w-4 accent-[#0A66FF]"
                      />
                      <span>
                        <span className="font-medium text-[#111827] dark:text-white">
                          {tr('Bỏ qua và tạo tài khoản khách', 'Skip and create a guest account')}
                        </span>
                        <span className="mt-1 block text-xs text-[#6B7280] dark:text-slate-400">
                          {tr(
                            'Lưu ý quan trọng: Tài khoản khách chưa liên kết Gmail sau 30 ngày có thể bị tự động xóa cùng toàn bộ dữ liệu và máy ảo.',
                            'Important: Guest accounts without a linked Gmail may be automatically removed after 30 days along with all data and VMs.',
                          )}
                        </span>
                      </span>
                    </label>
                  </div>
                )}

                {step === 2 && (
                  <div className="space-y-4">
                    {isGuest ? (
                      <div className="rounded-2xl bg-[#FFFBEB] p-4 text-sm text-[#92400E] dark:bg-amber-950/40 dark:text-amber-200">
                        <div className="flex items-start gap-2.5">
                          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                          <div>
                            <p className="font-medium">{tr('Chế độ tài khoản khách', 'Guest account mode')}</p>
                            <p className="mt-1 text-xs leading-relaxed">
                              {tr(
                                'Bạn đã chọn bỏ qua email. Bạn có thể liên kết Gmail bất kỳ lúc nào tại ',
                                'You chose to skip email. You can link a Gmail address anytime under ',
                              )}
                              <span className="font-medium">Settings → Security → Link Gmail</span>
                              {tr(' để không bị xóa sau 30 ngày.', ' to avoid 30-day expiry.')}
                            </p>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <EmailVerificationPanel
                          mode="register"
                          email={regEmail}
                          password={regPassword || undefined}
                          verifiedEmail={verifiedEmail}
                          onEmailChange={(val) => {
                            setRegEmail(val);
                            setVerifiedFirebaseToken(null);
                            setVerifiedEmail(null);
                            setSkippedVerification(false);
                          }}
                          onVerified={(payload) => {
                            setRegEmail(payload.email);
                            setVerifiedEmail(payload.email);
                            setVerifiedFirebaseToken(payload.idToken);
                            setSkippedVerification(false);
                          }}
                        />

                        {verifiedEmail !== regEmail.trim().toLowerCase() && (
                          <div className="space-y-2 rounded-2xl bg-[#FFFBEB] p-3.5 text-xs text-[#92400E] dark:bg-amber-950/35 dark:text-amber-200">
                            <p className="leading-relaxed">
                              {tr(
                                'Nếu bỏ qua bước này, tài khoản vẫn được tạo nhưng sẽ hoạt động như tài khoản khách và tự động xóa sau 30 ngày nếu chưa xác thực trong Cài đặt → Bảo mật.',
                                'If you skip this step, your account will still be created as a guest-like account and automatically deleted after 30 days unless verified under Settings → Security.',
                              )}
                            </p>
                            <button
                              type="button"
                              data-testid="skip-verification-btn"
                              onClick={() => {
                                setSkippedVerification(true);
                                goStep(3);
                              }}
                              className="inline-flex items-center rounded-full border border-amber-700/25 bg-white px-3.5 py-1.5 text-[11px] font-semibold text-[#92400E] hover:bg-amber-50 dark:border-amber-300/30 dark:bg-amber-900/40 dark:text-amber-100"
                            >
                              {tr(
                                'Bỏ qua tạm thời (xác thực sau trong Cài đặt)',
                                'Skip for now (verify later in Settings)',
                              )}
                            </button>
                          </div>
                        )}

                        {skippedVerification && !verifiedFirebaseToken && (
                          <p className="text-[11px] text-[#6B7280] dark:text-slate-400">
                            {tr(
                              'Đã chọn xác thực sau — tài khoản sẽ có thời hạn 30 ngày cho tới khi hoàn tất xác thực.',
                              'Deferred verification selected — account has a 30-day retention window until verified.',
                            )}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {step === 3 && (
                  <div className="space-y-3">
                    <label
                      htmlFor="reg-display"
                      className="block text-xs font-medium text-[#374151] dark:text-slate-300"
                    >
                      {tr(
                        'Tên hiển thị (3–20 ký tự, cho phép ký tự đặc biệt)',
                        'Display name (3–20 characters, special characters allowed)',
                      )}
                    </label>
                    <input
                      id="reg-display"
                      type="text"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder={tr('Ví dụ: An Nguyen', 'Example: Alex Nguyen')}
                      maxLength={20}
                      className="w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2.5 text-sm text-[#111827] focus:border-[#0A66FF] focus:bg-white focus:outline-none dark:border-white/15 dark:bg-white/[0.06] dark:text-white dark:focus:bg-white/[0.1]"
                    />
                    <p className="text-xs text-[#6B7280] tabular-nums dark:text-slate-400">
                      {displayName.trim().length} / 20 {tr('ký tự', 'characters')}
                    </p>
                  </div>
                )}

                {step === 4 && (
                  <div className="space-y-3">
                    <label
                      htmlFor="reg-username"
                      className="block text-xs font-medium text-[#374151] dark:text-slate-300"
                    >
                      {tr('Tên @ duy nhất (3–20 ký tự)', 'Unique @handle (3–20 characters)')}
                    </label>
                    <div className="relative">
                      <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm text-[#6B7280]">
                        @
                      </span>
                      <input
                        id="reg-username"
                        type="text"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="robx_VN"
                        maxLength={20}
                        className="w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] py-2.5 pl-8 pr-10 text-sm text-[#111827] focus:border-[#0A66FF] focus:bg-white focus:outline-none dark:border-white/15 dark:bg-white/[0.06] dark:text-white dark:focus:bg-white/[0.1]"
                      />
                      {usernameStatus.checking && (
                        <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-[#6B7280]" />
                      )}
                      {!usernameStatus.checking && usernameStatus.available === true && (
                        <CheckCircle2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#16A34A]" />
                      )}
                    </div>
                    {usernameStatus.message ? (
                      <p
                        className={`text-xs ${
                          usernameStatus.available ? 'text-[#15803D]' : 'text-[#B91C1C]'
                        }`}
                      >
                        {usernameStatus.message}
                      </p>
                    ) : (
                      <p className="text-xs text-[#6B7280] dark:text-slate-400">
                        {tr(
                          'Chỉ dùng chữ cái tiếng Anh, số và gạch dưới (_). Không bắt đầu hoặc kết thúc bằng _.',
                          'Use English letters, numbers, and underscores (_) only. Cannot start or end with _.',
                        )}
                      </p>
                    )}
                  </div>
                )}

                {step === 5 && (
                  <div className="space-y-3">
                    <label
                      htmlFor="reg-pass"
                      className="block text-xs font-medium text-[#374151] dark:text-slate-300"
                    >
                      {tr(
                        'Mật khẩu Moon Studio (tối thiểu 8 ký tự)',
                        'Moon Studio password (at least 8 characters)',
                      )}
                    </label>
                    <div className="relative">
                      <input
                        id="reg-pass"
                        type={showPass ? 'text' : 'password'}
                        value={regPassword}
                        onChange={(e) => setRegPassword(e.target.value)}
                        placeholder={tr('Nhập mật khẩu an toàn', 'Enter a strong password')}
                        className="w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2.5 pr-10 text-sm text-[#111827] focus:border-[#0A66FF] focus:bg-white focus:outline-none dark:border-white/15 dark:bg-white/[0.06] dark:text-white dark:focus:bg-white/[0.1]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPass((v) => !v)}
                        aria-label={
                          showPass
                            ? tr('Ẩn mật khẩu', 'Hide password')
                            : tr('Hiện mật khẩu', 'Show password')
                        }
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-[#6B7280]"
                      >
                        {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                    <p className="text-xs text-[#6B7280] dark:text-slate-400">
                      {tr(
                        'Mật khẩu được mã hóa scrypt tại máy chủ. Không bao giờ yêu cầu mật khẩu Google.',
                        'Passwords are hashed with scrypt on the server. We never ask for your Google password.',
                      )}
                    </p>
                  </div>
                )}

                {step === 6 && (
                  <div className="space-y-3">
                    <label
                      htmlFor="reg-confirm"
                      className="block text-xs font-medium text-[#374151] dark:text-slate-300"
                    >
                      {tr('Nhập lại mật khẩu để xác nhận', 'Re-enter your password to confirm')}
                    </label>
                    <input
                      id="reg-confirm"
                      type="password"
                      value={regConfirm}
                      onChange={(e) => setRegConfirm(e.target.value)}
                      placeholder={tr('Nhập lại mật khẩu', 'Confirm password')}
                      className="w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2.5 text-sm text-[#111827] focus:border-[#0A66FF] focus:bg-white focus:outline-none dark:border-white/15 dark:bg-white/[0.06] dark:text-white dark:focus:bg-white/[0.1]"
                    />
                    {regConfirm && regConfirm !== regPassword && (
                      <p className="text-xs text-[#B91C1C]">
                        {tr('Mật khẩu xác nhận không trùng khớp.', 'Passwords do not match.')}
                      </p>
                    )}
                    {regConfirm && regConfirm === regPassword && (
                      <p className="text-xs text-[#15803D]">
                        {tr('Mật khẩu trùng khớp.', 'Passwords match.')}
                      </p>
                    )}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-3 pt-2">
                {step > 1 && (
                  <button
                    type="button"
                    onClick={() => goStep(step - 1)}
                    className="rounded-full bg-[#F3F4F6] px-5 py-2.5 text-sm font-medium text-[#111827] transition-colors hover:bg-[#E5E7EB] dark:bg-white/10 dark:text-white"
                  >
                    {tr('Quay lại', 'Back')}
                  </button>
                )}
                <button
                  type="button"
                  disabled={loading}
                  onClick={handleNextStep}
                  className="ml-auto inline-flex items-center gap-2 rounded-full bg-[#0A66FF] px-6 py-2.5 text-sm font-medium text-white transition-all hover:bg-[#0052D6] active:scale-[0.98] disabled:opacity-60"
                >
                  {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                  <span>
                    {step === TOTAL_STEPS
                      ? tr('Hoàn tất đăng ký', 'Complete sign up')
                      : tr('Tiếp tục', 'Continue')}
                  </span>
                  {step < TOTAL_STEPS && <ArrowRight className="h-4 w-4" aria-hidden="true" />}
                </button>
              </div>

              <div className="border-t border-black/[0.06] pt-4 text-center text-sm text-[#6B7280] dark:border-white/10 dark:text-slate-400">
                {tr('Đã có tài khoản?', 'Already have an account?')}{' '}
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setMode('login');
                  }}
                  className="font-medium text-[#0A66FF] hover:underline"
                >
                  {tr('Đăng nhập', 'Sign in')}
                </button>
              </div>
            </div>
          )}

          {/* Forgot password */}
          {mode === 'forgot' && (
            <form onSubmit={handleForgotSubmit} className="space-y-5">
              <div>
                <h1 className="font-display text-2xl font-semibold tracking-tight text-[#111827] dark:text-white">
                  {tr('Quên mật khẩu', 'Forgot password')}
                </h1>
                <p className="mt-1.5 text-sm text-[#6B7280] dark:text-slate-400">
                  {tr(
                    'Nhập địa chỉ @gmail.com đã đăng ký để yêu cầu đặt lại mật khẩu.',
                    'Enter your registered @gmail.com address to request a password reset.',
                  )}
                </p>
              </div>

              {error && (
                <div role="alert" className="rounded-2xl bg-[#FEF2F2] px-4 py-3 text-sm text-[#B91C1C]">
                  {error}
                </div>
              )}
              {info && (
                <div className="rounded-2xl bg-[#EFF6FF] px-4 py-3 text-sm text-[#1D4ED8]">
                  {info}
                </div>
              )}

              <div>
                <label
                  htmlFor="forgot-email"
                  className="block text-xs font-medium text-[#374151] dark:text-slate-300"
                >
                  {tr('Địa chỉ Gmail', 'Gmail address')}
                </label>
                <input
                  id="forgot-email"
                  type="email"
                  value={forgotEmail}
                  onChange={(e) => setForgotEmail(e.target.value)}
                  placeholder={tr('ten@gmail.com', 'name@gmail.com')}
                  className="mt-1.5 w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2.5 text-sm text-[#111827] focus:border-[#0A66FF] focus:bg-white focus:outline-none dark:border-white/15 dark:bg-white/[0.06] dark:text-white dark:focus:bg-white/[0.1]"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="flex w-full items-center justify-center gap-2 rounded-full bg-[#0A66FF] py-3 text-sm font-medium text-white hover:bg-[#0052D6] disabled:opacity-60"
              >
                {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>{tr('Gửi yêu cầu', 'Submit request')}</span>
              </button>

              <button
                type="button"
                onClick={() => setMode('login')}
                className="block w-full text-center text-sm font-medium text-[#4B5563] hover:text-[#111827] dark:text-slate-400 dark:hover:text-white"
              >
                {tr('Quay lại đăng nhập', 'Back to sign in')}
              </button>
            </form>
          )}

          {/* First-run Admin Claim */}
          {mode === 'admin-claim' && (
            <form onSubmit={handleAdminClaimSubmit} className="space-y-4">
              <div className="flex items-start gap-3">
                <ShieldCheck className="mt-0.5 h-6 w-6 shrink-0 text-[#0A66FF]" aria-hidden="true" />
                <div>
                  <h1 className="font-display text-xl font-semibold tracking-tight text-[#111827] dark:text-white">
                    {tr('Thiết lập Admin lần đầu', 'First-time Admin setup')}
                  </h1>
                  <p className="mt-1 text-xs leading-relaxed text-[#6B7280] dark:text-slate-400">
                    {tr('Tài khoản quản trị chính: ', 'Primary administrator account: ')}
                    <span className="font-mono text-[#111827] dark:text-white">
                      {capabilities?.adminEmail || 'thienanaccphu12@gmail.com'}
                    </span>
                    {tr(
                      '. Hệ thống không lưu mật khẩu cố định trong mã nguồn.',
                      '. No hardcoded password is stored in source code.',
                    )}
                  </p>
                </div>
              </div>

              {error && (
                <div role="alert" className="rounded-2xl bg-[#FEF2F2] px-4 py-3 text-sm text-[#B91C1C]">
                  {error}
                </div>
              )}

              {capabilities?.adminEnvPasscodeSet && (
                <div>
                  <label
                    htmlFor="admin-passcode"
                    className="block text-xs font-medium text-[#374151] dark:text-slate-300"
                  >
                    {tr('Mã ADMIN_PASSCODE trong .env', 'ADMIN_PASSCODE from .env')}
                  </label>
                  <input
                    id="admin-passcode"
                    type="password"
                    value={adminPasscode}
                    onChange={(e) => setAdminPasscode(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2.5 text-sm dark:border-white/15 dark:bg-white/[0.06] dark:text-white"
                  />
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="admin-display"
                    className="block text-xs font-medium text-[#374151] dark:text-slate-300"
                  >
                    {tr('Tên hiển thị', 'Display name')}
                  </label>
                  <input
                    id="admin-display"
                    type="text"
                    value={adminDisplay}
                    onChange={(e) => setAdminDisplay(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3 py-2 text-sm dark:border-white/15 dark:bg-white/[0.06] dark:text-white"
                  />
                </div>
                <div>
                  <label
                    htmlFor="admin-username"
                    className="block text-xs font-medium text-[#374151] dark:text-slate-300"
                  >
                    {tr('Tên @', '@handle')}
                  </label>
                  <input
                    id="admin-username"
                    type="text"
                    value={adminUsername}
                    onChange={(e) => setAdminUsername(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3 py-2 text-sm dark:border-white/15 dark:bg-white/[0.06] dark:text-white"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="admin-pass"
                  className="block text-xs font-medium text-[#374151] dark:text-slate-300"
                >
                  {tr(
                    'Mật khẩu quản trị (tối thiểu 8 ký tự)',
                    'Admin password (at least 8 characters)',
                  )}
                </label>
                <input
                  id="admin-pass"
                  type="password"
                  value={adminPassword}
                  onChange={(e) => setAdminPassword(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2.5 text-sm dark:border-white/15 dark:bg-white/[0.06] dark:text-white"
                />
              </div>
              <div>
                <label
                  htmlFor="admin-confirm"
                  className="block text-xs font-medium text-[#374151] dark:text-slate-300"
                >
                  {tr('Nhập lại mật khẩu', 'Confirm password')}
                </label>
                <input
                  id="admin-confirm"
                  type="password"
                  value={adminConfirm}
                  onChange={(e) => setAdminConfirm(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2.5 text-sm dark:border-white/15 dark:bg-white/[0.06] dark:text-white"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="flex w-full items-center justify-center gap-2 rounded-full bg-[#111827] py-3 text-sm font-medium text-white hover:bg-[#1F2937] disabled:opacity-60"
              >
                {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>{tr('Kích hoạt quyền Admin', 'Activate Admin')}</span>
              </button>

              <button
                type="button"
                onClick={() => setMode('login')}
                className="block w-full text-center text-sm font-medium text-[#4B5563] hover:text-[#111827] dark:text-slate-400 dark:hover:text-white"
              >
                {tr('Quay lại đăng nhập', 'Back to sign in')}
              </button>
            </form>
          )}

          {/* Appeal Submission Form for Suspended Accounts */}
          {mode === 'appeal' && (
            <form onSubmit={handleAppealSubmit} className="space-y-4">
              <div>
                <h1 className="font-display text-2xl font-semibold tracking-tight text-[#111827] dark:text-white">
                  {tr('Kháng cáo tài khoản bị khóa', 'Account suspension appeal')}
                </h1>
                <p className="mt-1 text-xs leading-relaxed text-[#6B7280] dark:text-slate-400">
                  {tr(
                    'Xác minh quyền sở hữu tài khoản và mô tả lý do để quản trị viên xem xét mở khóa. Không nhập mật khẩu Google hay API key vào nội dung giải trình.',
                    'Verify account ownership and explain your request for administrator review. Never enter Google passwords or API keys.',
                  )}
                </p>
              </div>

              {error && (
                <div role="alert" className="rounded-2xl bg-[#FEF2F2] px-4 py-3 text-xs text-[#B91C1C]">
                  {error}
                </div>
              )}
              {info && (
                <div className="rounded-2xl bg-[#ECFDF5] px-4 py-3 text-xs text-[#15803D]">
                  {info}
                </div>
              )}

              <div>
                <label
                  htmlFor="appeal-id"
                  className="block text-xs font-medium text-[#374151] dark:text-slate-300"
                >
                  {tr('Gmail hoặc tên @ của tài khoản', 'Account Gmail or @handle')}
                </label>
                <input
                  id="appeal-id"
                  required
                  value={appealId}
                  onChange={(e) => setAppealId(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2 text-sm text-[#111827] dark:border-white/15 dark:bg-white/[0.06] dark:text-white"
                />
              </div>
              <div>
                <label
                  htmlFor="appeal-pass"
                  className="block text-xs font-medium text-[#374151] dark:text-slate-300"
                >
                  {tr('Mật khẩu xác minh Moon Studio', 'Moon Studio verification password')}
                </label>
                <input
                  id="appeal-pass"
                  type="password"
                  required
                  value={appealPassword}
                  onChange={(e) => setAppealPassword(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2 text-sm text-[#111827] dark:border-white/15 dark:bg-white/[0.06] dark:text-white"
                />
              </div>
              <div>
                <label
                  htmlFor="appeal-email"
                  className="block text-xs font-medium text-[#374151] dark:text-slate-300"
                >
                  {tr('Email liên hệ (tùy chọn)', 'Contact email (optional)')}
                </label>
                <input
                  id="appeal-email"
                  type="email"
                  value={appealEmail}
                  onChange={(e) => setAppealEmail(e.target.value)}
                  placeholder={tr('ten@gmail.com', 'name@gmail.com')}
                  className="mt-1 w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2 text-sm text-[#111827] dark:border-white/15 dark:bg-white/[0.06] dark:text-white"
                />
              </div>
              <div>
                <label
                  htmlFor="appeal-reason"
                  className="block text-xs font-medium text-[#374151] dark:text-slate-300"
                >
                  {tr('Lý do kháng cáo', 'Appeal reason')}
                </label>
                <textarea
                  id="appeal-reason"
                  required
                  rows={3}
                  value={appealReason}
                  onChange={(e) => setAppealReason(e.target.value)}
                  placeholder={tr(
                    'Giải thích rõ bối cảnh để đội ngũ xem xét...',
                    'Explain the context for our team to review...',
                  )}
                  className="mt-1 w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2 text-sm text-[#111827] dark:border-white/15 dark:bg-white/[0.06] dark:text-white"
                />
              </div>
              <div>
                <label
                  htmlFor="appeal-evidence"
                  className="block text-xs font-medium text-[#374151] dark:text-slate-300"
                >
                  {tr(
                    'Bằng chứng / mã máy ảo liên quan (tùy chọn)',
                    'Evidence / related VM ID (optional)',
                  )}
                </label>
                <textarea
                  id="appeal-evidence"
                  rows={2}
                  value={appealEvidence}
                  onChange={(e) => setAppealEvidence(e.target.value)}
                  placeholder={tr('Ví dụ: #MS-XXXXXX, thời điểm...', 'Example: #MS-XXXXXX, timestamp...')}
                  className="mt-1 w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2 text-xs text-[#111827] dark:border-white/15 dark:bg-white/[0.06] dark:text-white"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="flex w-full items-center justify-center gap-2 rounded-full bg-[#0A66FF] py-3 text-sm font-medium text-white hover:bg-[#0052D6] disabled:opacity-60"
              >
                {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>{tr('Gửi đơn kháng cáo', 'Submit appeal')}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setInfo(null);
                  setMode('login');
                }}
                className="block w-full text-center text-sm font-medium text-[#4B5563] hover:text-[#111827] dark:text-slate-400"
              >
                {tr('Quay lại đăng nhập', 'Back to sign in')}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
