import type { TermsDocument } from '../src/shared/types.js';

export const DEFAULT_TERMS_DOCUMENT: TermsDocument = {
  version: '1.1.0',
  updatedAt: '2026-12-27T00:00:00.000Z',
  title: 'Điều khoản & Chính sách Moon Studio CloudPhone',
  sections: [
    {
      id: 'terms-of-use',
      title: '1. Điều khoản sử dụng & Hành vi bị nghiêm cấm',
      body: `Khi tạo tài khoản và sử dụng Moon Studio CloudPhone, bạn đồng ý tuân thủ pháp luật hiện hành và không thực hiện bất kỳ hành vi nào sau đây:
• Đào tiền điện tử (crypto mining) hoặc chạy tác vụ gây tiêu hao tài nguyên bất thường.
• Tạo tài khoản ảo hàng loạt hoặc gian lận giới hạn quota.
• Quét cổng (port scanning), quét mạng trái phép hoặc tấn công mạng (DDoS, khai thác lỗ hổng).
• Phát tán mã độc, phần mềm gián điệp, phishing hoặc spam.
• Gây quá tải hệ thống hoặc vượt quá giới hạn CPU, RAM, lưu trữ được cấp.
• Thực hiện hành vi vi phạm pháp luật hoặc cố tình né tránh hệ thống chống lạm dụng của dịch vụ khác.

Lưu ý: Nền tảng không cấm việc cài đặt ứng dụng APK hợp pháp hoặc quản trị, kiểm thử Android thông thường trên CloudPhone của bạn.`,
    },
    {
      id: 'privacy',
      title: '2. Chính sách quyền riêng tư',
      body: 'Chúng tôi chỉ thu thập thông tin cần thiết để vận hành tài khoản và dịch vụ: tên hiển thị, tên @, địa chỉ Gmail (nếu bạn liên kết), nhật ký kỹ thuật máy ảo và trạng thái phiên đăng nhập. Mật khẩu luôn được băm an toàn bằng salt ngẫu nhiên. Dữ liệu Camera và Microphone chỉ được truyền trực tiếp khi bạn chủ động cấp quyền và không được ghi âm hay lưu trữ ngoài mục đích sử dụng trực tiếp.',
    },
    {
      id: 'data-storage',
      title: '3. Chính sách lưu trữ dữ liệu',
      body: 'Mỗi máy CloudPhone có vùng lưu trữ tệp riêng được cô lập. Dữ liệu có thể bị ảnh hưởng khi máy chủ gặp sự cố nếu chưa có bản sao lưu. Bạn nên chủ động tải về các tệp quan trọng.',
    },
    {
      id: 'guest-policy',
      title: '4. Chính sách tài khoản khách',
      body: 'Người dùng có thể tạo tài khoản khách mà không liên kết email. Tài khoản khách chưa liên kết Gmail sau 30 ngày có thể bị tự động xóa cùng toàn bộ dữ liệu và máy ảo thuộc tài khoản đó. Bạn có thể liên kết Gmail bất kỳ lúc nào tại Cài đặt → Bảo mật → Liên kết Gmail.',
    },
    {
      id: 'account-deletion',
      title: '5. Chính sách xóa tài khoản',
      body: 'Bạn có quyền tự xóa tài khoản trong Cài đặt → Tài khoản sau khi xác nhận mật khẩu. Khi xóa, toàn bộ máy ảo, tệp lưu trữ, nhật ký và phiên đăng nhập liên quan sẽ bị xóa vĩnh viễn.',
    },
    {
      id: 'cloudphone-policy',
      title: '6. Chính sách CloudPhone & Android',
      body: 'Moon Studio CloudPhone cung cấp máy điện thoại Android 15 (AOSP) với hồ sơ hiển thị phong cách Google Pixel. Chúng tôi không quảng cáo hoặc tuyên bố đây là firmware Google Pixel độc quyền chính thức.',
    },
    {
      id: 'resource-policy',
      title: '7. Chính sách sử dụng tài nguyên',
      body: 'Mỗi tài khoản mặc định được tạo tối đa 3 máy CloudPhone với giới hạn CPU, RAM và dung lượng ổ đĩa do hệ thống quy định nhằm đảm bảo tính ổn định chung. Quản trị viên có thể điều chỉnh giới hạn tài nguyên cho từng tài khoản khi cần thiết.',
    },
    {
      id: 'security-policy',
      title: '8. Chính sách bảo mật',
      body: 'Người dùng chịu trách nhiệm bảo vệ mật khẩu và thiết bị đăng nhập của mình. Không chia sẻ phiên đăng nhập hoặc khóa bảo mật cho người khác. Nếu nghi ngờ truy cập trái phép, hãy đổi mật khẩu và đăng xuất khỏi các phiên khác trong Cài đặt → Bảo mật.',
    },
    {
      id: 'support-policy',
      title: '9. Chính sách hỗ trợ',
      body: 'Yêu cầu hỗ trợ có thể gửi qua Support Ticket trực tiếp trên website hoặc qua email thienanaccphu12@gmail.com. Thời gian phản hồi email dự kiến khoảng 7–30 ngày và trong một số trường hợp có thể kéo dài đến 3 tháng (không phải cam kết cố định).',
    },
    {
      id: 'root-apk-policy',
      title: '10. Quy định sử dụng Root và APK',
      body: 'Bạn hoàn toàn chịu trách nhiệm đối với mọi tệp APK, ứng dụng và dữ liệu cài đặt trên CloudPhone của mình. Hệ thống tự kiểm tra cấu trúc tệp APK hợp lệ và từ chối tệp Windows EXE ngụy trang để bảo vệ máy ảo.',
    },
    {
      id: 'abuse-suspension-appeal',
      title: '11. Phát hiện lạm dụng, Tạm khóa & Kháng cáo',
      body: `Moon Studio không tự động kết luận vi phạm chỉ dựa trên một dấu hiệu đơn lẻ. Mọi quyết định xử lý vi phạm đều cần bằng chứng và nhật ký ghi nhận rõ ràng.

Các mức tạm khóa tài khoản có thể áp dụng: 24 giờ, 48 giờ, 72 giờ, 7 ngày, 15 ngày hoặc 30 ngày.

Quyền kháng cáo: Nếu tài khoản của bạn bị tạm khóa và bạn cho rằng có nhầm lẫn, bạn có quyền gửi đơn kháng cáo trực tiếp ngay tại màn hình đăng nhập hoặc qua email thienanaccphu12@gmail.com kèm mã tài khoản và giải thích chi tiết. Quản trị viên sẽ xem xét bằng chứng và phản hồi kết quả.`,
    },
  ],
};
