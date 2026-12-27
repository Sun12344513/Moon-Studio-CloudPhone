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
import { BrandLogo, MoonWordmark } from './BrandLogo';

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
          message: res.error || (res.available ? 'Tên @ hợp lệ và có thể sử dụng.' : undefined),
        });
      } catch {
        setUsernameStatus({ checking: false, available: null });
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [username, mode, step]);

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
      setError('Vui lòng nhập Gmail hoặc tên @ và mật khẩu.');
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
        setError(data.error || 'Đăng nhập thất bại.');
        return;
      }
      if (data.token) setAuthToken(data.token);
      if (data.user) onAuthenticated(data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Đăng nhập thất bại.');
    } finally {
      setLoading(false);
    }
  };

  const handleAppealSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    if (!appealId.trim() || !appealPassword || appealReason.trim().length < 10) {
      setError('Vui lòng nhập tài khoản, mật khẩu xác minh và lý do kháng cáo (tối thiểu 10 ký tự).');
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
      setInfo(`Đã gửi kháng cáo thành công (Mã: ${res.appeal.id}). Quản trị viên sẽ xem xét và phản hồi.`);
      setAppealReason('');
      setAppealEvidence('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể gửi kháng cáo.');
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
      setError(check.error || 'Gmail không hợp lệ.');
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
      setError(err instanceof Error ? err.message : 'Không thể gửi yêu cầu.');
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
          setError(check.error || 'Gmail không hợp lệ.');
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
        setError(check.error || 'Tên hiển thị không hợp lệ.');
        return;
      }
      goStep(4);
      return;
    }
    if (step === 4) {
      const check = validateUsername(username);
      if (!check.valid) {
        setError(check.error || 'Tên @ không hợp lệ.');
        return;
      }
      if (usernameStatus.available === false) {
        setError(usernameStatus.message || 'Tên @ này đã được sử dụng.');
        return;
      }
      goStep(5);
      return;
    }
    if (step === 5) {
      const check = validatePassword(regPassword);
      if (!check.valid) {
        setError(check.error || 'Mật khẩu không hợp lệ.');
        return;
      }
      goStep(6);
      return;
    }
    if (step === 6) {
      const match = validatePasswordMatch(regPassword, regConfirm);
      if (!match.valid) {
        setError(match.error || 'Mật khẩu không trùng khớp.');
        return;
      }
      setLoading(true);
      try {
        const res = await apiRequest<{ user: PublicUser; token: string }>('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({
            email: isGuest ? undefined : regEmail.trim(),
            isGuest,
            displayName: displayName.trim(),
            username: username.trim(),
            password: regPassword,
            confirmPassword: regConfirm,
          }),
        });
        setAuthToken(res.token);
        onAuthenticated(res.user);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Đăng ký thất bại.');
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
      setError(pCheck.error || 'Mật khẩu chưa đạt yêu cầu.');
      return;
    }
    const mCheck = validatePasswordMatch(adminPassword, adminConfirm);
    if (!mCheck.valid) {
      setError(mCheck.error || 'Mật khẩu xác nhận không khớp.');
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
      setError(err instanceof Error ? err.message : 'Không thể thiết lập Admin.');
    } finally {
      setLoading(false);
    }
  };

  const stepTitles = [
    'Nhập Gmail hoặc bỏ qua',
    'Xác thực email',
    'Tên hiển thị',
    'Chọn tên @',
    'Tạo mật khẩu',
    'Xác nhận mật khẩu',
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
          <span>Trang chủ</span>
        </button>
        <div className="flex items-center gap-2 text-sm">
          <BrandLogo size={24} />
          <MoonWordmark />
        </div>
      </div>

      <div className="mx-auto mt-10 w-full max-w-[440px] flex-1">
        <div className="moon-card rounded-[28px] p-8 md:p-9 animate-moon-scale">
          {/* Login */}
          {mode === 'login' && (
            <form onSubmit={handleLoginSubmit} className="space-y-5">
              <div>
                <h1 className="font-display text-2xl font-semibold tracking-tight text-[#111827] dark:text-white">
                  Đăng nhập
                </h1>
                <p className="mt-1.5 text-sm text-[#6B7280] dark:text-slate-400">
                  Truy cập các máy CloudPhone của bạn trên Moon Studio.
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
                      {suspendedInfo.reason && <p>Lý do: {suspendedInfo.reason}</p>}
                      {suspendedInfo.until && (
                        <p>
                          Hết hạn tạm khóa:{' '}
                          {new Date(suspendedInfo.until).toLocaleString('vi-VN')}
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
                        Gửi kháng cáo tài khoản
                      </button>
                    </div>
                  )}
                </div>
              )}

              <div>
                <label
                  htmlFor="login-identifier"
                  className="block text-xs font-medium text-[#374151]"
                >
                  Gmail hoặc tên @
                </label>
                <input
                  id="login-identifier"
                  type="text"
                  autoComplete="username"
                  value={loginId}
                  onChange={(e) => setLoginId(e.target.value)}
                  placeholder="ten@gmail.com hoặc robx_VN"
                  className="mt-1.5 w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2.5 text-sm text-[#111827] transition-colors focus:border-[#0A66FF] focus:bg-white focus:outline-none dark:border-white/15 dark:bg-white/[0.06] dark:text-white dark:focus:bg-white/[0.1]"
                />
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="login-password"
                    className="block text-xs font-medium text-[#374151]"
                  >
                    Mật khẩu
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
                    Quên mật khẩu?
                  </button>
                </div>
                <div className="relative mt-1.5">
                  <input
                    id="login-password"
                    type={showPass ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={loginPass}
                    onChange={(e) => setLoginPass(e.target.value)}
                    placeholder="Nhập mật khẩu"
                    className="w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2.5 pr-10 text-sm text-[#111827] transition-colors focus:border-[#0A66FF] focus:bg-white focus:outline-none dark:border-white/15 dark:bg-white/[0.06] dark:text-white dark:focus:bg-white/[0.1]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass((v) => !v)}
                    aria-label={showPass ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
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
                <span>Đăng nhập</span>
              </button>

              {!capabilities?.googleOauthConfigured && (
                <p className="text-center text-xs text-[#6B7280]">
                  Đăng nhập Google OAuth hiện chưa cấu hình biến GOOGLE_OAUTH_CLIENT_ID trên máy chủ này.
                </p>
              )}

              <div className="border-t border-black/[0.06] pt-4 text-center text-sm text-[#6B7280]">
                Chưa có tài khoản?{' '}
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setStep(1);
                    setMode('register');
                  }}
                  className="font-medium text-[#0A66FF] hover:underline"
                >
                  Đăng ký ngay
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
                  Tài khoản bị tạm khóa? Gửi kháng cáo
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
                    className="text-xs font-medium text-[#4B5563] hover:text-[#111827]"
                  >
                    Thiết lập tài khoản Admin lần đầu
                  </button>
                </div>
              )}
            </form>
          )}

          {/* 6-step Registration Wizard */}
          {mode === 'register' && (
            <div className="space-y-6">
              <div>
                <div className="flex items-center justify-between text-xs font-medium text-[#6B7280]">
                  <span>Bước {step} / {TOTAL_STEPS}</span>
                  <span className="tabular-nums">{Math.round((step / TOTAL_STEPS) * 100)}%</span>
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-black/[0.06]">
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
                    <p className="text-sm text-[#4B5563]">
                      Chỉ chấp nhận địa chỉ email có đuôi <span className="font-mono text-[#111827]">@gmail.com</span>. Bạn cũng có thể bỏ qua để tạo tài khoản khách.
                    </p>
                    <div>
                      <label htmlFor="reg-email" className="block text-xs font-medium text-[#374151]">
                        Địa chỉ Gmail
                      </label>
                      <input
                        id="reg-email"
                        type="email"
                        disabled={isGuest}
                        value={regEmail}
                        onChange={(e) => setRegEmail(e.target.value)}
                        placeholder="ten@gmail.com"
                        className="mt-1.5 w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2.5 text-sm text-[#111827] focus:border-[#0A66FF] focus:bg-white focus:outline-none dark:border-white/15 dark:bg-white/[0.06] dark:text-white dark:focus:bg-white/[0.1] disabled:opacity-50"
                      />
                    </div>
                    <label className="flex cursor-pointer items-start gap-3 rounded-2xl bg-[#F5F5F7] p-3.5 text-sm text-[#374151]">
                      <input
                        type="checkbox"
                        checked={isGuest}
                        onChange={(e) => {
                          setIsGuest(e.target.checked);
                          if (e.target.checked) setRegEmail('');
                          setError(null);
                        }}
                        className="mt-0.5 h-4 w-4 accent-[#0A66FF]"
                      />
                      <span>
                        <span className="font-medium text-[#111827]">
                          Bỏ qua và tạo tài khoản khách
                        </span>
                        <span className="mt-1 block text-xs text-[#6B7280]">
                          Lưu ý quan trọng: Tài khoản khách chưa liên kết Gmail sau 30 ngày có thể
                          bị tự động xóa cùng toàn bộ dữ liệu và máy ảo.
                        </span>
                      </span>
                    </label>
                  </div>
                )}

                {step === 2 && (
                  <div className="space-y-4">
                    {isGuest ? (
                      <div className="rounded-2xl bg-[#FFFBEB] p-4 text-sm text-[#92400E]">
                        <div className="flex items-start gap-2.5">
                          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                          <div>
                            <p className="font-medium">Chế độ tài khoản khách</p>
                            <p className="mt-1 text-xs leading-relaxed">
                              Bạn đã chọn bỏ qua email. Bạn có thể liên kết Gmail bất kỳ lúc nào tại{' '}
                              <span className="font-medium">Settings → Security → Link Gmail</span> để
                              không bị xóa sau 30 ngày.
                            </p>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="rounded-2xl bg-[#F5F5F7] p-4 text-sm text-[#374151]">
                        <p className="font-medium text-[#111827]">Trạng thái xác thực email</p>
                        <p className="mt-1.5 text-xs leading-relaxed text-[#4B5563]">
                          {capabilities?.firebaseConfigured
                            ? `Firebase Authentication đã sẵn sàng. Sau khi tạo tài khoản, hãy xác minh địa chỉ ${regEmail}.`
                            : `Máy chủ hiện chưa cấu hình Firebase Authentication hoặc SMTP. Tài khoản với email ${regEmail} vẫn được tạo bình thường và hiển thị rõ trạng thái "Email chưa được xác minh".`}
                        </p>
                      </div>
                    )}
                  </div>
                )}

                {step === 3 && (
                  <div className="space-y-3">
                    <label htmlFor="reg-display" className="block text-xs font-medium text-[#374151]">
                      Tên hiển thị (3–20 ký tự, cho phép ký tự đặc biệt)
                    </label>
                    <input
                      id="reg-display"
                      type="text"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="Ví dụ: An Nguyen"
                      maxLength={20}
                      className="w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2.5 text-sm text-[#111827] focus:border-[#0A66FF] focus:bg-white focus:outline-none dark:border-white/15 dark:bg-white/[0.06] dark:text-white dark:focus:bg-white/[0.1]"
                    />
                    <p className="text-xs text-[#6B7280] tabular-nums">
                      {displayName.trim().length} / 20 ký tự
                    </p>
                  </div>
                )}

                {step === 4 && (
                  <div className="space-y-3">
                    <label htmlFor="reg-username" className="block text-xs font-medium text-[#374151]">
                      Tên @ duy nhất (3–20 ký tự)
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
                      <p className="text-xs text-[#6B7280]">
                        Chỉ dùng chữ cái tiếng Anh, số và gạch dưới (_). Không bắt đầu hoặc kết thúc bằng _.
                      </p>
                    )}
                  </div>
                )}

                {step === 5 && (
                  <div className="space-y-3">
                    <label htmlFor="reg-pass" className="block text-xs font-medium text-[#374151]">
                      Mật khẩu Moon Studio (tối thiểu 8 ký tự)
                    </label>
                    <div className="relative">
                      <input
                        id="reg-pass"
                        type={showPass ? 'text' : 'password'}
                        value={regPassword}
                        onChange={(e) => setRegPassword(e.target.value)}
                        placeholder="Nhập mật khẩu an toàn"
                        className="w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2.5 pr-10 text-sm text-[#111827] focus:border-[#0A66FF] focus:bg-white focus:outline-none dark:border-white/15 dark:bg-white/[0.06] dark:text-white dark:focus:bg-white/[0.1]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPass((v) => !v)}
                        aria-label={showPass ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-[#6B7280]"
                      >
                        {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                    <p className="text-xs text-[#6B7280]">
                      Mật khẩu được mã hóa scrypt tại máy chủ. Không bao giờ yêu cầu mật khẩu Google.
                    </p>
                  </div>
                )}

                {step === 6 && (
                  <div className="space-y-3">
                    <label htmlFor="reg-confirm" className="block text-xs font-medium text-[#374151]">
                      Nhập lại mật khẩu để xác nhận
                    </label>
                    <input
                      id="reg-confirm"
                      type="password"
                      value={regConfirm}
                      onChange={(e) => setRegConfirm(e.target.value)}
                      placeholder="Nhập lại mật khẩu"
                      className="w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2.5 text-sm text-[#111827] focus:border-[#0A66FF] focus:bg-white focus:outline-none dark:border-white/15 dark:bg-white/[0.06] dark:text-white dark:focus:bg-white/[0.1]"
                    />
                    {regConfirm && regConfirm !== regPassword && (
                      <p className="text-xs text-[#B91C1C]">Mật khẩu xác nhận không trùng khớp.</p>
                    )}
                    {regConfirm && regConfirm === regPassword && (
                      <p className="text-xs text-[#15803D]">Mật khẩu trùng khớp.</p>
                    )}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-3 pt-2">
                {step > 1 && (
                  <button
                    type="button"
                    onClick={() => goStep(step - 1)}
                    className="rounded-full bg-[#F3F4F6] px-5 py-2.5 text-sm font-medium text-[#111827] transition-colors hover:bg-[#E5E7EB]"
                  >
                    Quay lại
                  </button>
                )}
                <button
                  type="button"
                  disabled={loading}
                  onClick={handleNextStep}
                  className="ml-auto inline-flex items-center gap-2 rounded-full bg-[#0A66FF] px-6 py-2.5 text-sm font-medium text-white transition-all hover:bg-[#0052D6] active:scale-[0.98] disabled:opacity-60"
                >
                  {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                  <span>{step === TOTAL_STEPS ? 'Hoàn tất đăng ký' : 'Tiếp tục'}</span>
                  {step < TOTAL_STEPS && <ArrowRight className="h-4 w-4" aria-hidden="true" />}
                </button>
              </div>

              <div className="border-t border-black/[0.06] pt-4 text-center text-sm text-[#6B7280]">
                Đã có tài khoản?{' '}
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setMode('login');
                  }}
                  className="font-medium text-[#0A66FF] hover:underline"
                >
                  Đăng nhập
                </button>
              </div>
            </div>
          )}

          {/* Forgot password */}
          {mode === 'forgot' && (
            <form onSubmit={handleForgotSubmit} className="space-y-5">
              <div>
                <h1 className="font-display text-2xl font-semibold tracking-tight text-[#111827]">
                  Quên mật khẩu
                </h1>
                <p className="mt-1.5 text-sm text-[#6B7280]">
                  Nhập địa chỉ @gmail.com đã đăng ký để yêu cầu đặt lại mật khẩu.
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
                <label htmlFor="forgot-email" className="block text-xs font-medium text-[#374151]">
                  Địa chỉ Gmail
                </label>
                <input
                  id="forgot-email"
                  type="email"
                  value={forgotEmail}
                  onChange={(e) => setForgotEmail(e.target.value)}
                  placeholder="ten@gmail.com"
                  className="mt-1.5 w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2.5 text-sm text-[#111827] focus:border-[#0A66FF] focus:bg-white focus:outline-none dark:border-white/15 dark:bg-white/[0.06] dark:text-white dark:focus:bg-white/[0.1]"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="flex w-full items-center justify-center gap-2 rounded-full bg-[#0A66FF] py-3 text-sm font-medium text-white hover:bg-[#0052D6] disabled:opacity-60"
              >
                {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>Gửi yêu cầu</span>
              </button>

              <button
                type="button"
                onClick={() => setMode('login')}
                className="block w-full text-center text-sm font-medium text-[#4B5563] hover:text-[#111827]"
              >
                Quay lại đăng nhập
              </button>
            </form>
          )}

          {/* First-run Admin Claim */}
          {mode === 'admin-claim' && (
            <form onSubmit={handleAdminClaimSubmit} className="space-y-4">
              <div className="flex items-start gap-3">
                <ShieldCheck className="mt-0.5 h-6 w-6 shrink-0 text-[#0A66FF]" aria-hidden="true" />
                <div>
                  <h1 className="font-display text-xl font-semibold tracking-tight text-[#111827]">
                    Thiết lập Admin lần đầu
                  </h1>
                  <p className="mt-1 text-xs leading-relaxed text-[#6B7280]">
                    Tài khoản quản trị chính:{' '}
                    <span className="font-mono text-[#111827]">
                      {capabilities?.adminEmail || 'thienan291006@gmail.com'}
                    </span>
                    . Hệ thống không lưu mật khẩu cố định trong mã nguồn.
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
                  <label htmlFor="admin-passcode" className="block text-xs font-medium text-[#374151]">
                    Mã ADMIN_PASSCODE trong .env
                  </label>
                  <input
                    id="admin-passcode"
                    type="password"
                    value={adminPasscode}
                    onChange={(e) => setAdminPasscode(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2.5 text-sm"
                  />
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="admin-display" className="block text-xs font-medium text-[#374151]">
                    Tên hiển thị
                  </label>
                  <input
                    id="admin-display"
                    type="text"
                    value={adminDisplay}
                    onChange={(e) => setAdminDisplay(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="admin-username" className="block text-xs font-medium text-[#374151]">
                    Tên @
                  </label>
                  <input
                    id="admin-username"
                    type="text"
                    value={adminUsername}
                    onChange={(e) => setAdminUsername(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="admin-pass" className="block text-xs font-medium text-[#374151]">
                  Mật khẩu quản trị (tối thiểu 8 ký tự)
                </label>
                <input
                  id="admin-pass"
                  type="password"
                  value={adminPassword}
                  onChange={(e) => setAdminPassword(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2.5 text-sm"
                />
              </div>
              <div>
                <label htmlFor="admin-confirm" className="block text-xs font-medium text-[#374151]">
                  Nhập lại mật khẩu
                </label>
                <input
                  id="admin-confirm"
                  type="password"
                  value={adminConfirm}
                  onChange={(e) => setAdminConfirm(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2.5 text-sm"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="flex w-full items-center justify-center gap-2 rounded-full bg-[#111827] py-3 text-sm font-medium text-white hover:bg-[#1F2937] disabled:opacity-60"
              >
                {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>Kích hoạt quyền Admin</span>
              </button>

              <button
                type="button"
                onClick={() => setMode('login')}
                className="block w-full text-center text-sm font-medium text-[#4B5563] hover:text-[#111827]"
              >
                Quay lại đăng nhập
              </button>
            </form>
          )}

          {/* Appeal Submission Form for Suspended Accounts */}
          {mode === 'appeal' && (
            <form onSubmit={handleAppealSubmit} className="space-y-4">
              <div>
                <h1 className="font-display text-2xl font-semibold tracking-tight text-[#111827] dark:text-white">
                  Kháng cáo tài khoản bị khóa
                </h1>
                <p className="mt-1 text-xs leading-relaxed text-[#6B7280] dark:text-slate-400">
                  Xác minh quyền sở hữu tài khoản và mô tả lý do để quản trị viên xem xét mở khóa.
                  Không nhập mật khẩu Google hay API key vào nội dung giải trình.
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
                <label htmlFor="appeal-id" className="block text-xs font-medium text-[#374151] dark:text-slate-300">
                  Gmail hoặc tên @ của tài khoản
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
                <label htmlFor="appeal-pass" className="block text-xs font-medium text-[#374151] dark:text-slate-300">
                  Mật khẩu xác minh Moon Studio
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
                <label htmlFor="appeal-email" className="block text-xs font-medium text-[#374151] dark:text-slate-300">
                  Email liên hệ (tùy chọn)
                </label>
                <input
                  id="appeal-email"
                  type="email"
                  value={appealEmail}
                  onChange={(e) => setAppealEmail(e.target.value)}
                  placeholder="ten@gmail.com"
                  className="mt-1 w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2 text-sm text-[#111827] dark:border-white/15 dark:bg-white/[0.06] dark:text-white"
                />
              </div>
              <div>
                <label htmlFor="appeal-reason" className="block text-xs font-medium text-[#374151] dark:text-slate-300">
                  Lý do kháng cáo
                </label>
                <textarea
                  id="appeal-reason"
                  required
                  rows={3}
                  value={appealReason}
                  onChange={(e) => setAppealReason(e.target.value)}
                  placeholder="Giải thích rõ bối cảnh để đội ngũ xem xét..."
                  className="mt-1 w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2 text-sm text-[#111827] dark:border-white/15 dark:bg-white/[0.06] dark:text-white"
                />
              </div>
              <div>
                <label htmlFor="appeal-evidence" className="block text-xs font-medium text-[#374151] dark:text-slate-300">
                  Bằng chứng / mã máy ảo liên quan (tùy chọn)
                </label>
                <textarea
                  id="appeal-evidence"
                  rows={2}
                  value={appealEvidence}
                  onChange={(e) => setAppealEvidence(e.target.value)}
                  placeholder="Ví dụ: #MS-XXXXXX, thời điểm..."
                  className="mt-1 w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2 text-xs text-[#111827] dark:border-white/15 dark:bg-white/[0.06] dark:text-white"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="flex w-full items-center justify-center gap-2 rounded-full bg-[#0A66FF] py-3 text-sm font-medium text-white hover:bg-[#0052D6] disabled:opacity-60"
              >
                {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>Gửi đơn kháng cáo</span>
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
                Quay lại đăng nhập
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
