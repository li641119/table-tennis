'use strict';
// 執行方式：node scripts/send-reminders.test.js （不需要安裝任何套件、不會連線、不會寄信）
const assert = require('assert');
const r = require('./send-reminders.js');

let pass = 0;
const t = (name, fn) => { fn(); pass++; console.log('  ✅ ' + name); };

console.log('\n【姓名與日期】');
t('Marvin(個別)、Marvin（團體）都是 Marvin', () => {
    assert.strictEqual(r.baseName('Marvin(個別)'), 'Marvin');
    assert.strictEqual(r.baseName('Marvin（團體）'), 'Marvin');
    assert.strictEqual(r.baseName('學生A'), '學生A');
    assert.strictEqual(r.baseName(' 小明 (個別)(團體) '), '小明');
});
t('「明天」用台北時間算：21:30 還是同一天，午夜過後是隔天', () => {
    assert.strictEqual(r.taipeiToday(new Date('2026-11-27T13:30:00Z')), '2026-11-27');   // 台北 21:30
    assert.strictEqual(r.taipeiToday(new Date('2026-11-27T16:30:00Z')), '2026-11-28');   // 台北 00:30
});
t('加一天：跨月、跨年都對', () => {
    assert.strictEqual(r.addDays('2026-11-30', 1), '2026-12-01');
    assert.strictEqual(r.addDays('2026-12-31', 1), '2027-01-01');
    assert.strictEqual(r.addDays('2028-02-28', 1), '2028-02-29');
});
t('星期：2026/11/28 是週六、11/29 是週日', () => {
    assert.strictEqual(r.weekdayOf('2026-11-28'), 6);
    assert.strictEqual(r.weekdayOf('2026-11-29'), 0);
    assert.strictEqual(r.formatDateLabel('2026-11-28'), '11/28（六）');
    assert.strictEqual(r.formatDateLabel('2026-12-01'), '12/1（二）');
});

t('手動輸入日期：11/23、11-23、2026/11/3 都看得懂，沒寫年份就用今年', () => {
    assert.strictEqual(r.normalizeDate('11/23', '2026-11-22'), '2026-11-23');
    assert.strictEqual(r.normalizeDate(' 11-23 ', '2026-11-22'), '2026-11-23');
    assert.strictEqual(r.normalizeDate('2026/11/3', '2026-11-22'), '2026-11-03');
    assert.strictEqual(r.normalizeDate('2026-11-23', '2026-11-22'), '2026-11-23');
    assert.strictEqual(r.normalizeDate('1/5', '2027-01-01'), '2027-01-05');
});
t('手動輸入日期：留空是空字串；亂寫或不存在的日期回傳 null', () => {
    assert.strictEqual(r.normalizeDate('', '2026-11-22'), '');
    assert.strictEqual(r.normalizeDate(undefined, '2026-11-22'), '');
    ['abc', '13/40', '2/30', '11/', '2026-13-01', '11月23日'].forEach((x) => assert.strictEqual(r.normalizeDate(x, '2026-11-22'), null, x));
});

console.log('\n【這天有沒有課（規則與網站相同）】');
const weekly = { isRepeating: true, day: '7', date: '2026-11-07', exceptions: ['2026-11-21'], repeatEndDate: '2026-12-12' };   // 每週六
t('單次課只看日期', () => {
    assert.ok(r.occursOn({ date: '2026-11-28' }, '2026-11-28'));
    assert.ok(!r.occursOn({ date: '2026-11-28' }, '2026-11-29'));
});
t('每週重複：星期對、在開始日與結束日之間才有課', () => {
    assert.ok(r.occursOn(weekly, '2026-11-28'));
    assert.ok(!r.occursOn(weekly, '2026-11-27'), '星期不對');
    assert.ok(!r.occursOn(weekly, '2026-10-31'), '開始日之前');
    assert.ok(!r.occursOn(weekly, '2026-12-19'), '結束日之後');
    assert.ok(r.occursOn(weekly, '2026-12-12'), '結束日當天還有課');
});
t('用「只刪本週」取消的那天不會有課', () => assert.ok(!r.occursOn(weekly, '2026-11-21')));
t('週日（day 是 "8"）與沒有結束日的重複課', () => {
    const sun = { isRepeating: true, day: '8', date: '2026-11-01', exceptions: [] };
    assert.ok(r.occursOn(sun, '2026-11-29'));
    assert.ok(r.occursOn(sun, '2027-06-06'));
    assert.ok(!r.occursOn(sun, '2026-11-28'));
});
t('重複課沒有 day 欄位就當作沒課（不要亂寄）', () => assert.ok(!r.occursOn({ isRepeating: true, date: '2026-11-01' }, '2026-11-28')));

console.log('\n【該寄給誰】');
const ev = (o) => Object.assign({ type: 'work', isRepeating: false, exceptions: [], loc: '台大新體', start: '10:00', end: '11:00', date: '2026-11-28' }, o);
const students = { Marvin: { email: 'Marvin@Gmail.com' }, 小明: { email: '' }, 小華: { email: 'hua@x.com' }, 小美: { email: 'mei@x.com' } };
const approved = { 'marvin@gmail.com': { name: 'Marvin' }, 'hua@x.com': { name: '別人' } };
t('已綁定＋已核准 → 寄；Email 轉小寫；一天兩堂 → 各一封，依時間排序', () => {
    const p = r.planReminders({ students, approved, dateStr: '2026-11-28', events: [
        ev({ name: 'Marvin(團體)', studentBase: 'Marvin', start: '11:00', end: '13:00' }),
        ev({ name: 'Marvin(個別)', studentBase: 'Marvin' })
    ] });
    assert.strictEqual(p.items.length, 2);
    assert.deepStrictEqual(p.items.map((i) => i.lesson.name), ['Marvin(個別)', 'Marvin(團體)']);
    assert.ok(p.items.every((i) => i.email === 'marvin@gmail.com'));
});
t('沒有 studentBase 的舊課程，用名字括號前面那段找學生', () => {
    const p = r.planReminders({ students, approved, dateStr: '2026-11-28', events: [ev({ name: 'Marvin(個別)' })] });
    assert.strictEqual(p.items.length, 1);
});
t('略過的情況：沒 Email、核准的是別的姓名、沒核准、找不到學生', () => {
    const p = r.planReminders({ students, approved, dateStr: '2026-11-28', events: [
        ev({ name: '小明(個別)', start: '08:00' }), ev({ name: '小華(個別)', start: '09:00' }),
        ev({ name: '小美(個別)', start: '10:00' }), ev({ name: '路人(個別)', start: '11:00' })
    ] });
    assert.strictEqual(p.items.length, 0);
    assert.deepStrictEqual(p.skipped.map((s) => s.reason), ['還沒有綁定 Email', '尚未核准', '尚未核准', '找不到這位學生的資料']);
});
t('不是教球的行程、不是這天的課，都不會寄', () => {
    const p = r.planReminders({ students, approved, dateStr: '2026-11-28', events: [
        ev({ name: 'Marvin(個別)', type: 'school' }), ev({ name: 'Marvin(個別)', date: '2026-11-29' })
    ] });
    assert.strictEqual(p.lessons.length, 0);
});

console.log('\n【信件內容】');
const lesson = { name: 'Marvin(個別)', start: '10:00', end: '11:00', loc: '台大新體' };
t('標題與內文（跟你確認過的格式一致）', () => {
    const m = r.buildEmail({ base: 'Marvin', lesson, dateStr: '2026-11-28', isTomorrow: true, siteUrl: 'https://x.github.io/app/' });
    assert.strictEqual(m.subject, '【桌球課提醒】明天 11/28（六）10:00–11:00｜台大新體');
    assert.strictEqual(m.text, [
        'Marvin 您好，', '', '提醒您，明天有桌球課：', '',
        '  日期　11/28（六）', '  時間　10:00 – 11:00', '  地點　台大新體', '  課別　個別課', '',
        '如需請假或調整，請直接聯繫教練。', '查看課表與繳費：https://x.github.io/app/', '', '桌球教學管理系統'
    ].join('\n'));
});
t('團體課的課別；沒有括號就不顯示課別；沒填地點會寫「地點待確認」', () => {
    assert.ok(r.buildEmail({ base: 'M', lesson: { ...lesson, name: 'M(團體)' }, dateStr: '2026-11-28', isTomorrow: true }).text.includes('課別　團體課'));
    assert.ok(!r.buildEmail({ base: 'M', lesson: { ...lesson, name: 'M' }, dateStr: '2026-11-28', isTomorrow: true }).text.includes('課別'));
    assert.ok(r.buildEmail({ base: 'M', lesson: { ...lesson, loc: '' }, dateStr: '2026-11-28', isTomorrow: true }).subject.endsWith('｜地點待確認'));
});
t('手動指定其他日期時，不寫「明天」', () => {
    const m = r.buildEmail({ base: 'M', lesson, dateStr: '2026-12-05', isTomorrow: false });
    assert.ok(!m.subject.includes('明天') && !m.text.includes('明天'));
});
t('測試信會註明正式會寄給誰', () => {
    const m = r.buildEmail({ base: 'M', lesson, dateStr: '2026-11-28', isTomorrow: true, testNote: '（這是測試信，正式執行時會寄給：a@x.com）' });
    assert.ok(m.text.startsWith('（這是測試信，正式執行時會寄給：a@x.com）'));
});
t('寄給教練的摘要：試跑與正式的標題不同，並列出略過原因', () => {
    const plan = r.planReminders({ students, approved, dateStr: '2026-11-28', events: [ev({ name: 'Marvin(個別)', studentBase: 'Marvin' }), ev({ name: '小明(個別)', start: '12:00' })] });
    const dry = r.buildSummary({ dateStr: '2026-11-28', mode: 'dry-run', plan, sent: [], failed: [] });
    assert.ok(dry.subject.startsWith('【提醒試跑報告】') && dry.text.includes('marvin@gmail.com') && dry.text.includes('還沒有綁定 Email'));
    const real = r.buildSummary({ dateStr: '2026-11-28', mode: 'send', plan, sent: plan.items, failed: [{ ...plan.items[0], error: '連線逾時' }] });
    assert.ok(real.subject.startsWith('【提醒寄送摘要】') && real.text.includes('寄送失敗 1 封') && real.text.includes('連線逾時'));
});

console.log('\n【隱私】');
t('錯誤訊息裡的 Email 會被遮起來（公開的執行紀錄不能出現學生 Email）', () => {
    assert.strictEqual(r.scrub('Invalid recipient marvin@gmail.com, hua@x.com.tw'), 'Invalid recipient ***@***, ***@***');
});

t('服務帳戶的 Email 會保留（看得出金鑰屬於哪個帳戶），學生的 Email 仍然遮起來', () => {
    assert.strictEqual(r.scrub('a@b.com / lesson-reminder@calendar-2026-5ba8e.iam.gserviceaccount.com'), '***@*** / lesson-reminder@calendar-2026-5ba8e.iam.gserviceaccount.com');
});

console.log('\n【錯誤說明】');
const sa = { project_id: 'calendar-2026-5ba8e', client_email: 'lesson-reminder@calendar-2026-5ba8e.iam.gserviceaccount.com' };
t('沒有權限（PERMISSION_DENIED）：指出金鑰屬於哪個專案與帳戶，並說明要檢查什麼', () => {
    const m = r.explainFirestoreError({ code: 7, message: '7 PERMISSION_DENIED: Missing or insufficient permissions.' }, sa);
    assert.ok(m.includes('calendar-2026-5ba8e') && m.includes('lesson-reminder@') && m.includes('Cloud Datastore 檢視者') && m.includes('2～5 分鐘'));
});
t('找不到資料庫（NOT_FOUND）與其他錯誤', () => {
    assert.ok(r.explainFirestoreError({ code: 5, message: '5 NOT_FOUND' }, sa).includes('找不到資料庫'));
    assert.strictEqual(r.explainFirestoreError(new Error('網路中斷'), sa), '網路中斷');
});

console.log('\n【排程晚到時，日期不會錯一天】');
const Z = (x) => new Date(x);
t('準時：台北星期五 21:00 → 提醒星期六的課', () => {
    const st = r.scheduledTarget(Z('2026-11-27T13:00:00Z'));
    assert.strictEqual(st.target, '2026-11-28'); assert.strictEqual(st.delayMin, 0);
});
t('你遇到的那一次：星期六凌晨 05:43 才執行（晚了 8 小時 43 分）→ 仍然是提醒星期六的課，不是星期日', () => {
    const st = r.scheduledTarget(Z('2026-11-27T21:43:00Z'));   // 台北 11/28 05:43
    assert.strictEqual(r.taipeiToday(Z('2026-11-27T21:43:00Z')), '2026-11-28', '這個時間台北已經是星期六');
    assert.strictEqual(st.target, '2026-11-28'); assert.strictEqual(st.delayMin, 523); assert.strictEqual(r.formatDelay(st.delayMin), '8 小時 43 分');
});
t('午夜剛過（00:05）→ 還是星期六；星期六 20:29 → 仍是星期六；20:30 以後 → 換成提醒星期日', () => {
    assert.strictEqual(r.scheduledTarget(Z('2026-11-27T16:05:00Z')).target, '2026-11-28');
    assert.strictEqual(r.scheduledTarget(Z('2026-11-28T12:29:00Z')).target, '2026-11-28');   // 台北 20:29
    assert.strictEqual(r.scheduledTarget(Z('2026-11-28T12:30:00Z')).target, '2026-11-29');   // 台北 20:30
    assert.strictEqual(r.scheduledTarget(Z('2026-11-28T13:00:00Z')).target, '2026-11-29');   // 台北 21:00
});
t('時鐘早了幾秒（20:59:58）也不會漏掉明天的課：仍然提醒隔天，而且不算延遲', () => {
    const st = r.scheduledTarget(Z('2026-11-27T12:59:58Z'));   // 台北星期五 20:59:58
    assert.strictEqual(st.target, '2026-11-28'); assert.ok(st.delayMin <= 0, '提早啟動不該被算成延遲：' + st.delayMin);
    assert.ok(!(st.delayMin >= 15));
});
t('連續兩晚的排程不會處理同一天（星期五晚→星期六、星期六晚→星期日），所以不會重複寄', () => {
    const fri = r.scheduledTarget(Z('2026-11-27T21:43:00Z')).target, sat = r.scheduledTarget(Z('2026-11-28T13:20:00Z')).target;
    assert.notStrictEqual(fri, sat);
    assert.deepStrictEqual([fri, sat], ['2026-11-28', '2026-11-29']);
});
t('跨月、跨年也對（11/30 晚→12/1，12/31 晚→1/1）', () => {
    assert.strictEqual(r.scheduledTarget(Z('2026-11-30T13:00:00Z')).target, '2026-12-01');
    assert.strictEqual(r.scheduledTarget(Z('2026-12-31T13:00:00Z')).target, '2027-01-01');
});
t('台北現在幾點、時間字串比較（9:00 與 09:00 一樣）', () => {
    assert.strictEqual(r.taipeiClock(Z('2026-11-27T21:43:00Z')), '05:43');
    assert.strictEqual(r.normTime('9:00'), '09:00'); assert.strictEqual(r.normTime('14:30'), '14:30'); assert.strictEqual(r.normTime(''), '');
});

console.log('\n【晚到、已經是課程當天：只提醒還沒開始的課】');
const dayEvents = [ev({ name: 'Marvin(個別)', studentBase: 'Marvin', start: '9:00', end: '10:00' }), ev({ name: 'Marvin(團體)', studentBase: 'Marvin', start: '10:30', end: '12:00' }),
    ev({ name: 'Marvin(個別)', studentBase: 'Marvin', start: '14:00', end: '15:00' }), ev({ name: 'Marvin(團體)', studentBase: 'Marvin', start: '20:00', end: '21:00' })];
t('現在 10:30：9:00 與剛好 10:30 開始的都不寄；14:00、20:00 照寄；當天共 4 堂', () => {
    const p = r.planReminders({ students, approved, dateStr: '2026-11-28', events: dayEvents.map((e) => ({ ...e, date: '2026-11-28' })), notBefore: '10:30' });
    assert.strictEqual(p.lessons.length, 4);
    assert.deepStrictEqual(p.items.map((i) => i.lesson.start), ['14:00', '20:00']);
    assert.deepStrictEqual(p.skipped.map((x) => x.reason), ['課程已經開始或已結束，不寄', '課程已經開始或已結束，不寄']);
});
t('現在 05:43（你遇到的那一次）：當天的課都還沒開始，全部照寄', () => {
    const p = r.planReminders({ students, approved, dateStr: '2026-11-28', events: dayEvents.map((e) => ({ ...e, date: '2026-11-28' })), notBefore: '05:43' });
    assert.strictEqual(p.items.length, 4);
});
t('沒有 notBefore（準時、或手動指定日期）：維持原本，不篩掉任何課', () => {
    const p = r.planReminders({ students, approved, dateStr: '2026-11-28', events: dayEvents.map((e) => ({ ...e, date: '2026-11-28' })) });
    assert.strictEqual(p.items.length, 4);
});
t('信件寫「今天」；明天、其他日期的寫法不變', () => {
    const base = { base: 'Marvin', lesson: { name: 'Marvin(個別)', start: '14:00', end: '15:00', loc: '台大新體' }, dateStr: '2026-11-28' };
    const today = r.buildEmail({ ...base, isToday: true });
    assert.strictEqual(today.subject, '【桌球課提醒】今天 11/28（六）14:00–15:00｜台大新體'); assert.ok(today.text.includes('提醒您，今天有桌球課：'));
    assert.ok(r.buildEmail({ ...base, isTomorrow: true }).text.includes('提醒您，明天有桌球課：'));
    assert.ok(r.buildEmail({ ...base }).text.includes('提醒您，11/28（六）有桌球課：'));
});
t('寄給教練的摘要會註明排程晚了多久', () => {
    const plan = r.planReminders({ students, approved, dateStr: '2026-11-28', events: [] });
    const m = r.buildSummary({ dateStr: '2026-11-28', mode: 'send', plan, sent: [], failed: [], delayNote: '⚠️ 排程原本是台北時間 21:00 執行，實際晚了 8 小時 43 分才開始。' });
    assert.ok(m.text.includes('晚了 8 小時 43 分')); assert.ok(!r.buildSummary({ dateStr: '2026-11-28', mode: 'send', plan, sent: [], failed: [] }).text.includes('⚠️'));
});

console.log('\n【沒有教球課的日子：也寄一封簡短通知】');
t('明天沒有課：「明天 12/2（三）沒有教球課，所以沒有提醒要寄，排程正常運作。」', () => {
    const m = r.buildNoLessonNotice({ dateStr: '2026-12-02', mode: 'send', isTomorrow: true, isToday: false });
    assert.strictEqual(m.subject, '【提醒寄送摘要】12/2（三）｜沒有教球課，排程正常運作');
    assert.ok(m.text.startsWith('明天 12/2（三）沒有教球課，所以沒有提醒要寄，排程正常運作。'));
    assert.ok(m.text.includes('執行模式：正式寄出') && !m.text.includes('⚠️'));
});
t('排程晚到、已經是當天：寫「今天」，並註明晚了多久', () => {
    const m = r.buildNoLessonNotice({ dateStr: '2026-12-01', mode: 'send', isTomorrow: false, isToday: true, delayNote: '⚠️ 排程原本是台北時間 21:00 執行，實際晚了 14 小時 19 分才開始。' });
    assert.ok(m.text.startsWith('今天 12/1（二）沒有教球課')); assert.ok(m.text.includes('晚了 14 小時 19 分'));
});
t('手動指定其他日期：不寫明天或今天；試跑的標題是「試跑報告」', () => {
    const m = r.buildNoLessonNotice({ dateStr: '2026-12-05', mode: 'dry-run', isTomorrow: false, isToday: false });
    assert.ok(m.text.startsWith('12/5（六）沒有教球課')); assert.ok(m.subject.startsWith('【提醒試跑報告】')); assert.ok(m.text.includes('試跑'));
});

console.log('\n【地點沒填（「自定義地點」）】');
t('地點是空白或網站的預設字「自定義地點」都算沒填；真的地點、前後有空格的都算有填', () => {
    for (const x of ['', '  ', undefined, null, '自定義地點', ' 自定義地點 ']) assert.strictEqual(r.hasRealLocation(x), false, String(x));
    for (const x of ['台大新體', ' 天下為公 ', '新店運動中心', '自定義地點二館']) assert.strictEqual(r.hasRealLocation(x), true, String(x));
});
t('信上不會出現「自定義地點」：標題寫「地點待確認」，內文請學生向教練詢問', () => {
    const m = r.buildEmail({ base: 'Marvin', lesson: { name: 'Marvin(個別)', start: '18:00', end: '19:00', loc: '自定義地點' }, dateStr: '2026-12-02', isTomorrow: false, isToday: true });
    assert.strictEqual(m.subject, '【桌球課提醒】今天 12/2（三）18:00–19:00｜地點待確認');
    assert.ok(m.text.includes('地點　待確認（請向教練詢問）')); assert.ok(!m.text.includes('自定義'));
});
t('寄給教練的摘要：標出哪幾堂沒填地點，並提醒去補（試跑與正式都有）', () => {
    const ev2 = [ev({ name: 'Marvin(個別)', studentBase: 'Marvin', loc: '自定義地點', start: '18:00', end: '19:00' }), ev({ name: '陳明達', studentBase: 'Marvin', start: '10:00', end: '11:00' })];
    const plan = r.planReminders({ students, approved, dateStr: '2026-11-28', events: ev2 });
    for (const mode of ['dry-run', 'send']) {
        const m = r.buildSummary({ dateStr: '2026-11-28', mode, plan, sent: plan.items, failed: [] });
        assert.ok(m.text.includes('18:00–19:00 Marvin(個別) → marvin@gmail.com（⚠️ 地點沒填）'), mode);
        assert.ok(!m.text.includes('10:00–11:00 陳明達 → marvin@gmail.com（⚠️'), '有填地點的不該被標記');
        assert.ok(m.text.includes('有 1 堂課沒有填地點'), mode);
    }
    const ok2 = r.planReminders({ students, approved, dateStr: '2026-11-28', events: [ev({ name: 'Marvin(個別)', studentBase: 'Marvin' })] });
    assert.ok(!r.buildSummary({ dateStr: '2026-11-28', mode: 'send', plan: ok2, sent: ok2.items, failed: [] }).text.includes('地點'), '地點都有填時不要多出警告');
});

console.log(`\n結果：${pass} 項通過、0 項失敗`);
