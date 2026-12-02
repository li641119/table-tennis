'use strict';
/**
 * 每晚寄出「隔天上課」的 Email 提醒。由 GitHub Actions 排程執行
 * （見 .github/workflows/lesson-reminder.yml）。
 *
 * 環境變數（都存在 GitHub 的 Secrets，不要寫進程式，也不要貼到聊天）：
 *   FIREBASE_SERVICE_ACCOUNT  Firebase 服務帳戶金鑰（JSON 全文，唯讀就夠）
 *   GMAIL_USER                寄件的 Gmail
 *   GMAIL_APP_PASSWORD        Gmail 的「應用程式密碼」
 * 可選：
 *   MODE         dry-run（預設，不寄給學生）｜test（全部寄給教練自己）｜send（正式寄出）
 *   TARGET_DATE  要提醒哪一天（例如 2026-11-23 或 11/23）；留空時：
 *                排程自動執行 → 依「原本該寄的那個晚上」算隔天（見 scheduledTarget）；
 *                手動執行 → 明天（台北時間）
 *   SITE_URL     信裡的網站連結；留空會用 GITHUB_REPOSITORY 自動組出來
 *   SUMMARY_TO   摘要信寄給誰；留空＝GMAIL_USER
 *   AS_SCHEDULED true＝用「自動排程」的方式算日期（給外部排程網站用；手動測試請不要設）
 *
 * 注意：GitHub 公開專案的執行紀錄是公開的，所以紀錄裡只放數量，
 *       不放學生姓名與 Email；詳細名單寄到教練自己的信箱。
 */

const TZ = 'Asia/Taipei';
const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

// 姓名括號前面的部分就是同一個學生：Marvin(個別)、Marvin（團體）都是 Marvin
// （規則與網站的 baseStudentName 相同）
function baseName(name) {
    const original = String(name ?? '').trim();
    let n = original;
    let prev;
    do {
        prev = n;
        n = n.replace(/\s*[\(（][^\)）]*[\)）]\s*$/, '').trim();
    } while (n !== prev);
    return n || original;
}

// 台北時間的「今天」（YYYY-MM-DD）
function taipeiToday(now = new Date()) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

// 手動執行時，日期可以寫成 2026-11-23、2026/11/23、11/23、11-23（沒寫年份就用今年）。
// 留空回傳空字串；看不懂或不是真的日期（例如 2/30）回傳 null。
// 台北時間現在幾點幾分（HH:MM）
function taipeiClock(now = new Date()) {
    return new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(now);
}

// 「9:00」「09:00」都轉成「09:00」，才能直接比大小
function normTime(t) {
    const m = String(t ?? '').match(/^(\d{1,2}):(\d{2})/);
    return m ? `${m[1].padStart(2, '0')}:${m[2]}` : '';
}

// 排程自動執行時，要提醒哪一天的課。
// 原本是「台北時間 D 日 21:00 寄出 D+1 的課」。GitHub 的免費排程可能晚很多小時才執行，
// 所以不能用「實際執行時間」算明天（晚過午夜就會錯一天：漏掉一天、又重複寄隔天）；
// 改成把執行時間往前推 21 小時，取得原本該寄的那個晚上 D，再取 D+1。
//
// 「提早 30 分鐘」的寬容：外部排程網站或電腦時鐘可能有幾秒誤差，讓程式在 20:59:59 就開始執行。
// 如果不寬容，會被當成「昨晚晚到」，結果漏掉明天的課、反而去處理今天。所以台北時間 20:30 以後開始的，
// 都當作是今晚（D 日）要寄的。
const SEND_HOUR = 21;
const EARLY_TOLERANCE_MIN = 30;
function scheduledTarget(now = new Date()) {
    const intendedDay = taipeiToday(new Date(now.getTime() - (SEND_HOUR * 60 - EARLY_TOLERANCE_MIN) * 60000));
    const [y, m, d] = intendedDay.split('-').map(Number);
    const intendedAt = Date.UTC(y, m - 1, d, SEND_HOUR - 8, 0);            // 台北 21:00 ＝ UTC 13:00
    return { intendedDay, target: addDays(intendedDay, 1), delayMin: Math.round((now.getTime() - intendedAt) / 60000) };
}

function formatDelay(min) {
    const h = Math.floor(min / 60), m = min % 60;
    return h ? `${h} 小時${m ? ` ${m} 分` : ''}` : `${m} 分`;
}

function normalizeDate(input, today) {
    const s = String(input ?? '').trim();
    if (!s) return '';
    const m = s.match(/^(?:(\d{4})[-\/.])?(\d{1,2})[-\/.](\d{1,2})$/);
    if (!m) return null;
    const year = m[1] ? Number(m[1]) : Number(today.slice(0, 4));
    const month = Number(m[2]);
    const day = Number(m[3]);
    const d = new Date(Date.UTC(year, month - 1, day));
    if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
    return d.toISOString().slice(0, 10);
}

function addDays(dateStr, n) {
    const [y, m, d] = dateStr.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

function weekdayOf(dateStr) {
    const [y, m, d] = dateStr.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d)).getUTCDay();   // 0＝週日
}

// 這堂課在指定日期有沒有上課（規則與網站的 courseOccursOnDate 相同）：
// 單次課看日期；每週重複的課看星期幾、請假例外、開始日與「重複到」結束日。
function occursOn(course, dateStr) {
    if (!course) return false;
    if (course.isRepeating) {
        if (!course.day) return false;
        const day = String(course.day);
        const target = day === '8' ? 0 : parseInt(day, 10) - 1;   // "2"＝週一 … "7"＝週六，"8"＝週日
        if (weekdayOf(dateStr) !== target) return false;
        if ((course.exceptions || []).map(String).includes(dateStr)) return false;
        if (course.date && dateStr < course.date) return false;
        if (course.repeatEndDate && dateStr > course.repeatEndDate) return false;
        return true;
    }
    return course.date === dateStr;
}

// 「Marvin(個別)」→「個別課」；沒有括號就回傳空字串
function lessonLabel(name) {
    const m = String(name ?? '').match(/[\(（]([^\)）]*)[\)）]\s*$/);
    const label = m ? m[1].trim() : '';
    if (!label) return '';
    return (label === '個別' || label === '團體') ? `${label}課` : label;
}

function formatDateLabel(dateStr) {
    const [, m, d] = dateStr.split('-').map(Number);
    return `${m}/${d}（${WEEKDAYS[weekdayOf(dateStr)]}）`;
}

// 把 Email 與其他可能洩漏個資的文字遮起來（紀錄是公開的）
function scrub(text) {
    return String(text ?? '').replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, (m) => (/\.gserviceaccount\.com$/i.test(m) ? m : '***@***'));
}

// 讀取 Firestore 失敗時，用白話說明可能的原因（並指出這把金鑰屬於哪個專案、哪個帳戶）
function explainFirestoreError(err, serviceAccount) {
    const code = err && err.code;
    const msg = String((err && err.message) || err || '');
    const project = (serviceAccount && serviceAccount.project_id) || '（金鑰裡沒有 project_id）';
    const account = (serviceAccount && serviceAccount.client_email) || '（金鑰裡沒有 client_email）';
    if (code === 7 || /PERMISSION_DENIED/.test(msg)) {
        return `Firebase 拒絕讀取資料（PERMISSION_DENIED）。這把金鑰屬於專案「${project}」、帳戶「${account}」。` +
            '請到 Google Cloud 的 IAM 頁面，確認這個帳戶有「Cloud Datastore 檢視者」角色，而且專案就是網站使用的 Firebase 專案；剛設定好的話，請等 2～5 分鐘再試。';
    }
    if (code === 5 || /NOT_FOUND/.test(msg)) {
        return `找不到資料庫（NOT_FOUND）。這把金鑰屬於專案「${project}」，請確認它就是網站使用的 Firebase 專案。`;
    }
    return msg;
}

// 找出指定日期的教球課，並判斷每一堂該不該寄、寄給誰
function planReminders({ events, students, approved, dateStr, notBefore = '' }) {
    const lessons = (events || [])
        .filter((e) => e && e.type === 'work' && occursOn(e, dateStr))
        .sort((a, b) => String(a.start || '').localeCompare(String(b.start || '')));

    const items = [];
    const skipped = [];
    for (const e of lessons) {
        const base = e.studentBase || baseName(e.name);
        const lesson = { name: e.name, base, start: e.start, end: e.end, loc: e.loc };
        // 排程晚到、已經是課程當天時：已經開始（或結束）的課不寄
        if (notBefore && !(normTime(e.start) > notBefore)) { skipped.push({ lesson, reason: '課程已經開始或已結束，不寄' }); continue; }
        const stu = students[base];
        const email = stu && stu.email ? String(stu.email).trim().toLowerCase() : '';
        if (!stu) { skipped.push({ lesson, reason: '找不到這位學生的資料' }); continue; }
        if (!email) { skipped.push({ lesson, reason: '還沒有綁定 Email' }); continue; }
        const a = approved[email];
        if (!a || a.name !== base) { skipped.push({ lesson, reason: '尚未核准' }); continue; }
        items.push({ lesson, base, email });
    }
    return { lessons, items, skipped };
}

// 地點是不是真的有填：排課時選了「自定義」卻沒有輸入，網站會存成「自定義地點」這五個字當預設值，學生看了不知道要去哪
const LOC_PLACEHOLDERS = ['自定義地點'];
function hasRealLocation(loc) {
    const s = String(loc ?? '').trim();
    return !!s && !LOC_PLACEHOLDERS.includes(s);
}

// 一堂課一封信
function buildEmail({ base, lesson, dateStr, isTomorrow, isToday = false, siteUrl, testNote }) {
    const dateLabel = formatDateLabel(dateStr);
    const start = lesson.start || '—';
    const end = lesson.end || '—';
    const locOk = hasRealLocation(lesson.loc);
    const loc = locOk ? lesson.loc : '地點待確認';
    const label = lessonLabel(lesson.name);
    const dayWord = isTomorrow ? '明天' : isToday ? '今天' : '';
    const dayText = dayWord ? `${dayWord} ${dateLabel}` : dateLabel;

    const lines = [];
    if (testNote) lines.push(testNote, '');
    lines.push(
        `${base} 您好，`,
        '',
        `提醒您，${dayWord || dateLabel}有桌球課：`,
        '',
        `  日期　${dateLabel}`,
        `  時間　${start} – ${end}`,
        `  地點　${locOk ? loc : '待確認（請向教練詢問）'}`
    );
    if (label) lines.push(`  課別　${label}`);
    lines.push('', '如需請假或調整，請直接聯繫教練。');
    if (siteUrl) lines.push(`查看課表與繳費：${siteUrl}`);
    lines.push('', '桌球教學管理系統');

    return {
        subject: `【桌球課提醒】${dayText}${start}–${end}｜${loc}`,
        text: lines.join('\n')
    };
}

const MODE_TEXT = {
    'dry-run': '試跑（沒有寄給任何學生）',
    test: '測試寄送（所有信都寄給你自己）',
    send: '正式寄出'
};

// 那天沒有教球課時，寄給教練的簡短通知。
// 為什麼要寄：不然「那天沒有課」和「排程壞了」看起來一模一樣（都沒有信），分不出來。
// 只要排程有跑，每天都會有一封信；沒收到信，就一定是出事了。
function buildNoLessonNotice({ dateStr, mode, isTomorrow, isToday, delayNote = '' }) {
    const dateLabel = formatDateLabel(dateStr);
    const when = `${isTomorrow ? '明天 ' : isToday ? '今天 ' : ''}${dateLabel}`;
    const title = mode === 'dry-run' ? '提醒試跑報告' : '提醒寄送摘要';
    const lines = [`${when}沒有教球課，所以沒有提醒要寄，排程正常運作。`, '', `提醒日期：${dateLabel}`, `執行模式：${MODE_TEXT[mode]}`];
    if (delayNote) lines.push(delayNote);
    return { subject: `【${title}】${dateLabel}｜沒有教球課，排程正常運作`, text: lines.join('\n') };
}

// 寄給教練自己的摘要（試跑時就是「會寄給誰」的清單）
function buildSummary({ dateStr, mode, plan, sent, failed, delayNote = '' }) {
    const dateLabel = formatDateLabel(dateStr);
    const modeText = MODE_TEXT[mode];
    const desc = (lesson) => `${lesson.start || '—'}–${lesson.end || '—'} ${lesson.name}`;
    const noLocMark = (lesson) => (hasRealLocation(lesson.loc) ? '' : '（⚠️ 地點沒填）');

    const lines = [`提醒日期：${dateLabel}`, `執行模式：${modeText}`, `當天教球課：${plan.lessons.length} 堂`];
    if (delayNote) lines.push(delayNote);
    lines.push('');
    if (mode === 'dry-run') {
        lines.push(`▍會寄出 ${plan.items.length} 封`);
        plan.items.forEach((it) => lines.push(`  ・${desc(it.lesson)} → ${it.email}${noLocMark(it.lesson)}`));
    } else {
        lines.push(`▍已寄出 ${sent.length} 封`);
        sent.forEach((it) => lines.push(`  ・${desc(it.lesson)} → ${it.email}${noLocMark(it.lesson)}`));
        if (failed.length) {
            lines.push('', `▍寄送失敗 ${failed.length} 封`);
            failed.forEach((it) => lines.push(`  ・${desc(it.lesson)} → ${it.email}（${it.error}）`));
        }
    }
    if (plan.skipped.length) {
        lines.push('', `▍沒有寄出 ${plan.skipped.length} 堂`);
        plan.skipped.forEach((s) => lines.push(`  ・${desc(s.lesson)}：${s.reason}`));
    }

    const noLoc = plan.lessons.filter((l) => !hasRealLocation(l.loc)).length;
    if (noLoc) lines.push('', `⚠️ 有 ${noLoc} 堂課沒有填地點（現在存的是空白或「自定義地點」），學生的信裡會寫「地點待確認」。請到課表把那幾堂課的地點補上。`);

    const title = mode === 'dry-run' ? '提醒試跑報告' : '提醒寄送摘要';
    const result = mode === 'dry-run'
        ? `會寄出 ${plan.items.length} 封`
        : `寄出 ${sent.length} 封${failed.length ? `、失敗 ${failed.length} 封` : ''}`;
    return {
        subject: `【${title}】${dateLabel}｜${result}、略過 ${plan.skipped.length} 堂`,
        text: lines.join('\n')
    };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
    const mode = (process.env.MODE || 'dry-run').trim();
    if (!['dry-run', 'test', 'send'].includes(mode)) throw new Error(`MODE 只能是 dry-run、test、send，收到：${mode}`);

    const missing = ['FIREBASE_SERVICE_ACCOUNT', 'GMAIL_USER', 'GMAIL_APP_PASSWORD'].filter((k) => !process.env[k]);
    if (missing.length) throw new Error(`缺少設定：${missing.join('、')}（請到 GitHub 的 Settings → Secrets and variables → Actions 新增）`);

    const now = new Date();
    const today = taipeiToday(now);
    const tomorrow = addDays(today, 1);
    const rawDate = (process.env.TARGET_DATE || '').trim();
    // GitHub 自己的排程，或外部排程網站（cron-job.org）叫它執行（AS_SCHEDULED=true）：都用「排程」的日期算法
    const isScheduled = process.env.GITHUB_EVENT_NAME === 'schedule' || process.env.AS_SCHEDULED === 'true';
    let target, notBefore = '', delayNote = '';
    if (rawDate) {
        target = normalizeDate(rawDate, today);
    } else if (isScheduled) {
        // 自動排程：依「原本該寄的那個晚上」算，不受 GitHub 延遲影響
        const st = scheduledTarget(now);
        target = st.target;
        if (target === today) notBefore = taipeiClock(now);          // 晚到、已經過了午夜：只提醒今天還沒開始的課
        if (st.delayMin >= 15) {
            delayNote = `⚠️ 排程原本是台北時間 ${SEND_HOUR}:00 執行，實際晚了 ${formatDelay(st.delayMin)} 才開始。` +
                (notBefore ? `已經是課程當天（${taipeiClock(now)}），所以只提醒還沒開始的課，信裡寫「今天」。` : '');
        }
    } else {
        target = tomorrow;
    }
    if (!target) throw new Error(`看不懂日期「${rawDate}」。請寫成 2026-11-23 或 11/23；想提醒明天的課就留空。`);
    const isTomorrow = target === tomorrow;
    const isToday = target === today;

    const [owner, repo] = String(process.env.GITHUB_REPOSITORY || '').split('/');
    const siteUrl = process.env.SITE_URL || (owner && repo ? `https://${owner.toLowerCase()}.github.io/${repo}/` : '');

    let serviceAccount;
    try {
        serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
    } catch (_) {
        throw new Error('FIREBASE_SERVICE_ACCOUNT 不是正確的 JSON（請貼上金鑰檔案的完整內容）');
    }

    const admin = require('firebase-admin');
    const nodemailer = require('nodemailer');
    admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
    const db = admin.firestore();

    let evSnap, stSnap, apSnap;
    try {
        [evSnap, stSnap, apSnap] = await Promise.all([
            db.collection('events').where('type', '==', 'work').get(),
            db.collection('students').get(),
            db.collection('approvedEmails').get()
        ]);
    } catch (err) {
        throw new Error(explainFirestoreError(err, serviceAccount));
    }
    const events = evSnap.docs.map((d) => d.data());
    const students = {};
    stSnap.forEach((d) => { students[d.id] = d.data(); });
    const approved = {};
    apSnap.forEach((d) => { approved[d.id.toLowerCase()] = d.data(); });

    const plan = planReminders({ events, students, approved, dateStr: target, notBefore });
    console.log(`提醒日期 ${target}｜模式 ${mode}｜當天教球課 ${plan.lessons.length} 堂｜可寄 ${plan.items.length} 封｜略過 ${plan.skipped.length} 堂`);
    const gmailUser = process.env.GMAIL_USER.trim();
    const transporter = nodemailer.createTransport({
        host: 'smtp.gmail.com',
        port: 465,
        secure: true,
        auth: { user: gmailUser, pass: process.env.GMAIL_APP_PASSWORD.replace(/\s+/g, '') }
    });
    const from = { name: '桌球教學管理系統', address: gmailUser };
    const coach = (process.env.SUMMARY_TO || gmailUser).trim();

    if (plan.lessons.length === 0) {
        const notice = buildNoLessonNotice({ dateStr: target, mode, isTomorrow, isToday, delayNote });
        await transporter.sendMail({ from, to: coach, subject: notice.subject, text: notice.text });
        console.log('這天沒有教球課，沒有提醒要寄；已寄一封簡短通知給教練。');
        return;
    }

    const sent = [];
    const failed = [];
    if (mode !== 'dry-run') {
        for (const it of plan.items) {
            const testNote = mode === 'test' ? `（這是測試信，正式執行時會寄給：${it.email}）` : '';
            const mail = buildEmail({ base: it.base, lesson: it.lesson, dateStr: target, isTomorrow, isToday, siteUrl, testNote });
            try {
                await transporter.sendMail({
                    from,
                    to: mode === 'test' ? coach : it.email,
                    replyTo: gmailUser,
                    subject: (mode === 'test' ? '[測試] ' : '') + mail.subject,
                    text: mail.text
                });
                sent.push(it);
            } catch (err) {
                failed.push({ ...it, error: scrub(err && err.message) });
            }
            await sleep(300);
        }
    }

    const summary = buildSummary({ dateStr: target, mode, plan, sent, failed, delayNote });
    await transporter.sendMail({ from, to: coach, subject: summary.subject, text: summary.text });

    console.log(`完成：寄出 ${sent.length} 封、失敗 ${failed.length} 封`);
    if (failed.length) process.exitCode = 1;
}

if (require.main === module) {
    main().catch((err) => {
        console.error('❌ 執行失敗：', scrub(err && err.message ? err.message : err));
        process.exit(1);
    });
}

module.exports = {
    baseName, taipeiToday, taipeiClock, normTime, scheduledTarget, formatDelay, normalizeDate, addDays, weekdayOf, occursOn, lessonLabel,
    formatDateLabel, scrub, hasRealLocation, explainFirestoreError, planReminders, buildEmail, buildSummary, buildNoLessonNotice
};
