!include "${__FILEDIR__}\windows-install-location.nsh"

!define AETHERBOUND_PROGID "Aetherbound.Book"

!macro customInstall
  WriteRegStr SHCTX "Software\Classes\${AETHERBOUND_PROGID}" "" "Aetherbound book"
  WriteRegStr SHCTX "Software\Classes\${AETHERBOUND_PROGID}\DefaultIcon" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}",0'
  WriteRegStr SHCTX "Software\Classes\${AETHERBOUND_PROGID}\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  WriteRegStr SHCTX "Software\Classes\.txt\OpenWithProgids" "${AETHERBOUND_PROGID}" ""
  WriteRegStr SHCTX "Software\Classes\.epub\OpenWithProgids" "${AETHERBOUND_PROGID}" ""
  WriteRegStr SHCTX "Software\Classes\.azw3\OpenWithProgids" "${AETHERBOUND_PROGID}" ""
  WriteRegStr SHCTX "Software\Classes\.mobi\OpenWithProgids" "${AETHERBOUND_PROGID}" ""
  WriteRegStr SHCTX "Software\Classes\.fb2\OpenWithProgids" "${AETHERBOUND_PROGID}" ""

  WriteRegStr SHCTX "Software\Classes\aetherbound" "" "URL:Aetherbound reading record"
  WriteRegStr SHCTX "Software\Classes\aetherbound" "URL Protocol" ""
  WriteRegStr SHCTX "Software\Classes\aetherbound\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro customUnInstall
  DeleteRegValue SHCTX "Software\Classes\.txt\OpenWithProgids" "${AETHERBOUND_PROGID}"
  DeleteRegValue SHCTX "Software\Classes\.epub\OpenWithProgids" "${AETHERBOUND_PROGID}"
  DeleteRegValue SHCTX "Software\Classes\.azw3\OpenWithProgids" "${AETHERBOUND_PROGID}"
  DeleteRegValue SHCTX "Software\Classes\.mobi\OpenWithProgids" "${AETHERBOUND_PROGID}"
  DeleteRegValue SHCTX "Software\Classes\.fb2\OpenWithProgids" "${AETHERBOUND_PROGID}"
  DeleteRegKey SHCTX "Software\Classes\${AETHERBOUND_PROGID}"

  ReadRegStr $0 SHCTX "Software\Classes\aetherbound\shell\open\command" ""
  StrCmp $0 '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"' 0 +2
  DeleteRegKey SHCTX "Software\Classes\aetherbound"
!macroend
