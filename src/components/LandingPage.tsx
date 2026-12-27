import { useEffect, useState } from 'react';
import {
  ArrowRight,
  Cpu,
  FolderOpen,
  Lock,
  Shield,
  Smartphone,
  Terminal,
} from 'lucide-react';
import { useLanguage } from '../lib/i18n';
import { BrandLogo, MoonWordmark } from './BrandLogo';

interface LandingPageProps {
  onOpenLogin: () => void;
  onOpenRegister: () => void;
  onOpenAdminClaim: () => void;
  onOpenDocs: () => void;
  onOpenTerms: () => void;
  adminClaimed: boolean;
  supportEmail: string;
}

const HERO_IMG = '/src/assets/images/hero_cloudphone_1798360355193.jpg';
const STREAM_IMG = '/src/assets/images/feature_stream_1798360356470.jpg';
const ARCH_IMG = '/src/assets/images/feature_architecture_1798360356021.jpg';

export function LandingPage({
  onOpenLogin,
  onOpenRegister,
  onOpenAdminClaim,
  onOpenDocs,
  onOpenTerms,
  adminClaimed,
  supportEmail,
}: LandingPageProps) {
  const { lang, toggleLang, tr } = useLanguage();
  const [heroError, setHeroError] = useState(false);
  const [streamError, setStreamError] = useState(false);
  const [archError, setArchError] = useState(false);

  // Subtle scroll-triggered reveal respecting prefers-reduced-motion
  useEffect(() => {
    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const nodes = document.querySelectorAll<HTMLElement>('[data-reveal]');
    if (prefersReduced) {
      nodes.forEach((n) => {
        n.style.opacity = '1';
        n.style.transform = 'translateY(0)';
      });
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const el = entry.target as HTMLElement;
            el.style.opacity = '1';
            el.style.transform = 'translateY(0)';
            observer.unobserve(el);
          }
        }
      },
      { threshold: 0.14 },
    );

    nodes.forEach((n) => {
      n.style.opacity = '0';
      n.style.transform = 'translateY(20px)';
      n.style.transition =
        'opacity 0.65s cubic-bezier(0.16, 1, 0.3, 1), transform 0.65s cubic-bezier(0.16, 1, 0.3, 1)';
      observer.observe(n);
    });

    return () => observer.disconnect();
  }, []);

  return (
    <div className="min-h-screen bg-[#F5F5F7] text-[#111827] dark:bg-[#0B0F17] dark:text-slate-100">
      <header className="glass-bar sticky top-0 z-40 border-b border-black/[0.06] dark:border-white/[0.08]">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-8 px-6">
          <a
            href="#top"
            className="flex items-center gap-2.5 whitespace-nowrap shrink-0 text-[17px]"
          >
            <BrandLogo size={28} />
            <MoonWordmark suffix="CloudPhone" />
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#4B5563] dark:text-slate-300">
            <a
              href="#features"
              className="whitespace-nowrap shrink-0 transition-colors hover:text-[#111827] dark:hover:text-white"
            >
              {tr('Tính năng', 'Features')}
            </a>
            <a
              href="#architecture"
              className="whitespace-nowrap shrink-0 transition-colors hover:text-[#111827] dark:hover:text-white"
            >
              {tr('Trải nghiệm', 'Experience')}
            </a>
            <button
              type="button"
              onClick={onOpenDocs}
              className="whitespace-nowrap shrink-0 transition-colors hover:text-[#111827] dark:hover:text-white"
            >
              {tr('Tài liệu', 'Docs')}
            </button>
            <button
              type="button"
              onClick={onOpenTerms}
              className="whitespace-nowrap shrink-0 transition-colors hover:text-[#111827] dark:hover:text-white"
            >
              {tr('Điều khoản', 'Terms')}
            </button>
          </nav>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={toggleLang}
              aria-label={tr('Chuyển sang Tiếng Anh', 'Switch to Vietnamese')}
              className="whitespace-nowrap shrink-0 rounded-full bg-white px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#111827] shadow-[0_1px_3px_rgba(17,24,39,0.08)] hover:bg-[#F3F4F6] dark:bg-white/10 dark:text-white dark:hover:bg-white/15"
            >
              {lang === 'en' ? 'EN' : 'VI'}
            </button>
            <button
              type="button"
              onClick={onOpenLogin}
              className="whitespace-nowrap shrink-0 rounded-full bg-[#111827] px-4 py-2 text-xs font-medium text-white transition-all duration-200 hover:bg-[#1F2937] active:scale-[0.98] dark:bg-[#0A66FF] dark:hover:bg-[#0052D6]"
            >
              {tr('Đăng nhập', 'Sign in')}
            </button>
          </div>
        </div>
      </header>

      <main id="top">
        <section className="mx-auto max-w-6xl px-6 pt-16 pb-20 lg:pt-24 lg:pb-24">
          <div className="grid items-center gap-12 lg:grid-cols-12">
            <div className="lg:col-span-6 animate-moon-rise">
              <p className="text-sm font-medium text-[#0A66FF]">
                {tr(
                  'Hệ sinh thái Moon Studio · Android 15 CloudPhone',
                  'Moon Studio Ecosystem · Android 15 CloudPhone',
                )}
              </p>
              <h1
                className="mt-4 font-display font-semibold leading-[1.08] tracking-[-0.03em] text-[#111827] dark:text-white"
                style={{ fontSize: 'clamp(2.2rem, 3.6vw, 3.3rem)' }}
              >
                {tr(
                  'Điện thoại Android thật, vận hành ngay trên trình duyệt.',
                  'Real Android devices running right in your browser.',
                )}
              </h1>
              <p className="mt-5 max-w-xl text-[16px] leading-relaxed text-[#4B5563] dark:text-slate-300">
                {tr(
                  'Tạo, khởi động và điều khiển từ xa nhiều máy Android 15 CloudPhone với CPU và RAM riêng. Tích hợp streaming màn hình mượt mà, đa chạm, xoay màn hình, cảm biến, File Manager, quản lý APK và Root Manager ngay trong trình duyệt.',
                  'Create, launch, and remotely control Android 15 CloudPhones with dedicated CPU and RAM. Smooth streaming, multi-touch, screen rotation, sensors, File Manager, APK management, and Root Manager built in.',
                )}
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  onClick={onOpenRegister}
                  className="inline-flex items-center gap-2 whitespace-nowrap shrink-0 rounded-full bg-[#0A66FF] px-6 py-3 text-sm font-medium text-white shadow-[0_8px_24px_rgba(10,102,255,0.22)] transition-all duration-200 hover:bg-[#0052D6] active:scale-[0.98]"
                >
                  <span>{tr('Đăng ký tài khoản', 'Create account')}</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={onOpenDocs}
                  className="inline-flex items-center gap-2 whitespace-nowrap shrink-0 rounded-full bg-white px-6 py-3 text-sm font-medium text-[#111827] shadow-[0_1px_3px_rgba(17,24,39,0.08)] transition-all duration-200 hover:bg-[#F9FAFB] active:scale-[0.98] dark:bg-white/10 dark:text-white dark:hover:bg-white/15"
                >
                  {tr('Xem tài liệu', 'Read docs')}
                </button>
              </div>

              <div className="mt-7 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[13px] text-[#6B7280] dark:text-slate-400">
                <span className="whitespace-nowrap">{tr('Tối đa 3 CloudPhone / tài khoản', 'Up to 3 CloudPhones / account')}</span>
                <span className="whitespace-nowrap">{tr('CPU & RAM riêng biệt', 'Dedicated CPU & RAM')}</span>
                <span className="whitespace-nowrap">{tr('Hỗ trợ khách hàng tận tâm', 'Dedicated support')}</span>
              </div>
            </div>

            <div className="lg:col-span-6 animate-moon-scale">
              <div className="overflow-hidden rounded-[28px] bg-white shadow-[0_24px_60px_rgba(17,24,39,0.09)]">
                {heroError ? (
                  <div className="flex aspect-[16/10] w-full flex-col items-center justify-center bg-gradient-to-br from-[#F8FAFC] to-[#E5E7EB] p-8 text-center">
                    <Smartphone className="h-12 w-12 text-[#111827]/40" aria-hidden="true" />
                    <p className="mt-3 font-display text-base font-medium text-[#111827]">
                      Moon Studio CloudPhone
                    </p>
                  </div>
                ) : (
                  <img
                    src={HERO_IMG}
                    alt={tr(
                      'Minh họa điện thoại Android 15 phong cách Google Pixel vận hành trên Moon Studio CloudPhone',
                      'Google Pixel-style Android 15 phone running on Moon Studio CloudPhone',
                    )}
                    referrerPolicy="no-referrer"
                    onError={() => setHeroError(true)}
                    className="aspect-[16/10] w-full object-cover"
                  />
                )}
              </div>
            </div>
          </div>

          <div
            data-reveal
            className="mt-16 grid grid-cols-2 gap-8 border-t border-black/[0.08] pt-10 md:grid-cols-4 dark:border-white/[0.08]"
          >
            <div>
              <p className="font-display text-2xl font-semibold tabular-nums text-[#111827] dark:text-white">
                Android 15
              </p>
              <p className="mt-1 text-sm text-[#6B7280] dark:text-slate-400">
                {tr('Giao diện thân thiện kiểu Google Pixel', 'Clean Google Pixel-style interface')}
              </p>
            </div>
            <div>
              <p className="font-display text-2xl font-semibold tabular-nums text-[#111827] dark:text-white">
                {tr('Đa thiết bị', 'Multi-device')}
              </p>
              <p className="mt-1 text-sm text-[#6B7280] dark:text-slate-400">
                {tr('Quản lý tối đa 3 CloudPhone / tài khoản', 'Manage up to 3 CloudPhones per account')}
              </p>
            </div>
            <div>
              <p className="font-display text-2xl font-semibold tabular-nums text-[#111827] dark:text-white">
                Root Manager
              </p>
              <p className="mt-1 text-sm text-[#6B7280] dark:text-slate-400">
                {tr('Bật, tắt hoặc cấp quyền theo từng ứng dụng', 'Toggle globally or grant per app')}
              </p>
            </div>
            <div>
              <p className="font-display text-2xl font-semibold tabular-nums text-[#111827] dark:text-white">
                {tr('CPU & RAM riêng', 'Isolated CPU & RAM')}
              </p>
              <p className="mt-1 text-sm text-[#6B7280] dark:text-slate-400">
                {tr('Tài nguyên độc lập cho từng máy CloudPhone', 'Independent resources per device')}
              </p>
            </div>
          </div>
        </section>

        <section id="features" className="mx-auto max-w-6xl px-6 py-20">
          <div data-reveal className="max-w-2xl">
            <p className="text-sm font-medium text-[#0A66FF]">{tr('Nền tảng toàn diện', 'Complete platform')}</p>
            <h2 className="mt-2 font-display text-3xl font-semibold tracking-tight text-[#111827] md:text-4xl dark:text-white">
              {tr(
                'Mọi công cụ cần thiết cho một chiếc điện thoại trên đám mây.',
                'Everything you need for a phone in the cloud.',
              )}
            </h2>
          </div>

          <div className="mt-12 grid gap-6 lg:grid-cols-12">
            <div
              data-reveal
              className="moon-card moon-card-hover overflow-hidden rounded-[24px] lg:col-span-7 flex flex-col"
            >
              <div className="p-8">
                <span className="text-xs font-medium text-[#6B7280] dark:text-slate-400">
                  {tr('01 · Streaming & Điều khiển', '01 · Streaming & Control')}
                </span>
                <h3 className="mt-2 font-display text-2xl font-semibold tracking-tight text-[#111827] dark:text-white">
                  {tr('Màn hình trực tiếp độ trễ thấp, phản hồi chính xác.', 'Low-latency live display with precise input.')}
                </h3>
                <p className="mt-3 text-[15px] leading-relaxed text-[#4B5563] dark:text-slate-300">
                  {tr(
                    'Điều khiển điện thoại từ xa với đa chạm mượt mà, xoay màn hình dọc/ngang, cảm biến lắc và rung linh hoạt, phím điều hướng Android cùng chế độ bàn phím trực tiếp.',
                    'Control your remote phone with smooth multi-touch, portrait/landscape rotation, shake and vibrate sensors, Android navigation keys, and direct keyboard input.',
                  )}
                </p>
              </div>
              <div className="mt-auto px-8 pb-8">
                <div className="overflow-hidden rounded-[18px] bg-[#F3F4F6]">
                  {streamError ? (
                    <div className="flex aspect-[16/9] items-center justify-center text-sm text-[#6B7280]">
                      Streaming Workspace
                    </div>
                  ) : (
                    <img
                      src={STREAM_IMG}
                      alt={tr('Điều khiển CloudPhone từ máy tính trên trình duyệt', 'Controlling CloudPhone from browser')}
                      referrerPolicy="no-referrer"
                      onError={() => setStreamError(true)}
                      className="aspect-[16/9] w-full object-cover"
                    />
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-6 lg:col-span-5">
              <div data-reveal className="moon-card moon-card-hover flex-1 rounded-[24px] p-8">
                <FolderOpen className="h-5 w-5 text-[#0A66FF]" aria-hidden="true" />
                <span className="mt-4 block text-xs font-medium text-[#6B7280] dark:text-slate-400">
                  02 · File Manager &amp; APK
                </span>
                <h3 className="mt-1.5 font-display text-xl font-semibold text-[#111827] dark:text-white">
                  {tr('Upload, Download và cài đặt APK nhanh chóng.', 'Fast upload, download, and APK install.')}
                </h3>
                <p className="mt-2.5 text-[15px] leading-relaxed text-[#4B5563] dark:text-slate-300">
                  {tr(
                    'Duyệt thư mục trực quan 0 / Download, tải lên và tải xuống tệp dễ dàng. Tự động kiểm tra tính hợp lệ của gói APK trước khi cài đặt để bảo vệ thiết bị.',
                    'Browse 0 / Download visually and transfer files effortlessly. APK packages are automatically validated before installation.',
                  )}
                </p>
              </div>

              <div data-reveal className="moon-card moon-card-hover flex-1 rounded-[24px] p-8">
                <Terminal className="h-5 w-5 text-[#0A66FF]" aria-hidden="true" />
                <span className="mt-4 block text-xs font-medium text-[#6B7280] dark:text-slate-400">
                  {tr('03 · Root Manager & Cảm biến', '03 · Root Manager & Sensors')}
                </span>
                <h3 className="mt-1.5 font-display text-xl font-semibold text-[#111827] dark:text-white">
                  {tr('Tùy chỉnh quyền Root và cảm biến theo nhu cầu.', 'Configure root access and sensors flexibly.')}
                </h3>
                <p className="mt-2.5 text-[15px] leading-relaxed text-[#4B5563] dark:text-slate-300">
                  {tr(
                    'Quản lý quyền Root bật, tắt hoặc cấp theo từng ứng dụng, kết hợp điều khiển xoay màn hình, gia tốc kế, lắc và rung tiện lợi ngay trong không gian làm việc.',
                    'Enable, disable, or grant root access per app alongside screen rotation, accelerometer, shake, and vibration controls.',
                  )}
                </p>
              </div>
            </div>
          </div>
        </section>

        <section id="architecture" className="border-t border-black/[0.06] bg-white py-20 dark:border-white/[0.08] dark:bg-[#0F141F]">
          <div className="mx-auto grid max-w-6xl items-center gap-12 px-6 lg:grid-cols-12">
            <div data-reveal className="lg:col-span-6">
              <div className="overflow-hidden rounded-[24px] bg-[#F5F5F7] dark:bg-white/[0.04]">
                {archError ? (
                  <div className="flex aspect-[4/3] items-center justify-center text-sm text-[#6B7280]">
                    Moon Studio CloudPhone
                  </div>
                ) : (
                  <img
                    src={ARCH_IMG}
                    alt={tr('Không gian quản lý đa CloudPhone trên Moon Studio', 'Multi-CloudPhone management workspace')}
                    referrerPolicy="no-referrer"
                    onError={() => setArchError(true)}
                    className="aspect-[4/3] w-full object-cover"
                  />
                )}
              </div>
            </div>

            <div data-reveal className="lg:col-span-6">
              <p className="text-sm font-medium text-[#0A66FF]">
                {tr('Tài nguyên riêng & Quản lý tập trung', 'Dedicated resources & unified control')}
              </p>
              <h2 className="mt-2 font-display text-3xl font-semibold tracking-tight text-[#111827] dark:text-white">
                {tr(
                  'Truy cập CloudPhone mọi lúc, trên cả máy tính và điện thoại.',
                  'Access your CloudPhones anytime on desktop or mobile.',
                )}
              </h2>
              <p className="mt-4 text-[15px] leading-relaxed text-[#4B5563] dark:text-slate-300">
                {tr(
                  'Mỗi tài khoản Moon Studio có bảng điều khiển tập trung để tạo, khởi động, tạm dừng, theo dõi hoạt động và quản lý toàn bộ thiết bị Android 15 CloudPhone ở bất kỳ đâu.',
                  'Every account gets a central dashboard to create, start, stop, monitor, and manage all Android 15 CloudPhones from anywhere.',
                )}
              </p>

              <dl className="mt-8 space-y-5 border-t border-black/[0.06] pt-6 dark:border-white/[0.08]">
                <div className="flex items-start gap-4">
                  <Cpu className="mt-0.5 h-5 w-5 shrink-0 text-[#111827] dark:text-white" aria-hidden="true" />
                  <div>
                    <dt className="text-sm font-semibold text-[#111827] dark:text-white">
                      {tr('CPU, RAM và bộ nhớ độc lập', 'Independent CPU, RAM & storage')}
                    </dt>
                    <dd className="mt-1 text-sm text-[#6B7280] dark:text-slate-400">
                      {tr(
                        'Tùy chọn cấu hình phù hợp cho từng CloudPhone với dung lượng lưu trữ và tệp riêng biệt. Hỗ trợ Android 15 (AOSP) kiểu Google Pixel minh bạch.',
                        'Customize specs per device with isolated storage and files powered by transparent Android 15 (AOSP).',
                      )}
                    </dd>
                  </div>
                </div>
                <div className="flex items-start gap-4">
                  <Shield className="mt-0.5 h-5 w-5 shrink-0 text-[#111827] dark:text-white" aria-hidden="true" />
                  <div>
                    <dt className="text-sm font-semibold text-[#111827] dark:text-white">
                      {tr('Thông báo tức thì & hỗ trợ khách hàng', 'Instant alerts & customer support')}
                    </dt>
                    <dd className="mt-1 text-sm text-[#6B7280] dark:text-slate-400">
                      {tr(
                        'Nhận thông báo khi tạo máy, thay đổi trạng thái hoặc cảnh báo kết nối mạng để bạn luôn chủ động kiểm soát thiết bị của mình.',
                        'Receive real-time alerts for device lifecycle events and network health so you stay in control.',
                      )}
                    </dd>
                  </div>
                </div>
              </dl>
            </div>
          </div>
        </section>

        <section id="security" className="mx-auto max-w-6xl px-6 py-20">
          <div data-reveal className="grid gap-10 lg:grid-cols-3">
            <div className="border-t border-black/[0.1] pt-6 dark:border-white/[0.1]">
              <Lock className="h-5 w-5 text-[#111827] dark:text-white" aria-hidden="true" />
              <h3 className="mt-4 font-display text-lg font-semibold text-[#111827] dark:text-white">
                {tr('Bảo vệ tài khoản nhiều lớp', 'Multi-layer account protection')}
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-[#4B5563] dark:text-slate-300">
                {tr(
                  'Mật khẩu được bảo vệ an toàn. Chỉ chấp nhận email @gmail.com hoặc đăng ký nhanh dưới dạng Tài khoản khách (lưu giữ 30 ngày nếu chưa liên kết Gmail).',
                  'Passwords are securely hashed. Register with @gmail.com or start quickly as a Guest account (retained 30 days until linked).',
                )}
              </p>
            </div>
            <div className="border-t border-black/[0.1] pt-6 dark:border-white/[0.1]">
              <Smartphone className="h-5 w-5 text-[#111827] dark:text-white" aria-hidden="true" />
              <h3 className="mt-4 font-display text-lg font-semibold text-[#111827] dark:text-white">
                {tr('Cô lập dữ liệu từng CloudPhone', 'Strict device isolation')}
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-[#4B5563] dark:text-slate-300">
                {tr(
                  'Mỗi tài khoản chỉ truy cập được thiết bị, tệp lưu trữ và cài đặt thuộc quyền sở hữu riêng của mình.',
                  'Each account can only access its own devices, storage files, and configuration.',
                )}
              </p>
            </div>
            <div id="support" className="border-t border-black/[0.1] pt-6 dark:border-white/[0.1]">
              <Shield className="h-5 w-5 text-[#111827] dark:text-white" aria-hidden="true" />
              <h3 className="mt-4 font-display text-lg font-semibold text-[#111827] dark:text-white">
                Support Ticket &amp; Email
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-[#4B5563] dark:text-slate-300">
                {lang === 'en' ? (
                  <>
                    Submit tickets directly after signing in or email{' '}
                    <span className="font-medium text-[#111827] dark:text-white">{supportEmail}</span>. Estimated reply time: 7–30 days (up to 3 months in complex cases).
                  </>
                ) : (
                  <>
                    Gửi ticket trực tiếp sau khi đăng nhập hoặc liên hệ email{' '}
                    <span className="font-medium text-[#111827] dark:text-white">{supportEmail}</span>. Thời gian phản hồi email dự kiến 7–30 ngày (một số trường hợp tối đa 3 tháng).
                  </>
                )}
              </p>
            </div>
          </div>

          <div
            data-reveal
            className="mt-16 flex flex-col items-start justify-between gap-6 rounded-[28px] bg-[#111827] px-8 py-12 text-white md:flex-row md:items-center md:px-12"
          >
            <div>
              <h2 className="font-display text-2xl font-semibold tracking-tight md:text-3xl">
                {tr('Sẵn sàng khởi tạo CloudPhone đầu tiên?', 'Ready to launch your first CloudPhone?')}
              </h2>
              <p className="mt-2 text-[15px] text-white/70">
                {tr(
                  'Đăng ký trong chưa đầy một phút bằng Gmail hoặc tài khoản khách.',
                  'Sign up in under a minute using Gmail or a guest account.',
                )}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={onOpenRegister}
                className="whitespace-nowrap shrink-0 rounded-full bg-white px-6 py-3 text-sm font-medium text-[#111827] transition-all hover:bg-[#F3F4F6] active:scale-[0.98]"
              >
                {tr('Tạo tài khoản ngay', 'Create account now')}
              </button>
              {!adminClaimed && (
                <button
                  type="button"
                  onClick={onOpenAdminClaim}
                  className="whitespace-nowrap shrink-0 rounded-full border border-white/25 px-5 py-3 text-sm font-medium text-white transition-all hover:bg-white/10"
                >
                  {tr('Thiết lập Admin', 'Set up Admin')}
                </button>
              )}
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-black/[0.06] bg-white dark:border-white/[0.08] dark:bg-[#0F141F]">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 px-6 py-10 text-sm text-[#6B7280] md:flex-row md:items-center md:justify-between dark:text-slate-400">
          <div className="flex items-center gap-2.5">
            <BrandLogo size={22} />
            <MoonWordmark className="text-sm" suffix="CloudPhone" />
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs">
            <button type="button" onClick={onOpenDocs} className="hover:text-[#111827] dark:hover:text-white">
              {tr('Tài liệu', 'Docs')}
            </button>
            <button type="button" onClick={onOpenTerms} className="hover:text-[#111827] dark:hover:text-white">
              {tr('Điều khoản', 'Terms')}
            </button>
            <span aria-hidden="true">·</span>
            <span>{tr('Hỗ trợ', 'Support')}: {supportEmail}</span>
            <span aria-hidden="true">·</span>
            <span>© {new Date().getFullYear()} Moon Studio</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
