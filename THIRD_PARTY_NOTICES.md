# Third-Party Notices

## OCS 网课助手 (ocsjs)

- Files: `vendor/ocs.user.js`, `vendor/ocs.meta.js`, `app/src/main/assets/ocs.user.js`, `app/src/main/assets/ocs.meta.js`, `vendor/LICENSE.ocsjs`
- Version: 5.10.5
- Author: enncy
- Source: https://github.com/ocsjs/ocsjs
- License: MIT License, Copyright (c) 2022 enncy
- Full text: `vendor/LICENSE.ocsjs` (also bundled in the APK as `assets/LICENSE.ocsjs`)

The MIT license permits use, copy, modification and redistribution provided the copyright notice and permission notice are retained.

Local modifications to `ocs.user.js` (5.10.5):

- `DropdownElement.trigger` 的默认值由 `hover` 改为 `click`，让 OCS 面板的项目脚本下拉菜单在触屏上点击展开。原始 5.10.5 文件可从 Source 链接取得；其余逻辑未改。
- 顶部快捷菜单增加 `🌐`（`CommonProject.scripts.onlineSearch`），并去掉 `🏠` 使用教程和当前学习脚本的快捷按钮；最终只保留搜索结果、在线搜题、日志、设置。
- 将超星项目的「💡 使用提示」「🖥️ 课程学习」「🖥️ 自动阅读」「🖥️ 积分课自动学习」以及通用的「🏠 使用教程」标记为 `hideInPanel: true`，让刷题版面板不再显示课程学习类入口。作业考试脚本、随堂练习脚本和答题所需的隐藏脚本保持原逻辑。
- 默认面板由 `CommonProject.scripts.guide.namespace` 改为 `CommonProject.scripts.settings.namespace`；模块注入时会把 OCS 记住的学习/教程类面板名改回 `common.settings`。
- OCS 面板的根容器 `div` 增加 `id="__ocs_lsp_panel__"`，只用于模块判断同一页面里面板是否还在，不改变面板功能和样式。

## libxposed API

- Artifact: `io.github.libxposed:api:102.0.0` (compileOnly, not bundled in the APK)
- Source: https://github.com/libxposed/api
- License: Apache License 2.0
