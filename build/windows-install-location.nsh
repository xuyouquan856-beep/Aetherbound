!macro customPageAfterChangeDir
  !include "Win\COM.nsh"

  Function AetherboundReadShortcutDirectory
    Exch $0
    Push $1
    Push $2
    Push $3
    Push $4
    StrCpy $4 ""

    ${If} ${FileExists} "$0"
      System::Call 'ole32::CoInitializeEx(p 0, i 2)i.r3'
      ${If} $3 = 0
      ${OrIf} $3 = 1
        !insertmacro ComHlpr_CreateInProcInstance ${CLSID_ShellLink} ${IID_IShellLink} r1 ""
        ${If} $1 P<> 0
          ${IUnknown::QueryInterface} $1 '("${IID_IPersistFile}", .r2)'
          ${If} $2 P<> 0
            ${IPersistFile::Load} $2 '("$0", 0).r3'
            ${If} $3 = 0
              # SLGP_RAWPATH reads the saved target without resolving or launching it.
              ${IShellLink::GetPath} $1 '(.r4, ${NSIS_MAX_STRLEN}, 0, 4).r3'
            ${EndIf}
            ${IUnknown::Release} $2 ""
          ${EndIf}
          ${IUnknown::Release} $1 ""
        ${EndIf}
        System::Call 'ole32::CoUninitialize()'
      ${EndIf}
    ${EndIf}

    StrCpy $0 ""
    StrCpy $1 "$4" 2 1
    ${If} $1 == ":\"
      StrCpy $1 "$4" 3
      System::Call 'kernel32::GetDriveTypeW(w r1)i.r2'
      ${GetFileName} "$4" $3
      ${If} $2 = 3
      ${AndIf} $3 == "${APP_EXECUTABLE_FILENAME}"
      ${AndIf} ${FileExists} "$4"
        ${GetParent} "$4" $4
        ${If} ${FileExists} "$4\resources\app.asar"
          StrCpy $0 "$4"
        ${EndIf}
      ${EndIf}
    ${EndIf}

    Pop $4
    Pop $3
    Pop $2
    Pop $1
    Exch $0
  FunctionEnd

  Function AetherboundDirectoryPagePre
    ${If} ${isUpdated}
      Abort
    ${EndIf}

    # Keep the folder and scope chosen by electron-builder for registered installs.
    !insertmacro GetDParameter $0
    ${If} $0 != ""
    ${OrIf} $installMode != "CurrentUser"
      Return
    ${EndIf}
    ReadRegStr $0 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
    ReadRegStr $1 HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation
    ${If} $0 != ""
    ${OrIf} $1 != ""
      Return
    ${EndIf}

    Push "$DESKTOP\${SHORTCUT_NAME}.lnk"
    Call AetherboundReadShortcutDirectory
    Pop $0
    ${If} $0 == ""
      Push "$SMPROGRAMS\${SHORTCUT_NAME}.lnk"
      Call AetherboundReadShortcutDirectory
      Pop $0
    ${EndIf}
    ${If} $0 != ""
      StrCpy $INSTDIR "$0"
    ${EndIf}
  FunctionEnd

  # Keep the displayed destination verbatim, even if its name is win-unpacked.
  !define MUI_PAGE_CUSTOMFUNCTION_PRE AetherboundDirectoryPagePre
  !insertmacro MUI_PAGE_DIRECTORY

  # Retain electron-builder's assisted-install shortcut handling.
  !define allowToChangeInstallationDirectory
!macroend
