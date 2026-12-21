// Static tests for 学习通助手 (LSPosed module). Run: node tests/test.mjs
// No network, no device, no real account data.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`ok - ${name}`);
}

function javaStringConst(src, name) {
  const m = src.match(new RegExp(name + '\\s*=([\\s\\S]*?);\\s*\\n'));
  assert.ok(m, `${name} not found`);
  const parts = [...m[1].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((x) => JSON.parse('"' + x[1] + '"'));
  return parts.join('');
}

test('scope.list 仅包含 com.chaoxing.mobile', () => {
  const lines = read('app/src/main/resources/META-INF/xposed/scope.list')
    .split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  assert.deepEqual(lines, ['com.chaoxing.mobile']);
});

test('module.prop 声明 minApiVersion/targetApiVersion/staticScope', () => {
  const prop = read('app/src/main/resources/META-INF/xposed/module.prop');
  assert.match(prop, /^minApiVersion=101$/m);
  assert.match(prop, /^targetApiVersion=102$/m);
  assert.match(prop, /^staticScope=true$/m);
});

test('java_init.list 指向 ModuleMain', () => {
  const init = read('app/src/main/resources/META-INF/xposed/java_init.list').trim();
  assert.equal(init, 'com.ocsport.chaoxing.ModuleMain');
});

test('ModuleMain 只处理 com.chaoxing.mobile 且不引用 system_server/systemui', () => {
  const src = read('app/src/main/java/com/ocsport/chaoxing/ModuleMain.java');
  assert.match(src, /TARGET_PACKAGE = "com\.chaoxing\.mobile"/);
  assert.doesNotMatch(src, /system_server|systemui|com\.android\.systemui/i);
  assert.doesNotMatch(src, /chmod|mount\s|su\s+-c|Runtime\.getRuntime\(\)\.exec/);
});

test('ModuleMain 不包含反检测/伪装风控逻辑', () => {
  const src = (read('app/src/main/java/com/ocsport/chaoxing/ModuleMain.java')
    + read('app/src/main/java/com/ocsport/chaoxing/OcsBridge.java')
    + read('app/src/main/assets/ocs_polyfill.js')).toLowerCase();
  for (const banned of ['user-agent', 'useragent', 'frida', 'xposeddetect', 'rootdetect', 'hidedetect']) {
    assert.ok(!src.includes(banned), `unexpected token ${banned}`);
  }
});

test('默认关闭刷课/自动播放配置键在 ModuleMain 中初始化为 false', () => {
  const src = read('app/src/main/java/com/ocsport/chaoxing/ModuleMain.java');
  for (const key of ['cx.new.study.enableMedia', 'cx.new.study.enablePPT', 'cx.new.study.enableChapterTest', 'cx.new.study.autoJumpToUnFinishJob']) {
    assert.ok(src.includes(`'${key}':false`), `missing default false for ${key}`);
  }
});

test('OCS 提交方式首次注入默认是不保存也不提交', () => {
  const src = read('app/src/main/java/com/ocsport/chaoxing/ModuleMain.java');
  assert.ok(src.includes("'common.settings.upload':'nomove'"));
  assert.match(read('README.md'), /提交方式/);
});

test('首次注入预置本机适配器题库配置，且不覆盖已有题库', () => {
  const src = read('app/src/main/java/com/ocsport/chaoxing/ModuleMain.java');
  assert.ok(src.includes('http://127.0.0.1:18765/answer'));
  assert.ok(src.includes('GM_xmlhttpRequest'));
  assert.ok(src.includes('X-OCS-Bridge-Token'));
  assert.ok(src.includes('old===undefined||old===null||(Array.isArray(old)&&old.length===0)'));
  assert.ok(src.includes('window.GM_setValue(ak,ocsw)'));
});

test('ocs_polyfill.js 语法有效并导出全部 GM_* 接口', () => {
  const polyfill = read('app/src/main/assets/ocs_polyfill.js');
  new vm.Script(polyfill, { filename: 'ocs_polyfill.js' });
  const window = { localStorage: { _s: new Map(), getItem(k){return this._s.has(k)?this._s.get(k):null}, setItem(k,v){this._s.set(k,String(v))}, removeItem(k){this._s.delete(k)}, key(i){return [...this._s.keys()][i]}, get length(){return this._s.size} } };
  const sandbox = { window, console };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(polyfill, sandbox);
  for (const fn of ['GM_info', 'unsafeWindow', 'GM_getValue', 'GM_setValue', 'GM_listValues', 'GM_deleteValue', 'GM_addValueChangeListener', 'GM_removeValueChangeListener', 'GM_getTab', 'GM_saveTab', 'GM_notification', 'GM_getResourceText', 'GM_xmlhttpRequest']) {
    assert.ok(fn in window, `missing ${fn}`);
  }
  window.GM_setValue('k', { a: 1 });
  assert.equal(JSON.stringify(window.GM_getValue('k', null)), JSON.stringify({ a: 1 }));
  assert.ok(window.GM_listValues().includes('k'));
  window.GM_deleteValue('k');
  assert.equal(window.GM_getValue('k', 'def'), 'def');
});

test('vendored OCS 脚本完整且保留 MIT 声明', () => {
  const script = read('vendor/ocs.user.js');
  assert.ok(script.length > 800000, `unexpected size ${script.length}`);
  assert.match(script, /@license\s+MIT/);
  assert.ok(read('vendor/LICENSE.ocsjs').includes('MIT License'));
  assert.ok(read('vendor/LICENSE.ocsjs').includes('Copyright (c) 2022 enncy'));
  assert.equal(read('vendor/ocs.user.js'), read('app/src/main/assets/ocs.user.js'));
});

test('OCS 项目脚本下拉菜单在手机上点击展开', () => {
  assert.ok(read('vendor/ocs.user.js').includes('this.trigger="click";this.hideDelay=50'));
});

test('顶栏有在线搜题快捷入口', () => {
  assert.ok(read('vendor/ocs.user.js').includes('await lib.$menu("🌐", { scriptPanelLink: CommonProject.scripts.onlineSearch });'));
});

test('面板只保留刷题相关脚本，学习和阅读类脚本隐藏', () => {
  const v = read('vendor/ocs.user.js');
  const cxStart = v.indexOf('name: "超星学习通"');
  const cxEnd = v.indexOf('name: "智慧职教"', cxStart);
  assert.ok(cxStart > 0 && cxEnd > cxStart, 'chaoxing project not found');
  const cx = v.slice(cxStart, cxEnd);
  for (const title of ['💡 使用提示', '🖥️ 课程学习', '🖥️ 自动阅读', '🖥️ 积分课自动学习']) {
    const idx = cx.indexOf(`name: "${title}"`);
    assert.ok(idx >= 0, `missing script ${title}`);
    assert.match(cx.slice(idx, idx + 300), /hideInPanel: true/, `${title} should be hidden`);
  }
  for (const title of ['✍️ 作业考试脚本', '✍️ 任务列表']) {
    const idx = cx.indexOf(`name: "${title}"`);
    assert.ok(idx >= 0, `missing script ${title}`);
    assert.doesNotMatch(cx.slice(idx, idx + 300), /hideInPanel: true/, `${title} should stay visible`);
  }
  const guide = v.indexOf('name: "🏠 使用教程"');
  assert.ok(guide >= 0, 'missing common guide');
  assert.match(v.slice(guide, guide + 300), /hideInPanel: true/, '通用使用教程 should be hidden');
  assert.ok(v.includes('this.wrapper.id="__ocs_lsp_panel__"'), 'missing OCS panel marker');
  assert.ok(!v.includes('await lib.$menu("🏠"'));
  assert.ok(!v.includes('await lib.$menu(currentStudyScript.name'));
});

test('assets 包含 LICENSE.ocsjs/meta/polyfill', () => {
  for (const f of ['LICENSE.ocsjs', 'ocs.meta.js', 'ocs.user.js', 'ocs_polyfill.js', 'ocs_compat.js']) {
    assert.ok(fs.existsSync(path.join(ROOT, 'app/src/main/assets', f)), `missing asset ${f}`);
  }
});

test('ocs_compat.js 语法有效，并只通过本机答案桥作答', () => {
  const src = read('app/src/main/assets/ocs_compat.js');
  new vm.Script(src, { filename: 'ocs_compat.js' });
  assert.ok(src.includes('http://127.0.0.1:18765/answer'));
  assert.ok(src.includes('X-OCS-Bridge-Token'));
  assert.ok(src.includes('OCSNative.request'));
  assert.ok(src.includes('singleoption'));
  assert.ok(src.includes('timuStyle'));
  assert.ok(src.includes('__ocs_lsp_compat_bar__'));
  assert.ok(src.includes('__ocs_lsp_compat_toggle__'));
  assert.match(src, /started:\s*false/);
  assert.ok(src.includes('solverActive()'));
  assert.ok(src.includes('function optionClickTargets(row)'));
  assert.ok(src.includes('function selectRowState(row, want, rows)'));
  assert.ok(src.includes('function applyChoice(box, data, kind)'));
  assert.ok(src.includes('dispatchTouchLike'));
  assert.ok(src.includes('dispatchMouseLike'));
  assert.ok(src.includes('isVisuallySelected'));
  assert.ok(src.includes('function retryFailedBoxes()'));
  assert.ok(src.includes('function maybeDebugFailure'));
  assert.ok(src.includes('__ocsCompatSolveFinal = false'));
  // 保存可靠性：扫描器不覆盖查看详情页，每次写题之间限速，并等待页面自己的保存请求。
  assert.ok(src.includes('function shouldSkipCompatPage()'));
  assert.ok(src.includes('look-detail'));
  assert.ok(src.includes('var WRITE_GAP_MS = 1800'));
  assert.ok(src.includes('function queueWrite(fn)'));
  assert.ok(src.includes('function waitForSaveAck('));
  assert.ok(src.includes('function installNetWatch('));
  assert.ok(src.includes('function isRetryableSaveUrl('));
  assert.ok(src.includes('function retrySaveRequest('));
  assert.ok(src.includes('setRequestHeader'));
  assert.ok(src.includes('save_retry_done'));
  assert.ok(src.includes('saveUnconfirmed'));
  assert.ok(src.includes('queueWrite(async function ()'));
  assert.ok(src.includes('forceSaveBtn'));
  assert.ok(src.includes('triggerCompletionSave'));
  // 悬浮条可拖动、位置记忆、可收起成小球。
  assert.ok(src.includes('function attachControlDrag(bar)'));
  assert.ok(src.includes('pointermove'));
  assert.ok(src.includes('ocs-c-collapsed'));
  assert.ok(src.includes('ocs-c-bubble'));
  assert.ok(src.includes('storeControlPosition(bar)'));
  // 不提交试卷，只填答案。
  assert.doesNotMatch(src, /\.submit\s*\(|交卷/i);
});

test('手机端默认手动开始：OCS 和兼容层都不会进入页面就作答', () => {
  const defaults = javaStringConst(read('app/src/main/java/com/ocsport/chaoxing/ModuleMain.java'), 'DEFAULTS_JS');
  const window = { GM_getValue: () => undefined, GM_setValue: () => {} };
  vm.runInNewContext(defaults, { window });
  assert.equal(window.__OCS_LSP_MANUAL_START__, true);

  const vendor = read('vendor/ocs.user.js');
  assert.ok(vendor.includes('window.__OCS_LSP_MANUAL_START__ === true'));
  assert.ok(vendor.includes('已改为手动开始'));
  assert.match(vendor, /if \(manualStart\)\s*\{[\s\S]{0,500}renderPanelBody\(\);/);

  const compat = read('app/src/main/assets/ocs_compat.js');
  assert.match(compat, /if \(!SOLVER\.started\)[\s\S]{0,300}SOLVER\.started = true/);
  assert.match(compat, /if \(!bridgeAvailable\(\) \|\| !solverActive\(\)\) return;/);
});

test('README 与 THIRD_PARTY_NOTICES 包含约定文本', () => {
  assert.ok(read('README.md').includes('LSPosed'));
  assert.ok(read('README.md').includes('OCS'));
  assert.ok(read('THIRD_PARTY_NOTICES.md').includes('MIT'));
});

test('应用显示名、项目名和 APK 名称已改为学习通助手', () => {
  const manifest = read('app/src/main/AndroidManifest.xml');
  assert.ok(manifest.includes('android:label="学习通助手"'));
  assert.ok(!manifest.includes('OCS 学习通助手'));
  assert.match(read('settings.gradle.kts'), /rootProject\.name = "xuexitong-helper"/);
  assert.ok(read('scripts/build.sh').includes('xuexitong-helper.apk'));
});

test('公开版本不包含本机路径、真实桥接令牌或私有评测数据', () => {
  const compat = read('app/src/main/assets/ocs_compat.js');
  const module = read('app/src/main/java/com/ocsport/chaoxing/ModuleMain.java');
  assert.ok(compat.includes('REPLACE_WITH_YOUR_LOCAL_BRIDGE_TOKEN'));
  assert.ok(module.includes('REPLACE_WITH_YOUR_LOCAL_BRIDGE_TOKEN'));
  assert.ok(!/var BRIDGE_TOKEN = "[0-9a-f]{24,}"/i.test(compat));
  for (const file of [
    'README.md',
    'app/src/main/java/com/ocsport/chaoxing/ModuleMain.java',
    'scripts/build.sh',
    'scripts/test.sh',
    'app/build.gradle.kts',
  ]) {
    assert.ok(!read(file).includes('/root/'), `${file} still contains a local home path`);
    assert.ok(!read(file).includes('/sdcard/'), `${file} still contains a local storage path`);
  }
  assert.ok(!fs.existsSync(path.join(ROOT, 'eval')), 'eval data should not be part of the public repo');
  assert.ok(!fs.existsSync(path.join(ROOT, 'keystore', 'ocs-port.jks')), 'private signing key must not be published');
});

test('注入脚本语法有效（从 ModuleMain.java 提取字符串拼接）', () => {
  const src = read('app/src/main/java/com/ocsport/chaoxing/ModuleMain.java');
  for (const name of ['CHECK_JS', 'DEFAULTS_JS', 'TRACE_JS']) {
    const m = src.match(new RegExp(name + '\\s*=([\\s\\S]*?);\\s*\\n'));
    assert.ok(m, `${name} not found`);
    const parts = [...m[1].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((x) => JSON.parse('"' + x[1] + '"'));
    const js = parts.join('');
    new vm.Script(js, { filename: name });
  }
});

test('loadUrl 两个重载都挂桥，并在页面加载后重试注入', () => {
  const src = read('app/src/main/java/com/ocsport/chaoxing/ModuleMain.java');
  assert.match(src, /getDeclaredMethod\("loadUrl", String\.class\)/);
  assert.match(src, /getDeclaredMethod\("loadUrl", String\.class, Map\.class\)/);
  assert.match(src, /postDelayed/);
  assert.match(src, /evaluateJavascript\(polyfill/);
  assert.match(src, /evaluateJavascript\(wrappedScript/);
  assert.match(src, /evaluateJavascript\(compat/);
  assert.match(src, /getCompatScript\(\)/);
  assert.match(read('app/src/main/java/com/ocsport/chaoxing/OcsBridge.java'), /getCompatScript/);
});

test('OCS 用户脚本包裹进函数后语法有效（顶层 return 不再导致语法错误）', () => {
  const script = read('vendor/ocs.user.js');
  new vm.Script(`(function(){\n${script}\n})()`, { filename: 'ocs-wrapped.js' });
});

test('模块只在作业、考试、随堂练习页面注入 OCS，并持续检测考试页变化', () => {
  const src = read('app/src/main/java/com/ocsport/chaoxing/ModuleMain.java');
  for (const part of [
    '/mooc2/work/dowork',
    '/mooc2/exam/preview',
    '/work/dohomeworknew',
    '/exam/test/reversionteststartnew',
    '/exam/test?',
    '/page/quiz/stu/answerquestion',
  ]) {
    assert.ok(src.includes(part), `missing quiz URL part ${part}`);
  }
  assert.doesNotMatch(src, /isChaoxingQuizUrl/);
  assert.match(src, /if \(isChaoxingUrl\(url\)\) ensureBridge\(view, loader\);/);
  assert.match(src, /isChaoxingUrl\(url\)\) scheduleInject\(view\)/);
  assert.match(src, /isChaoxingUrl\(url\)\) \{\s*ensureBridge\(view, loader\);\s*scheduleInject\(view\);/);
  assert.match(src, /watchQuizPage/);
  assert.match(src, /QUIZ_WATCH_POLL_MS/);
  assert.match(src, /QUIZ_WATCH_MAX_MS/);
  assert.match(src, /hookWebViewConstructors/);
  assert.match(src, /discoverChaoxing/);
  assert.match(src, /getDeclaredConstructors/);

  const check = javaStringConst(src, 'CHECK_JS');
  const run = (href, opts = {}) => {
    const hostname = new URL(href).hostname;
    const location = { href, hostname };
    const window = { location };
    if (opts.bridge !== false) window.OCSNative = {};
    if (opts.injected) window.__OCS_LSP_INJECTED__ = true;
    if (opts.prevUrl) window.__OCS_LSP_URL__ = opts.prevUrl;
    return vm.runInNewContext(check, {
      window,
      location,
      document: {
        readyState: opts.readyState || 'complete',
        querySelector: () => (opts.dom ? {} : null),
        querySelectorAll: () => [],
        getElementById: (id) => (opts.panel && id === '__ocs_lsp_panel__' ? {} : null),
      },
    });
  };

  for (const url of [
    'https://mooc2-ans.chaoxing.com/mooc2/work/dowork?courseId=1&workId=2',
    'https://mooc1.chaoxing.com/exam-ans/exam/test/reVersionTestStartNew?courseId=1',
    'https://mooc1.chaoxing.com/mooc2/exam/preview?courseId=1',
    'https://mooc1.chaoxing.com/work/doHomeWorkNew?courseId=1',
    'https://mooc1.chaoxing.com/exam/test?courseId=1',
    'https://mobilelearn.chaoxing.com/page/quiz/stu/answerQuestion2?id=1',
  ]) {
    assert.equal(run(url), 'go', `should inject: ${url}`);
  }
  for (const url of [
    'https://mooc1.chaoxing.com/mycourse/studentstudy?courseId=1',
    'https://mooc1.chaoxing.com/knowledge/cards?clazzid=1',
    'https://mooc1.chaoxing.com/mooc2/work/view?courseId=1',
    'https://mobilelearn.chaoxing.com/page/active/stuActiveList',
    'https://mooc1.chaoxing.com/page/questionnaire',
  ]) {
    assert.ok(run(url).startsWith('notquiz'), `should not inject: ${url}`);
  }
  assert.equal(run('https://example.com/mooc2/work/dowork'), 'host');
  assert.equal(run('https://mooc1.chaoxing.com/mooc2/work/dowork', { bridge: false }), 'bridge');
  assert.equal(run('https://mooc1.chaoxing.com/mooc2/work/dowork', { readyState: 'loading' }), 'loading');
  assert.equal(run('https://mooc1.chaoxing.com/mooc2/work/dowork', {
    injected: true,
    prevUrl: 'https://mooc1.chaoxing.com/mooc2/work/dowork',
  }), 'done');
  assert.match(run('https://mooc1.chaoxing.com/self-test?selftestMode=1'), /^notquiz notquizurl=https:\/\/mooc1\.chaoxing\.com\/self-test\?selftestMode=1/);
  assert.equal(run('https://mooc1.chaoxing.com/self-test?selftestMode=1', { dom: true }), 'go');
  assert.equal(run('https://mooc1.chaoxing.com/mooc2/work/dowork', { injected: true, panel: true }), 'done');
  assert.equal(run('https://mooc1.chaoxing.com/mooc2/work/dowork', {
    injected: true,
    prevUrl: 'https://mooc1.chaoxing.com/mooc2/work/dowork',
  }), 'done');
  assert.equal(run('https://mooc1.chaoxing.com/mooc2/exam/preview', {
    injected: true,
    prevUrl: 'https://mooc1.chaoxing.com/exam-ans/exam/test/reVersionTestStartNew?courseId=1',
  }), 'go');
  assert.equal(run('https://mooc1.chaoxing.com/mooc2/exam/preview', {
    injected: true,
    prevUrl: 'https://mooc1.chaoxing.com/exam-ans/exam/test/reVersionTestStartNew?courseId=1',
    panel: true,
  }), 'done');
});

test('默认面板不是使用教程，旧学习面板记忆会回到全局设置', () => {
  const vendor = read('vendor/ocs.user.js');
  assert.ok(vendor.includes('defaultPanelName: CommonProject.scripts.settings.namespace'));
  assert.ok(!vendor.includes('defaultPanelName: CommonProject.scripts.guide.namespace'));

  const defaults = javaStringConst(read('app/src/main/java/com/ocsport/chaoxing/ModuleMain.java'), 'DEFAULTS_JS');
  const stored = {};
  let tab = { _current_panel_name_: 'cx.new.study', _uid_: 'u1' };
  const window = {
    GM_getValue: (k, def) => (k in stored ? stored[k] : def),
    GM_setValue: (k, v) => { stored[k] = v; },
    GM_getTab: (cb) => cb(tab),
    GM_saveTab: (next) => { tab = next; },
  };
  vm.runInNewContext(defaults, { window });
  assert.equal(tab._current_panel_name_, 'common.settings');
  assert.equal(stored['common.settings.upload'], 'nomove');
  assert.equal(stored['cx.new.study.enableMedia'], false);

  let quizTab = { _current_panel_name_: 'cx.new.work', _uid_: 'u2' };
  window.GM_getTab = (cb) => cb(quizTab);
  window.GM_saveTab = (next) => { quizTab = next; };
  vm.runInNewContext(defaults, { window });
  assert.equal(quizTab._current_panel_name_, 'cx.new.work');
});

test('手机端 OCS 面板：底部卡片、CXpowerX 风格与可折叠胶囊', () => {
  const vendor = read('vendor/ocs.user.js');
  assert.ok(vendor.includes('/* OCS 手机端 · CXpowerX 风格 */'));
  assert.match(vendor, /@media \(max-width: 760px\)/);
  for (const part of [
    '#0f766e',
    '#f5f6f8',
    'container-element.hidden { display: none !important; }',
    'container-element.minimize',
    'env(safe-area-inset-bottom, 0px)',
    'container-element .configs .configs-body config-element {',
    'container-element .modal-wrapper modal-element {',
    'container-element > .body',
    'container-element > header-element .header-menu-bar {',
    'container-element.minimize > header-element .extra-menu-bar { display: none !important; }',
    'container-element .configs-container.card:not(:has(config-element)) { display: none !important; }',
  ]) {
    assert.ok(vendor.includes(part), `missing mobile UI rule: ${part}`);
  }
  assert.match(vendor, /container-element\.minimize[\s\S]*background: #0f766e !important/);
});

test('手机端首次注入默认收成胶囊，且不会覆盖用户之后手动展开的状态', () => {
  const defaults = javaStringConst(read('app/src/main/java/com/ocsport/chaoxing/ModuleMain.java'), 'DEFAULTS_JS');
  const run = (width, stored) => {
    let tab = { _current_panel_name_: 'common.settings', _uid_: 'u1' };
    const window = {
      innerWidth: width,
      GM_getValue: (k, def) => (k in stored ? stored[k] : def),
      GM_setValue: (k, v) => { stored[k] = v; },
      GM_getTab: (cb) => cb(tab),
      GM_saveTab: (next) => { tab = next; },
    };
    vm.runInNewContext(defaults, { window });
    return tab;
  };
  const stored = {};
  run(390, stored);
  assert.equal(stored['render.panel.visual'], 'minimize');
  assert.equal(stored['render.panel.desktopLayout'], false);
  assert.equal(stored['render.panel.edgeMinimize'], false);
  assert.equal(stored['render.panel.fontsize'], 13);
  assert.equal(stored['common.mobileUiV2'], true);

  stored['render.panel.visual'] = 'normal';
  run(390, stored);
  assert.equal(stored['render.panel.visual'], 'normal', '用户手动展开后不应被再次收起');

  const desktop = {};
  run(1024, desktop);
  assert.equal(desktop['render.panel.visual'], undefined, '宽屏不应套用手机默认折叠');
  assert.equal(desktop['common.mobileUiV2'], undefined);
});

console.log(`\n${passed} passed`);
