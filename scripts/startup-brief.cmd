@echo off
rem ============================================================
rem startup-brief.cmd -- run the morning brief once at logon (user level, no admin)
rem
rem Location convention (read both lines, do not "fix" the path):
rem   * this script LIVES in the copy:
rem       D:\.user_skills\ai-mind-map-team\scripts\
rem     (rule: development only happens in the copy)
rem   * but it RUNS against the main tree:
rem       D:\.user_skills\ai-mind-map\
rem     (the brief must read real data / real projects; main tree is what the boss reads)
rem
rem Trigger: copy this file into the current user's Startup folder
rem   %APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup
rem Boundary: this is "runs at logon", NOT "always runs at 09:05".
rem   The 09:05 schtasks job stays exactly as is -- not touched, not elevated.
rem ============================================================

cd /d D:\.user_skills\ai-mind-map
if not exist ".mm-runtime" mkdir ".mm-runtime"
echo ==== startup-brief %DATE% %TIME% ====>> ".mm-runtime\daily-brief-last.txt"
node scripts\daily-brief.js >> ".mm-runtime\daily-brief-last.txt" 2>&1
