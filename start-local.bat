@echo off
rem Runs Emplio on this PC without Docker: installs what's missing and migrates.
rem Press Ctrl+Shift+B in VS Code to run this and start the servers (.vscode\tasks.json).
rem Emplio's computer and browser need Docker or the team's local extras. Run again any time; it keeps your settings.
setlocal
cd /d "%~dp0"
set "DATA=%USERPROFILE%\.emplio-local"
set "GITEA=%DATA%\gitea\gitea.exe"
set "INI=%DATA%\gitea\app.ini"
if not exist "%DATA%\gitea" mkdir "%DATA%\gitea"
set "PATH=%PATH%;%USERPROFILE%\.bun\bin;%LOCALAPPDATA%\Microsoft\WinGet\Links;%ProgramFiles%\Git\cmd"

where git >nul 2>&1 || winget install -e --id Git.Git || goto :fail
where bun >nul 2>&1 || winget install -e --id Oven-sh.Bun || goto :fail

set "PGPASS="
if not exist "%ProgramFiles%\PostgreSQL" (
  winget install -e --id PostgreSQL.PostgreSQL.17 --override "--mode unattended --superpassword emplio --serverport 5432" || goto :fail
  set "PGPASS=emplio"
)

if not exist "%GITEA%" curl -fL -o "%GITEA%" https://dl.gitea.com/gitea/1.24.0/gitea-1.24.0-windows-4.0-amd64.exe || goto :fail
if not exist "%INI%" call :gitea_ini

call bun install || goto :fail
if not exist backend\.env call :make_env || goto :fail

pushd backend
call bun run db:migrate || (popd & goto :fail)
popd

rem the team's own local extras, when that private repo is cloned here
if exist emplio-cloud\local\setup.bat call emplio-cloud\local\setup.bat || goto :fail

for /f "tokens=1,* delims==" %%A in ('findstr /b "SETUP_TOKEN=" backend\.env') do set "SETUP=%%B"
echo.
echo Emplio: http://localhost:3000
echo First time only, sign in as owner: http://localhost:4000/auth/setup?t=%SETUP%
echo Servers start in VS Code with Ctrl+Shift+B.
exit /b 0

:gitea_ini
set "FWD=%DATA:\=/%/gitea"
(
  echo [database]
  echo DB_TYPE = sqlite3
  echo PATH = %FWD%/gitea.db
  echo [server]
  echo HTTP_ADDR = 127.0.0.1
  echo HTTP_PORT = 3399
  echo ROOT_URL = http://localhost:3399/
  echo [security]
  echo INSTALL_LOCK = true
  echo [service]
  echo DISABLE_REGISTRATION = true
) > "%INI%"
exit /b 0

:make_env
if not defined PGPASS set /p "PGPASS=Password of your PostgreSQL 'postgres' user: "
set /p "ORKEY=OpenRouter key (sk-or-...): "
set /p "EMAIL=Your email (owner account): "

"%GITEA%" migrate --config "%INI%" --work-path "%DATA%\gitea" >nul || exit /b 1
rem a new name each time, so a second try doesn't hit "user already exists"
"%GITEA%" admin user create --config "%INI%" --work-path "%DATA%\gitea" --admin --username emplio%RANDOM% --random-password --email bot%RANDOM%@emplio.local --must-change-password=false --access-token > "%DATA%\token.txt" || exit /b 1
set "GTOKEN="
for /f "usebackq delims=" %%L in (`findstr /c:"Access token" "%DATA%\token.txt"`) do for %%W in (%%L) do set "GTOKEN=%%W"
del "%DATA%\token.txt"
if not defined GTOKEN exit /b 1

for /f %%K in ('bun -e "console.log(require('crypto').randomBytes(32).toString('base64'))"') do set "ENC=%%K"
for /f %%K in ('bun -e "console.log(require('crypto').randomBytes(32).toString('hex'))"') do set "SETUPTOKEN=%%K"

(
  echo DATABASE_URL=postgres://postgres:%PGPASS%@localhost:5432/postgres
  echo GITEA_URL=http://localhost:3399
  echo GITEA_TOKEN=%GTOKEN%
  echo ENCRYPTION_KEY=%ENC%
  echo SETUP_TOKEN=%SETUPTOKEN%
  echo SETUP_EMAIL=%EMAIL%
  echo SIGNUPS_CLOSED=1
  echo OPENROUTER_API_KEY=%ORKEY%
  echo FRONTEND_URL=http://localhost:3000
  echo PUBLIC_API_URL=http://localhost:4000
) > backend\.env
exit /b 0

:fail
echo.
echo Something failed: see the message above.
pause
exit /b 1
