Unicode true
!include "MUI2.nsh"
!include "FileFunc.nsh"
!include "Win\COM.nsh"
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

!define MENU_LINK "$SMPROGRAMS\MysticEgo\@PRODUCT@.lnk"
!define DESKTOP_LINK "$DESKTOP\MysticEgo @PRODUCT@.lnk"
!define LINK_LABEL "MysticEgo @PRODUCT@ "

; Inspect only the saved description and raw target. Never resolve a link.
; $9 contains the path. On success $8 contains its owning version.
!macro DefineLinkOwner prefix
Function ${prefix}LinkOwner
  StrCpy $8 ""
  System::Call 'kernel32::GetFileAttributesW(w r9)i.r0'
  IntOp $0 $0 & 0x410
  IntCmp $0 0 +2
  Return
  !insertmacro ComHlpr_CreateInProcInstance ${CLSID_ShellLink} ${IID_IShellLink} r0 ""
  ${If} $0 P<> 0
    ${IUnknown::QueryInterface} $0 '("${IID_IPersistFile}",.r1)'
    ${If} $1 P<> 0
      ${IPersistFile::Load} $1 '(r9,${STGM_READ}).r2'
      ${IUnknown::Release} $1 ""
      ${If} $2 = 0
        ${IShellLink::GetDescription} $0 '(.r3,${NSIS_MAX_STRLEN}).r2'
        ${If} $2 = 0
          StrLen $4 "${LINK_LABEL}"
          StrCpy $5 $3 $4
          StrCpy $6 $3 "" $4
          ${IShellLink::GetPath} $0 '(.r7,${NSIS_MAX_STRLEN},0,4).r2'
          ${If} $2 = 0
          ${AndIf} $5 == "${LINK_LABEL}"
          ${AndIf} $7 == "${BASE}\$6\@LAUNCH_TARGET@"
            StrCpy $8 $6
          ${EndIf}
        ${EndIf}
      ${EndIf}
    ${EndIf}
    ${IUnknown::Release} $0 ""
  ${EndIf}
FunctionEnd
!macroend
!insertmacro DefineLinkOwner ""
!insertmacro DefineLinkOwner "un."

Function PublishShortcut
  IfFileExists "$9" 0 create
  Call LinkOwner
  StrCmp $8 "" 0 create
  DetailPrint "Leaving existing shortcut unchanged: $9"
  Return
create:
  ; Stage on the destination volume so an interrupted update cannot truncate a link.
  ${GetParent} "$9" $0
  ClearErrors
  GetTempFileName $1 "$0"
  IfErrors failed
  CreateShortCut "$1.lnk" "$INSTDIR\@LAUNCH_TARGET@" "@LAUNCH_ARGS@" "" 0 SW_SHOWNORMAL "" "${LINK_LABEL}@VERSION@"
  IfErrors discard
  System::Call 'kernel32::MoveFileExW(w "$1.lnk", w r9, i 1)i.r2'
  IntCmp $2 0 discard
  Delete "$1"
  Return
discard:
  Delete "$1.lnk"
  Delete "$1"
failed:
  SetErrors
FunctionEnd

Function un.RemoveShortcut
  Call un.LinkOwner
  StrCmp $8 "@VERSION@" 0 +2
  Delete "$9"
FunctionEnd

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

!if "@PRODUCT@" == "AuditDesktop"
; Never invoke a registered command. Its presence is enough to leave the
; user's existing Obsidian (including a custom install location) alone.
!macro CheckObsidian view
  SetRegView ${view}
  ReadRegStr $0 HKCR "obsidian\shell\open\command" ""
  StrCmp $0 "" 0 done
  ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\App Paths\Obsidian.exe" ""
  StrCmp $0 "" 0 done
  ReadRegStr $0 HKLM "Software\Microsoft\Windows\CurrentVersion\App Paths\Obsidian.exe" ""
  StrCmp $0 "" 0 done
!macroend

Function OfferObsidian
  ; Desktop updates also use /S. They must never prompt or start a download.
  IfSilent done
  IfFileExists "$LOCALAPPDATA\Obsidian\Obsidian.exe" done
  IfFileExists "$LOCALAPPDATA\Programs\Obsidian\Obsidian.exe" done
  IfFileExists "$PROGRAMFILES64\Obsidian\Obsidian.exe" done
  IfFileExists "$PROGRAMFILES32\Obsidian\Obsidian.exe" done
  !insertmacro CheckObsidian 32
  !insertmacro CheckObsidian 64
  UserInfo::GetAccountType
  Pop $0
  StrCmp $0 "User" 0 done
  MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Install Obsidian to browse your personal assistant's notes locally?$\r$\n$\r$\nSetup will download Obsidian 1.16.2 (239 MiB) from its official GitHub release, verify it and install it for your Windows account. AuditDesktop also works without Obsidian." /SD IDNO IDNO done
  ClearErrors
  InitPluginsDir
  File "/oname=$PLUGINSDIR\obsidian-windows.ps1" "@OBSIDIAN_WINDOWS@"
  IfErrors unavailable
  DetailPrint "Downloading, verifying and installing Obsidian for this account..."
  nsExec::Exec /TIMEOUT=600000 '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -File "$PLUGINSDIR\obsidian-windows.ps1"'
  Pop $0
  StrCmp $0 "0" done
unavailable:
  MessageBox MB_ICONINFORMATION "AuditDesktop is installed. Automatic Obsidian setup was unavailable. You can install it later from https://obsidian.md/download." /SD IDOK
done:
  SetRegView 32
  ClearErrors
FunctionEnd
!endif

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
  IfErrors failed
  StrCpy $9 "${MENU_LINK}"
  Call PublishShortcut
  IfErrors failed
  StrCpy $9 "${DESKTOP_LINK}"
  Call PublishShortcut
  ${If} ${Errors}
    DetailPrint "Desktop shortcut unavailable. Use the Start menu."
    ClearErrors
  ${EndIf}
  WriteRegStr HKCU "${KEY}" "DisplayName" "MysticEgo @PRODUCT@ @VERSION@"
  WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${KEY}" "NoRepair" 1
  IfErrors failed
!if "@PRODUCT@" == "AuditDesktop"
  Call OfferObsidian
!endif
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
  StrCpy $9 "${MENU_LINK}"
  Call un.RemoveShortcut
  StrCpy $9 "${DESKTOP_LINK}"
  Call un.RemoveShortcut
  DeleteRegKey HKCU "${KEY}"
  RMDir /r "$INSTDIR"
SectionEnd
