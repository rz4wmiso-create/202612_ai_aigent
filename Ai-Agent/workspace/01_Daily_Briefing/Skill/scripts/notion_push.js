// 사용법: node notion_push.js <email.env 경로> <rows JSON 경로>
// rows 형식: [{ "d": "YYYY-MM-DD HH:mm", "s": "원래 메일 제목", "f": "발신자", "co": "회사명 또는 빈 문자열", "c": "내용 요약" }]
// 노션에는 새 항목 추가만 한다. 같은 제목(말머리 제외)+수신 분 항목이 있으면 건너뛴다.
const fs = require("fs");
const { loadEnv, makeMask, notionConfig, splitPrefix, existingKeys } = require("./lib.js");

const [envPath, rowsPath] = process.argv.slice(2);
if (!envPath || !rowsPath) { console.log("사용법: node notion_push.js <env경로> <rows경로>"); process.exit(1); }
const env = loadEnv(envPath), mask = makeMask(env), cfg = notionConfig(env);
const rows = JSON.parse(fs.readFileSync(rowsPath, "utf8"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const txt = (s) => [{ type: "text", text: { content: String(s).slice(0, 1990) } }];

(async () => {
  if (!rows.length) { console.log("기록할 항목 없음"); return; }
  // DB 속성 확인
  const dbr = await fetch("https://api.notion.com/v1/databases/" + cfg.id, { headers: cfg.H });
  const db = await dbr.json();
  if (!dbr.ok) { console.log("[문제] 노션 DB 조회 실패: " + mask(db.message)); process.exit(1); }
  const need = { "중요도": "select", "제목": "title", "발신자": "rich_text", "회사명": "rich_text", "날짜": "date", "내용 요약": "rich_text" };
  const bad = Object.entries(need).filter(([k, t]) => !db.properties[k] || db.properties[k].type !== t).map(([k]) => k);
  if (bad.length) { console.log("[문제] 노션 DB 속성이 규칙과 다름: " + bad.join(", ") + " → 기록 중단"); process.exit(1); }

  const minDate = new Date(rows.map((r) => r.d).sort()[0].replace(" ", "T") + ":00+09:00");
  const keys = await existingKeys(cfg, minDate, mask);
  let ok = 0, skip = 0, fail = 0;
  const added = [];
  for (const row of rows) {
    const { tag, rest } = splitPrefix(row.s);
    const key = rest + "|" + row.d;
    if (keys.has(key)) { skip++; continue; }
    const props = {
      "중요도": { select: tag ? { name: tag } : null },
      "제목": { title: txt(rest) },
      "발신자": { rich_text: txt(row.f) },
      "회사명": { rich_text: row.co ? txt(row.co) : [] },
      "날짜": { date: { start: row.d.replace(" ", "T") + ":00.000+09:00" } },
      "내용 요약": { rich_text: txt(row.c) },
    };
    const r = await fetch("https://api.notion.com/v1/pages", { method: "POST", headers: cfg.H, body: JSON.stringify({ parent: { database_id: cfg.id }, properties: props }) });
    if (r.ok) { ok++; added.push(key); keys.add(key); }
    else { fail++; const j = await r.json(); console.log(`[문제] 기록 실패: ${row.d} ${rest.slice(0, 30)} (${r.status} ${mask(j.message)})`); }
    await sleep(350);
  }
  // 기록 확인
  const after = await existingKeys(cfg, minDate, mask);
  const missing = added.filter((k) => !after.has(k)).length;
  console.log(`노션 기록: 신규 ${ok}건 / 중복 건너뜀 ${skip}건 / 실패 ${fail}건 / 확인 누락 ${missing}건`);
})();
