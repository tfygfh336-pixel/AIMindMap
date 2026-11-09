@echo off
set DIR=%~dp0
rem Clear inherited proxy vars: Electron inherits them and the embedded DSH model calls then fail (Connection error TRANSPORT)
set HTTP_PROXY=
set HTTPS_PROXY=
set ALL_PROXY=
set http_proxy=
set https_proxy=
set all_proxy=
set NO_PROXY=
set no_proxy=
rem 开工前自检（卡 tmw4wnhtd）：doctor + team-patrol 串行跑；FAIL 只警告不阻断
where node >nul 2>&1 && (node "%DIR%scripts\preflight.js" --log "%DIR%.appdata\preflight.log" || echo [!] PREFLIGHT 失败：见上方红字与 %DIR%.appdata\preflight.log)
"%DIR%node_modules\electron\dist\electron.exe" "%DIR%." --no-sandbox --user-data-dir="%DIR%.appdata"
