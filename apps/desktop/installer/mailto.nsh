; Registers OpenMail as a mail app Windows can choose for email links (mailto:), in
; Settings → Default apps. Windows lets only the user pick the default; the app's
; Settings has a button that opens that page (src/main/mailApp.ts).
; SHCTX is HKCU for a per-user install (the default here), HKLM for a per-machine one.

!macro customInstall
  WriteRegStr SHCTX "Software\Classes\OpenMail.mailto" "" "OpenMail email link"
  WriteRegStr SHCTX "Software\Classes\OpenMail.mailto" "URL Protocol" ""
  WriteRegStr SHCTX "Software\Classes\OpenMail.mailto\DefaultIcon" "" "$appExe,0"
  WriteRegStr SHCTX "Software\Classes\OpenMail.mailto\shell\open\command" "" '"$appExe" "%1"'
  WriteRegStr SHCTX "Software\OpenMail\Capabilities" "ApplicationName" "OpenMail"
  WriteRegStr SHCTX "Software\OpenMail\Capabilities" "ApplicationDescription" "Personal mail client"
  WriteRegStr SHCTX "Software\OpenMail\Capabilities\URLAssociations" "mailto" "OpenMail.mailto"
  WriteRegStr SHCTX "Software\RegisteredApplications" "OpenMail" "Software\OpenMail\Capabilities"
!macroend

!macro customUnInstall
  DeleteRegKey SHCTX "Software\Classes\OpenMail.mailto"
  DeleteRegKey SHCTX "Software\OpenMail"
  DeleteRegValue SHCTX "Software\RegisteredApplications" "OpenMail"
!macroend
