!macro NSIS_HOOK_POSTINSTALL
  MessageBox MB_YESNO|MB_ICONQUESTION "Would you like to enable Local Whisper AI for private offline transcription?$\n$\nSelecting 'Yes' will enable highly accurate offline transcription (requires a download on first use).$\nSelecting 'No' will use your browser's native speech recognition instead." IDYES EnableWhisper
  
  ; Disable Whisper
  FileOpen $0 "$INSTDIR\whisper_config.json" w
  FileWrite $0 '{"whisperEnabled": false}'
  FileClose $0
  Goto EndWhisper
  
EnableWhisper:
  FileOpen $0 "$INSTDIR\whisper_config.json" w
  FileWrite $0 '{"whisperEnabled": true}'
  FileClose $0

EndWhisper:
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  Delete "$INSTDIR\whisper_config.json"
!macroend
