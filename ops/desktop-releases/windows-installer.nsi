Unicode true
!include "MUI2.nsh"
Name "MysticEgo @PRODUCT@ @VERSION@"
OutFile "@OUTPUT@"
InstallDir "$LOCALAPPDATA\Programs\MysticEgo\@PRODUCT@\@VERSION@"
RequestExecutionLevel user
SetCompressor zlib
ShowInstDetails show
!define MUI_ABORTWARNING
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_LICENSE "@SOURCE@/LICENSE"
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\@LAUNCH_TARGET@"
!define MUI_FINISHPAGE_RUN_PARAMETERS "@LAUNCH_ARGS@"
!define MUI_FINISHPAGE_RUN_TEXT "Launch @PRODUCT@"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

!define OWNER ".mysticego-@PRODUCT@-@VERSION@"
!define BASE "$LOCALAPPDATA\Programs\MysticEgo\@PRODUCT@"
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\MysticEgo-@PRODUCT@-@VERSION@"

; Never recurse into an unknown directory or a redirected installation root.
!macro RequireDirectory path failure
  System::Call 'kernel32::GetFileAttributesW(w "${path}") i.r0'
  IntOp $0 $0 & 0x410 ; FILE_ATTRIBUTE_DIRECTORY | FILE_ATTRIBUTE_REPARSE_POINT
  IntCmp $0 0x10 +2
  Goto ${failure}
!macroend

!macro RequireOwned path failure
  !insertmacro RequireDirectory "${path}" ${failure}
  IfFileExists "${path}\${OWNER}" 0 ${failure}
!macroend

!macro LockVersion failure
  ; An exclusive handle is released by Windows even after a hard interruption.
  System::Call 'kernel32::CreateFileW(w "$INSTDIR.lock", i 0x40000000, i 0, p 0, i 4, i 0x80, p 0) p.r0'
  IntCmp $0 -1 ${failure}
!macroend

; NSIS RMDir /r follows directory junctions. Reject a redirected child
; anywhere in the tree before allowing cleanup of a staged or installed copy.
!macro DefineCheckTree prefix
Function ${prefix}CheckTree
  Push $1
  Push $2
  FindFirst $1 $2 "$0\*"
  IfErrors failed
loop:
  StrCmp $2 "" finished
  StrCmp $2 "." next
  StrCmp $2 ".." next
  System::Call 'kernel32::GetFileAttributesW(w "$0\$2") i.r3'
  IntOp $3 $3 & 0x410
  IntCmp $3 0 next
  IntCmp $3 0x10 directory unsafe unsafe
directory:
  Push $0
  StrCpy $0 "$0\$2"
  Call ${prefix}CheckTree
  Pop $0
  IfErrors unsafe
next:
  FindNext $1 $2
  Goto loop
unsafe:
  FindClose $1
failed:
  SetErrors
  Goto done
finished:
  FindClose $1
  ClearErrors
done:
  Pop $2
  Pop $1
FunctionEnd
!macroend
!insertmacro DefineCheckTree ""
!insertmacro DefineCheckTree "un."

Function .onInit
  StrCpy $INSTDIR "${BASE}\@VERSION@"
FunctionEnd
Function un.onInit
  StrCmp $INSTDIR "${BASE}\@VERSION@" 0 unsafe
  !insertmacro RequireDirectory "$LOCALAPPDATA\Programs\MysticEgo" unsafe
  !insertmacro RequireDirectory "${BASE}" unsafe
  !insertmacro LockVersion unsafe
  !insertmacro RequireOwned "$INSTDIR" unsafe
  StrCpy $0 "$INSTDIR"
  Call un.CheckTree
  IfErrors unsafe
  Return
unsafe:
  SetErrorLevel 1
  Abort
FunctionEnd

Section "Application"
  SetShellVarContext current
  CreateDirectory "$LOCALAPPDATA\Programs\MysticEgo"
  !insertmacro RequireDirectory "$LOCALAPPDATA\Programs\MysticEgo" unsafe
  CreateDirectory "${BASE}"
  !insertmacro RequireDirectory "${BASE}" unsafe
  !insertmacro LockVersion failed

  ; Recover the old version first, even if the new payload turns out to be bad.
  IfFileExists "$INSTDIR" check_current
  IfFileExists "$INSTDIR.previous" 0 prepare
  ; An old backup left after a deliberate uninstall must not revive the app.
  IfFileExists "$INSTDIR.staging\.mysticego-swap" 0 prepare
  !insertmacro RequireOwned "$INSTDIR.staging" unsafe
  !insertmacro RequireOwned "$INSTDIR.previous" unsafe
  ClearErrors
  Rename "$INSTDIR.previous" "$INSTDIR"
  IfErrors failed
check_current:
  !insertmacro RequireOwned "$INSTDIR" unsafe
prepare:
  IfFileExists "$INSTDIR.staging" 0 extract
  !insertmacro RequireOwned "$INSTDIR.staging" unsafe
  StrCpy $0 "$INSTDIR.staging"
  Call CheckTree
  IfErrors unsafe
  ClearErrors
  RMDir /r "$INSTDIR.staging"
  IfErrors failed
extract:
  ClearErrors
  SetOutPath "$INSTDIR.staging"
  IfErrors failed
  FileOpen $0 "$INSTDIR.staging\${OWNER}" w
  IfErrors failed
  FileClose $0
  File /r "@SOURCE@/*"
  IfErrors failed
  SetOutPath "$INSTDIR.staging"
  WriteUninstaller "$INSTDIR.staging\Uninstall.exe"
  IfErrors failed
!if "@PRODUCT@" != "CloudDesk"
  ExecWait '"$INSTDIR.staging\AuditDesktop.exe" --verify-install' $0
  IfErrors failed
  StrCmp $0 0 +2
  Goto failed
!endif
  SetOutPath "${BASE}"
  ; Never delete a previous installation. It may contain local additions.
  IfFileExists "$INSTDIR" 0 publish
  IfFileExists "$INSTDIR.previous" 0 save
  !insertmacro RequireOwned "$INSTDIR.previous" unsafe
  GetTempFileName $1 "${BASE}"
  IfErrors failed
  Delete "$1"
  Rename "$INSTDIR.previous" "$1.previous"
  IfErrors failed
save:
  FileOpen $0 "$INSTDIR.staging\.mysticego-swap" w
  IfErrors failed
  FileClose $0
  Rename "$INSTDIR" "$INSTDIR.previous"
  IfErrors failed
publish:
  Rename "$INSTDIR.staging" "$INSTDIR"
  IfErrors 0 register
  IfFileExists "$INSTDIR.previous" 0 failed
  Rename "$INSTDIR.previous" "$INSTDIR"
  Goto failed
register:
  SetOutPath "$INSTDIR"
  IfFileExists "$INSTDIR\.mysticego-swap" 0 +2
  Delete "$INSTDIR\.mysticego-swap"
  CreateDirectory "$SMPROGRAMS\MysticEgo"
  CreateShortCut "$SMPROGRAMS\MysticEgo\@PRODUCT@ @VERSION@.lnk" "$INSTDIR\@LAUNCH_TARGET@" "@LAUNCH_ARGS@"
  WriteRegStr HKCU "${KEY}" "DisplayName" "MysticEgo @PRODUCT@ @VERSION@"
  WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${KEY}" "NoRepair" 1
  IfErrors failed
  Goto done
unsafe:
  MessageBox MB_ICONSTOP "MysticEgo cannot replace an unrecognized folder. Check the installation directory." /SD IDOK
  SetErrorLevel 1
  Abort
failed:
  MessageBox MB_ICONSTOP "Close @PRODUCT@, check free space and retry installation with a verified package." /SD IDOK
  SetErrorLevel 1
  Abort
done:
SectionEnd
Section "Uninstall"
  SetShellVarContext current
  SetOutPath "$TEMP"
  Delete "$SMPROGRAMS\MysticEgo\@PRODUCT@ @VERSION@.lnk"
  DeleteRegKey HKCU "${KEY}"
  RMDir /r "$INSTDIR"
SectionEnd
