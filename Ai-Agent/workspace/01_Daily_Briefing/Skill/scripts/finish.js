// 사용법: node finish.js <fetch 결과 JSON 경로> [--no-mark]
// 정상 완료 시: 이번에 읽은 메일 중 가장 늦은 수신 시각을 state/last_read.json에 저장하고 임시 파일을 지운다.
// --no-mark: 문제가 생긴 회차. 마지막 읽은 시각은 그대로 두고(다음 회차에 다시 읽음) 임시 파일만 지운다.
const fs = require("fs");
const path = require("path");
const { kst } = require("./lib.js");

const [resultPath, flag] = process.argv.slice(2);
const noMark = flag === "--no-mark";
const STATE_DIR = path.join(__dirname, "state");
const STATE = path.join(STATE_DIR, "last_read.json");
const TMP = path.join(__dirname, "tmp");

let result = null;
if (resultPath && fs.existsSync(resultPath)) {
  try { result = JSON.parse(fs.readFileSync(resultPath, "utf8")); } catch { result = null; }
}

if (!noMark) {
  if (!result) {
    console.log("[문제] 조회 결과 파일을 읽을 수 없어 마지막 읽은 시각을 저장하지 않음");
  } else if (result.errors && result.errors.length) {
    console.log("[문제] 메일함 접속 오류가 있어 마지막 읽은 시각을 저장하지 않음 (다음 회차에 다시 읽음)");
  } else if (result.newestReadAt) {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    fs.writeFileSync(STATE, JSON.stringify({ lastReadAt: result.newestReadAt, updatedAt: new Date().toISOString() }, null, 1), "utf8");
    console.log("마지막 읽은 메일 시각 저장: " + kst(result.newestReadAt));
  } else {
    console.log("새로 읽은 메일 없음: 마지막 읽은 시각 유지");
  }
} else {
  console.log("문제 회차: 마지막 읽은 시각 유지");
}

// 임시 폴더의 메일 내용 파일 삭제
let removed = 0;
if (fs.existsSync(TMP)) {
  for (const f of fs.readdirSync(TMP)) {
    if (f.endsWith(".json")) { fs.unlinkSync(path.join(TMP, f)); removed++; }
  }
}
console.log(`임시 파일 삭제: ${removed}개`);
