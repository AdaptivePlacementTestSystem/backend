# Hợp đồng OpenAPI

Chạy `npm run openapi:generate` để tái sinh `openapi.json` và inventory từ các controller đã build. CI đối chiếu hai tệp đã commit, kiểm tra coverage và các thay đổi có thể phá hợp đồng.

Endpoint chưa hoàn thiện contract được khai báo trong `openapi-coverage-debt.json` bằng object `{ "method": "GET", "path": "/api/v1/...", "reason": "..." }`. CI từ chối endpoint thiếu khai báo, nợ trùng, thiếu lý do và nợ đã lỗi thời. Khi hoàn thiện contract, xóa mục nợ tương ứng và tái sinh snapshot. Danh sách ban đầu rỗng. Mỗi endpoint bổ sung vẫn cần review DTO, quyền và hành vi runtime; xuất hiện trong Swagger không chứng minh contract đúng.

Hiện tại `openapi.json` đã hoàn thiện đầy đủ 97 thao tác trên nhánh `develop`/`main` (bao gồm quản trị kỳ thi `/exam-rounds`, import danh sách, ngân hàng câu hỏi phân trang `/items`, sinh/duyệt câu hỏi AI 2 vòng, CAT Engine, xuất PDF hồ sơ năng lực và gửi email tư vấn học thuật).
