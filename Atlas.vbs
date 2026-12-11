' Startet Atlas ohne schwarzes Konsolenfenster und oeffnet das App-Fenster.
' Laeuft der Server schon, geht nur das Fenster auf. Schliesst du das Fenster,
' beendet sich der Server nach ein paar Minuten von selbst.
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
sh.CurrentDirectory = dir
sh.Run "node """ & dir & "\server\server.js"" --open --auto-exit", 0, False
