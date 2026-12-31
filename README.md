# hatbainay-data

Danh sách bài hát của app hatbainay. App tải `songs.json` từ nhánh `main` mỗi khi mở,
nên sửa ở đây là app có bài mới sau khoảng 5 phút, không cần cài lại.

- **Tự động:** mỗi thứ Hai, GitHub Actions thay link đã chết (đưa thẳng vào `main`) và
  tạo pull request nếu tìm được bài mới.
- **Thêm bằng tay:** thêm bài vào `songs.json`, để `"youtube_id": ""` nếu chưa có link, rồi chạy
  `node crawl.mjs`. Không đổi `id` của bài cũ, vì bài đã lưu ❤️ trong app dựa vào nó.
- **Không muốn một bài bị tìm lại:** thêm tên bài vào `skip_titles`.
- **Báo link hỏng:** tạo issue.
