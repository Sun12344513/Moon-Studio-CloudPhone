import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, BookOpen, Check, Copy, Mail, Search } from 'lucide-react';
import { useLanguage } from '../lib/i18n';
import { BrandLogo, MoonWordmark } from './BrandLogo';

interface DocsPageProps {
  onBack: () => void;
  backLabel?: string;
  onOpenTerms?: () => void;
}

type DocCategory =
  | 'Getting Started'
  | 'CloudPhone'
  | 'Troubleshooting'
  | 'Data Recovery'
  | 'Support'
  | 'Email Templates';

interface DocArticle {
  id: string;
  category: DocCategory;
  title: string;
  summary: string;
  bullets?: string[];
}

interface EmailTemplate {
  id: string;
  number: number;
  title: string;
  subject: string;
  description: string;
  buildBody: (ctx: TemplateCtx) => string;
}

interface TemplateCtx {
  vmId: string;
  occurredAt: string;
  errorCode: string;
  note: string;
}

const SUPPORT_EMAIL = 'thienanaccphu12@gmail.com';

function buildDocArticles(isEn: boolean): DocArticle[] {
  if (isEn) {
    return [
      {
        id: 'getting-started-account',
        category: 'Getting Started',
        title: 'Getting started with your Moon Studio account',
        summary:
          'Sign up with an @gmail.com address to keep your data permanently, or try a guest account for 30 days.',
        bullets: [
          'After your first sign-up, you will receive a welcome message in the Notification Center.',
          'Complete the 3-step onboarding: Language, Light/Dark theme, and accepting the Terms of Service.',
          'Guest accounts can link a Gmail address anytime under Settings → Security.',
        ],
      },
      {
        id: 'getting-started-create-vm',
        category: 'Getting Started',
        title: 'Create your first Android CloudPhone',
        summary:
          'Open the Dashboard and click "Create CloudPhone" to pick a name, CPU cores, RAM, and storage size.',
        bullets: [
          'Each CloudPhone receives an immutable Machine ID like #MS-XXXXXX for easy reference when contacting support.',
          'Once created, you receive a notification with an "Open device" action to jump into the control workspace.',
        ],
      },
      {
        id: 'cloudphone-controls',
        category: 'CloudPhone',
        title: 'Screen controls, Keyboard & Sensors',
        summary:
          'The right control rail gathers Keyboard, Screen Rotation, Shake, Android VM Vibration, Accelerometer, and Orientation controls.',
        bullets: [
          'Turn on Keyboard and tap the CloudPhone screen to focus your device keyboard with full IME typing support.',
          'Supports 1×, ×3, ×5, ×10, or custom shake counts with adjustable intensity, interval (ms), and a Stop button.',
          'Android VM Vibration sends the signal directly to the virtual device and does not vibrate your physical phone.',
          'Camera and Microphone only activate when you turn them on and grant browser permission.',
        ],
      },
      {
        id: 'cloudphone-files-apk',
        category: 'CloudPhone',
        title: 'File manager & APK installation',
        summary:
          'Each CloudPhone has isolated storage at /storage/emulated/0 supporting upload, download, rename, folder creation, and APK installs.',
        bullets: [
          'You may install legitimate APK files and manage regular apps inside your virtual device.',
          'APK headers are validated before queueing installation to block corrupted or spoofed files.',
        ],
      },
      {
        id: 'cloudphone-network',
        category: 'CloudPhone',
        title: 'Proxy management & user-controlled IP switching',
        summary:
          'In the Network & Proxy tab, you can monitor connection health, latency, and IP change history for each CloudPhone.',
        bullets: [
          'When a proxy IP disconnects or expires, you receive a warning and can choose "Switch IP now" or "Keep current IP".',
          'Moon Studio never switches IPs or falls back to the host IP automatically without your consent.',
        ],
      },
      {
        id: 'troubleshooting-boot',
        category: 'Troubleshooting',
        title: 'Troubleshooting when a CloudPhone fails to boot',
        summary:
          'If you see error code MS-VM-001 or MS-VM-002, check network status and try restarting before submitting a ticket.',
        bullets: [
          'Note the Machine ID (#MS-XXXXXX), time of failure, and displayed error code.',
          'Open the Console & Logs tab to inspect recent runtime events.',
          'If the issue persists, open a Support Ticket or use Email Template #1 below.',
        ],
      },
      {
        id: 'troubleshooting-proxy',
        category: 'Troubleshooting',
        title: 'Proxy connection errors (MS-NET-401 to MS-NET-409)',
        summary:
          'MS-NET codes distinguish between unreachable proxies, timeouts, authentication failures, and expired entries.',
        bullets: [
          'MS-NET-401 / 402: Proxy is unreachable or refused the connection.',
          'MS-NET-403 / 409: Request timed out or latency exceeded your configured threshold.',
          'MS-NET-404 / 405: Authentication failed or the proxy has expired.',
        ],
      },
      {
        id: 'data-recovery-policy',
        category: 'Data Recovery',
        title: 'Backup & CloudPhone data recovery',
        summary:
          'If files go missing or you need to export important data before maintenance, ask support to check recent backups.',
        bullets: [
          'Download critical files from the File Manager to your personal device regularly.',
          'Unlinked guest accounts may be automatically cleaned up after 30 days.',
          'Never include passwords, tokens, or API keys in emails or support tickets.',
        ],
      },
      {
        id: 'support-channels',
        category: 'Support',
        title: 'Support channels & account appeals',
        summary:
          'Create a Support Ticket inside the app or email the Moon Studio support team directly.',
        bullets: [
          `Official support email: ${SUPPORT_EMAIL}`,
          'Expected response window: 7–30 days (up to 3 months depending on complexity).',
          'If your account is temporarily suspended, you can submit an appeal directly on the sign-in screen.',
        ],
      },
    ];
  }

  return [
    {
      id: 'getting-started-account',
      category: 'Getting Started',
      title: 'Bắt đầu với tài khoản Moon Studio',
      summary:
        'Đăng ký bằng địa chỉ @gmail.com để bảo toàn dữ liệu lâu dài, hoặc chọn tài khoản khách để trải nghiệm nhanh trong 30 ngày.',
      bullets: [
        'Sau khi đăng ký thành công lần đầu, bạn sẽ nhận thông báo chào mừng trong Trung tâm thông báo.',
        'Hoàn tất 3 bước thiết lập ban đầu: Ngôn ngữ, Giao diện Sáng/Tối và đồng ý Điều khoản sử dụng.',
        'Tài khoản khách có thể liên kết Gmail bất kỳ lúc nào trong Cài đặt → Bảo mật.',
      ],
    },
    {
      id: 'getting-started-create-vm',
      category: 'Getting Started',
      title: 'Tạo CloudPhone Android đầu tiên',
      summary:
        'Mở Dashboard và nhấn "Tạo CloudPhone" để chọn tên máy, số nhân CPU, dung lượng RAM và ổ đĩa phù hợp với nhu cầu sử dụng.',
      bullets: [
        'Mỗi CloudPhone được cấp một Machine ID bất biến dạng #MS-XXXXXX để định danh khi liên hệ hỗ trợ.',
        'Khi tạo máy thành công, bạn nhận thông báo kèm nút "Mở máy ngay" để vào không gian điều khiển.',
      ],
    },
    {
      id: 'cloudphone-controls',
      category: 'CloudPhone',
      title: 'Điều khiển màn hình, Bàn phím & Cảm biến',
      summary:
        'Thanh điều khiển bên phải tập trung toàn bộ nút Bàn phím, Xoay màn hình, Lắc, Rung máy ảo Android, Gia tốc kế và Hướng thiết bị.',
      bullets: [
        'Bật nút Bàn phím (Keyboard) và chạm vào màn hình CloudPhone để gọi bàn phím thiết bị và gõ tiếng Việt (IME).',
        'Hỗ trợ Lắc 1 lần, ×3, ×5, ×10 hoặc số lần tùy chỉnh kèm cường độ, khoảng cách ms và nút Dừng.',
        'Tùy chọn Rung máy ảo Android gửi tín hiệu tới máy ảo, không làm rung điện thoại thật của bạn.',
        'Camera và Microphone chỉ kích hoạt khi bạn chủ động nhấn bật và được cấp quyền từ trình duyệt.',
      ],
    },
    {
      id: 'cloudphone-files-apk',
      category: 'CloudPhone',
      title: 'Quản lý tệp tin & cài đặt APK hợp pháp',
      summary:
        'Mỗi CloudPhone có kho lưu trữ riêng biệt tại /storage/emulated/0 hỗ trợ tải lên, tải xuống, đổi tên, tạo thư mục và cài đặt ứng dụng APK.',
      bullets: [
        'Bạn được phép cài đặt tệp APK hợp pháp và quản trị ứng dụng thông thường trên máy ảo của mình.',
        'Hệ thống tự động kiểm tra định dạng tệp APK trước khi xếp hàng cài đặt để tránh tệp hỏng hoặc giả mạo.',
      ],
    },
    {
      id: 'cloudphone-network',
      category: 'CloudPhone',
      title: 'Quản lý Proxy & Đổi IP do người dùng kiểm soát',
      summary:
        'Trong tab Mạng & Proxy, bạn có thể theo dõi trạng thái kết nối, độ trễ và lịch sử IP của từng CloudPhone.',
      bullets: [
        'Khi IP Proxy mất kết nối hoặc hết hạn, hệ thống gửi cảnh báo và cho phép bạn chọn "Đổi IP ngay" hoặc "Giữ nguyên IP hiện tại".',
        'Moon Studio không bao giờ tự động đổi IP hoặc chuyển về IP máy chủ khi chưa có sự đồng ý của bạn.',
      ],
    },
    {
      id: 'troubleshooting-boot',
      category: 'Troubleshooting',
      title: 'Xử lý khi CloudPhone không khởi động',
      summary:
        'Nếu xuất hiện mã lỗi MS-VM-001 hoặc MS-VM-002, hãy kiểm tra trạng thái mạng và thử khởi động lại trước khi gửi yêu cầu hỗ trợ.',
      bullets: [
        'Ghi lại Machine ID (#MS-XXXXXX), thời điểm xảy ra lỗi và mã lỗi hiển thị trên màn hình.',
        'Kiểm tra tab Console & Logs để xem chi tiết sự kiện gần nhất.',
        'Nếu lỗi tiếp diễn, tạo Support Ticket hoặc dùng Mẫu email #1 bên dưới gửi tới bộ phận hỗ trợ.',
      ],
    },
    {
      id: 'troubleshooting-proxy',
      category: 'Troubleshooting',
      title: 'Lỗi kết nối Proxy (MS-NET-401 đến MS-NET-409)',
      summary:
        'Các mã lỗi MS-NET giúp phân biệt rõ tình huống proxy không phản hồi, timeout, sai xác thực hoặc hết hạn.',
      bullets: [
        'MS-NET-401 / 402: Proxy không phản hồi hoặc từ chối kết nối.',
        'MS-NET-403 / 409: Quá thời gian chờ hoặc độ trễ vượt ngưỡng cấu hình.',
        'MS-NET-404 / 405: Sai thông tin xác thực hoặc proxy đã hết hạn.',
      ],
    },
    {
      id: 'data-recovery-policy',
      category: 'Data Recovery',
      title: 'Sao lưu & Khôi phục dữ liệu CloudPhone',
      summary:
        'Nếu bị mất tệp tin hoặc cần xuất dữ liệu quan trọng trước khi bảo trì, bạn có thể yêu cầu bộ phận hỗ trợ kiểm tra bản lưu gần nhất.',
      bullets: [
        'Nên thường xuyên tải các tệp quan trọng trong mục File Manager về thiết bị cá nhân.',
        'Tài khoản khách chưa liên kết Gmail có thể bị tự động dọn dẹp sau 30 ngày.',
        'Không bao giờ gửi mật khẩu, token hoặc API key trong email hay ticket hỗ trợ.',
      ],
    },
    {
      id: 'support-channels',
      category: 'Support',
      title: 'Kênh hỗ trợ & Kháng cáo tài khoản',
      summary:
        'Bạn có thể tạo Support Ticket trực tiếp trong ứng dụng hoặc gửi email tới bộ phận hỗ trợ Moon Studio.',
      bullets: [
        `Email hỗ trợ chính thức: ${SUPPORT_EMAIL}`,
        'Thời gian phản hồi dự kiến: 7–30 ngày (tối đa 3 tháng tùy mức độ phức tạp).',
        'Nếu tài khoản bị tạm khóa, bạn có thể gửi kháng cáo ngay tại màn hình đăng nhập.',
      ],
    },
  ];
}

function buildEmailTemplates(isEn: boolean): EmailTemplate[] {
  if (isEn) {
    return [
      {
        id: 'tpl-1',
        number: 1,
        title: 'CloudPhone will not boot',
        subject: '[Moon Studio] CloudPhone boot failure - {{VM_ID}}',
        description: 'Use when a VM stops unexpectedly or fails to start.',
        buildBody: (c) =>
          `Hello Moon Studio team,\n\nMy CloudPhone is currently unable to boot.\n\n- CloudPhone ID: ${c.vmId}\n- Time occurred: ${c.occurredAt}\n- Error code: ${c.errorCode || 'MS-VM-001'}\n- Details: ${c.note}\n\nPlease help investigate.\n(Note: Do not attach passwords, tokens, or API keys.)\n\nBest regards,`,
      },
      {
        id: 'tpl-2',
        number: 2,
        title: 'Critical bug report',
        subject: '[Moon Studio] Critical bug report - {{VM_ID}}',
        description: 'Use when an issue blocks your entire session.',
        buildBody: (c) =>
          `Hello Moon Studio team,\n\nI encountered a critical issue while using the service:\n\n- CloudPhone ID: ${c.vmId}\n- Recorded at: ${c.occurredAt}\n- Error code: ${c.errorCode || 'MS-SYS-001'}\n- Steps to reproduce & details: ${c.note}\n\nPlease prioritize looking into this.\n\nBest regards,`,
      },
      {
        id: 'tpl-3',
        number: 3,
        title: 'Missing data report',
        subject: '[Moon Studio] Data loss report - {{VM_ID}}',
        description: 'Use when files or app data unexpectedly disappear.',
        buildBody: (c) =>
          `Hello Moon Studio team,\n\nI noticed missing or lost data on my CloudPhone:\n\n- CloudPhone ID: ${c.vmId}\n- Discovered at: ${c.occurredAt}\n- Error code (if any): ${c.errorCode || 'None'}\n- Affected paths / folders: ${c.note}\n\nPlease help investigate.\n\nBest regards,`,
      },
      {
        id: 'tpl-4',
        number: 4,
        title: 'Data recovery request',
        subject: '[Moon Studio] Data recovery request - {{VM_ID}}',
        description: 'Use when you need a backup check to restore files or a VM.',
        buildBody: (c) =>
          `Hello Moon Studio team,\n\nI would like to request data recovery:\n\n- CloudPhone ID: ${c.vmId}\n- Desired restore point: ${c.occurredAt}\n- Reference code (if any): ${c.errorCode || 'None'}\n- Details to restore: ${c.note}\n\nThank you.\n\nBest regards,`,
      },
      {
        id: 'tpl-5',
        number: 5,
        title: 'Sign-in assistance',
        subject: '[Moon Studio] Account sign-in assistance',
        description: 'Use when you cannot access your account (never share passwords).',
        buildBody: (c) =>
          `Hello Moon Studio team,\n\nI am having trouble signing in to my Moon Studio account:\n\n- Related CloudPhone ID (if any): ${c.vmId}\n- Attempted at: ${c.occurredAt}\n- Error message / code: ${c.errorCode || 'None'}\n- Description: ${c.note}\n\n(I will not include passwords, OTP codes, or tokens in this email.)\n\nBest regards,`,
      },
      {
        id: 'tpl-6',
        number: 6,
        title: 'Account & quota inquiry',
        subject: '[Moon Studio] Account & quota support request',
        description: 'Use for Gmail linking, VM quota, or profile questions.',
        buildBody: (c) =>
          `Hello Moon Studio team,\n\nI need assistance with my account:\n\n- Related CloudPhone ID: ${c.vmId}\n- Request time: ${c.occurredAt}\n- Reference code (if any): ${c.errorCode || 'None'}\n- Request details: ${c.note}\n\nBest regards,`,
      },
      {
        id: 'tpl-7',
        number: 7,
        title: 'Suspension appeal',
        subject: '[Moon Studio] Account suspension appeal',
        description: 'Use if you believe a suspension was issued in error.',
        buildBody: (c) =>
          `Hello Moon Studio team,\n\nI would like to appeal the suspension of my account:\n\n- Related CloudPhone ID: ${c.vmId}\n- Notice received at: ${c.occurredAt}\n- Incident code (if any): ${c.errorCode || 'None'}\n- Explanation & compliance commitment: ${c.note}\n\nPlease review my case.\n\nBest regards,`,
      },
      {
        id: 'tpl-8',
        number: 8,
        title: 'VM health inspection',
        subject: '[Moon Studio] VM health check request - {{VM_ID}}',
        description: 'Use when a VM runs slowly, lags, or loses connectivity.',
        buildBody: (c) =>
          `Hello Moon Studio team,\n\nCould you please inspect the health of the following CloudPhone:\n\n- CloudPhone ID: ${c.vmId}\n- Observed at: ${c.occurredAt}\n- Error code (if any): ${c.errorCode || 'None'}\n- Symptoms (lag, offline, app crashes...): ${c.note}\n\nBest regards,`,
      },
      {
        id: 'tpl-9',
        number: 9,
        title: 'Data export request',
        subject: '[Moon Studio] Data export request - {{VM_ID}}',
        description: 'Use when requesting an export of your files or VM records.',
        buildBody: (c) =>
          `Hello Moon Studio team,\n\nI would like to request a data export for my account:\n\n- CloudPhone ID: ${c.vmId}\n- Requested at: ${c.occurredAt}\n- Reference code: ${c.errorCode || 'None'}\n- Scope of data to export: ${c.note}\n\nBest regards,`,
      },
      {
        id: 'tpl-10',
        number: 10,
        title: 'Post-resolution follow-up',
        subject: '[Moon Studio] Follow-up after support - {{VM_ID}}',
        description: 'Use to confirm a fix or share additional feedback.',
        buildBody: (c) =>
          `Hello Moon Studio team,\n\nHere is my follow-up after support handled my issue:\n\n- CloudPhone ID: ${c.vmId}\n- Rechecked at: ${c.occurredAt}\n- Related error / ticket code: ${c.errorCode || 'None'}\n- Feedback: ${c.note}\n\nThank you for your help!\n\nBest regards,`,
      },
    ];
  }

  return [
    {
      id: 'tpl-1',
      number: 1,
      title: 'CloudPhone không khởi động',
      subject: '[Moon Studio] Hỗ trợ CloudPhone không khởi động - {{VM_ID}}',
      description: 'Dùng khi máy ảo dừng đột ngột hoặc báo lỗi không thể boot.',
      buildBody: (c) =>
        `Xin chào đội ngũ Moon Studio,\n\nCloudPhone của tôi hiện không thể khởi động.\n\n- CloudPhone ID: ${c.vmId}\n- Thời gian xảy ra lỗi: ${c.occurredAt}\n- Mã lỗi: ${c.errorCode || 'MS-VM-001'}\n- Mô tả chi tiết: ${c.note}\n\nMong Moon Studio hỗ trợ kiểm tra giúp tôi.\n(Lưu ý: Không đính kèm mật khẩu, token hoặc API key.)\n\nTrân trọng,`,
    },
    {
      id: 'tpl-2',
      number: 2,
      title: 'Báo cáo lỗi nghiêm trọng',
      subject: '[Moon Studio] Báo cáo lỗi nghiêm trọng - {{VM_ID}}',
      description: 'Dùng khi gặp sự cố ảnh hưởng trực tiếp đến toàn bộ phiên làm việc.',
      buildBody: (c) =>
        `Xin chào đội ngũ Moon Studio,\n\nTôi gặp sự cố nghiêm trọng khi sử dụng dịch vụ:\n\n- CloudPhone ID: ${c.vmId}\n- Thời gian ghi nhận: ${c.occurredAt}\n- Mã lỗi: ${c.errorCode || 'MS-SYS-001'}\n- Mô tả & bước tái hiện: ${c.note}\n\nNhờ đội ngũ kỹ thuật ưu tiên kiểm tra.\n\nTrân trọng,`,
    },
    {
      id: 'tpl-3',
      number: 3,
      title: 'Báo cáo mất dữ liệu',
      subject: '[Moon Studio] Báo cáo mất dữ liệu trên CloudPhone - {{VM_ID}}',
      description: 'Dùng khi tệp tin hoặc dữ liệu ứng dụng biến mất bất thường.',
      buildBody: (c) =>
        `Xin chào đội ngũ Moon Studio,\n\nTôi phát hiện dữ liệu trên CloudPhone bị thiếu hoặc mất:\n\n- CloudPhone ID: ${c.vmId}\n- Thời gian phát hiện: ${c.occurredAt}\n- Mã lỗi (nếu có): ${c.errorCode || 'Không có'}\n- Mô tả dữ liệu bị ảnh hưởng (đường dẫn, tên thư mục): ${c.note}\n\nVui lòng hỗ trợ kiểm tra giúp tôi.\n\nTrân trọng,`,
    },
    {
      id: 'tpl-4',
      number: 4,
      title: 'Yêu cầu khôi phục dữ liệu',
      subject: '[Moon Studio] Yêu cầu khôi phục dữ liệu - {{VM_ID}}',
      description: 'Dùng khi cần kiểm tra bản sao lưu để khôi phục tệp/máy ảo.',
      buildBody: (c) =>
        `Xin chào đội ngũ Moon Studio,\n\nTôi muốn gửi yêu cầu khôi phục dữ liệu:\n\n- CloudPhone ID: ${c.vmId}\n- Thời điểm mong muốn khôi phục: ${c.occurredAt}\n- Mã tham chiếu lỗi (nếu có): ${c.errorCode || 'Không có'}\n- Chi tiết dữ liệu cần khôi phục: ${c.note}\n\nCảm ơn Moon Studio.\n\nTrân trọng,`,
    },
    {
      id: 'tpl-5',
      number: 5,
      title: 'Hỗ trợ đăng nhập',
      subject: '[Moon Studio] Yêu cầu hỗ trợ đăng nhập tài khoản',
      description: 'Dùng khi gặp sự cố truy cập tài khoản (không ghi mật khẩu).',
      buildBody: (c) =>
        `Xin chào đội ngũ Moon Studio,\n\nTôi gặp khó khăn khi đăng nhập vào tài khoản Moon Studio:\n\n- CloudPhone ID liên quan (nếu có): ${c.vmId}\n- Thời gian thử đăng nhập: ${c.occurredAt}\n- Mã lỗi / thông báo hiển thị: ${c.errorCode || 'Không có'}\n- Mô tả vấn đề: ${c.note}\n\n(Tôi cam kết không gửi mật khẩu, mã OTP hay token trong email này.)\n\nTrân trọng,`,
    },
    {
      id: 'tpl-6',
      number: 6,
      title: 'Hỗ trợ tài khoản & quota',
      subject: '[Moon Studio] Yêu cầu hỗ trợ tài khoản',
      description: 'Dùng cho câu hỏi về liên kết Gmail, giới hạn máy ảo hoặc thông tin hồ sơ.',
      buildBody: (c) =>
        `Xin chào đội ngũ Moon Studio,\n\nTôi cần hỗ trợ về tài khoản của mình:\n\n- CloudPhone ID liên quan: ${c.vmId}\n- Thời gian gửi yêu cầu: ${c.occurredAt}\n- Mã tham chiếu (nếu có): ${c.errorCode || 'Không có'}\n- Nội dung yêu cầu: ${c.note}\n\nTrân trọng,`,
    },
    {
      id: 'tpl-7',
      number: 7,
      title: 'Kháng cáo tài khoản bị tạm khóa',
      subject: '[Moon Studio] Kháng cáo tạm khóa tài khoản',
      description: 'Dùng khi bạn tin rằng việc tạm khóa tài khoản là nhầm lẫn.',
      buildBody: (c) =>
        `Xin chào đội ngũ Moon Studio,\n\nTôi xin gửi đơn kháng cáo đối với trạng thái tạm khóa tài khoản:\n\n- CloudPhone ID liên quan: ${c.vmId}\n- Thời gian nhận thông báo khóa: ${c.occurredAt}\n- Mã sự cố (nếu có): ${c.errorCode || 'Không có'}\n- Giải trình & cam kết tuân thủ: ${c.note}\n\nMong đội ngũ xem xét lại trường hợp của tôi.\n\nTrân trọng,`,
    },
    {
      id: 'tpl-8',
      number: 8,
      title: 'Yêu cầu kiểm tra máy ảo',
      subject: '[Moon Studio] Yêu cầu kiểm tra tình trạng máy ảo - {{VM_ID}}',
      description: 'Dùng khi máy ảo chạy chậm, giật lag hoặc lỗi kết nối mạng.',
      buildBody: (c) =>
        `Xin chào đội ngũ Moon Studio,\n\nNhờ đội ngũ kiểm tra tình trạng hoạt động của CloudPhone sau:\n\n- CloudPhone ID: ${c.vmId}\n- Thời gian quan sát: ${c.occurredAt}\n- Mã lỗi (nếu có): ${c.errorCode || 'Không có'}\n- Mô tả hiện tượng (chậm, mất mạng, lỗi ứng dụng...): ${c.note}\n\nTrân trọng,`,
    },
    {
      id: 'tpl-9',
      number: 9,
      title: 'Yêu cầu xuất dữ liệu',
      subject: '[Moon Studio] Yêu cầu xuất dữ liệu cá nhân / CloudPhone - {{VM_ID}}',
      description: 'Dùng khi bạn cần trích xuất danh sách tệp hoặc thông tin máy ảo.',
      buildBody: (c) =>
        `Xin chào đội ngũ Moon Studio,\n\nTôi muốn yêu cầu hỗ trợ xuất dữ liệu liên quan đến tài khoản:\n\n- CloudPhone ID: ${c.vmId}\n- Thời gian yêu cầu: ${c.occurredAt}\n- Mã tham chiếu: ${c.errorCode || 'Không có'}\n- Phạm vi dữ liệu cần xuất: ${c.note}\n\nTrân trọng,`,
    },
    {
      id: 'tpl-10',
      number: 10,
      title: 'Phản hồi sau khi xử lý sự cố',
      subject: '[Moon Studio] Phản hồi sau hỗ trợ - {{VM_ID}}',
      description: 'Dùng để xác nhận sự cố đã được khắc phục hoặc bổ sung thông tin.',
      buildBody: (c) =>
        `Xin chào đội ngũ Moon Studio,\n\nTôi xin phản hồi kết quả sau khi đội ngũ hỗ trợ xử lý:\n\n- CloudPhone ID: ${c.vmId}\n- Thời gian kiểm tra lại: ${c.occurredAt}\n- Mã lỗi / ticket liên quan: ${c.errorCode || 'Không có'}\n- Đánh giá kết quả: ${c.note}\n\nCảm ơn đội ngũ đã hỗ trợ!\n\nTrân trọng,`,
    },
  ];
}

const CATEGORIES: DocCategory[] = [
  'Getting Started',
  'CloudPhone',
  'Troubleshooting',
  'Data Recovery',
  'Support',
  'Email Templates',
];

export function DocsPage({
  onBack,
  backLabel,
  onOpenTerms,
}: DocsPageProps) {
  const { lang, isEn, toggleLang, tr } = useLanguage();
  const dateLocale = isEn ? 'en-US' : 'vi-VN';
  const resolvedBackLabel = backLabel || tr('Quay lại', 'Back');

  const [query, setQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<DocCategory | 'all'>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Fillable context for email templates
  const [tplVmId, setTplVmId] = useState('#MS-XXXXXX');
  const [tplTime, setTplTime] = useState(() => new Date().toLocaleString(dateLocale));
  const [tplErrorCode, setTplErrorCode] = useState('MS-VM-001');
  const [tplNote, setTplNote] = useState(() =>
    isEn ? 'Briefly describe the issue you encountered...' : 'Mô tả ngắn gọn tình trạng bạn gặp phải...',
  );

  useEffect(() => {
    setTplNote((prev) => {
      if (
        prev === 'Briefly describe the issue you encountered...' ||
        prev === 'Mô tả ngắn gọn tình trạng bạn gặp phải...'
      ) {
        return isEn ? 'Briefly describe the issue you encountered...' : 'Mô tả ngắn gọn tình trạng bạn gặp phải...';
      }
      return prev;
    });
  }, [isEn]);

  const articles = useMemo(() => buildDocArticles(isEn), [isEn]);
  const templates = useMemo(() => buildEmailTemplates(isEn), [isEn]);

  const ctx: TemplateCtx = {
    vmId: tplVmId.trim() || '#MS-XXXXXX',
    occurredAt: tplTime.trim() || new Date().toLocaleString(dateLocale),
    errorCode: tplErrorCode.trim(),
    note: tplNote.trim() || tr('Mô tả chi tiết...', 'Details...'),
  };

  const filteredArticles = useMemo(() => {
    const q = query.trim().toLowerCase();
    return articles.filter((a) => {
      if (activeCategory !== 'all' && activeCategory !== a.category) return false;
      if (!q) return true;
      return (
        a.title.toLowerCase().includes(q) ||
        a.summary.toLowerCase().includes(q) ||
        a.bullets?.some((b) => b.toLowerCase().includes(q)) ||
        a.category.toLowerCase().includes(q)
      );
    });
  }, [articles, query, activeCategory]);

  const filteredTemplates = useMemo(() => {
    if (activeCategory !== 'all' && activeCategory !== 'Email Templates') return [];
    const q = query.trim().toLowerCase();
    if (!q) return templates;
    return templates.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        t.subject.toLowerCase().includes(q),
    );
  }, [templates, query, activeCategory]);

  const copyTemplate = async (tpl: EmailTemplate) => {
    const subject = tpl.subject.replace('{{VM_ID}}', ctx.vmId);
    const full = `To: ${SUPPORT_EMAIL}\nSubject: ${subject}\n\n${tpl.buildBody(ctx)}`;
    try {
      await navigator.clipboard.writeText(full);
      setCopiedId(tpl.id);
      window.setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // Fallback ignored if clipboard blocked
    }
  };

  return (
    <div className="min-h-screen bg-[#F5F5F7] text-[#111827] dark:bg-[#0B0F17] dark:text-slate-100">
      <header className="glass-bar sticky top-0 z-30 border-b border-black/[0.06] dark:border-white/[0.08]">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-6">
          <div className="flex min-w-0 items-center gap-3">
            <BrandLogo size={28} />
            <MoonWordmark className="text-[16px]" suffix="Docs" />
          </div>
          <div className="flex shrink-0 items-center gap-2.5">
            <button
              type="button"
              onClick={toggleLang}
              aria-label={isEn ? 'Chuyển sang Tiếng Việt' : 'Switch to English'}
              className="rounded-full border border-black/[0.1] px-3 py-1.5 font-mono text-[11px] font-semibold uppercase text-[#374151] transition-colors hover:bg-black/[0.05] dark:border-white/15 dark:text-slate-200 dark:hover:bg-white/10"
            >
              {isEn ? 'EN' : 'VI'}
            </button>
            {onOpenTerms && (
              <button
                type="button"
                onClick={onOpenTerms}
                className="rounded-full px-3.5 py-2 text-xs font-medium text-[#4B5563] hover:bg-black/[0.05] hover:text-[#111827] dark:text-slate-300 dark:hover:bg-white/10"
              >
                {tr('Điều khoản', 'Terms')}
              </button>
            )}
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-[#111827] px-4 py-2 text-xs font-medium text-white hover:bg-[#1F2937] dark:bg-[#0A66FF] dark:hover:bg-[#0052D6]"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{resolvedBackLabel}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-6 py-10">
        <div className="grid gap-8 lg:grid-cols-12">
          {/* Sidebar */}
          <aside className="lg:col-span-3">
            <div className="moon-card sticky top-24 rounded-[24px] p-5">
              <div className="flex items-center gap-2 text-[#0A66FF]">
                <BookOpen className="h-4 w-4" aria-hidden="true" />
                <span className="text-xs font-semibold">{tr('Trung tâm hướng dẫn', 'Help Center')}</span>
              </div>

              <div className="relative mt-4">
                <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6B7280]" />
                <input
                  type="text"
                  aria-label={tr('Tìm trong tài liệu', 'Search documentation')}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={tr('Tìm kiếm hướng dẫn...', 'Search guides...')}
                  className="w-full rounded-xl border border-black/[0.1] bg-[#FAFAFB] py-2 pl-8 pr-3 text-xs text-[#111827] focus:border-[#0A66FF] focus:outline-none dark:border-white/[0.12] dark:bg-white/[0.04] dark:text-white"
                />
              </div>

              <nav aria-label={tr('Danh mục tài liệu', 'Documentation categories')} className="mt-4 space-y-1">
                <button
                  type="button"
                  onClick={() => setActiveCategory('all')}
                  className={`w-full rounded-xl px-3 py-2 text-left text-xs font-medium transition-colors ${
                    activeCategory === 'all'
                      ? 'bg-[#0A66FF] text-white'
                      : 'text-[#4B5563] hover:bg-[#F5F5F7] dark:text-slate-300 dark:hover:bg-white/[0.06]'
                  }`}
                >
                  {tr('Tất cả danh mục', 'All categories')}
                </button>
                {CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setActiveCategory(cat)}
                    className={`w-full rounded-xl px-3 py-2 text-left text-xs font-medium transition-colors ${
                      activeCategory === cat
                        ? 'bg-[#0A66FF] text-white'
                        : 'text-[#4B5563] hover:bg-[#F5F5F7] dark:text-slate-300 dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </nav>
            </div>
          </aside>

          {/* Content */}
          <div className="space-y-6 lg:col-span-9">
            <div className="moon-card rounded-[28px] p-8">
              <p className="text-xs font-medium text-[#0A66FF]">
                {tr('Tài liệu người dùng Moon Studio', 'Moon Studio User Documentation')}
              </p>
              <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight text-[#111827] dark:text-white">
                {tr('Hướng dẫn sử dụng CloudPhone', 'CloudPhone Guide')}
              </h1>
              <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[#4B5563] dark:text-slate-300">
                {tr(
                  'Tổng hợp hướng dẫn tạo máy, điều khiển, xử lý sự cố, khôi phục dữ liệu và 10 mẫu email chuẩn gửi tới ',
                  'Guides for creating VMs, controls, troubleshooting, data recovery, and 10 ready-to-send email templates for ',
                )}
                <a href={`mailto:${SUPPORT_EMAIL}`} className="font-medium text-[#0A66FF] hover:underline">
                  {SUPPORT_EMAIL}
                </a>
                .
              </p>
            </div>

            {filteredArticles.map((a) => (
              <section key={a.id} id={a.id} className="moon-card scroll-mt-24 rounded-[24px] p-7">
                <p className="text-xs font-semibold text-[#0A66FF]">{a.category}</p>
                <h2 className="mt-1 font-display text-xl font-semibold text-[#111827] dark:text-white">
                  {a.title}
                </h2>
                <p className="mt-2.5 text-sm leading-relaxed text-[#374151] dark:text-slate-300">
                  {a.summary}
                </p>
                {a.bullets && (
                  <ul className="mt-4 space-y-1.5 text-sm text-[#4B5563] dark:text-slate-300">
                    {a.bullets.map((b) => (
                      <li key={b} className="flex items-start gap-2">
                        <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#0A66FF]" aria-hidden="true" />
                        <span>{b}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            ))}

            {/* 10 Email Templates */}
            {filteredTemplates.length > 0 && (
              <section id="email-templates" className="space-y-4 scroll-mt-24">
                <div className="moon-card rounded-[24px] p-6">
                  <div className="flex flex-wrap items-center gap-2 text-[#0A66FF]">
                    <Mail className="h-4 w-4" aria-hidden="true" />
                    <span className="text-xs font-semibold">
                      {tr('10 Mẫu Email Hỗ trợ Chuẩn', '10 Standard Support Email Templates')}
                    </span>
                  </div>
                  <h2 className="mt-1 font-display text-xl font-semibold text-[#111827] dark:text-white">
                    {tr('Điền nhanh thông tin để sao chép email', 'Quick-fill details and copy email')}
                  </h2>
                  <p className="mt-1 text-xs text-[#6B7280] dark:text-slate-400">
                    {tr('Gửi tới ', 'Send to ')}
                    <span className="font-mono text-[#111827] dark:text-white">{SUPPORT_EMAIL}</span>.{' '}
                    {tr(
                      'Tuyệt đối không chèn mật khẩu, token hoặc API key.',
                      'Never include passwords, tokens, or API keys.',
                    )}
                  </p>
                  <div className="mt-4 grid gap-3 sm:grid-cols-3">
                    <input
                      aria-label="CloudPhone ID"
                      value={tplVmId}
                      onChange={(e) => setTplVmId(e.target.value)}
                      placeholder="#MS-XXXXXX"
                      className="rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3 py-2 font-mono text-xs text-[#111827] dark:border-white/15 dark:bg-white/[0.06] dark:text-white"
                    />
                    <input
                      aria-label={tr('Thời gian xảy ra', 'Occurred at')}
                      value={tplTime}
                      onChange={(e) => setTplTime(e.target.value)}
                      placeholder={tr('Thời gian', 'Timestamp')}
                      className="rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3 py-2 text-xs text-[#111827] dark:border-white/15 dark:bg-white/[0.06] dark:text-white"
                    />
                    <input
                      aria-label={tr('Mã lỗi', 'Error code')}
                      value={tplErrorCode}
                      onChange={(e) => setTplErrorCode(e.target.value)}
                      placeholder={tr('Mã lỗi (vd: MS-VM-001)', 'Error code (e.g. MS-VM-001)')}
                      className="rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3 py-2 font-mono text-xs text-[#111827] dark:border-white/15 dark:bg-white/[0.06] dark:text-white"
                    />
                  </div>
                  <input
                    aria-label={tr('Mô tả ngắn', 'Short description')}
                    value={tplNote}
                    onChange={(e) => setTplNote(e.target.value)}
                    placeholder={tr('Mô tả chi tiết tình trạng bạn gặp phải...', 'Describe the issue in detail...')}
                    className="mt-3 w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3 py-2 text-xs text-[#111827] dark:border-white/15 dark:bg-white/[0.06] dark:text-white"
                  />
                </div>

                <div className="grid gap-4 md:grid-cols-2">
                  {filteredTemplates.map((tpl) => {
                    const subject = tpl.subject.replace('{{VM_ID}}', ctx.vmId);
                    const body = tpl.buildBody(ctx);
                    const isCopied = copiedId === tpl.id;
                    return (
                      <article key={tpl.id} className="moon-card flex flex-col rounded-[24px] p-5">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="font-mono text-[11px] font-semibold text-[#0A66FF]">
                              {tr(`Mẫu #${tpl.number}`, `Template #${tpl.number}`)}
                            </p>
                            <h3 className="mt-0.5 font-display text-base font-semibold text-[#111827] dark:text-white">
                              {tpl.title}
                            </h3>
                            <p className="mt-0.5 text-xs text-[#6B7280] dark:text-slate-400">
                              {tpl.description}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => void copyTemplate(tpl)}
                            className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#111827] px-3 py-1.5 text-[11px] font-medium text-white hover:bg-[#1F2937] dark:bg-[#0A66FF] dark:hover:bg-[#0052D6]"
                          >
                            {isCopied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                            <span>{isCopied ? tr('Đã sao chép', 'Copied') : tr('Sao chép', 'Copy')}</span>
                          </button>
                        </div>
                        <p className="mt-3 rounded-xl bg-[#F5F5F7] px-3 py-2 text-[11px] font-medium text-[#111827] dark:bg-white/[0.05] dark:text-slate-100">
                          {tr('Tiêu đề:', 'Subject:')} {subject}
                        </p>
                        <pre className="mt-2 flex-1 whitespace-pre-wrap rounded-xl bg-[#FAFAFB] p-3 font-sans text-[11px] leading-relaxed text-[#374151] dark:bg-white/[0.03] dark:text-slate-300">
                          {body}
                        </pre>
                      </article>
                    );
                  })}
                </div>
              </section>
            )}

            {filteredArticles.length === 0 && filteredTemplates.length === 0 && (
              <div className="moon-card rounded-[24px] p-10 text-center text-sm text-[#6B7280] dark:text-slate-400">
                {tr(
                  `Không tìm thấy mục nào khớp với "${query}".`,
                  `No results matched "${query}".`,
                )}
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
