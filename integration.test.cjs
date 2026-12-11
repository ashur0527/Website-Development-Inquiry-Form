const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { randomUUID } = require('node:crypto');

const legacyHeaders = ['送出時間', '稱呼', '聯絡方式', '品牌名稱', '風格偏好', '網站用途', '色彩偏好', '參考與補充', '提交編號'];
const extraHeaders = ['是否已有網站', '現有網站網址', '素材使用授權', '商家簡介與品牌特色', '主要產品或服務介紹'];
const visibleHeaders = [...legacyHeaders.slice(0, -1), ...extraHeaders];

function backend(options = {}) {
  const rows = (options.rows || []).map(row => [...row]);
  const receipts = [];
  let columns = options.columns || 26;
  let maxRows = options.maxRows || 1000;
  let fail = false;
  let failReceipt = false;
  let held = false;
  let deleted = false;
  let sheetOpens = 0;
  const logs = [];
  let tabName = options.tabName || '商家諮詢';
  const sheet = {
    getName: () => tabName,
    getMaxColumns: () => columns,
    getMaxRows: () => maxRows,
    insertRowsAfter: (after, count) => { assert.equal(after, maxRows); maxRows += count; },
    insertColumnsAfter: (after, count) => { assert.equal(after, columns); columns += count; },
    deleteColumn: column => { rows.forEach(row => row.splice(column - 1, 1)); columns--; },
    getLastRow: () => rows.findLastIndex(row => row?.some(value => value !== '' && value !== undefined)) + 1,
    appendRow: row => { if (fail) throw new Error('Write failed'); rows.push([...row]); },
    setFrozenRows() {},
    createDeveloperMetadataFinder: () => {
      let key;
      const finder = {
        withKey: value => { key = value; return finder; },
        withVisibility: value => { assert.equal(value, 'PROJECT'); return finder; },
        withLocationType: value => { assert.equal(value, 'ROW'); return finder; },
        find: () => receipts.filter(receipt => receipt.key === key).map(receipt => ({
          getValue: () => receipt.id,
          getLocation: () => ({ getRow: () => ({ getRow: () => receipt.row }) })
        }))
      };
      return finder;
    },
    getRange: (row, column, height, width) => {
      let entireRow = false;
      if (typeof row === 'string') {
        const match = /^([1-9]\d*):\1$/.exec(row);
        if (!match) throw new Error('Unsupported A1 range');
        row = Number(match[1]);
        column = 1;
        height = 1;
        width = columns;
        entireRow = true;
      }
      if (column + width - 1 > columns) throw new Error('Range exceeds sheet');
      return {
        addDeveloperMetadata: (key, id, visibility) => {
          if (!entireRow) throw new Error('Adding developer metadata to arbitrary ranges is not currently supported');
          if (failReceipt) throw new Error('Metadata write failed');
          assert.equal(column, 1);
          assert.equal(width, columns);
          assert.equal(height, 1);
          assert.equal(visibility, 'PROJECT');
          receipts.push({ key, id, row });
        },
        getValues: () => Array.from({ length: height }, (_, y) =>
          Array.from({ length: width }, (_, x) => rows[row - 1 + y]?.[column - 1 + x] ?? '')),
        setValues: values => {
          if (fail) throw new Error('Write failed');
          values.forEach((valuesRow, y) => {
            rows[row - 1 + y] ||= [];
            valuesRow.forEach((value, x) => { rows[row - 1 + y][column - 1 + x] = value; });
          });
        }
      };
    }
  };
  const lock = { waitLock: () => { held = true; }, hasLock: () => held, releaseLock: () => { held = false; } };
  const ctx = vm.createContext({
    console: { error() {}, log: message => logs.push(message) },
    ScriptApp: { getService: () => ({ getUrl: () => 'https://script.google.com/macros/s/test/exec' }) },
    LockService: { getScriptLock: () => lock },
    SpreadsheetApp: {
      DeveloperMetadataVisibility: { PROJECT: 'PROJECT' },
      DeveloperMetadataLocationType: { ROW: 'ROW' },
      openById: id => {
        sheetOpens++;
        assert.equal(id, '131szyHCuTlb920N85HDwBpi7v12m3VknRcLvU2zqCi0');
        return {
          getSheets: () => deleted ? [] : [...(options.otherSheets || []), sheet],
          insertSheet: () => { throw new Error('Unexpected new tab'); }
        };
      },
      flush() {}
    },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: text => ({ setMimeType: () => JSON.parse(text) }) }
  });
  vm.runInContext(fs.readFileSync('google-apps-script.gs', 'utf8'), ctx);
  return {
    rows, receipts, sheet, send: data => ctx.doPost({ parameter: { payload: JSON.stringify(data) } }),
    health: () => ctx.doGet(),
    diagnose: () => ctx.checkDeploymentInfo(),
    logs,
    sheetOpens: () => sheetOpens,
    removeNumber: () => ctx.removeSubmissionNumberColumn(),
    fail: () => { fail = true; }, locked: () => held,
    failMetadata: () => { failReceipt = true; },
    recover: () => { fail = false; failReceipt = false; },
    rename: name => { tabName = name; },
    deleteTab: () => { deleted = true; }, columns: () => columns
  };
}

const legacySample = () => ({
  submissionId: randomUUID(), name: 'Test customer', contact: 'test@example.com',
  brand: '', style: [], goal: '', colors: '', references: ''
});
const sample = () => ({
  ...legacySample(), schemaVersion: 2, brand: '晨光甜點工作室',
  hasWebsite: '有', websiteUrl: 'https://example.com', materialsConsent: '同意授權',
  businessIntro: '在地食材，手工製作', services: '客製生日蛋糕與甜點禮盒',
  style: ['清爽簡約'], colors: '白色、綠色'
});

test('saves all new answers in the correct columns and acknowledges the ID', () => {
  const app = backend();
  const data = sample();
  assert.deepEqual(app.send(data), { ok: true, submissionId: data.submissionId, version: 'consultation-20261029-1' });
  assert.deepEqual(app.rows[0], visibleHeaders);
  assert.equal(app.rows[1][3], data.brand);
  assert.equal(app.rows[1].includes(data.submissionId), false);
  assert.equal(app.receipts[0].id, data.submissionId);
  assert.deepEqual(app.rows[1].slice(8), [data.hasWebsite, data.websiteUrl, data.materialsConsent, data.businessIntro, data.services]);
  assert.equal(app.locked(), false);
});

test('version check does not read or change spreadsheet data', () => {
  const app = backend();
  assert.deepEqual(app.health(), { ok: true, version: 'consultation-20261029-1' });
  assert.equal(app.sheetOpens(), 0);
  assert.equal(app.rows.length, 0);
});

test('deployment diagnostics show the project URL without reading or writing customer data', () => {
  const app = backend();
  app.diagnose();
  assert.deepEqual(app.logs, [
    '部署網址：https://script.google.com/macros/s/test/exec',
    '目前版本：consultation-20261029-1',
    'doGet存在：true'
  ]);
  assert.equal(app.sheetOpens(), 0);
  assert.equal(app.rows.length, 0);
  assert.equal(app.receipts.length, 0);
});

test('write errors identify the failing phase without exposing customer content', () => {
  const app = backend();
  app.fail();
  const result = app.send({ ...sample(), brand: 'PRIVATE-CUSTOMER-CONTENT' });
  assert.equal(result.ok, false);
  assert.equal(result.stage, 'headers');
  assert.equal(result.version, 'consultation-20261029-1');
  assert.equal(JSON.stringify(result).includes('PRIVATE-CUSTOMER-CONTENT'), false);
});

test('metadata errors can be distinguished from header initialization errors', () => {
  const app = backend();
  app.failMetadata();
  const result = app.send(sample());
  assert.equal(result.ok, false);
  assert.equal(result.stage, 'reserve');
  assert.equal(app.rows.length, 1);
});

test('declining materials authorization is retained and does not block submission', () => {
  const app = backend();
  assert.equal(app.send({ ...sample(), materialsConsent: '不同意授權' }).ok, true);
  assert.equal(app.rows[1][10], '不同意授權');
});

test('a business without a website can submit 無', () => {
  const app = backend();
  assert.equal(app.send({ ...sample(), hasWebsite: '沒有', websiteUrl: '無' }).ok, true);
  assert.equal(app.rows[1][9], '無');
});

test('removes the legacy ID column while preserving other record data', () => {
  const oldRow = ['old date', 'Old customer', 'old@example.com', 'Old brand', '', '', '', '', randomUUID()];
  const app = backend({ rows: [legacyHeaders, oldRow], columns: 9 });
  assert.equal(app.send(sample()).ok, true);
  assert.deepEqual(app.rows[1], oldRow.slice(0, -1));
  assert.deepEqual(app.rows[0], visibleHeaders);
  assert.equal(app.columns(), 13);
  assert.equal(app.receipts[0].id, oldRow[8]);
});

test('legacy clients can still submit after upgrading the receiver', () => {
  const app = backend();
  const data = legacySample();
  assert.equal(app.send(data).ok, true);
  assert.equal(app.receipts[0].id, data.submissionId);
  assert.deepEqual(app.rows[1].slice(8), ['', '', '', '', '']);
});

test('existing new headers and duplicate IDs do not create extra rows', () => {
  const app = backend();
  const data = sample();
  app.send(data);
  assert.equal(app.send(data).ok, true);
  assert.equal(app.rows.length, 2);
});

test('renaming a consultation tab does not change its destination', () => {
  const app = backend();
  assert.equal(app.send(sample()).ok, true);
  app.rename('重新命名後的商家資料');
  assert.equal(app.send(sample()).ok, true);
  assert.equal(app.rows.length, 3);
});

test('the consultation tab is identified by headers even when another tab is first', () => {
  const unrelated = backend({ rows: [['其他資料', '備註']] });
  const app = backend({ rows: [visibleHeaders], otherSheets: [unrelated.sheet] });
  assert.equal(app.send(sample()).ok, true);
  assert.equal(app.rows.length, 2);
  assert.deepEqual(unrelated.rows, [['其他資料', '備註']]);
});

test('multiple matching consultation tabs stop both writing and column removal', () => {
  const other = backend({ rows: [visibleHeaders] });
  const app = backend({ rows: [legacyHeaders], otherSheets: [other.sheet] });
  assert.equal(app.send(sample()).ok, false);
  assert.throws(() => app.removeNumber(), /找到多個符合格式的分頁/);
  assert.deepEqual(app.rows, [legacyHeaders]);
  assert.deepEqual(other.rows, [visibleHeaders]);
});

test('several unrelated or blank tabs are not selected automatically', () => {
  const unrelated = backend({ rows: [['其他資料']] });
  const app = backend({ otherSheets: [unrelated.sheet] });
  assert.equal(app.send(sample()).ok, false);
  assert.throws(() => app.removeNumber(), /找不到可辨識的諮詢資料分頁/);
  assert.equal(app.rows.length, 0);
  assert.deepEqual(unrelated.rows, [['其他資料']]);
});

test('manual removal preserves new business fields and historical duplicate detection', () => {
  const id = randomUUID();
  const oldRow = ['date', 'Customer', 'test@example.com', 'Brand', '', '', '', '', id, '有', 'https://example.com', '不同意授權', 'Intro', 'Services'];
  const app = backend({ rows: [[...legacyHeaders, ...extraHeaders], oldRow] });
  app.removeNumber();
  assert.deepEqual(app.rows[0], visibleHeaders);
  assert.deepEqual(app.rows[1], [...oldRow.slice(0, 8), ...oldRow.slice(9)]);
  assert.equal(app.receipts[0].id, id);
  assert.equal(app.send({ ...sample(), submissionId: id }).ok, true);
  assert.equal(app.rows.length, 2);
  app.removeNumber();
  assert.equal(app.receipts.length, 1);
  assert.equal(app.rows[1].length, 13);
});

test('a manually removed ID column is not recreated', () => {
  const app = backend({ rows: [legacyHeaders.slice(0, -1)], columns: 8 });
  assert.equal(app.send(sample()).ok, true);
  assert.deepEqual(app.rows[0], visibleHeaders);
  assert.equal(app.rows[0].includes('提交編號'), false);
});

test('an ID column placed after all business fields is removed without shifting their data', () => {
  const id = randomUUID();
  const row = ['date', 'Customer', 'test@example.com', 'Brand', '', '', '', '', '沒有', '無', '不同意授權', 'Intro', 'Services', id];
  const app = backend({ rows: [[...visibleHeaders, '提交編號'], row] });
  app.removeNumber();
  assert.deepEqual(app.rows[0], visibleHeaders);
  assert.deepEqual(app.rows[1], row.slice(0, -1));
  assert.equal(app.receipts[0].id, id);
});

test('metadata failure retains the legacy ID column and all customer data', () => {
  const oldRow = ['date', 'Customer', 'test@example.com', 'Brand', '', '', '', '', randomUUID()];
  const app = backend({ rows: [legacyHeaders, oldRow] });
  app.failMetadata();
  assert.throws(() => app.removeNumber(), /Metadata write failed/);
  assert.deepEqual(app.rows[0], legacyHeaders);
  assert.deepEqual(app.rows[1], oldRow);
  assert.equal(app.locked(), false);
});

test('a failed row write can be retried without duplicate records', () => {
  const app = backend({ rows: [visibleHeaders] });
  const data = sample();
  app.fail();
  assert.equal(app.send(data).ok, false);
  assert.equal(app.receipts.length, 1);
  app.recover();
  assert.equal(app.send(data).ok, true);
  assert.equal(app.rows.length, 2);
  assert.equal(app.receipts.length, 1);
});

test('a different submission does not overwrite a pending receipt row', () => {
  const app = backend({ rows: [visibleHeaders] });
  const first = { ...sample(), brand: 'First brand' };
  app.fail();
  assert.equal(app.send(first).ok, false);
  app.recover();
  assert.equal(app.send({ ...sample(), brand: 'Second brand' }).ok, true);
  assert.equal(app.send(first).ok, true);
  assert.equal(app.rows[1][3], 'First brand');
  assert.equal(app.rows[2][3], 'Second brand');
});

test('new rows are added when the original sheet is full', () => {
  const app = backend({ rows: [visibleHeaders], maxRows: 1 });
  assert.equal(app.send(sample()).ok, true);
  assert.equal(app.rows.length, 2);
});

test('unrelated column headers are not overwritten', () => {
  const app = backend({ rows: [[...legacyHeaders, 'Internal notes']] });
  assert.equal(app.send(sample()).ok, false);
  assert.equal(app.rows[0][9], 'Internal notes');
  assert.equal(app.rows.length, 1);
});

test('rejects missing consent, invalid URLs and overlong values before writing', () => {
  for (const extra of [
    { contact: '' }, { brand: '' }, { style: ['invalid'] }, { submissionId: 'bad' },
    { materialsConsent: '' }, { materialsConsent: 'yes' }, { hasWebsite: 'maybe' },
    { websiteUrl: 'javascript:alert(1)' }, { hasWebsite: '沒有', websiteUrl: 'https://example.com' },
    { businessIntro: 'x'.repeat(1001) }, { services: 'x'.repeat(1001) }, { schemaVersion: 3 }
  ]) {
    const app = backend();
    assert.equal(app.send({ ...sample(), ...extra }).ok, false, JSON.stringify(extra).slice(0, 100));
    assert.equal(app.rows.length, 0);
  }
});

test('formula-like values are literal in both old and new columns', () => {
  const app = backend();
  app.send({ ...sample(), brand: '=IMPORTXML("url")', contact: '+886123456789', services: '=1+1' });
  assert.equal(app.rows[1][3], "'=IMPORTXML(\"url\")");
  assert.equal(app.rows[1][2], "'+886123456789");
  assert.equal(app.rows[1][12], "'=1+1");
});

test('write failure and deleted target never acknowledge success', () => {
  const app = backend();
  app.fail();
  assert.equal(app.send(sample()).ok, false);
  assert.equal(app.locked(), false);
  const missing = backend();
  missing.deleteTab();
  assert.equal(missing.send(sample()).ok, false);
  assert.equal(missing.rows.length, 0);
});

function frontend(fetcher, endpoint = 'https://script.google.com/macros/s/test/exec') {
  const handlers = {};
  const fields = {
    style: [], brand: 'Test shop', hasWebsite: '有', websiteUrl: 'https://example.com',
    address: '測試營業地址', hasSocialLinks: '', lineUrl: '', facebookUrl: '', instagramUrl: '',
    materialsConsent: '同意授權', materialsUrl: '', businessIntro: '', services: '',
    colors: '白色與深綠色', name: 'Test', contact: 'test@example.com'
  };
  const element = () => ({
    dataset: {}, style: {}, children: [], focus() {}, addEventListener() {},
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = children; }, scrollIntoView() {}
  });
  const button = element();
  const status = element();
  const card = { ...element(), hidden: true };
  const fieldElements = Object.fromEntries(Object.keys(fields).map(key => [key, element()]));
  Object.defineProperty(fieldElements.websiteUrl, 'value', {
    get: () => fields.websiteUrl, set: value => { fields.websiteUrl = value; }
  });
  const form = {
    querySelector: selector => selector.startsWith('button') ? button : fieldElements[selector.match(/name="([^"]+)"/)[1]],
    querySelectorAll: () => fields.style.map(value => ({ value })),
    addEventListener: (type, handler) => { handlers[type] = handler; },
    elements: fieldElements, reportValidity: () => true,
    setAttribute() {}, removeAttribute() {}
  };
  const nodes = {
    '#consultForm': form, '#progressBar': element(), '#progressText': element(),
    '#resultCard': card, '#resultText': element(), '#submitStatus': status,
    '#socialLinkFields': element(), '#backToTop': element(), '#styleSelectionStatus': element()
  };
  const ctx = vm.createContext({
    document: { querySelector: key => nodes[key], createElement: element },
    window: { CONSULT_CONFIG: { googleScriptUrl: endpoint } },
    FormData: class { get(key) { return fieldElements[key]?.disabled ? null : fields[key]; } },
    crypto: { randomUUID }, fetch: fetcher, AbortController, URLSearchParams, URL, setTimeout, clearTimeout
  });
  vm.runInContext(fs.readFileSync('dist/script.js', 'utf8'), ctx);
  return {
    fields, status, button, card, fieldElements, nodes,
    change: target => handlers.change({ target }), submit: () => handlers.submit({ preventDefault() {} })
  };
}

const acknowledge = async (_url, options) => ({
  ok: true, json: async () => ({ ok: true, submissionId: JSON.parse(options.body.get('payload')).submissionId })
});

test('unconfigured form never sends or claims success', async () => {
  const ui = frontend(() => { throw new Error('must not send'); }, '');
  await ui.submit();
  assert.equal(ui.status.dataset.state, 'error');
  assert.equal(ui.card.hidden, true);
});

test('successful submission renders all eleven questions in the summary', async () => {
  const ui = frontend(acknowledge);
  await ui.submit();
  assert.equal(ui.status.dataset.state, 'success');
  assert.equal(ui.card.hidden, false);
  assert.equal(ui.nodes['#resultText'].children[0].children.length, 11);
  assert.equal(ui.button.disabled, false);
});

test('no-website selection fills 無 and switching back restores the previous URL', () => {
  const ui = frontend(acknowledge);
  ui.fields.hasWebsite = '沒有';
  ui.change();
  assert.equal(ui.fields.websiteUrl, '無');
  assert.equal(ui.fieldElements.websiteUrl.readOnly, true);
  ui.fields.hasWebsite = '有';
  ui.change();
  assert.equal(ui.fields.websiteUrl, 'https://example.com');
  assert.equal(ui.fieldElements.websiteUrl.readOnly, false);
});

test('consent is required but may be explicitly declined', async () => {
  let calls = 0;
  const ui = frontend(async (...args) => { calls++; return acknowledge(...args); });
  ui.fields.materialsConsent = '';
  await ui.submit();
  assert.equal(calls, 0);
  ui.fields.materialsConsent = '不同意授權';
  await ui.submit();
  assert.equal(calls, 1);
  assert.equal(ui.status.dataset.state, 'success');
});

test('a website must use HTTP or HTTPS', async () => {
  let calls = 0;
  const ui = frontend(async () => { calls++; });
  ui.fields.websiteUrl = 'javascript:alert(1)';
  await ui.submit();
  assert.equal(calls, 0);
  assert.equal(ui.status.dataset.state, 'error');
});

test('new answers are also included in notes for legacy Google receivers', async () => {
  let payload;
  const ui = frontend(async (url, options) => {
    payload = JSON.parse(options.body.get('payload'));
    return acknowledge(url, options);
  });
  ui.fields.businessIntro = 'x'.repeat(1000);
  ui.fields.services = 'y'.repeat(1000);
  ui.fields.websiteUrl = 'https://example.com/?q=' + 'z'.repeat(1970);
  ui.fields.materialsConsent = '不同意授權';
  await ui.submit();
  assert.equal(payload.schemaVersion, 2);
  assert.ok(payload.references.includes('不同意授權'));
  assert.ok(payload.references.includes(ui.fields.businessIntro));
  assert.ok(payload.references.includes(ui.fields.services));
  assert.ok(payload.references.includes(ui.fields.websiteUrl));
  assert.ok(payload.references.length <= 5000);
});

test('network failure preserves all new answers and reuses the same retry ID', async () => {
  const ids = [];
  const ui = frontend(async (_url, options) => {
    ids.push(JSON.parse(options.body.get('payload')).submissionId);
    throw new Error('Network failed');
  });
  ui.fields.services = '商業攝影';
  ui.fields.address = '測試地址，請勿公開';
  ui.fields.hasSocialLinks = '有';
  ui.fields.lineUrl = 'https://lin.ee/test';
  ui.fields.materialsUrl = 'https://drive.google.com/drive/folders/test';
  await ui.submit();
  await ui.submit();
  assert.equal(ui.status.dataset.state, 'error');
  assert.equal(ui.fields.services, '商業攝影');
  assert.equal(ui.fields.address, '測試地址，請勿公開');
  assert.equal(ui.fields.lineUrl, 'https://lin.ee/test');
  assert.equal(ui.fields.materialsUrl, 'https://drive.google.com/drive/folders/test');
  assert.equal(ids[0], ids[1]);
  assert.equal(ui.button.disabled, false);
});

test('address, materials and labelled social links are saved by the unchanged deployed receiver', async () => {
  const app = backend();
  const ui = frontend(async (_url, options) => ({
    ok: true, json: async () => app.send(JSON.parse(options.body.get('payload')))
  }));
  Object.assign(ui.fields, {
    address: '台北市測試區測試路 12 號 3 樓', hasSocialLinks: '有',
    lineUrl: 'https://lin.ee/test', facebookUrl: 'https://www.facebook.com/test',
    instagramUrl: 'https://www.instagram.com/test/',
    materialsUrl: 'https://drive.google.com/drive/folders/test', style: ['清爽簡約', '自然療癒']
  });
  await ui.submit();
  assert.equal(ui.status.dataset.state, 'success');
  assert.equal(app.rows[0].length, 13);
  const notes = app.rows[1][7];
  for (const text of [
    '店家地址：' + ui.fields.address, '品牌素材雲端連結：' + ui.fields.materialsUrl,
    '是否有社群連結：有', 'LINE 連結：' + ui.fields.lineUrl,
    'Facebook（FB） 連結：' + ui.fields.facebookUrl, 'Instagram（IG） 連結：' + ui.fields.instagramUrl
  ]) assert.ok(notes.includes(text), text);
  assert.equal(app.rows[1][4], '清爽簡約、自然療癒');
});

test('address and colors reject missing or whitespace-only answers', async () => {
  for (const field of ['address', 'colors']) {
    for (const value of ['', '   ']) {
      let calls = 0;
      const ui = frontend(async (...args) => { calls++; return acknowledge(...args); });
      ui.fields[field] = value;
      await ui.submit();
      assert.equal(calls, 0, field);
      assert.equal(ui.status.dataset.state, 'error');
    }
  }
});

test('a third style choice is reversed and deselection permits a replacement', () => {
  const ui = frontend(acknowledge);
  ui.fields.style = ['清爽簡約', '自然療癒', '溫暖親切'];
  const target = { name: 'style', get checked() { return ui.fields.style.includes('溫暖親切'); },
    set checked(value) { if (!value) ui.fields.style = ui.fields.style.filter(style => style !== '溫暖親切'); } };
  ui.change(target);
  assert.deepEqual(ui.fields.style, ['清爽簡約', '自然療癒']);
  assert.ok(ui.nodes['#styleSelectionStatus'].textContent.includes('請先取消'));
  ui.fields.style = ['自然療癒', '溫暖親切'];
  ui.change(target);
  assert.equal(target.checked, true);
  assert.ok(ui.nodes['#styleSelectionStatus'].textContent.includes('已選擇 2 項'));
});

test('submission also blocks more than two styles if change handling is bypassed', async () => {
  let calls = 0;
  const ui = frontend(async (...args) => { calls++; return acknowledge(...args); });
  ui.fields.style = ['清爽簡約', '自然療癒', '溫暖親切'];
  await ui.submit();
  assert.equal(calls, 0);
  assert.equal(ui.status.dataset.state, 'error');
  assert.ok(ui.status.textContent.includes('最多只能選擇 2 項'));
});

test('materials link rejects unsafe protocols, deceptive hosts and credentials', async () => {
  for (const value of ['javascript:alert(1)', 'http://drive.google.com/drive/folders/test',
    'https://drive.google.com.example.com/test', 'https://drive.google.com@unrelated.example/test',
    'https://user:pass@drive.google.com/drive/folders/test']) {
    let calls = 0;
    const ui = frontend(async (...args) => { calls++; return acknowledge(...args); });
    ui.fields.materialsUrl = value;
    await ui.submit();
    assert.equal(calls, 0, value);
    assert.ok(ui.status.textContent.includes('Google 雲端硬碟'));
  }
});

test('choosing yes for social links needs at least one link', async () => {
  let calls = 0;
  const ui = frontend(async (...args) => { calls++; return acknowledge(...args); });
  ui.fields.hasSocialLinks = '有';
  await ui.submit();
  assert.equal(calls, 0);
  assert.equal(ui.status.dataset.state, 'error');
  ui.fields.lineUrl = 'https://lin.ee/test';
  await ui.submit();
  assert.equal(calls, 1);
});

test('LINE IDs and URLs survive submission, receiver storage and success summary', async () => {
  for (const value of ['@your_account', 'private.id-123', '  @Account_123  ', 'https://lin.ee/test', 'https://line.me/ti/p/~private.id']) {
    const app = backend();
    let payload;
    const ui = frontend(async (_url, options) => {
      payload = JSON.parse(options.body.get('payload'));
      return { ok: true, json: async () => app.send(payload) };
    });
    ui.fields.hasSocialLinks = '有';
    ui.fields.lineUrl = value;
    await ui.submit();
    assert.equal(ui.status.dataset.state, 'success', value);
    assert.equal(payload.lineUrl, value.trim());
    assert.ok(app.rows[1][7].includes('LINE 連結：' + value.trim()));
    const rows = ui.nodes['#resultText'].children[0].children;
    assert.ok(rows.some(row => row.children[1].textContent.includes('LINE：' + value.trim())));
  }
});

test('invalid LINE IDs and IDs in other platform fields are rejected', async () => {
  for (const [field, value] of [
    ['lineUrl', '@'], ['lineUrl', '@@account'], ['lineUrl', '@account name'],
    ['lineUrl', 'private id'], ['lineUrl', '@account/path'], ['lineUrl', '@<script>'],
    ['facebookUrl', '@account'], ['instagramUrl', '@account']
  ]) {
    let calls = 0;
    const ui = frontend(async () => { calls++; });
    ui.fields.hasSocialLinks = '有';
    ui.fields[field] = value;
    await ui.submit();
    assert.equal(calls, 0, value);
    assert.equal(ui.status.dataset.state, 'error');
    if (field === 'lineUrl') assert.ok(ui.status.textContent.includes('LINE ID'));
  }
});

test('switching off social links excludes hidden URLs and switching back restores input', async () => {
  let payload;
  const ui = frontend(async (url, options) => {
    payload = JSON.parse(options.body.get('payload'));
    return acknowledge(url, options);
  });
  ui.fields.hasSocialLinks = '有';
  ui.fields.lineUrl = 'https://lin.ee/test';
  ui.change();
  assert.equal(ui.nodes['#socialLinkFields'].hidden, false);
  ui.fields.hasSocialLinks = '沒有';
  ui.change();
  assert.equal(ui.nodes['#socialLinkFields'].hidden, true);
  assert.equal(ui.fieldElements.lineUrl.disabled, true);
  await ui.submit();
  assert.equal(payload.lineUrl, '');
  assert.ok(payload.references.includes('是否有社群連結：沒有'));
  assert.equal(payload.references.includes('https://lin.ee/test'), false);
  ui.fields.hasSocialLinks = '有';
  ui.change();
  assert.equal(ui.fields.lineUrl, 'https://lin.ee/test');
  assert.equal(ui.fieldElements.lineUrl.disabled, false);
});

test('social links reject unsafe URLs and links in the wrong platform field', async () => {
  for (const [field, value] of [
    ['lineUrl', 'javascript:alert(1)'], ['lineUrl', 'https://facebook.com/test'],
    ['facebookUrl', 'https://facebook.com.example.com/test'],
    ['instagramUrl', 'https://instagram.com@unrelated.example/test'],
    ['instagramUrl', 'https://user:pass@instagram.com/test']
  ]) {
    let calls = 0;
    const ui = frontend(async () => { calls++; });
    ui.fields.hasSocialLinks = '有';
    ui.fields[field] = value;
    await ui.submit();
    assert.equal(calls, 0, value);
    assert.equal(ui.status.dataset.state, 'error');
  }
});

test('maximum length new answers survive the existing notes limit without losing dedicated answers', async () => {
  const app = backend();
  let payload;
  const ui = frontend(async (_url, options) => {
    payload = JSON.parse(options.body.get('payload'));
    return { ok: true, json: async () => app.send(payload) };
  });
  const longUrl = host => host + 'x'.repeat(1000 - host.length);
  Object.assign(ui.fields, {
    address: '址'.repeat(500), hasSocialLinks: '有',
    lineUrl: longUrl('https://lin.ee/'), facebookUrl: longUrl('https://facebook.com/'),
    instagramUrl: longUrl('https://instagram.com/'), websiteUrl: 'https://example.com/' + 'z'.repeat(1980),
    businessIntro: '介'.repeat(1000), services: '服'.repeat(1000),
    materialsUrl: longUrl('https://drive.google.com/drive/folders/')
  });
  await ui.submit();
  assert.equal(ui.status.dataset.state, 'success');
  assert.ok(payload.references.length <= 5000);
  for (const field of ['address', 'materialsUrl', 'lineUrl', 'facebookUrl', 'instagramUrl']) assert.ok(app.rows[1][7].includes(ui.fields[field]));
  assert.equal(app.rows[1][9], ui.fields.websiteUrl);
  assert.equal(app.rows[1][11], ui.fields.businessIntro);
  assert.equal(app.rows[1][12], ui.fields.services);
});

test('invalid acknowledgement never displays a success summary', async () => {
  const ui = frontend(async () => ({ ok: true, json: async () => ({ ok: true, submissionId: 'wrong' }) }));
  await ui.submit();
  assert.equal(ui.status.dataset.state, 'error');
  assert.equal(ui.card.hidden, true);
});

test('a second click while pending cannot submit twice', async () => {
  let resolve;
  let calls = 0;
  const ui = frontend((_url, options) => {
    calls++;
    const id = JSON.parse(options.body.get('payload')).submissionId;
    return new Promise(done => { resolve = () => done({ ok: true, json: async () => ({ ok: true, submissionId: id }) }); });
  });
  const first = ui.submit();
  await ui.submit();
  assert.equal(calls, 1);
  resolve();
  await first;
});
