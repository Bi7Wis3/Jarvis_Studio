; The Windows installer: for the current user, no administrator rights needed.
;   makensis /DVERSION=1.2.3 /DSTAGE=<full path of out\stage> /DOUTFILE=<full path of the .exe> installer.nsi
Unicode true
!include "MUI2.nsh"

!define APP "Jarvis Studio"
!define UNINSTALL "Software\Microsoft\Windows\CurrentVersion\Uninstall\JarvisStudio"

Name "${APP}"
OutFile "${OUTFILE}"
InstallDir "$LOCALAPPDATA\Programs\Jarvis Studio"
InstallDirRegKey HKCU "${UNINSTALL}" "InstallLocation"
RequestExecutionLevel user
SetCompressor /SOLID lzma

!define MUI_ICON "${STAGE}\jarvis-studio.ico"
!define MUI_UNICON "${STAGE}\jarvis-studio.ico"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_TEXT "Start Jarvis Studio"
!define MUI_FINISHPAGE_RUN_FUNCTION StartApp
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Function StartApp
    ExecShell "" "$SMPROGRAMS\${APP}\${APP}.lnk"
FunctionEnd

; A running copy holds its node.exe open: deleting it fails, and nothing else has been touched yet.
!macro RequireClosed
    IfFileExists "$INSTDIR\app\runtime\node.exe" 0 +6
    ClearErrors
    Delete "$INSTDIR\app\runtime\node.exe"
    IfErrors 0 +3
    MessageBox MB_ICONEXCLAMATION "Close Jarvis Studio (its window and its taskbar entry), then try again." /SD IDOK
    Abort
!macroend

Section "Install"
    !insertmacro RequireClosed
    RMDir /r "$INSTDIR\app"
    SetOutPath "$INSTDIR\app"
    File /r "${STAGE}\*.*"
    WriteUninstaller "$INSTDIR\Uninstall.exe"

    CreateDirectory "$SMPROGRAMS\${APP}"
    ; The window is the running app: it starts minimised, and closing it stops Jarvis Studio.
    CreateShortcut "$SMPROGRAMS\${APP}\${APP}.lnk" "$INSTDIR\app\runtime\node.exe" '"$INSTDIR\app\launcher.mjs"' "$INSTDIR\app\jarvis-studio.ico" 0 SW_SHOWMINIMIZED
    CreateShortcut "$SMPROGRAMS\${APP}\Set up voice and speech.lnk" "$INSTDIR\app\runtime\node.exe" '"$INSTDIR\app\launcher.mjs" setup' "$INSTDIR\app\jarvis-studio.ico"
    CreateShortcut "$DESKTOP\${APP}.lnk" "$INSTDIR\app\runtime\node.exe" '"$INSTDIR\app\launcher.mjs"' "$INSTDIR\app\jarvis-studio.ico" 0 SW_SHOWMINIMIZED

    WriteRegStr HKCU "${UNINSTALL}" "DisplayName" "${APP}"
    WriteRegStr HKCU "${UNINSTALL}" "DisplayVersion" "${VERSION}"
    WriteRegStr HKCU "${UNINSTALL}" "Publisher" "Bi7Wis3"
    WriteRegStr HKCU "${UNINSTALL}" "DisplayIcon" "$INSTDIR\app\jarvis-studio.ico"
    WriteRegStr HKCU "${UNINSTALL}" "InstallLocation" "$INSTDIR"
    WriteRegStr HKCU "${UNINSTALL}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
    WriteRegDWORD HKCU "${UNINSTALL}" "NoModify" 1
    WriteRegDWORD HKCU "${UNINSTALL}" "NoRepair" 1
SectionEnd

; Projects, settings and the voice in %LOCALAPPDATA%\JarvisStudio are the user's and stay.
Section "Uninstall"
    !insertmacro RequireClosed
    RMDir /r "$INSTDIR\app"
    Delete "$INSTDIR\Uninstall.exe"
    RMDir "$INSTDIR"
    Delete "$SMPROGRAMS\${APP}\${APP}.lnk"
    Delete "$SMPROGRAMS\${APP}\Set up voice and speech.lnk"
    RMDir "$SMPROGRAMS\${APP}"
    Delete "$DESKTOP\${APP}.lnk"
    DeleteRegKey HKCU "${UNINSTALL}"
SectionEnd
