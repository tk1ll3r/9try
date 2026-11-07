import type { Entrant, TournamentCategory, TournamentMatch } from "./Tournament";

const P = (name: string): Entrant => ({ kind: "player", name });
const W = (match: number): Entrant => ({ kind: "winner", match });
const L = (match: number): Entrant => ({ kind: "loser", match });
const G = (pool: string, place: number): Entrant => ({ kind: "pool", pool, place });
type Row = { n: number; a: Entrant; b: Entrant; pool?: string };
const rows = (round: string, roundOrder: number, games: Row[]): TournamentMatch[] => games.map(game => ({ number: game.n, a: game.a, b: game.b, ...(game.pool ? { pool: game.pool } : {}), round, roundOrder }));
const game = (n: number, a: string | Entrant, b: string | Entrant, pool?: string): Row => ({ n, a: typeof a === "string" ? P(a) : a, b: typeof b === "string" ? P(b) : b, ...(pool ? { pool } : {}) });

export const tournamentCategories: TournamentCategory[] = [
  {
    id: "bd-ms", name: "Cầu lông · Đơn nam", format: "28 trận · Loại trực tiếp",
    matches: [
      ...rows("Vòng 1", 0, [
        game(1, "Trương Bảo Duy", "Nguyễn Quốc Nguyên"), game(2, "Phan Phước Toàn", "Nguyễn Nam Trung"),
        game(3, "Đỗ Văn Đức Đạt", "Nguyễn Hữu Thọ"), game(4, "Nguyễn Hữu Đạt", "Nguyễn Hữu Nghĩa"),
        game(5, "Lê Văn Ni", "Nguyễn Võ Song Toàn"), game(6, "Nguyễn Hồng Đức", "Nguyễn Thái Sơn"),
        game(7, "Phan Hữu Nhân", "Dương Văn Súa"), game(8, "Bùi Trung Kiên", "Lê Quang Huy"),
        game(9, "Lê Văn Huy", "Nguyễn Quang Thụy"), game(10, "Bùi Thiên Triệu", "Lê Thanh Sang"),
        game(11, "Đoàn Trí Khoa", "Nguyễn Trung Minh Phát"), game(12, "Phan Gia Khánh", "Nguyễn Hữu Thời"),
        game(13, "Nguyễn Văn Thương", "Hồ Quang Chí Mỹ"),
      ]),
      ...rows("Vòng 1/8", 1, [game(14, "Nguyễn Thanh Liêm", W(1)), game(15, W(2), W(3)), game(16, W(4), W(5)), game(17, W(6), W(7)), game(18, "Nguyễn Như Thuật", W(8)), game(19, W(9), W(10)), game(20, "Trương Lê Bình Thuận", W(11)), game(21, W(12), W(13))]),
      ...rows("Tứ kết", 2, [game(22, W(14), W(15)), game(23, W(16), W(17)), game(24, W(18), W(19)), game(25, W(20), W(21))]),
      ...rows("Bán kết", 3, [game(26, W(22), W(23)), game(27, W(24), W(25))]),
      ...rows("Chung kết", 4, [game(28, W(26), W(27))]),
    ],
  },
  {
    id: "bd-ws", name: "Cầu lông · Đơn nữ", format: "21 trận · Loại trực tiếp",
    matches: [
      ...rows("Vòng 1", 0, [game(1, "Lê Huỳnh Ngọc Phượng", "Chạch Tường Vy"), game(2, "Nguyễn Phạm Yến Như", "Đinh Thị Khánh Linh"), game(3, "Phạm Thạch An Khánh", "Nguyễn Thị Nhật Anh"), game(4, "Trương Như Ý", "Trần Thị Ngọc Trâm"), game(5, "Vũ Thị Hiếu", "Huỳnh Thị Thảo Vy"), game(6, "Châu Huệ Mẫn", "Nguyễn Thảo Vy")]),
      ...rows("Vòng 1/8", 1, [game(7, "Võ Trúc Quỳnh", W(1)), game(8, "Trịnh Thị Thu Sương", "Trương Hồ Bảo Ngọc"), game(9, "Phạm Thị Thanh", W(2)), game(10, "Bùi Thị Thủy Tiên", W(3)), game(11, "Phạm Lê Ngọc Mỹ", W(4)), game(12, "Nguyễn Ngọc Thanh Tuyền", "Võ Thị Thanh Nhàn"), game(13, "Nguyễn Bá Minh Vy", W(5)), game(14, "Nguyễn Kiều Nhung", W(6))]),
      ...rows("Tứ kết", 2, [game(15, W(7), W(8)), game(16, W(9), W(10)), game(17, W(11), W(12)), game(18, W(13), W(14))]),
      ...rows("Bán kết", 3, [game(19, W(15), W(16)), game(20, W(17), W(18))]),
      ...rows("Chung kết", 4, [game(21, W(19), W(20))]),
    ],
  },
  {
    id: "bd-md", name: "Cầu lông · Đôi nam", format: "18 trận · Có tranh hạng ba",
    matches: [
      ...rows("Vòng 1", 0, [game(1, "P301", "Pé dâu và anh Hạt dẻ"), game(2, "K68", "Búp măng non")]),
      ...rows("Vòng 1/8", 1, [game(3, "315QT", W(1)), game(4, "Trần Tuấn Khanh - Huỳnh Hữu Nghĩa", "Dưỡng sinh"), game(5, "T&T", "P315"), game(6, "TRUNGKY", "(NH4)2HPO4 0.01M"), game(7, "PĐ", W(2)), game(8, "Cơm Xiên Nướng", "K55"), game(9, "Newbie", "016"), game(10, "Đẹp trai dai dáng", "301")]),
      ...rows("Tứ kết", 2, [game(11, W(3), W(4)), game(12, W(5), W(6)), game(13, W(7), W(8)), game(14, W(9), W(10))]),
      ...rows("Bán kết", 3, [game(15, W(11), W(12)), game(16, W(13), W(14))]),
      ...rows("Tranh hạng Ba", 4, [game(17, L(15), L(16))]),
      ...rows("Chung kết", 5, [game(18, W(15), W(16))]),
    ],
  },
  {
    id: "bd-wd", name: "Cầu lông · Đôi nữ", format: "15 trận · Loại trực tiếp",
    matches: [
      ...rows("Vòng 1/8", 0, [game(1, "khó thở", "Trâu nhéo"), game(2, "Hội đồng len", "Badgirl"), game(3, "Mẹ già con trẻ", "những chú chó cứu hộ"), game(4, "HY HY", "LV"), game(5, "Hoa Ngọc", "Hải Chị Hải Em"), game(6, "Cựu sinh viên", "Con chuột dũng mãnh"), game(7, "Ri Răng Rứa", "HUYỀN THOẠI SỐNG"), game(8, "Dzàng", "Người già 109")]),
      ...rows("Tứ kết", 1, [game(9, W(1), W(2)), game(10, W(3), W(4)), game(11, W(5), W(6)), game(12, W(7), W(8))]),
      ...rows("Bán kết", 2, [game(13, W(9), W(10)), game(14, W(11), W(12))]),
      ...rows("Chung kết", 3, [game(15, W(13), W(14))]),
    ],
  },
  {
    id: "bd-xd", name: "Cầu lông · Đôi nam nữ", format: "13 trận · Loại trực tiếp",
    matches: [
      ...rows("Vòng 1/8", 0, [game(1, "hcv", "Biện chứng duy vật"), game(2, "K110", "K57"), game(3, "Dzàng", "k55"), game(4, "K56", "KHÔNG NGÁN MỘT AI"), game(5, "Thần hủy diệt", "Phatnhi"), game(6, "Chồng ghét vợ lây", "nbkers")]),
      ...rows("Tứ kết", 1, [game(7, "DUOPLE TẠ", W(1)), game(8, W(2), W(3)), game(9, "K75", W(4)), game(10, W(5), W(6))]),
      ...rows("Bán kết", 2, [game(11, W(7), W(8)), game(12, W(9), W(10))]),
      ...rows("Chung kết", 3, [game(13, W(11), W(12))]),
    ],
  },
  {
    id: "tt-men", name: "Bóng bàn · Nam", format: "25 trận · Vòng bảng + loại trực tiếp",
    pools: [
      { id: "A", entrants: ["Nguyễn Văn Thương", "Brendan", "Lê Công Phúc"] },
      { id: "B", entrants: ["Huỳnh Phúc Quang Tú", "Nguyễn Quốc Kiệt", "Trần Trung Toàn"] },
      { id: "C", entrants: ["Dương Trần Anh Tú", "Nguyễn Bá Việt Tuấn", "Đỗ Văn Đức Đạt", "Nguyễn Phúc Hậu"] },
      { id: "D", entrants: ["Nguyễn Nam Trung", "Nguyễn Quốc Nguyên", "Nguyễn Mạnh Toàn", "Nguyễn Võ Song Toàn"] },
    ],
    matches: [
      ...rows("Lượt 1", 0, [game(1, "Brendan", "Lê Công Phúc", "A"), game(2, "Nguyễn Quốc Kiệt", "Trần Trung Toàn", "B"), game(3, "Dương Trần Anh Tú", "Nguyễn Phúc Hậu", "C"), game(4, "Nguyễn Bá Việt Tuấn", "Đỗ Văn Đức Đạt", "C"), game(5, "Nguyễn Nam Trung", "Nguyễn Võ Song Toàn", "D"), game(6, "Nguyễn Quốc Nguyên", "Nguyễn Mạnh Toàn", "D")]),
      ...rows("Lượt 2", 1, [game(7, "Lê Công Phúc", "Nguyễn Văn Thương", "A"), game(8, "Trần Trung Toàn", "Huỳnh Phúc Quang Tú", "B"), game(9, "Dương Trần Anh Tú", "Nguyễn Bá Việt Tuấn", "C"), game(10, "Đỗ Văn Đức Đạt", "Nguyễn Phúc Hậu", "C"), game(11, "Nguyễn Mạnh Toàn", "Nguyễn Nam Trung", "D"), game(12, "Nguyễn Võ Song Toàn", "Nguyễn Quốc Nguyên", "D")]),
      ...rows("Lượt 3", 2, [game(13, "Nguyễn Văn Thương", "Brendan", "A"), game(14, "Huỳnh Phúc Quang Tú", "Nguyễn Quốc Kiệt", "B"), game(15, "Đỗ Văn Đức Đạt", "Dương Trần Anh Tú", "C"), game(16, "Nguyễn Phúc Hậu", "Nguyễn Bá Việt Tuấn", "C"), game(17, "Nguyễn Nam Trung", "Nguyễn Quốc Nguyên", "D"), game(18, "Nguyễn Mạnh Toàn", "Nguyễn Võ Song Toàn", "D")]),
      ...rows("Tứ kết", 3, [game(19, G("A", 1), G("B", 2)), game(20, G("C", 1), G("D", 2)), game(21, G("B", 1), G("A", 2)), game(22, G("D", 1), G("C", 2))]),
      ...rows("Bán kết", 4, [game(23, W(19), W(20)), game(24, W(21), W(22))]),
      ...rows("Chung kết", 5, [game(25, W(23), W(24))]),
    ],
  },
  {
    id: "tt-women", name: "Bóng bàn · Nữ", format: "14 trận · Vòng bảng + loại trực tiếp",
    pools: [
      { id: "A", entrants: ["Nguyễn Ngọc Thanh Tuyền", "Lê Thị Như Quỳnh", "Dương Thị Tú Yến"] },
      { id: "B", entrants: ["Lê Thị Triều Mến", "Huỳnh Thanh Tuyền", "Dương Khả Vân"] },
      { id: "C", entrants: ["Trần Thị Kim Hồng", "Nguyễn Bá Minh Vy", "Châu Huệ Mẫn"] },
    ],
    matches: [
      ...rows("Lượt 1", 0, [game(1, "Lê Thị Như Quỳnh", "Dương Thị Tú Yến", "A"), game(2, "Huỳnh Thanh Tuyền", "Dương Khả Vân", "B"), game(3, "Nguyễn Bá Minh Vy", "Châu Huệ Mẫn", "C")]),
      ...rows("Lượt 2", 1, [game(4, "Dương Thị Tú Yến", "Nguyễn Ngọc Thanh Tuyền", "A"), game(5, "Dương Khả Vân", "Lê Thị Triều Mến", "B"), game(6, "Châu Huệ Mẫn", "Trần Thị Kim Hồng", "C")]),
      ...rows("Lượt 3", 2, [game(7, "Nguyễn Ngọc Thanh Tuyền", "Lê Thị Như Quỳnh", "A"), game(8, "Lê Thị Triều Mến", "Huỳnh Thanh Tuyền", "B"), game(9, "Trần Thị Kim Hồng", "Nguyễn Bá Minh Vy", "C")]),
      ...rows("Tứ kết", 3, [game(10, G("C", 2), G("B", 2)), game(11, G("C", 1), G("A", 2))]),
      ...rows("Bán kết", 4, [game(12, G("A", 1), W(10)), game(13, G("B", 1), W(11))]),
      ...rows("Chung kết", 5, [game(14, W(12), W(13))]),
    ],
  },
];
