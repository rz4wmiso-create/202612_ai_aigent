// 공통 함수: email.env 읽기, 비밀값 가리기, 노션 헤더, 말머리 분리, 한국 시간 변환
const fs = require("fs");

function loadEnv(envPath) {
  const env = {};
  for (let line of fs.readFileSync(envPath, "utf8").replace(/^\uFEFF/, "").split(/\r?\n/)) {
    line = line.trim();
    if (!line || line.startsWith("#") || !line.includes("=")) continue;
    const i = line.indexOf("=");
    let v = line.slice(i + 1).trim();
    if (v.length >= 2 && v[0] === v.at(-1) && `"'`.includes(v[0])) v = v.slice(1, -1);
    env[line.slice(0, i).trim()] = v;
  }
  return env;
}

// 계정·비밀번호·토큰이 출력에 섞이지 않도록 가림
function makeMask(env) {
  const secrets = ["NAVER_EMAIL", "NAVER_PASSWORD", "GOOGLE_EMAIL", "GOOGLE_PASSWORD", "NOTION_TOKEN"]
    .map((k) => env[k]).filter(Boolean);
  return (s) => { s = String(s); for (const x of secrets) s = s.split(x).join("[비공개]"); return s; };
}

function notionConfig(env) {
  const id = ((env.NOTION_DATABASE_ID || "").match(/[0-9a-f]{32}/i) || [])[0];
  return {
    id,
    H: { Authorization: "Bearer " + env.NOTION_TOKEN, "Notion-Version": "2022-06-28", "Content-Type": "application/json" },
  };
}

// "[긴급] 제목" 또는 "공지] 제목" → { tag: "긴급", rest: "제목" }
function splitPrefix(t) {
  const m = t.match(/^\s*\[([^\]]+)\]\s*/) || t.match(/^\s*([^\[\]\s]{1,6})\]\s*/);
  return m ? { tag: m[1].trim(), rest: t.slice(m[0].length).trim() } : { tag: null, rest: t.trim() };
}

// Date → "YYYY-MM-DD HH:mm" (한국 시간)
function kst(d) {
  return new Date(d).toLocaleString("sv-SE", { timeZone: "Asia/Seoul" }).slice(0, 16);
}

// 노션 DB에서 기간 내 기존 항목 키(말머리 뺀 제목|수신 분) 목록
async function existingKeys(cfg, fromDate, mask) {
  const keys = new Set();
  let cursor;
  do {
    const r = await fetch(`https://api.notion.com/v1/databases/${cfg.id}/query`, {
      method: "POST", headers: cfg.H,
      body: JSON.stringify({ page_size: 100, start_cursor: cursor, filter: { property: "날짜", date: { on_or_after: fromDate.toISOString() } } }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error("노션 조회 실패: " + mask(j.message));
    for (const p of j.results) {
      const title = (p.properties["제목"].title || []).map((x) => x.plain_text).join("");
      const start = (p.properties["날짜"].date || {}).start;
      if (start) keys.add(splitPrefix(title).rest + "|" + kst(start));
    }
    cursor = j.has_more ? j.next_cursor : undefined;
  } while (cursor);
  return keys;
}

module.exports = { loadEnv, makeMask, notionConfig, splitPrefix, kst, existingKeys };
