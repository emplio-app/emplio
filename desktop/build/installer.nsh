; only for the person installing: no "for all users?" page, and no admin rights
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

; The progress bar. NSIS and the unpacker both move control 1004, on different scales, so it went back and forth
; (electron-builder#10469). That one is hidden and ours (1999) sits in its place, moved only from here: 0 to 60% as
; the files unpack (their real bytes, through patches/app-builder-lib), then a step as each thing after it is done.
!ifndef BUILD_UNINSTALLER
  Var ownBarHwnd
  Var unpackDone
  Var unpackTotal
!endif

!macro setBar PERCENT
  SendMessage $ownBarHwnd 0x402 ${PERCENT} 0 ; PBM_SETPOS
!macroend

!macro customPageAfterChangeDir
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW ownBar
  Function ownBar
    FindWindow $0 "#32770" "" $HWNDPARENT
    GetDlgItem $1 $0 1004
    System::Call '*(i, i, i, i) p .r2'
    System::Call 'user32::GetWindowRect(p r1, p r2)'
    System::Call 'user32::MapWindowPoints(p 0, p r0, p r2, i 2)'
    System::Call '*$2(i .r3, i .r4, i .r5, i .r6)'
    System::Free $2
    IntOp $5 $5 - $3
    IntOp $6 $6 - $4
    ShowWindow $1 0
    ; WS_CHILD | WS_VISIBLE | PBS_SMOOTH; its range is 0 to 100 from the start
    System::Call 'user32::CreateWindowEx(i 0, t "msctls_progress32", t "", i 0x50000001, i r3, i r4, i r5, i r6, p r0, p 1999, p 0, p 0) p .r7'
    StrCpy $ownBarHwnd $7
  FunctionEnd

  ; the unpacker calls this with the bytes done and the bytes in all
  Function unpackProgress
    Pop $unpackDone
    Pop $unpackTotal
    ${If} $unpackDone > $unpackTotal ; whichever order they come in, the smaller one is what's done
      Push $unpackDone
      StrCpy $unpackDone $unpackTotal
      Pop $unpackTotal
    ${EndIf}
    ${If} $unpackTotal > 0
      System::Int64Op $unpackDone * 60
      Pop $unpackDone
      System::Int64Op $unpackDone / $unpackTotal
      Pop $unpackDone
      !insertmacro setBar $unpackDone
    ${EndIf}
  FunctionEnd
!macroend

!macro customExtract FILE
  Push $R9
  GetFunctionAddress $R9 unpackProgress
  Nsis7z::ExtractWithCallback "${FILE}" $R9
  Pop $R9
!macroend

!macro customInstall
  !insertmacro setBar 70 ; unpacked and copied
  ; Emplio's fence (src/fence-win.js) stops low-integrity processes reading Downloads and the like, and Electron closes
  ; the app at once if its own folder sits under that. Label this folder readable again. No admin rights needed.
  nsExec::Exec '"$SYSDIR\icacls.exe" "$INSTDIR" /setintegritylevel (OI)(CI)M /T /C /Q'
  Pop $0
  !insertmacro setBar 75
  ; run once now, so Finish doesn't sit frozen while Windows checks the new app
  nsExec::Exec /TIMEOUT=30000 '"$INSTDIR\Emplio.exe" --warmup'
  Pop $0
  !insertmacro setBar 100
!macroend
