' Windows Task Scheduler: run monthly-sync.cmd without showing a window
Set fso = CreateObject("Scripting.FileSystemObject")
CreateObject("WScript.Shell").Run """" & fso.GetParentFolderName(WScript.ScriptFullName) & "\monthly-sync.cmd""", 0, True
