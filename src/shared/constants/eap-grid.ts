/**
 * Lưới EAP đều bất biến (SRS 4.3, DC-26, Quyết định #101, D-05):
 * 41 điểm θ ∈ [-4, +4], bước 0,2 — tổng Riemann đều (mọi điểm cùng trọng số), KHÔNG phải Gaussian–Hermite.
 * Không đọc từ env/config để tránh lệch thuật toán đã chốt.
 */
export const EAP_GRID_MIN = -4;
export const EAP_GRID_MAX = 4;
export const EAP_GRID_POINTS = 41;
