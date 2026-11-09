@echo off
rem Launcher for the MAIN tree. Lives under scripts/ because the project root forbids loose .cmd files (gate G8).
set ROOT=%~dp0..
set HTTP_PROXY=
set HTTPS_PROXY=
set ALL_PROXY=
set http_proxy=
set https_proxy=
set all_proxy=
set NO_PROXY=
set no_proxy=
where node >nul 2>&1 && (node "%ROOT%\scripts\preflight.js" --log "%ROOT%\.appdata\preflight.log" || echo [!] PREFLIGHT failed - see %ROOT%\.appdata\preflight.log)
"%ROOT%\node_modules\electron\dist\electron.exe" "%ROOT%" --no-sandbox --user-data-dir="%ROOT%\.appdata"
