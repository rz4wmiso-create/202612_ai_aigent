// 사용법: node fetch_unrecorded.js <email.env 경로> <결과 JSON 저장 경로> [기록이 없을 때 조회 일수=3]
// 마지막으로 읽은 메일(state/last_read.json) 이후 ~ 실행 시각까지 네이버·구글 받은편지함을 읽기 전용으로 조회하고,
// 노션 DB에 아직 기록되지 않은 메일만 결과 JSON에 저장한다. 계정 정보는 출력하지 않는다.
// 마지막 읽은 시각 기록이 없으면 최근 N일(오늘 포함)을 조회한다. 기록 갱신은 finish.js가 한다.
const fs = require("fs");
const { ImapFlow } = require("imapflow");
const { simpleParser } = require("mailparser");
const path = require("path");
const { loadEnv, makeMask, notionConfig, splitPrefix, kst, existingKeys } = require("./lib.js");
const STATE = path.join(__dirname, "state", "last_read.json");

const [envPath, outPath, daysArg] = process.argv.slice(2);
if (!envPath || !outPath) { console.log("사용법: node fetch_unrecorded.js <env경로> <결과JSON경로> [일수]"); process.exit(1); }
const env = loadEnv(envPath), mask = makeMask(env), cfg = notionConfig(env);
const days = Math.max(1, parseInt(daysArg || "3", 10));

let lastReadAt = null;
if (fs.existsSync(STATE)) {
  try { lastReadAt = new Date(JSON.parse(fs.readFileSync(STATE, "utf8")).lastReadAt); if (isNaN(lastReadAt)) lastReadAt = null; }
  catch { lastReadAt = null; }
}
const todayKst = kst(new Date()).slice(0, 10);
const windowStart = lastReadAt || new Date(new Date(todayKst + "T00:00:00+09:00").getTime() - (days - 1) * 86400000);
const windowEnd = new Date();

async function readBox(P) {
  const client = new ImapFlow({
    host: env[P + "_IMAP_SERVER"], port: 993, secure: true,
    auth: { user: env[P + "_EMAIL"], pass: env[P + "_PASSWORD"] }, logger: false,
  });
  await client.connect();
  const out = [];
  try {
    await client.mailboxOpen("INBOX", { readOnly: true }); // 읽음 표시 등 상태 변경 없음
    const uids = await client.search({ since: windowStart }, { uid: true });
    for await (const msg of client.fetch(uids, { uid: true, source: true, internalDate: true }, { uid: true })) {
      const p = await simpleParser(msg.source);
      const recv = msg.internalDate || p.date;
      if (!recv || (lastReadAt ? recv <= windowStart : recv < windowStart) || recv > windowEnd) continue;
      let text = p.text || "";
      if (!text && p.html) text = p.html.replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ");
      text = text.replace(/\r/g, "").replace(/<!--[\s\S]*?-->/g, "").replace(/https?:\/\/\S{60,}/g, "[링크]")
        .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim().slice(0, 3000);
      out.push({
        box: P === "NAVER" ? "네이버" : "구글",
        date: kst(recv),
        recvIso: new Date(recv).toISOString(),
        from: p.from ? p.from.value.map((a) => (a.name ? a.name + " " : "") + "<" + a.address + ">").join(", ") : "",
        subject: p.subject || "(제목 없음)",
        messageId: p.messageId || "",
        references: [].concat(p.references || []).join(" "),
        fromAddress: p.from && p.from.value[0] ? p.from.value[0].address : "",
        fromName: p.from && p.from.value[0] ? p.from.value[0].name || "" : "",
        replyTo: p.replyTo && p.replyTo.value[0] ? p.replyTo.value[0].address : "",
        attach: (p.attachments || []).map((a) => a.filename).filter(Boolean),
        unsubscribe: !!p.headers.get("list-unsubscribe"),
        body: text,
      });
    }
  } finally {
    await client.logout().catch(() => {});
  }
  return out;
}

(async () => {
  let keys;
  try { keys = await existingKeys(cfg, windowStart, mask); }
  catch (e) { console.log("[문제] " + e.message); process.exit(1); }

  const all = [], errors = [];
  for (const P of ["NAVER", "GOOGLE"]) {
    try { all.push(...(await readBox(P))); }
    catch (e) { errors.push((P === "NAVER" ? "네이버" : "구글") + " 접속 실패: " + mask(e.responseText || e.message)); }
  }
  all.sort((a, b) => a.date.localeCompare(b.date));
  const unrecorded = all.filter((m) => !keys.has(splitPrefix(m.subject).rest + "|" + m.date));

  const newest = all.length ? all.map((m) => m.recvIso).sort().at(-1) : null;
  const result = {
    basis: lastReadAt ? "마지막으로 읽은 메일 이후" : `기록 없음 → 최근 ${days}일`,
    window: { from: kst(windowStart), to: kst(windowEnd), runAt: windowEnd.toISOString() },
    newestReadAt: newest,
    period: unrecorded.length ? { firstUnrecorded: unrecorded[0].date, to: kst(windowEnd) } : null,
    counts: { fetched: all.length, alreadyInNotion: all.length - unrecorded.length, unrecorded: unrecorded.length },
    errors,
    mails: unrecorded,
  };
  fs.writeFileSync(outPath, mask(JSON.stringify(result, null, 1)), "utf8");

  console.log(`조회 기준: ${result.basis}`);
  console.log(`조회 범위: ${result.window.from} ~ ${result.window.to}`);
  console.log(`조회 ${all.length}통 / 노션에 이미 있음 ${result.counts.alreadyInNotion}통 / 미기록 ${unrecorded.length}통`);
  if (result.period) console.log(`정리 대상 기간: ${result.period.firstUnrecorded} ~ ${result.period.to}`);
  for (const e of errors) console.log("[문제] " + e);
  for (const m of unrecorded) console.log(`  ${m.box} | ${m.date} | ${mask(m.from.replace(/<.*>/, "").trim() || m.from)} | ${m.subject.slice(0, 70)}`);
})();
