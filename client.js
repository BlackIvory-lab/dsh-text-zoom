/**
 * dsh-text-zoom — DeepSeek Harness 客户端文本界面缩放插件
 *
 * 功能：
 * 1. 三种缩放模式：
 *    - text（默认）：对话文本区域等比缩放（精准作用于消息回合，保持侧栏与顶栏布局不乱）
 *    - font：全局字号 Token 缩放（联动 --dsh-content-font-size / code / terminal 等字号变量）
 *    - page：整个界面等比缩放（自动反缩放本插件 UI 与 Fairy 皮肤覆盖层）
 * 2. 四种调节入口：
 *    - DeepSeek Harness 设置页原生「文本缩放」面板（settings.section slot）
 *    - 会话顶栏右上角快捷缩放按钮与弹出菜单（conversation.session.header.utilities slot）
 *    - 可拖拽、可折叠、可隐藏的页内悬浮控制胶囊
 *    - Ctrl + 鼠标滚轮 & Ctrl/Alt + '=' / '-' / '0' 快捷键
 * 3. 自动持久化到 localStorage，支持跨窗口同步；插件卸载时彻底清理所有副作用。
 */
window.__ModuleLoader__.load({
  id: 'dsh-text-zoom',
  factory(require) {
    'use strict'

    const PKG_ID = 'dsh-text-zoom'
    const STORAGE_KEY = 'dsh-text-zoom.config.v1'
    const POS_STORAGE_KEY = 'dsh-text-zoom.float-pos.v1'
    const ZOOM_STYLE_ID = 'dsh-text-zoom-scale-css'
    const UI_STYLE_ID = 'dsh-text-zoom-ui-css'
    const FLOAT_ID = 'dsh-text-zoom-float'
    const TOAST_ID = 'dsh-text-zoom-toast'

    const MIN_SCALE = 50
    const MAX_SCALE = 250
    const WHEEL_STEP = 5
    const KEY_STEP = 10
    const FLOAT_AUTO_HIDE_MS = 5000
    const PRESETS = [80, 90, 100, 115, 130, 150, 175, 200]

    const MODE_META = {
      text: {
        label: '对话文本',
        fullLabel: '仅对话文本界面（推荐）',
        desc: '等比缩放对话消息区，侧边栏与窗口顶栏保持原尺寸',
      },
      font: {
        label: '全局字号',
        fullLabel: '全局字号 Token',
        desc: '联动调整正文字号、代码字号与终端字号变量',
      },
      page: {
        label: '整个界面',
        fullLabel: '整个应用界面',
        desc: '整体缩放整个 DeepSeek Harness 界面（兼容 Fairy 浮层）',
      },
    }

    const DEFAULT_CONFIG = {
      scale: 100,
      mode: 'text',           // 'text' | 'font' | 'page'
      scaleInput: true,       // 文本模式下同步缩放输入框
      scaleCode: true,        // 文本/字号模式下同步缩放代码块
      showHeaderButton: true, // 在会话顶栏显示快捷按钮
      showFloatingBar: true,  // 显示右下角可拖拽悬浮胶囊
      enableWheel: true,      // 启用 Ctrl + 滚轮缩放
      enableShortcuts: true,  // 启用 Ctrl/Alt + = / - / 0 快捷键
    }

    let react = null
    try {
      react = require('react')
    } catch {
      react = null
    }

    function clampScale(v) {
      const n = Math.round(Number(v))
      if (!Number.isFinite(n)) return 100
      return Math.min(MAX_SCALE, Math.max(MIN_SCALE, n))
    }

    function normalizeConfig(raw) {
      const merged = Object.assign({}, DEFAULT_CONFIG, raw && typeof raw === 'object' ? raw : {})
      merged.scale = clampScale(merged.scale)
      if (!MODE_META[merged.mode]) merged.mode = 'text'
      merged.scaleInput = Boolean(merged.scaleInput)
      merged.scaleCode = Boolean(merged.scaleCode)
      merged.showHeaderButton = Boolean(merged.showHeaderButton)
      merged.showFloatingBar = Boolean(merged.showFloatingBar)
      merged.enableWheel = Boolean(merged.enableWheel)
      merged.enableShortcuts = Boolean(merged.enableShortcuts)
      return merged
    }

    function loadConfig() {
      try {
        const raw = window.localStorage.getItem(STORAGE_KEY)
        if (!raw) return normalizeConfig(null)
        return normalizeConfig(JSON.parse(raw))
      } catch {
        return normalizeConfig(null)
      }
    }

    function persistConfig(cfg) {
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg))
      } catch {
        // ignore storage errors
      }
    }

    function loadFloatPos() {
      try {
        const raw = window.localStorage.getItem(POS_STORAGE_KEY)
        if (!raw) return null
        const parsed = JSON.parse(raw)
        if (parsed && Number.isFinite(parsed.right) && Number.isFinite(parsed.bottom)) {
          return parsed
        }
      } catch {
        // ignore
      }
      return null
    }

    function saveFloatPos(right, bottom) {
      try {
        window.localStorage.setItem(POS_STORAGE_KEY, JSON.stringify({ right, bottom }))
      } catch {
        // ignore
      }
    }

    /* ── 响应式状态仓库 ─────────────────────────────────────────────── */

    let currentConfig = loadConfig()
    const listeners = new Set()

    function getConfig() {
      return currentConfig
    }

    function subscribe(fn) {
      listeners.add(fn)
      return function unsubscribe() {
        listeners.delete(fn)
      }
    }

    function setConfig(patch, options) {
      const opts = options || {}
      const next = normalizeConfig(Object.assign({}, currentConfig, patch))
      const changed = JSON.stringify(next) !== JSON.stringify(currentConfig)
      currentConfig = next
      if (opts.persist !== false) {
        persistConfig(currentConfig)
      }
      applyZoomStyles(currentConfig)
      updateFloatingDom(currentConfig)
      if (opts.revealFloat) {
        if (currentConfig.showFloatingBar) {
          revealFloatingPanel()
        } else if (opts.toast) {
          const modeName = MODE_META[currentConfig.mode].label
          showToast(modeName + ' ' + currentConfig.scale + '%')
        }
      } else if (opts.toast) {
        const modeName = MODE_META[currentConfig.mode].label
        showToast(modeName + ' ' + currentConfig.scale + '%')
      }
      if (changed && opts.notifyResize) {
        scheduleResizeNotify()
      }
      if (changed) {
        listeners.forEach((fn) => {
          try { fn(currentConfig) } catch { /* ignore */ }
        })
      }
    }

    function stepScale(delta, opts) {
      const o = typeof opts === 'boolean' ? { toast: opts, revealFloat: opts } : (opts || {})
      const next = clampScale(currentConfig.scale + delta)
      setConfig(
        { scale: next },
        {
          toast: Boolean(o.toast),
          revealFloat: Boolean(o.revealFloat),
          notifyResize: currentConfig.mode === 'page',
        },
      )
    }

    function resetScale(opts) {
      const o = typeof opts === 'boolean' ? { toast: opts, revealFloat: opts } : (opts || {})
      setConfig(
        { scale: 100 },
        {
          toast: Boolean(o.toast),
          revealFloat: Boolean(o.revealFloat),
          notifyResize: currentConfig.mode === 'page',
        },
      )
    }

    /* ── 核心样式注入（支持文本/字号/整页三模式）──────────────────────── */

    let resizeTimer = null
    function scheduleResizeNotify() {
      if (resizeTimer !== null) window.clearTimeout(resizeTimer)
      resizeTimer = window.setTimeout(() => {
        resizeTimer = null
        try {
          window.dispatchEvent(new Event('resize'))
        } catch {
          // ignore
        }
      }, 60)
    }

    function ensureStyleTag(id) {
      const head = document.head || document.documentElement
      if (!head) return null
      let el = document.getElementById(id)
      if (!el) {
        el = document.createElement('style')
        el.id = id
        el.setAttribute('data-plugin', PKG_ID)
        head.appendChild(el)
      }
      return el
    }

    function buildZoomCss(cfg) {
      if (cfg.scale === 100) return ''

      const f = (cfg.scale / 100).toFixed(4)
      const inv = (100 / cfg.scale).toFixed(6)
      const lines = []

      if (cfg.mode === 'page') {
        lines.push('/* dsh-text-zoom: 整个应用界面缩放 */')
        lines.push('html[data-dtz-mode="page"] { zoom: ' + f + '; }')
        lines.push('/* 保持插件自身浮层、Toast 与 Fairy 皮肤覆盖层维持 1:1 恒定尺寸 */')
        lines.push(
          'html[data-dtz-mode="page"] #' + FLOAT_ID + ',' +
          'html[data-dtz-mode="page"] #' + TOAST_ID + ',' +
          'html[data-dtz-mode="page"] .fz3-layer,' +
          'html[data-dtz-mode="page"] .fz3-brandmark,' +
          'html[data-dtz-mode="page"] .fz3-hero-brand { zoom: ' + inv + ' !important; }'
        )
        lines.push(
          'html[data-dtz-mode="page"] .fz3-layer .fz3-brandmark,' +
          'html[data-dtz-mode="page"] .fz3-layer .fz3-hero-brand { zoom: 1 !important; }'
        )
        return lines.join('\n')
      }

      if (cfg.mode === 'font') {
        const contentPx = (14 * cfg.scale / 100).toFixed(2) + 'px'
        const secondaryPx = (13 * cfg.scale / 100).toFixed(2) + 'px'
        const codePx = cfg.scaleCode ? (11 * cfg.scale / 100).toFixed(2) + 'px' : '11px'
        const termPx = cfg.scaleCode ? (13 * cfg.scale / 100).toFixed(2) + 'px' : '13px'

        lines.push('/* dsh-text-zoom: 全局字号 Token 缩放 */')
        lines.push(
          'html[data-dtz-mode="font"] body, html[data-dtz-mode="font"] [data-slot="root"] {' +
          '  --dsh-content-font-size: ' + contentPx + ' !important;' +
          '  --dsh-content-font-size-secondary: ' + secondaryPx + ' !important;' +
          '  --dsh-code-font-size: ' + codePx + ' !important;' +
          '  --dsh-terminal-font-size: ' + termPx + ' !important;' +
          '}'
        )
        lines.push(
          'html[data-dtz-mode="font"] [data-chat-turn] [class*="_markdown_"],' +
          'html[data-dtz-mode="font"] [data-chat-turn] .ds-markdown,' +
          'html[data-dtz-mode="font"] [data-slot="conversation.user.text.node"] {' +
          '  font-size: ' + contentPx + ' !important;' +
          '}'
        )
        if (cfg.scaleInput) {
          lines.push(
            'html[data-dtz-mode="font"] [data-composer-input],' +
            'html[data-dtz-mode="font"] [data-lexical-editor],' +
            'html[data-dtz-mode="font"] [data-composer-placeholder],' +
            'html[data-dtz-mode="font"] [data-slot="conversation.composer"] textarea {' +
            '  font-size: ' + contentPx + ' !important;' +
            '}'
          )
        }
        return lines.join('\n')
      }

      // 默认模式：mode === 'text'（仅对话文本界面等比缩放）
      lines.push('/* dsh-text-zoom: 仅对话文本界面等比缩放（防嵌套双重叠加） */')
      lines.push(
        'html[data-dtz-mode="text"] [data-chat-turn]:not([data-chat-turn] [data-chat-turn]),' +
        'html[data-dtz-mode="text"] [data-slot="conversation.user.text.node"]:not([data-chat-turn] *),' +
        'html[data-dtz-mode="text"] .ds-markdown:not([data-chat-turn] *):not(.ds-markdown .ds-markdown),' +
        'html[data-dtz-mode="text"] [class*="_markdown_"]:not([data-chat-turn] *):not([class*="_markdown_"] [class*="_markdown_"]) {' +
        '  zoom: ' + f + ' !important;' +
        '  max-width: 100%;' +
        '}'
      )

      if (!cfg.scaleCode) {
        lines.push('/* 关闭同步缩放代码块：让代码块保持 100% 原始大小 */')
        lines.push(
          'html[data-dtz-mode="text"] [data-chat-turn] .md-code-block,' +
          'html[data-dtz-mode="text"] [data-chat-turn] pre:not(.md-code-block pre),' +
          'html[data-dtz-mode="text"] .ds-markdown .md-code-block,' +
          'html[data-dtz-mode="text"] .ds-markdown pre:not(.md-code-block pre) {' +
          '  zoom: ' + inv + ' !important;' +
          '}'
        )
        lines.push(
          'html[data-dtz-mode="text"] .md-code-block pre {' +
          '  zoom: 1 !important;' +
          '}'
        )
      }

      if (cfg.scaleInput) {
        lines.push('/* 同步缩放底部输入区文字 */')
        lines.push(
          'html[data-dtz-mode="text"] [data-composer-input]:not([data-composer-input] [data-composer-input]),' +
          'html[data-dtz-mode="text"] [data-lexical-editor]:not([data-composer-input] *),' +
          'html[data-dtz-mode="text"] [data-composer-placeholder]:not([data-composer-input] *),' +
          'html[data-dtz-mode="text"] [data-slot="conversation.composer"] textarea:not([data-composer-input] *) {' +
          '  zoom: ' + f + ' !important;' +
          '}'
        )
      }

      return lines.join('\n')
    }

    function applyZoomStyles(cfg) {
      const root = document.documentElement
      if (!root) return

      if (cfg.scale === 100) {
        root.removeAttribute('data-dtz-mode')
        root.style.removeProperty('--dtz-scale')
        root.style.removeProperty('--dtz-inv')
        const existing = document.getElementById(ZOOM_STYLE_ID)
        if (existing) existing.remove()
        return
      }

      root.setAttribute('data-dtz-mode', cfg.mode)
      root.style.setProperty('--dtz-scale', (cfg.scale / 100).toFixed(4))
      root.style.setProperty('--dtz-inv', (100 / cfg.scale).toFixed(6))

      const styleEl = ensureStyleTag(ZOOM_STYLE_ID)
      if (styleEl) {
        styleEl.textContent = buildZoomCss(cfg)
      }
    }

    /* ── 插件自身 UI 样式（使用 DSH 原生 --dsw-* 主题变量）────────────── */

    const UI_CSS = `
/* 顶栏按钮与弹出卡片 */
.dtz-header-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
}
.dtz-header-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 28px;
  padding: 0 9px;
  border-radius: var(--dsw-radius-sm, 8px);
  border: 1px solid transparent;
  background: transparent;
  color: var(--dsw-alias-label-secondary, #6b7280);
  font-size: 12px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
  transition: background-color 0.14s ease, color 0.14s ease, border-color 0.14s ease;
}
.dtz-header-btn:hover,
.dtz-header-btn.is-active {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.12));
  color: var(--dsw-alias-label-primary, #111827);
}
.dtz-header-btn.is-zoomed {
  color: var(--dsw-alias-state-business-primary, #4176e6);
}
.dtz-popover {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 2147483000;
  width: 268px;
  padding: 12px;
  border-radius: var(--dsw-radius-lg, 14px);
  background: var(--dsw-alias-bg-layer-2, #ffffff);
  color: var(--dsw-alias-label-primary, #111827);
  border: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.22));
  box-shadow: var(--dsw-elevation-prominent, 0 12px 32px rgba(0, 0, 0, 0.22));
  backdrop-filter: blur(16px);
  font-family: var(--dsw-font-family, system-ui, -apple-system, sans-serif);
  font-size: 12px;
  line-height: 1.4;
}

/* 通用控件 */
.dtz-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.dtz-btn {
  height: 28px;
  min-width: 34px;
  padding: 0 8px;
  border-radius: var(--dsw-radius-sm, 8px);
  border: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.22));
  background: var(--dsw-alias-bg-layer-1, rgba(127, 127, 127, 0.08));
  color: var(--dsw-alias-label-primary, inherit);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.12s ease;
}
.dtz-btn:hover {
  border-color: var(--dsw-alias-state-business-primary, #4176e6);
  color: var(--dsw-alias-state-business-primary, #4176e6);
}
.dtz-btn.is-primary {
  background: var(--dsw-alias-button-info-fill, #4176e6);
  border-color: var(--dsw-alias-button-info-fill, #4176e6);
  color: var(--dsw-alias-label-primary-foreground, #ffffff);
}
.dtz-slider {
  width: 100%;
  margin: 8px 0;
  accent-color: var(--dsw-alias-button-info-fill, #4176e6);
  cursor: pointer;
}
.dtz-presets {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 5px;
  margin-top: 6px;
}
.dtz-preset {
  height: 24px;
  border-radius: 6px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.2));
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
  transition: all 0.12s ease;
}
.dtz-preset:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.12));
  color: var(--dsw-alias-label-primary, inherit);
}
.dtz-preset.is-active {
  background: var(--dsw-alias-button-info-fill, #4176e6);
  border-color: var(--dsw-alias-button-info-fill, #4176e6);
  color: var(--dsw-alias-label-primary-foreground, #ffffff);
}
.dtz-modes {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 4px;
  padding: 3px;
  border-radius: 9px;
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.1));
  margin-top: 10px;
}
.dtz-mode-btn {
  height: 26px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.12s ease;
}
.dtz-mode-btn.is-active {
  background: var(--dsw-alias-bg-layer-2, #ffffff);
  color: var(--dsw-alias-state-business-primary, #4176e6);
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.12);
}

/* 设置页原生物料卡片 */
.dtz-settings {
  display: flex;
  flex-direction: column;
  gap: 14px;
  color: var(--dsw-alias-label-primary, inherit);
  font-family: var(--dsw-font-family, inherit);
}
.dtz-card {
  padding: 16px;
  border-radius: var(--dsw-radius-xl, 16px);
  background: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-1, rgba(127, 127, 127, 0.06)));
  border: 1px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.18)));
}
.dtz-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}
.dtz-card-title {
  font-size: 14px;
  font-weight: 600;
}
.dtz-card-sub {
  font-size: 12px;
  color: var(--dsw-alias-label-tertiary, #888);
  margin-top: 2px;
}
.dtz-badge {
  padding: 3px 10px;
  border-radius: 999px;
  background: var(--dsw-alias-button-info-fill, #4176e6);
  color: var(--dsw-alias-label-primary-foreground, #ffffff);
  font-size: 13px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.dtz-setting-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.dtz-setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.dtz-setting-row.is-disabled {
  opacity: 0.45;
  pointer-events: none;
}
.dtz-switch {
  appearance: none;
  width: 36px;
  height: 20px;
  border-radius: 999px;
  background: var(--dsw-alias-border-l3, rgba(127, 127, 127, 0.35));
  position: relative;
  cursor: pointer;
  flex-shrink: 0;
  transition: background-color 0.16s ease;
}
.dtz-switch::after {
  content: "";
  position: absolute;
  top: 2px;
  left: 2px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: #ffffff;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.26);
  transition: transform 0.16s ease;
}
.dtz-switch:checked {
  background: var(--dsw-alias-button-info-fill, #4176e6);
}
.dtz-switch:checked::after {
  transform: translateX(16px);
}
.dtz-mode-cards {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
}
.dtz-mode-card {
  text-align: left;
  padding: 10px;
  border-radius: var(--dsw-radius-md, 12px);
  border: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.2));
  background: transparent;
  color: var(--dsw-alias-label-primary, inherit);
  cursor: pointer;
  transition: all 0.14s ease;
}
.dtz-mode-card:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.08));
}
.dtz-mode-card.is-active {
  border-color: var(--dsw-alias-state-business-primary, #4176e6);
  background: var(--dsw-alias-interactive-bg-hover, rgba(65, 118, 230, 0.08));
}
.dtz-mode-card-title {
  font-size: 13px;
  font-weight: 600;
  margin-bottom: 4px;
}
.dtz-mode-card-desc {
  font-size: 11px;
  color: var(--dsw-alias-label-tertiary, #888);
  line-height: 1.35;
}

/* 页内按需弹出的可拖拽悬浮框（无操作 5 秒自动隐藏） */
#${FLOAT_ID} {
  position: fixed;
  right: 20px;
  bottom: 92px;
  z-index: 2147482900;
  user-select: none;
  font-family: var(--dsw-font-family, system-ui, -apple-system, sans-serif);
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transform: translateY(8px);
  transition: opacity 0.18s ease, transform 0.18s ease, visibility 0.18s ease;
}
#${FLOAT_ID}.is-visible {
  opacity: 1;
  visibility: visible;
  pointer-events: auto;
  transform: translateY(0);
}
#${FLOAT_ID}.is-hidden {
  display: none !important;
}
#${FLOAT_ID} .dtz-float-panel {
  width: 256px;
  padding: 12px;
  border-radius: var(--dsw-radius-lg, 14px);
  background: var(--dsw-alias-bg-layer-2, rgba(32, 35, 46, 0.96));
  color: var(--dsw-alias-label-primary, #f3f4f6);
  border: 1px solid var(--dsw-alias-border-l2, rgba(148, 163, 184, 0.24));
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.28);
  backdrop-filter: blur(16px);
  font-size: 12px;
}
#${FLOAT_ID} .dtz-float-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
  cursor: grab;
}
#${FLOAT_ID} .dtz-float-head:active {
  cursor: grabbing;
}
#${FLOAT_ID} .dtz-float-meta {
  display: flex;
  align-items: center;
  gap: 6px;
}
#${FLOAT_ID} .dtz-float-hint {
  font-size: 10.5px;
  color: var(--dsw-alias-label-tertiary, #9ca3af);
  font-weight: 400;
}
#${FLOAT_ID} .dtz-float-close {
  border: none;
  background: transparent;
  color: var(--dsw-alias-label-tertiary, #9ca3af);
  font-size: 16px;
  line-height: 1;
  padding: 2px 5px;
  border-radius: 6px;
  cursor: pointer;
}
#${FLOAT_ID} .dtz-float-close:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.16));
  color: var(--dsw-alias-label-primary, #ffffff);
}

/* 轻提示 Toast */
#${TOAST_ID} {
  position: fixed;
  top: 52px;
  right: 20px;
  z-index: 2147483647;
  padding: 7px 14px;
  border-radius: 999px;
  font-size: 13px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  font-family: var(--dsw-font-family, system-ui, -apple-system, sans-serif);
  background: var(--dsw-alias-toast-bg, rgba(15, 23, 42, 0.88));
  color: var(--dsw-alias-toast-label, #f8fafc);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.24);
  pointer-events: none;
  user-select: none;
  opacity: 0;
  transform: translateY(-4px);
  transition: opacity 0.14s ease, transform 0.14s ease;
}
#${TOAST_ID}.is-visible {
  opacity: 1;
  transform: translateY(0);
}
`

    function ensureUiStyles() {
      const el = ensureStyleTag(UI_STYLE_ID)
      if (el) el.textContent = UI_CSS
    }

    /* ── Toast 提示 ─────────────────────────────────────────────────── */

    let toastTimer = null
    function showToast(text) {
      const parent = document.body || document.documentElement
      if (!parent) return
      let el = document.getElementById(TOAST_ID)
      if (!el) {
        el = document.createElement('div')
        el.id = TOAST_ID
        el.setAttribute('data-dtz-ignore', 'true')
        parent.appendChild(el)
      }
      el.textContent = text
      el.classList.add('is-visible')
      if (toastTimer !== null) window.clearTimeout(toastTimer)
      toastTimer = window.setTimeout(() => {
        if (el) el.classList.remove('is-visible')
        toastTimer = null
      }, 1150)
    }

    /* ── 页内按需显示的悬浮控制框（无操作 5 秒后自动隐藏）────────────── */

    let floatRoot = null
    let floatVisible = false
    let floatHovered = false
    let floatDragging = false
    let floatHideTimer = null

    function clearFloatHideTimer() {
      if (floatHideTimer !== null) {
        window.clearTimeout(floatHideTimer)
        floatHideTimer = null
      }
    }

    function hideFloatingPanel() {
      clearFloatHideTimer()
      floatVisible = false
      if (floatRoot && floatRoot.isConnected) {
        floatRoot.classList.remove('is-visible')
      }
    }

    function scheduleFloatAutoHide() {
      clearFloatHideTimer()
      if (!floatVisible || floatHovered || floatDragging) return
      floatHideTimer = window.setTimeout(() => {
        floatHideTimer = null
        if (!floatHovered && !floatDragging) {
          hideFloatingPanel()
        }
      }, FLOAT_AUTO_HIDE_MS)
    }

    function revealFloatingPanel() {
      if (!currentConfig.showFloatingBar) return
      if (!floatRoot || !floatRoot.isConnected) {
        mountFloatingDom()
      }
      if (!floatRoot) return
      floatVisible = true
      floatRoot.classList.remove('is-hidden')
      floatRoot.classList.add('is-visible')
      updateFloatingDom(currentConfig)
      scheduleFloatAutoHide()
    }

    function mountFloatingDom() {
      const parent = document.body || document.documentElement
      if (!parent) return
      if (document.getElementById(FLOAT_ID)) {
        floatRoot = document.getElementById(FLOAT_ID)
        updateFloatingDom(currentConfig)
        return
      }

      const root = document.createElement('div')
      root.id = FLOAT_ID
      root.setAttribute('data-dtz-ignore', 'true')

      const savedPos = loadFloatPos()
      if (savedPos) {
        root.style.right = savedPos.right + 'px'
        root.style.bottom = savedPos.bottom + 'px'
      }

      root.innerHTML = [
        '<div class="dtz-float-panel" data-dtz-panel>',
        '  <div class="dtz-float-head" data-dtz-drag title="按住拖动位置">',
        '    <div class="dtz-float-meta">',
        '      <strong style="font-size:13px">文本界面缩放</strong>',
        '      <span class="dtz-float-hint">5秒无操作隐藏</span>',
        '    </div>',
        '    <button type="button" class="dtz-float-close" data-dtz-close title="立即隐藏">×</button>',
        '  </div>',
        '  <div class="dtz-row">',
        '    <button type="button" class="dtz-btn" data-dtz-minus title="缩小 10%">A-</button>',
        '    <button type="button" class="dtz-btn" style="flex:1" data-dtz-reset title="点击恢复 100%">100%</button>',
        '    <button type="button" class="dtz-btn" data-dtz-plus title="放大 10%">A+</button>',
        '  </div>',
        '  <input type="range" class="dtz-slider" data-dtz-slider min="' + MIN_SCALE + '" max="' + MAX_SCALE + '" step="5" value="100" />',
        '  <div class="dtz-presets" data-dtz-presets>',
        PRESETS.map((p) => '<button type="button" class="dtz-preset" data-dtz-preset="' + p + '">' + p + '%</button>').join(''),
        '  </div>',
        '  <div class="dtz-modes" data-dtz-modes>',
        '    <button type="button" class="dtz-mode-btn" data-dtz-mode-btn="text">对话文本</button>',
        '    <button type="button" class="dtz-mode-btn" data-dtz-mode-btn="font">全局字号</button>',
        '    <button type="button" class="dtz-mode-btn" data-dtz-mode-btn="page">整个界面</button>',
        '  </div>',
        '</div>',
      ].join('')

      parent.appendChild(root)
      floatRoot = root

      const dragHead = root.querySelector('[data-dtz-drag]')
      const closeBtn = root.querySelector('[data-dtz-close]')
      const minusBtn = root.querySelector('[data-dtz-minus]')
      const plusBtn = root.querySelector('[data-dtz-plus]')
      const resetBtn = root.querySelector('[data-dtz-reset]')
      const slider = root.querySelector('[data-dtz-slider]')

      // 鼠标进入或聚焦悬浮框时暂停倒计时；离开后重新开始 5 秒倒计时
      root.addEventListener('pointerenter', () => {
        floatHovered = true
        clearFloatHideTimer()
      })
      root.addEventListener('pointerleave', () => {
        floatHovered = false
        scheduleFloatAutoHide()
      })
      root.addEventListener('focusin', () => {
        clearFloatHideTimer()
      })
      root.addEventListener('focusout', () => {
        window.setTimeout(() => {
          if (floatRoot && !floatRoot.contains(document.activeElement) && !floatHovered && !floatDragging) {
            scheduleFloatAutoHide()
          }
        }, 0)
      })
      root.addEventListener('pointerdown', () => {
        clearFloatHideTimer()
      })

      // 按住标题栏拖拽位置
      dragHead.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || e.target === closeBtn) return
        floatDragging = true
        clearFloatHideTimer()
        let moved = false
        const startX = e.clientX
        const startY = e.clientY
        const rect = root.getBoundingClientRect()
        const startRight = Math.max(8, window.innerWidth - rect.right)
        const startBottom = Math.max(8, window.innerHeight - rect.bottom)

        const onMove = (ev) => {
          const dx = ev.clientX - startX
          const dy = ev.clientY - startY
          if (Math.abs(dx) > 4 || Math.abs(dy) > 4) moved = true
          if (!moved) return
          const nextRight = Math.round(Math.max(8, Math.min(window.innerWidth - 64, startRight - dx)))
          const nextBottom = Math.round(Math.max(8, Math.min(window.innerHeight - 48, startBottom - dy)))
          root.style.right = nextRight + 'px'
          root.style.bottom = nextBottom + 'px'
        }

        const onUp = () => {
          window.removeEventListener('pointermove', onMove)
          window.removeEventListener('pointerup', onUp)
          floatDragging = false
          if (moved) {
            const r = parseInt(root.style.right, 10)
            const b = parseInt(root.style.bottom, 10)
            if (Number.isFinite(r) && Number.isFinite(b)) saveFloatPos(r, b)
          }
          scheduleFloatAutoHide()
        }

        window.addEventListener('pointermove', onMove)
        window.addEventListener('pointerup', onUp)
      })

      closeBtn.addEventListener('click', () => {
        floatHovered = false
        hideFloatingPanel()
      })

      minusBtn.addEventListener('click', () => stepScale(-KEY_STEP, true))
      plusBtn.addEventListener('click', () => stepScale(KEY_STEP, true))
      resetBtn.addEventListener('click', () => resetScale(true))

      slider.addEventListener('input', (e) => {
        setConfig({ scale: clampScale(e.target.value) }, { persist: false, revealFloat: true, notifyResize: false })
      })
      slider.addEventListener('change', (e) => {
        setConfig(
          { scale: clampScale(e.target.value) },
          { persist: true, revealFloat: true, notifyResize: currentConfig.mode === 'page' },
        )
      })

      root.querySelectorAll('[data-dtz-preset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const val = Number(btn.getAttribute('data-dtz-preset'))
          setConfig({ scale: val }, { toast: true, revealFloat: true, notifyResize: currentConfig.mode === 'page' })
        })
      })

      root.querySelectorAll('[data-dtz-mode-btn]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const mode = btn.getAttribute('data-dtz-mode-btn')
          setConfig({ mode }, { toast: true, revealFloat: true, notifyResize: true })
        })
      })

      updateFloatingDom(currentConfig)
    }

    function updateFloatingDom(cfg) {
      if (!floatRoot || !floatRoot.isConnected) return
      if (!cfg.showFloatingBar) {
        hideFloatingPanel()
        floatRoot.classList.add('is-hidden')
        return
      }
      floatRoot.classList.remove('is-hidden')

      const resetBtn = floatRoot.querySelector('[data-dtz-reset]')
      const slider = floatRoot.querySelector('[data-dtz-slider]')

      if (resetBtn) resetBtn.textContent = cfg.scale + '%'
      if (slider && slider.value !== String(cfg.scale)) slider.value = String(cfg.scale)

      floatRoot.querySelectorAll('[data-dtz-preset]').forEach((btn) => {
        const val = Number(btn.getAttribute('data-dtz-preset'))
        btn.classList.toggle('is-active', val === cfg.scale)
      })
      floatRoot.querySelectorAll('[data-dtz-mode-btn]').forEach((btn) => {
        const mode = btn.getAttribute('data-dtz-mode-btn')
        btn.classList.toggle('is-active', mode === cfg.mode)
      })
    }

    /* ── React 原生组件（设置页 + 会话顶栏）──────────────────────────── */

    function createReactComponents() {
      if (!react) return null
      const h = react.createElement

      function useZoomConfig() {
        const state = react.useState(getConfig)
        const cfg = state[0]
        const setLocal = state[1]
        react.useEffect(() => subscribe((next) => setLocal(next)), [])
        return cfg
      }

      // 1. 会话顶栏快捷按钮
      function HeaderZoomTrigger() {
        const cfg = useZoomConfig()
        const openState = react.useState(false)
        const open = openState[0]
        const setOpen = openState[1]
        const wrapRef = react.useRef(null)

        react.useEffect(() => {
          if (!open) return undefined
          function onDocMouseDown(e) {
            if (wrapRef.current && !wrapRef.current.contains(e.target)) {
              setOpen(false)
            }
          }
          function onKey(e) {
            if (e.key === 'Escape') setOpen(false)
          }
          document.addEventListener('mousedown', onDocMouseDown, true)
          window.addEventListener('keydown', onKey, true)
          return () => {
            document.removeEventListener('mousedown', onDocMouseDown, true)
            window.removeEventListener('keydown', onKey, true)
          }
        }, [open])

        if (!cfg.showHeaderButton) return null

        return h(
          'div',
          { className: 'dtz-header-wrap', ref: wrapRef, 'data-dtz-ignore': 'true' },
          h(
            'button',
            {
              type: 'button',
              className: 'dtz-header-btn' + (open ? ' is-active' : '') + (cfg.scale !== 100 ? ' is-zoomed' : ''),
              title: '调整文本界面缩放比例（当前：' + MODE_META[cfg.mode].label + ' ' + cfg.scale + '%）',
              onClick: () => setOpen(!open),
            },
            h('span', null, 'Aa'),
            h('span', null, cfg.scale + '%'),
          ),
          open
            ? h(
                'div',
                { className: 'dtz-popover' },
                h(
                  'div',
                  { className: 'dtz-row', style: { marginBottom: '8px' } },
                  h('strong', { style: { fontSize: '13px' } }, '界面文本缩放'),
                  h('span', { style: { fontSize: '11px', opacity: 0.72 } }, MODE_META[cfg.mode].label),
                ),
                h(
                  'div',
                  { className: 'dtz-row' },
                  h('button', { type: 'button', className: 'dtz-btn', onClick: () => stepScale(-KEY_STEP, { toast: false, revealFloat: false }) }, 'A-'),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'dtz-btn',
                      style: { flex: 1 },
                      title: '点击重置为 100%',
                      onClick: () => resetScale({ toast: false, revealFloat: false }),
                    },
                    cfg.scale + '%',
                  ),
                  h('button', { type: 'button', className: 'dtz-btn', onClick: () => stepScale(KEY_STEP, { toast: false, revealFloat: false }) }, 'A+'),
                ),
                h('input', {
                  type: 'range',
                  className: 'dtz-slider',
                  min: MIN_SCALE,
                  max: MAX_SCALE,
                  step: 5,
                  value: cfg.scale,
                  onChange: (e) => setConfig({ scale: clampScale(e.target.value) }, { persist: true, notifyResize: cfg.mode === 'page' }),
                }),
                h(
                  'div',
                  { className: 'dtz-presets' },
                  PRESETS.map((p) =>
                    h(
                      'button',
                      {
                        key: p,
                        type: 'button',
                        className: 'dtz-preset' + (cfg.scale === p ? ' is-active' : ''),
                        onClick: () => setConfig({ scale: p }, { toast: true, notifyResize: cfg.mode === 'page' }),
                      },
                      p + '%',
                    ),
                  ),
                ),
                h(
                  'div',
                  { className: 'dtz-modes' },
                  ['text', 'font', 'page'].map((m) =>
                    h(
                      'button',
                      {
                        key: m,
                        type: 'button',
                        className: 'dtz-mode-btn' + (cfg.mode === m ? ' is-active' : ''),
                        onClick: () => setConfig({ mode: m }, { toast: true, notifyResize: true }),
                      },
                      MODE_META[m].label,
                    ),
                  ),
                ),
              )
            : null,
        )
      }

      // 2. 设置弹窗原生面板（settings.section）
      function SettingsPanel() {
        const cfg = useZoomConfig()
        const isPageMode = cfg.mode === 'page'

        function renderSwitch(title, desc, checked, onChange, disabled) {
          return h(
            'label',
            { className: 'dtz-setting-row' + (disabled ? ' is-disabled' : '') },
            h(
              'div',
              null,
              h('div', { style: { fontSize: '13px', fontWeight: 500 } }, title),
              h('div', { className: 'dtz-card-sub' }, desc),
            ),
            h('input', {
              type: 'checkbox',
              className: 'dtz-switch',
              checked: checked,
              disabled: Boolean(disabled),
              onChange: (e) => onChange(e.target.checked),
            }),
          )
        }

        return h(
          'div',
          { className: 'dtz-settings', 'data-dtz-ignore': 'true' },

          // 比例调节卡
          h(
            'div',
            { className: 'dtz-card' },
            h(
              'div',
              { className: 'dtz-card-head' },
              h(
                'div',
                null,
                h('div', { className: 'dtz-card-title' }, '缩放比例'),
                h('div', { className: 'dtz-card-sub' }, '实时生效并自动记住，支持 50% ~ 250% 自由调节'),
              ),
              h('span', { className: 'dtz-badge' }, cfg.scale + '%'),
            ),
            h(
              'div',
              { className: 'dtz-row', style: { gap: '10px' } },
              h('button', { type: 'button', className: 'dtz-btn', onClick: () => stepScale(-KEY_STEP, { toast: false, revealFloat: false }) }, 'A-'),
              h('input', {
                type: 'range',
                className: 'dtz-slider',
                style: { margin: 0, flex: 1 },
                min: MIN_SCALE,
                max: MAX_SCALE,
                step: 5,
                value: cfg.scale,
                onChange: (e) => setConfig({ scale: clampScale(e.target.value) }, { persist: true, notifyResize: cfg.mode === 'page' }),
              }),
              h('button', { type: 'button', className: 'dtz-btn', onClick: () => stepScale(KEY_STEP, { toast: false, revealFloat: false }) }, 'A+'),
              h('button', { type: 'button', className: 'dtz-btn', onClick: () => resetScale({ toast: false, revealFloat: false }) }, '重置'),
            ),
            h(
              'div',
              { className: 'dtz-presets', style: { marginTop: '12px' } },
              PRESETS.map((p) =>
                h(
                  'button',
                  {
                    key: p,
                    type: 'button',
                    className: 'dtz-preset' + (cfg.scale === p ? ' is-active' : ''),
                    onClick: () => setConfig({ scale: p }, { toast: true, notifyResize: cfg.mode === 'page' }),
                  },
                  p + '%',
                ),
              ),
            ),
          ),

          // 模式选择卡
          h(
            'div',
            { className: 'dtz-card' },
            h(
              'div',
              { className: 'dtz-card-head' },
              h(
                'div',
                null,
                h('div', { className: 'dtz-card-title' }, '缩放范围模式'),
                h('div', { className: 'dtz-card-sub' }, '根据阅读习惯选择仅缩放对话文本或整体界面'),
              ),
            ),
            h(
              'div',
              { className: 'dtz-mode-cards' },
              ['text', 'font', 'page'].map((m) =>
                h(
                  'button',
                  {
                    key: m,
                    type: 'button',
                    className: 'dtz-mode-card' + (cfg.mode === m ? ' is-active' : ''),
                    onClick: () => setConfig({ mode: m }, { toast: true, notifyResize: true }),
                  },
                  h('div', { className: 'dtz-mode-card-title' }, MODE_META[m].fullLabel),
                  h('div', { className: 'dtz-mode-card-desc' }, MODE_META[m].desc),
                ),
              ),
            ),
          ),

          // 细项开关卡
          h(
            'div',
            { className: 'dtz-card' },
            h(
              'div',
              { className: 'dtz-card-head' },
              h('div', { className: 'dtz-card-title' }, '细节与交互选项'),
            ),
            h(
              'div',
              { className: 'dtz-setting-list' },
              renderSwitch(
                '同步缩放输入框',
                '底部提问输入框文字随文本缩放比例同步调整',
                cfg.scaleInput,
                (v) => setConfig({ scaleInput: v }),
                isPageMode,
              ),
              renderSwitch(
                '同步缩放代码块',
                '关闭后代码块保持 100% 原始尺寸，避免长代码频繁折行',
                cfg.scaleCode,
                (v) => setConfig({ scaleCode: v }),
                isPageMode,
              ),
              renderSwitch(
                '显示会话顶栏快捷按钮',
                '在会话右上角工具栏显示当前比例，点击展开调节浮层',
                cfg.showHeaderButton,
                (v) => setConfig({ showHeaderButton: v }),
                false,
              ),
              renderSwitch(
                '调整时显示悬浮框',
                '仅在进行缩放调节时自动弹出悬浮框，无操作 5 秒后自动隐藏',
                cfg.showFloatingBar,
                (v) => setConfig({ showFloatingBar: v }),
                false,
              ),
              renderSwitch(
                'Ctrl + 鼠标滚轮缩放',
                '按住 Ctrl 键滚动鼠标滚轮，以 5% 步进平滑调整比例',
                cfg.enableWheel,
                (v) => setConfig({ enableWheel: v }),
                false,
              ),
              renderSwitch(
                '启用键盘快捷键',
                'Ctrl/Alt + "=" 放大，Ctrl/Alt + "-" 缩小，Ctrl/Alt + "0" 重置为 100%',
                cfg.enableShortcuts,
                (v) => setConfig({ enableShortcuts: v }),
                false,
              ),
            ),
          ),
        )
      }

      return { HeaderZoomTrigger, SettingsPanel }
    }

    /* ── 全局事件（滚轮、快捷键、跨标签同步）────────────────────────── */

    function mountCoreController() {
      ensureUiStyles()
      applyZoomStyles(currentConfig)

      function mountFloatWhenReady() {
        if (document.body) {
          mountFloatingDom()
        } else {
          document.addEventListener('DOMContentLoaded', mountFloatingDom, { once: true })
        }
      }
      mountFloatWhenReady()

      function onWheel(e) {
        if (!currentConfig.enableWheel) return
        if (!e.ctrlKey || e.altKey || e.metaKey) return
        if (e.deltaY === 0) return
        e.preventDefault()
        const delta = e.deltaY < 0 ? WHEEL_STEP : -WHEEL_STEP
        stepScale(delta, true)
      }

      function onKeyDown(e) {
        if (!currentConfig.enableShortcuts) return
        const useCtrl = e.ctrlKey && !e.altKey && !e.metaKey
        const useAlt = e.altKey && !e.ctrlKey && !e.metaKey
        if (!useCtrl && !useAlt) return

        if (e.key === '0' || e.code === 'Digit0' || e.code === 'Numpad0') {
          e.preventDefault()
          resetScale(true)
        } else if (e.key === '=' || e.key === '+' || e.code === 'Equal' || e.code === 'NumpadAdd') {
          e.preventDefault()
          stepScale(KEY_STEP, true)
        } else if (e.key === '-' || e.key === '_' || e.code === 'Minus' || e.code === 'NumpadSubtract') {
          e.preventDefault()
          stepScale(-KEY_STEP, true)
        }
      }

      function onStorage(e) {
        if (e.key !== STORAGE_KEY) return
        currentConfig = loadConfig()
        applyZoomStyles(currentConfig)
        updateFloatingDom(currentConfig)
        listeners.forEach((fn) => {
          try { fn(currentConfig) } catch { /* ignore */ }
        })
      }

      window.addEventListener('wheel', onWheel, { passive: false, capture: true })
      window.addEventListener('keydown', onKeyDown, { capture: true })
      window.addEventListener('storage', onStorage)

      return function dispose() {
        window.removeEventListener('wheel', onWheel, { capture: true })
        window.removeEventListener('keydown', onKeyDown, { capture: true })
        window.removeEventListener('storage', onStorage)
        if (toastTimer !== null) {
          window.clearTimeout(toastTimer)
          toastTimer = null
        }
        clearFloatHideTimer()
        if (resizeTimer !== null) {
          window.clearTimeout(resizeTimer)
          resizeTimer = null
        }
        const root = document.documentElement
        if (root) {
          root.removeAttribute('data-dtz-mode')
          root.style.removeProperty('--dtz-scale')
          root.style.removeProperty('--dtz-inv')
        }
        ;[ZOOM_STYLE_ID, UI_STYLE_ID, FLOAT_ID, TOAST_ID].forEach((id) => {
          const el = document.getElementById(id)
          if (el && el.isConnected) el.remove()
        })
        floatRoot = null
      }
    }

    return {
      inject: [],
      apply(ctx) {
        const dispose = mountCoreController()
        if (ctx && typeof ctx.effect === 'function') {
          ctx.effect(() => dispose)
        } else if (ctx && typeof ctx.on === 'function') {
          ctx.on('dispose', dispose)
        }

        // 可选挂载到 DeepSeek Harness 原生设置页与会话顶栏槽位
        const components = createReactComponents()
        if (components && ctx && typeof ctx.inject === 'function') {
          try {
            ctx.inject(['slots'], (sctx) => {
              if (!sctx.slots) return
              sctx.slots.inject('settings.section', () =>
                sctx.slots.register(
                  { name: 'settings.section', id: 'dsh-text-zoom-settings', order: 55, label: '文本缩放' },
                  components.SettingsPanel,
                ),
              )
              sctx.slots.inject('conversation.session.header.utilities', () =>
                sctx.slots.register(
                  { name: 'conversation.session.header.utilities', id: 'dsh-text-zoom-header', order: 25, label: '文本缩放' },
                  components.HeaderZoomTrigger,
                ),
              )
            })
          } catch {
            // 若当前宿主未提供 slots 服务，则静默降级为悬浮胶囊 + 快捷键模式
          }
        }
      },
    }
  },
})
