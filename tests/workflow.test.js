'use strict';
// 執行方式：node tests/workflow.test.js
// 檢查 .github/workflows/lesson-reminder.yml 的設定（沒有用 YAML 套件，是直接看文字與判斷式）。
const fs = require('fs');
const path = require('path');
const yml = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'lesson-reminder.yml'), 'utf8');
const script = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'send-reminders.js'), 'utf8');
const assert = require('assert');
let pass = 0;
const t = (name, fn) => { fn(); pass++; console.log('  ✅ ' + name); };

console.log('\n【排程與手動選項】');
t('GitHub 自己的排程是 UTC 13:00（＝台北 21:00）', () => assert.ok(/cron:\s*'0 13 \* \* \*'/.test(yml)));
t('手動／外部觸發有三個選項：mode、date、as_scheduled（布林、預設不勾）', () => {
    assert.ok(/workflow_dispatch:[\s\S]*mode:[\s\S]*date:[\s\S]*as_scheduled:/.test(yml));
    assert.ok(/as_scheduled:[\s\S]*?type: boolean[\s\S]*?default: false/.test(yml));
});
t('mode：自動排程一律正式寄出；手動／外部觸發用你選的模式', () => assert.ok(yml.includes("MODE: ${{ github.event_name == 'schedule' && 'send' || inputs.mode }}")));
t('as_scheduled 有傳給寄信程式，程式也有讀', () => { assert.ok(yml.includes('AS_SCHEDULED: ${{ inputs.as_scheduled }}')); assert.ok(script.includes("process.env.AS_SCHEDULED === 'true'")); });
t('權限最小：只讀取程式碼', () => assert.ok(/permissions:\s*\n\s*contents: read/.test(yml) && !/write/.test(yml.replace(/#.*$/gm, ''))));

console.log('\n【GitHub 自己排程的開關：USE_GITHUB_SCHEDULE】');
const expr = (yml.match(/^\s*if:\s*\$\{\{\s*(.+?)\s*\}\}\s*$/m) || [])[1];
const runs = (event, value) => new Function('github', 'vars', `return (${expr});`)({ event_name: event }, value === undefined ? {} : { USE_GITHUB_SCHEDULE: value });
t('有開關的判斷式', () => assert.ok(expr && expr.includes('USE_GITHUB_SCHEDULE'), String(expr)));
t('沒設變數（預設）：GitHub 自己的排程照常執行，今晚不會中斷', () => assert.strictEqual(runs('schedule'), true));
t('設成 true：照常執行', () => assert.strictEqual(runs('schedule', 'true'), true));
t('設成 false：GitHub 自己的排程不執行（避免跟外部排程重複寄）', () => assert.strictEqual(runs('schedule', 'false'), false));
t('設成 false 也不影響手動執行與外部排程網站的呼叫（它們是 workflow_dispatch）', () => { assert.strictEqual(runs('workflow_dispatch', 'false'), true); assert.strictEqual(runs('workflow_dispatch'), true); });

console.log(`\n結果：${pass} 項通過、0 項失敗`);
