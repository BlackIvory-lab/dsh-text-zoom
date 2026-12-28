# dsh-text-zoom — DeepSeek Harness 文本界面缩放插件 Windows 安装/卸载脚本
# 使用 DSH 官方支持的 link: 依赖 + dsh.profile.bundles + pnpm 方式注册，
# 避免被 pnpm 清理移入 node_modules\.ignored，并能在 DSH 插件列表中正常识别。
#
# 用法：
#   安装：powershell -ExecutionPolicy Bypass -File .\install-windows.ps1
#   指定 profile：powershell -ExecutionPolicy Bypass -File .\install-windows.ps1 -ProfilePath "C:\Users\你的用户名\.dsh\profiles\desktop"
#   卸载：powershell -ExecutionPolicy Bypass -File .\install-windows.ps1 -Uninstall
[CmdletBinding()]
param(
  [string]$ProfilePath = '',
  [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'
$srcDir = (Resolve-Path (Split-Path -Parent $MyInvocation.MyCommand.Path)).Path
$pkgName = 'dsh-text-zoom'
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

function Write-Step([string]$msg) { Write-Host "  [..] $msg" -ForegroundColor Cyan }
function Write-Ok([string]$msg) { Write-Host "  [OK] $msg" -ForegroundColor Green }
function Write-WarnMsg([string]$msg) { Write-Host "  [!]  $msg" -ForegroundColor Yellow }

function Find-DshHome {
  $candidates = @()
  if ($env:DSH_HOME) { $candidates += $env:DSH_HOME }
  if ($env:USERPROFILE) { $candidates += (Join-Path $env:USERPROFILE '.dsh') }
  if ($env:HOMEDRIVE -and $env:HOMEPATH) { $candidates += (Join-Path ($env:HOMEDRIVE + $env:HOMEPATH) '.dsh') }
  # 若运行在 .dsh 子目录沙箱中，向上回溯定位真实 .dsh 根目录
  if ($env:USERPROFILE -and $env:USERPROFILE -match '^(.*?[\\/]\.dsh)([\\/]|$)') {
    $candidates += $Matches[1]
  }
  foreach ($c in ($candidates | Select-Object -Unique)) {
    if ($c -and (Test-Path (Join-Path $c 'profiles'))) {
      return (Resolve-Path $c).Path
    }
  }
  return $null
}

function Find-PnpmExe([string]$dshHome) {
  $searchRoots = @()
  if ($dshHome) {
    $searchRoots += (Join-Path $dshHome 'dsh-runtimes')
  }
  $localApp = $env:LOCALAPPDATA
  if ($localApp) {
    $searchRoots += (Join-Path $localApp 'Programs\DeepSeek Harness\resources\runtime')
  }
  foreach ($root in $searchRoots) {
    if ($root -and (Test-Path $root)) {
      $found = Get-ChildItem $root -Recurse -Include 'pnpm.exe','pnpm.cjs' -ErrorAction SilentlyContinue | Select-Object -First 1
      if ($found) { return $found.FullName }
    }
  }
  $cmd = Get-Command pnpm -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  return $null
}

function Find-NodeExe([string]$dshHome) {
  if ($dshHome) {
    $rt = Join-Path $dshHome 'dsh-runtimes'
    if (Test-Path $rt) {
      $found = Get-ChildItem $rt -Recurse -Filter 'node.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
      if ($found) { return $found.FullName }
    }
  }
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  return $null
}

function Remove-LegacyCordisPatchEntry([string]$patchFile) {
  if (-not (Test-Path $patchFile)) { return }
  $raw = [System.IO.File]::ReadAllText($patchFile, [System.Text.Encoding]::UTF8)
  if ($raw -notmatch 'id:\s*dsh-text-zoom') { return }
  Copy-Item $patchFile ($patchFile + '.bak') -Force
  $nl = if ($raw -match "`r`n") { "`r`n" } else { "`n" }
  $lines = $raw -split "`r?`n"
  $out = New-Object System.Collections.Generic.List[string]
  for ($i = 0; $i -lt $lines.Count; $i++) {
    $ln = $lines[$i]
    if ($ln -match '^\s+- id:\s*dsh-text-zoom\s*$') {
      $skip = 1
      while ($i + $skip -lt $lines.Count) {
        $next = $lines[$i + $skip]
        if ($next -match '^\s{4}- id:' -or $next -match '^\S') { break }
        $skip++
      }
      $i += ($skip - 1)
      continue
    }
    $out.Add($ln)
  }
  $cleaned = New-Object System.Collections.Generic.List[string]
  for ($k = 0; $k -lt $out.Count; $k++) {
    $ln2 = $out[$k]
    if ($ln2 -match '^- insert:\s*$') {
      $nxt = ''
      for ($m = $k + 1; $m -lt $out.Count; $m++) {
        if ($out[$m].Trim() -ne '') { $nxt = $out[$m]; break }
      }
      if ($nxt -eq '' -or $nxt -match '^- ') { continue }
    }
    $cleaned.Add($ln2)
  }
  $finalText = (($cleaned -join $nl).TrimEnd()) + $nl
  [System.IO.File]::WriteAllText($patchFile, $finalText, $utf8NoBom)
  Write-Ok "已清理旧版 cordis.patch.yml 中的手写条目（改由 bundle 自动加载）"
}

Write-Host ""
Write-Host " DeepSeek Harness 文本界面缩放插件 (dsh-text-zoom)" -ForegroundColor Blue
Write-Host " ------------------------------------------------" -ForegroundColor DarkGray

$dshHome = Find-DshHome

# 1. 定位 DSH profile
if (-not $ProfilePath -and $dshHome) {
  $profilesRoot = Join-Path $dshHome 'profiles'
  $desktopProfile = Join-Path $profilesRoot 'desktop'
  if (Test-Path $desktopProfile) {
    $ProfilePath = $desktopProfile
  } else {
    $first = Get-ChildItem $profilesRoot -Directory -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($first) { $ProfilePath = $first.FullName }
  }
}

if (-not $ProfilePath -or -not (Test-Path $ProfilePath)) {
  throw "未找到 DSH profile 目录。请先运行一次 DeepSeek Harness，或通过 -ProfilePath 指定目录。"
}
$ProfilePath = (Resolve-Path $ProfilePath).Path
$pkgJsonPath = Join-Path $ProfilePath 'package.json'
$patchFile = Join-Path $ProfilePath 'cordis.patch.yml'
$ignoredDir = Join-Path $ProfilePath ("node_modules\.ignored\" + $pkgName)

if (-not (Test-Path $pkgJsonPath)) {
  throw "目标 Profile 缺少 package.json：$pkgJsonPath"
}

$nodeExe = Find-NodeExe $dshHome
$pnpmPath = Find-PnpmExe $dshHome
if (-not $nodeExe) { throw "未找到 Node.js 可执行文件。" }
if (-not $pnpmPath) { throw "未找到 pnpm 可执行文件。" }

Write-Step "目标 Profile: $ProfilePath"
Write-Step "使用 Node   : $nodeExe"
Write-Step "使用 pnpm   : $pnpmPath"

# 清理可能残留的旧版手写 cordis.patch.yml 条目与 .ignored 残余
Remove-LegacyCordisPatchEntry $patchFile
if (Test-Path $ignoredDir) {
  Remove-Item $ignoredDir -Recurse -Force
  Write-Ok "已清理 node_modules\.ignored\$pkgName 残留目录"
}

# 2. 更新 profile 的 package.json（使用 Node 保证 UTF-8 与 JSON 格式精确无损）
Copy-Item $pkgJsonPath ($pkgJsonPath + '.bak') -Force
$linkTarget = 'link:' + ($srcDir -replace '\\', '/')
$modeArg = if ($Uninstall) { 'uninstall' } else { 'install' }

$nodeScript = @'
const fs = require('fs');
const [pkgJsonPath, pkgName, linkTarget, mode] = process.argv.slice(1);
const data = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'));
data.dependencies = data.dependencies || {};
data.dsh = data.dsh || {};
data.dsh.profile = data.dsh.profile || {};
data.dsh.profile.bundles = Array.isArray(data.dsh.profile.bundles) ? data.dsh.profile.bundles : [];

if (mode === 'uninstall') {
  delete data.dependencies[pkgName];
  data.dsh.profile.bundles = data.dsh.profile.bundles.filter((b) => b !== pkgName);
} else {
  data.dependencies[pkgName] = linkTarget;
  if (!data.dsh.profile.bundles.includes(pkgName)) {
    data.dsh.profile.bundles.push(pkgName);
  }
}

// 保持 dependencies 键按字母序排列，与 pnpm 输出风格一致
const sortedDeps = {};
for (const k of Object.keys(data.dependencies).sort()) {
  sortedDeps[k] = data.dependencies[k];
}
data.dependencies = sortedDeps;

fs.writeFileSync(pkgJsonPath, JSON.stringify(data, null, 2) + '\n', 'utf8');
'@

& $nodeExe -e $nodeScript $pkgJsonPath $pkgName $linkTarget $modeArg
if ($LASTEXITCODE -ne 0) { throw "更新 profile package.json 失败" }

if ($Uninstall) {
  Write-Ok "已从 package.json 的 dependencies 与 dsh.profile.bundles 中移除 $pkgName"
} else {
  Write-Ok "已在 package.json 中注册 $pkgName -> $linkTarget 并加入 dsh.profile.bundles"
}

# 3. 使用 pnpm 同步依赖树与 node_modules 链接
Write-Step "正在运行 pnpm install 同步插件链接..."
Push-Location $ProfilePath
try {
  $env:PATH = (Split-Path -Parent $nodeExe) + ';' + $env:PATH
  if ($pnpmPath.EndsWith('.cjs')) {
    & $nodeExe $pnpmPath install --no-frozen-lockfile
  } else {
    & $pnpmPath install --no-frozen-lockfile
  }
  if ($LASTEXITCODE -ne 0) { throw "pnpm install 执行失败（退出码：$LASTEXITCODE）" }
} finally {
  Pop-Location
}

if ($Uninstall) {
  Write-Host ""
  Write-Host " 卸载完成！请完全退出并重新启动 DeepSeek Harness。" -ForegroundColor Yellow
} else {
  Write-Ok "pnpm 依赖同步完成，插件已正式链接到 node_modules\$pkgName"
  Write-Host ""
  Write-Host " 安装完成！请完全退出并重新启动 DeepSeek Harness。" -ForegroundColor Green
  Write-Host " 启动后可在「插件列表」、「设置 -> 文本缩放」、会话顶栏右上角或 Ctrl+滚轮 调节比例。" -ForegroundColor Gray
  Write-Host ""
}
