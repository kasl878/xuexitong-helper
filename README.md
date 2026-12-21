# 学习通助手

学习通助手是一个面向 Android 的 LSPosed 模块，用于在学习通（超星）App 的作业、考试和随堂练习页面中显示答题辅助面板。它识别页面中的题目，把题目交给用户自行配置的本机答题服务，再把返回的答案填入页面里的单选、多选、判断、填空或简答控件。

默认**不会自动开始**，也**不会自动交卷**。你可以在页面上随时开始、暂停或继续，并在交卷前自己检查答案。

本项目基于开源项目 [OCS 网课助手](https://github.com/ocsjs/ocsjs) 5.10.5（MIT）的答题能力，并针对新版手机端整卷预览页、手动控制和答案保存做了适配。

## 发布简介

### 它是用来做什么的

- 学习通的作业、考试、随堂练习页面里，有一个手动控制的答题辅助界面。
- 支持单选题、多选题、判断题、填空题和简答题。
- 遇到需要拍照、上传文件或暂不支持的题型时，会标成「需手动」，不会假装已填。
- 整卷预览页会逐题限速写入，等待页面自己的保存请求，避免“页面显示已选、服务器却没有收到”。
- 控制条可以拖动、记住位置、收成小圆球；答题详情页不会显示控制条。

### 它不做什么

- 不自带题库、答案生成服务或任何大模型 API。
- 不包含 API Key、账号、密码、Cookie、考试记录或用户数据。
- 不点击「交卷」，也不会绕过平台风控、修改设备信息或隐藏 LSPosed。

> 请只在自己有权使用的学习场景、自测和练习中使用。自动化答案可能有错，正式提交前请自行核对；不要用它违反学校或考试规则。

## 使用条件

- 已解锁并安装 LSPosed 的 Android 手机。
- 已安装「学习通」（包名 `com.chaoxing.mobile`）。
- 一个用户自己提供的本机答题服务，默认地址为 `http://127.0.0.1:18765/answer`。

本仓库不包含这个答题服务。你可以使用自己的题库、模型或局域网服务，只要实现下面「本机答题服务接口」一节的接口即可。

## 功能

- **仅作用于学习通**：模块只会在 `com.chaoxing.mobile` 的 WebView 中工作，并只针对作业、考试和随堂练习页面注入。
- **手动开始 / 暂停 / 继续**：进入页面后默认暂停，点「开始答题」后才请求本机答题服务；暂停后不会继续写入新答案。
- **两种答题页面**：
  - 原生 OCS 支持的作业/考试页：注入精简后的 OCS 面板。
  - 新版手机端整卷预览页：由 `ocs_compat.js` 识别 `.singleQuesId` 等结构并自动填答。
- **题型支持**：单选、多选、判断、填空、简答。
- **低置信提示**：答题服务返回低置信时会标记，交卷前可重点检查。
- **保存保护**：逐题写入之间至少间隔 1.8 秒；简答题会点击题目内的保存按钮；页面的保存请求偶发失败时会自动重放，最多 3 次。
- **不自动交卷**：OCS 面板的提交方式默认初始化为「不保存也不提交」，兼容层也不会点交卷。

## 范围与边界

- 只作用于学习通，不 hook 系统进程或其他应用。
- 不包含绕过风控、反检测、伪装设备/UA、隐藏 root 或 LSPosed 的逻辑。
- 只保留刷题相关的 OCS 入口；课程学习、视频播放、自动阅读、积分课、问卷和结果查看页不加载答题脚本。
- 为了覆盖安全验证或前端跳转后才出现的考试页，模块会对学习通 WebView 做轻量页面检测（每 2.5 秒一次，最多 15 分钟）；只有 URL 或题面 DOM 确认是答题页后才注入。
- 手机端 OCS 面板默认收起为右下角青绿色胶囊；新版预览页使用独立的控制条。控制条首次进入时默认收成小圆球，可拖动，位置保存在页面域的 `localStorage` 中。
- 答题完成后由你自行检查、保存和交卷；模块不代替你提交试卷。

## 工作原理

1. `ModuleMain` 在 `com.chaoxing.mobile` 进程中 hook 对应 WebView 的 `loadUrl(String)`、`loadUrl(String, Map)` 和 `WebViewClient.onPageFinished`。WebView 构造时也会被发现并接入监控。
2. 每个学习通 WebView 都会挂轻量检测。确认是答题页后：
   - 已知的 OCS 页面：加载内置 OCS 5.10.5 脚本；
   - 不认识的整卷预览页：加载 `ocs_compat.js` 兼容层。
3. 为 WebView 注入名为 `OCSNative` 的 JavaScript 桥，供 `GM_xmlhttpRequest` 和兼容层访问 Java 网络能力，避免 WebView CORS 限制。
4. OCS 脚本包在函数体内通过 `WebView.evaluateJavascript` 执行，避免页面的 `eval`/`new Function` CSP 限制。
5. 兼容层直接识别 `.singleQuesId`、`.singleChoice`、`.mulChoice`、`.trueOrFalse`、`.jdt.editorItem` 等题目结构，支持同源 iframe 和 UEditor。
6. 兼容层把答案点到页面的真实控件，回读选中状态后再计数；选择题会同时校验应选项和不应选项，判断题和简答题会触发页面自己的保存路径。
7. 页面切换、暂停和重试时都不会自动提交试卷。交卷按钮始终由用户点击。

## 手机端界面

- OCS 面板：默认收成右下角胶囊，点开后是底部卡片；面板、下拉菜单和按钮按触控尺寸适配。
- 整卷预览页：`ocs_compat.js` 显示「开始答题/暂停/继续」小条，显示已填数量、低置信、失败、需手动和待核数量；首次进入时默认收起，点圆球展开，右侧「−」可收起。
- 兼容层把首次题目 DOM 样本和写入失败细节 POST 到 `127.0.0.1:18765/debug`，只用于本机排查，不会主动发到外网。
- 首次在手机宽度注入时，模块会把 OCS 的窗口视觉设为 `minimize`，关闭桌面样式和边缘吸附，并将字号设为 13；之后不会覆盖用户自己保存的展开状态。

## 本机答题服务接口

答题服务由使用者自行提供，本仓库不包含实现，也不附带任何 API Key。

### 请求

```http
POST http://127.0.0.1:18765/answer
Content-Type: application/json
X-OCS-Bridge-Token: <你的本机令牌>
```

```json
{
  "title": "题干文本",
  "options": "A. 选项一\nB. 选项二\nC. 选项三\nD. 选项四",
  "type": "single"
}
```

`type` 可能是 `single`、`multiple`、`judgement` 或 `completion`。填空/简答题没有选项时，`options` 为空字符串。

### 响应

```json
{
  "ok": true,
  "question": "题干文本",
  "answer": "A",
  "confidence": "high",
  "source": "local"
}
```

- `ok` 为 `true` 时，模块读取 `answer`；选择题返回选项字母（多选返回如 `ABD`），判断题通常返回 `对`/`错` 或 `A`/`B`。
- 填空题/简答题可以返回一个字符串；多个空可以用换行分隔，或返回 JSON 数组字符串。
- `confidence` 为 `low` 时，页面会标记「低置信」。
- `source` 是可选的来源标识，只用于日志。
- 失败时返回 `{ "ok": false, "error": "..." }` 或 `reason`。

### 令牌设置

公开源码中的令牌是占位符，不是可用密钥。构建前请把下面两处的 `REPLACE_WITH_YOUR_LOCAL_BRIDGE_TOKEN` 替换成你自己的令牌，并让答题服务校验同一个值：

- `app/src/main/java/com/ocsport/chaoxing/ModuleMain.java`
- `app/src/main/assets/ocs_compat.js`

请不要把真实令牌提交到 Git 仓库。

## 构建

需要 JDK 17 和 Android SDK（`compileSdk 36`、`buildToolsVersion 36.0.0`）。仓库自带 Gradle Wrapper：

```bash
export ANDROID_HOME=/path/to/android-sdk
bash scripts/build.sh
bash scripts/test.sh
```

也可以在仓库根目录的 `local.properties` 写入 `sdk.dir=/path/to/android-sdk`。

- 第一次运行 `scripts/build.sh` 时，如果 `keystore/xuexitong-helper.jks` 不存在，会自动生成一个本地签名密钥。
- 可以用环境变量 `XUEXITONG_KEYSTORE_PASSWORD`、`XUEXITONG_KEY_PASSWORD` 和 `XUEXITONG_KEY_ALIAS` 自定义签名信息。
- `keystore/`、`dist/`、`local.properties` 和构建缓存都不纳入 Git 版本管理。
- 构建产物：`dist/xuexitong-helper.apk`。

`scripts/test.sh` 会运行静态测试，并用 `apksigner` 检查 APK。

## 安装

1. 安装 `dist/xuexitong-helper.apk`。
2. 在 LSPosed 管理器中启用模块并勾选「学习通」。
3. 强行停止并重新打开学习通。
4. 进入答题页面后，在控制条或 OCS 面板里手动点「开始答题」。

## 隐私与安全

- 公开仓库不包含答题服务、题库、模型账号、API Key、Cookie、个人考试记录、签名证书或本机路径。
- 模块本身不收集、不上传个人数据；题目会被发送到你配置的本机答题服务，请自行确认该服务的隐私和数据处理方式。
- 仓库内的 OCS 脚本是第三方开源脚本，并经过少量适配；如果你自行启用 OCS 的在线功能，它的外部请求行为由该脚本决定。
- 本仓库的源码用于公开分享，发布前已去除特定账号和本机部署信息；请勿在 issue、截图或提交记录中附带自己的学号、姓名、课程链接或 Cookie。

## 与 OCS 的关系

本项目不是 OCS 官方项目。它内置并修改了 **OCS 网课助手 5.10.5**（MIT），用于提供题目识别与答题面板；原脚本版权归 enncy 所有。对 `ocs.user.js` 的本地修改见 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)。

## 许可证

- 本项目原创代码：MIT License，见 [`LICENSE`](LICENSE)。
- 内置 OCS 脚本：MIT，Copyright (c) 2022 enncy，见 [`vendor/LICENSE.ocsjs`](vendor/LICENSE.ocsjs)。
- libxposed API：Apache License 2.0，见 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)。
