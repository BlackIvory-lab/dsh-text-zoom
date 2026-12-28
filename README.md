# DeepSeek Harness 文本界面缩放插件 (`dsh-text-zoom`)

专为 **DeepSeek Harness (`dsh`)** 桌面端与 Web 端打造的原生界面缩放插件，支持精细调节文本界面缩放比例，自动记忆偏好并无缝融入原生亮/暗色主题。

## 核心功能

- **三种缩放模式自由切换**：
  1. **仅对话文本（默认推荐）**：按比例缩放对话消息流（包含用户气泡、Markdown 正文、标题、表格、思考块等），同时保持侧边栏、顶栏和窗口布局整洁不变形。
  2. **全局字号 Token**：联动调整 `--dsh-content-font-size`、`--dsh-code-font-size`、`--dsh-terminal-font-size` 等原生字号变量。
  3. **整个应用界面**：整体等比缩放整个 DeepSeek Harness 界面，并自动反缩放本插件自身控件与 `@sky_wing_dn/dsh-fairy-zzz` 皮肤层，避免浮层图标变形或偏移。
- **精细化开关**：
  - 独立控制**是否同步缩放输入框**。
  - 独立控制**是否同步缩放代码块**（关闭后正文放大时代码块维持 100% 原始尺寸，不折行）。
- **四种快捷调节方式**：
  - **原生设置页**：打开 DeepSeek Harness「设置」→ 左侧选择 **「文本缩放」**。
  - **会话顶栏按钮**：会话右上角工具栏直接显示当前比例（如 `Aa 120%`），点击展开快捷浮层。
  - **按需弹出悬浮控制框**：平时自动隐藏不占空间；当使用滚轮、快捷键等方式进行缩放调整时自动弹出，支持拖动位置与直接微调，无操作 5 秒后自动隐藏（鼠标悬停或操作期间自动暂停倒计时）。
  - **鼠标滚轮 & 键盘快捷键**：
    - `Ctrl + 鼠标滚轮`：以 5% 步进平滑放大 / 缩小。
    - `Ctrl + =` 或 `Alt + =`：放大 10%。
    - `Ctrl + -` 或 `Alt + -`：缩小 10%。
    - `Ctrl + 0` 或 `Alt + 0`：一键恢复默认 100%。
- **自动记忆与跨窗口同步**：配置自动保存在 `localStorage` 中，下次启动或新开窗口自动恢复。

## 安装方法（Windows）

在插件目录 `dsh-text-zoom` 下运行一键安装脚本：

```powershell
powershell -ExecutionPolicy Bypass -File .\install-windows.ps1
```

脚本会自动：
1. 定位当前用户的 DeepSeek Harness profile（默认为 `%USERPROFILE%\.dsh\profiles\desktop`）。
2. 在 `<profile>\package.json` 的 `dependencies` 中以 `link:` 方式注册 `dsh-text-zoom`，并加入到 `dsh.profile.bundles` 列表（同时自动备份原 `package.json` 为 `package.json.bak`）。
3. 调用 DSH 自带的 `pnpm install` 同步依赖树与 `node_modules\dsh-text-zoom` 链接，确保插件可在 DSH 插件管理中正常显示，且后续安装/更新其他插件时不会被 `pnpm` 清理。

安装完成后，**完全退出并重新启动 DeepSeek Harness** 即可生效。

## 卸载方法

```powershell
powershell -ExecutionPolicy Bypass -File .\install-windows.ps1 -Uninstall
```

然后完全退出并重新启动 DeepSeek Harness。

## 目录结构

```text
dsh-text-zoom/
├── package.json         # DSH Bundle & Client 插件清单
├── index.js             # Cordis Host 端入口
├── client.js            # 浏览器/桌面端缩放引擎、设置页、顶栏按钮与悬浮胶囊
├── cordis.patch.yml     # Cordis 插件注册补丁
├── icon.svg             # 插件矢量图标
├── install-windows.ps1  # Windows 一键安装/卸载脚本
└── README.md            # 使用说明
```
