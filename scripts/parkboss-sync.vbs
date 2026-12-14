' Windows Task Scheduler: run parkboss-sync.cmd without showing a window
Set fso = CreateObject("Scripting.FileSystemObject")
CreateObject("WScript.Shell").Run """" & fso.GetParentFolderName(WScript.ScriptFullName) & "\parkboss-sync.cmd""", 0, True
