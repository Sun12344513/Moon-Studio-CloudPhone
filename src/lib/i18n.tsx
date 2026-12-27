import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { AppLanguage } from '../shared/types';
import { readStoredLanguage, saveLanguagePreference } from './preferences';

interface LanguageContextValue {
  lang: AppLanguage;
  isEn: boolean;
  setLang: (next: AppLanguage) => void;
  toggleLang: () => void;
  tr: (vi: string, en: string) => string;
}

const LanguageContext = createContext<LanguageContextValue>({
  lang: 'vi',
  isEn: false,
  setLang: () => {},
  toggleLang: () => {},
  tr: (vi) => vi,
});

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<AppLanguage>(() => readStoredLanguage());

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = lang;
    }
  }, [lang]);

  const setLang = useCallback((next: AppLanguage) => {
    setLangState(next);
    saveLanguagePreference(next);
    if (typeof document !== 'undefined') {
      document.documentElement.lang = next;
    }
  }, []);

  const toggleLang = useCallback(() => {
    setLang(lang === 'en' ? 'vi' : 'en');
  }, [lang, setLang]);

  const tr = useCallback((vi: string, en: string) => (lang === 'en' ? en : vi), [lang]);

  const value = useMemo<LanguageContextValue>(
    () => ({ lang, isEn: lang === 'en', setLang, toggleLang, tr }),
    [lang, setLang, toggleLang, tr],
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage(): LanguageContextValue {
  return useContext(LanguageContext);
}

export function localizeServerText(text: string | null | undefined, isEn: boolean): string {
  if (!text || !isEn) return text || '';

  const exactMap: Record<string, string> = {
    'Chào mừng bạn đến với Moon Studio CloudPhone!': 'Welcome to Moon Studio CloudPhone!',
    'Lưu ý tài khoản khách': 'Guest account notice',
    'Tài khoản khách sẽ tự động xóa sau 30 ngày nếu chưa liên kết Gmail trong Cài đặt → Bảo mật → Liên kết Gmail.':
      'Guest accounts are automatically deleted after 30 days unless linked to a Gmail address under Settings → Security → Link Gmail.',
    'Cảm ơn bạn đã lựa chọn dịch vụ của chúng tôi.': 'Thank you for choosing our service.',
    'Tài khoản của bạn đã được tạo thành công. Bạn hiện có thể bắt đầu tạo và quản lý CloudPhone Android của mình.':
      'Your account has been created successfully. You can now create and manage Android CloudPhones.',
    'Chúc bạn có những trải nghiệm tuyệt vời cùng Moon Studio!':
      'Enjoy your experience with Moon Studio!',
    'Chính sách Root đã được lưu sẵn trong cấu hình máy ảo và sẽ áp dụng khi khởi động trên image hỗ trợ Root.':
      'Root policy is saved in the VM configuration and will apply when booted on a Root-capable image.',
    'Cần kiểm tra image AOSP userdebug/Magisk để xác nhận khả năng su binary.':
      'An AOSP userdebug or Magisk image must be verified to confirm su binary support.',
    'Môi trường hiện tại chưa có runtime QEMU/Android image tương thích.':
      'The current environment does not yet have a compatible QEMU/Android image runtime.',
    'Provider đang tạm tắt và Proxy Pool hiện trống.':
      'Provider is temporarily disabled and the Proxy Pool is currently empty.',
    'Đổi IP ngay': 'Change IP now',
    'Mở máy ngay': 'Open device',
    'Tạo vé hỗ trợ ngay': 'Create support ticket',
  };

  if (exactMap[text]) return exactMap[text];

  let out = text;
  // Multi-line welcome message support
  if (
    out.includes('Cảm ơn bạn đã lựa chọn dịch vụ của chúng tôi.') ||
    out.includes('Chào mừng bạn đến với Moon Studio CloudPhone!')
  ) {
    out = out
      .replaceAll(
        'Chào mừng bạn đến với Moon Studio CloudPhone!',
        'Welcome to Moon Studio CloudPhone!',
      )
      .replaceAll('Cảm ơn bạn đã lựa chọn dịch vụ của chúng tôi.', 'Thank you for choosing our service.')
      .replaceAll(
        'Tài khoản của bạn đã được tạo thành công. Bạn hiện có thể bắt đầu tạo và quản lý CloudPhone Android của mình.',
        'Your account has been created successfully. You can now create and manage Android CloudPhones.',
      )
      .replaceAll(
        'Chúc bạn có những trải nghiệm tuyệt vời cùng Moon Studio!',
        'Enjoy your experience with Moon Studio!',
      );
    return out;
  }

  // Multi-line VM created notification support
  if (
    out.includes('CloudPhone của bạn đã được tạo thành công!') ||
    out.includes('CloudPhone của bạn đã sẵn sàng để khởi động.')
  ) {
    out = out
      .replaceAll(
        'CloudPhone của bạn đã được tạo thành công!',
        'Your CloudPhone has been created successfully!',
      )
      .replaceAll(
        'CloudPhone của bạn đã sẵn sàng để khởi động.',
        'Your CloudPhone is ready to start.',
      );
    return out;
  }

  // Proxy provider status lines
  out = out.replace(
    /^Kết nối nguồn thực tế: (.+?)(?: \+ (\d+) proxy trong Pool)?\. Không dùng IP giả lập\.$/,
    (_, provider: string, count?: string) =>
      `Connected to live source: ${provider}${count ? ` + ${count} pool prox${count === '1' ? 'y' : 'ies'}` : ''}. No simulated IPs.`,
  );
  out = out.replace(
    /^Chế độ ProxyScrape Account cần API Token & Sub-Account ID \(do Admin cấu hình\)\.(?: Hiện có (\d+) proxy trong Pool\.)?$/,
    (_, count?: string) =>
      `ProxyScrape Account mode requires an API Token & Sub-Account ID (configured by Admin).${count ? ` ${count} prox${count === '1' ? 'y' : 'ies'} currently in pool.` : ''}`,
  );
  out = out.replace(
    /^Provider đang tạm tắt — đang dùng (\d+) proxy từ Pool\.$/,
    (_, count: string) =>
      `Provider is disabled — using ${count} prox${count === '1' ? 'y' : 'ies'} from Pool.`,
  );

  // VM root history & creation logs
  out = out.replace(
    /^(\[[^\]]+\]) Khởi tạo máy ảo với chế độ Root (OFF|ON|PER_APP)\.$/i,
    (_, id: string, mode: string) => `${id} Initialized VM with Root mode ${mode}.`,
  );
  out = out.replace(
    /^(\[[^\]]+\]) Đã tạo máy ảo "(.+)"\.$/,
    (_, id: string, name: string) => `${id} Created virtual device "${name}".`,
  );
  out = out.replace(
    /^(\[[^\]]+\]) Cấu hình: (.+)\.$/,
    (_, id: string, spec: string) => `${id} Spec: ${spec}.`,
  );

  return out;
}

