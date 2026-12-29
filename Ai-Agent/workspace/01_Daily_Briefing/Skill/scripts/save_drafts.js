// 사용법: node save_drafts.js <email.env 경로> <drafts JSON 경로>
// 회신이 필요한 메일의 답장 초안을 받은 메일함(네이버/구글)의 임시보관함에 저장한다. 발송은 하지 않는다.
// drafts 형식: [{ "box": "네이버"|"구글", "to": "받는 주소", "toName": "받는 사람 이름",
//                "subject": "RE: 원래 제목", "inReplyTo": "<원래 Message-ID>", "references": "원래 References",
//                "fromName": "보내는 사람 표시 이름(없으면 빈 문자열)", "body": "초안 본문" }]
// 같은 원본(inReplyTo)으로 이미 초안을 저장했다면 건너뛴다. (state/drafted.json)
const fs = require("fs");
const path = require("path");
const { ImapFlow } = require("imapflow");
const { loadEnv, makeMask } = require("./lib.js");

const [envPath, draftsPath] = process.argv.slice(2);
if (!envPath || !draftsPath) { console.log("사용법: node save_drafts.js <env경로> <drafts경로>"); process.exit(1); }
const env = loadEnv(envPath), mask = makeMask(env);
const drafts = JSON.parse(fs.readFileSync(draftsPath, "utf8"));
const STATE = path.join(__dirname, "state", "drafted.json");
const drafted = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, "utf8")) : {};

const enc = (s) => "=?UTF-8?B?" + Buffer.from(String(s), "utf8").toString("base64") + "?=";
const addr = (name, a) => (name ? enc(name) + " " : "") + "<" + a + ">";
const NOREPLY = /no-?reply|donotreply|do-not-reply|mailer-daemon|발신전용/i;

function buildRaw(d, fromAddr, msgId) {
  const body = String(d.body).replace(/\r?\n/g, "\r\n");
  const b64 = Buffer.from(body, "utf8").toString("base64").replace(/(.{76})/g, "$1\r\n");
  const h = [
    `From: ${addr(d.fromName, fromAddr)}`,
    `To: ${addr(d.toName, d.to)}`,
    `Subject: ${enc(d.subject)}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: ${msgId}`,
  ];
  if (d.inReplyTo) h.push(`In-Reply-To: ${d.inReplyTo}`, `References: ${[d.references, d.inReplyTo].filter(Boolean).join(" ")}`);
  h.push("MIME-Version: 1.0", "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", b64);
  return h.join("\r\n");
}

(async () => {
  if (!drafts.length) { console.log("저장할 답장 초안 없음"); return; }
  let ok = 0, skip = 0, fail = 0;
  for (const P of ["NAVER", "GOOGLE"]) {
    const label = P === "NAVER" ? "네이버" : "구글";
    const mine = drafts.filter((d) => d.box === label);
    if (!mine.length) continue;
    const client = new ImapFlow({ host: env[P + "_IMAP_SERVER"], port: 993, secure: true, auth: { user: env[P + "_EMAIL"], pass: env[P + "_PASSWORD"] }, logger: false });
    try { await client.connect(); }
    catch (e) { fail += mine.length; console.log(`[문제] ${label} 접속 실패: ${mask(e.responseText || e.message)}`); continue; }
    try {
      const boxes = await client.list();
      const box = boxes.find((b) => b.specialUse === "\\Drafts");
      if (!box) { fail += mine.length; console.log(`[문제] ${label} 임시보관함 폴더를 찾지 못함`); continue; }
      for (const d of mine) {
        if (!d.to || NOREPLY.test(d.to)) { skip++; console.log(`건너뜀(받는 주소 없음·발신전용): ${d.subject.slice(0, 40)}`); continue; }
        const key = d.inReplyTo || (d.to + "|" + d.subject);
        if (drafted[key]) { skip++; console.log(`건너뜀(이미 초안 저장됨): ${d.subject.slice(0, 40)}`); continue; }
        const msgId = `<miso-draft-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@miso.local>`;
        try {
          await client.append(box.path, buildRaw(d, env[P + "_EMAIL"], msgId), ["\\Draft", "\\Seen"]);
          await client.mailboxOpen(box.path, { readOnly: true });
          const found = await client.search({ header: { "message-id": msgId } });
          if (found.length) {
            ok++;
            drafted[key] = { box: label, subject: d.subject, savedAt: new Date().toISOString() };
            console.log(`저장: ${label} 임시보관함 | ${d.subject.slice(0, 50)}`);
          } else { fail++; console.log(`[문제] 저장 후 확인 실패: ${d.subject.slice(0, 40)}`); }
        } catch (e) { fail++; console.log(`[문제] ${label} 초안 저장 실패: ${d.subject.slice(0, 40)} (${mask(e.responseText || e.message)})`); }
      }
    } finally { await client.logout().catch(() => {}); }
  }
  fs.mkdirSync(path.dirname(STATE), { recursive: true });
  fs.writeFileSync(STATE, JSON.stringify(drafted, null, 1), "utf8");
  console.log(`답장 초안: 저장 ${ok}건 / 건너뜀 ${skip}건 / 실패 ${fail}건`);
})();
