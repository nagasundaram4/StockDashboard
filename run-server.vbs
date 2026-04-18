Set shell = CreateObject("WScript.Shell")
shell.CurrentDirectory = "C:\Naga\Personal Work\Stock"
shell.Run """C:\Program Files\nodejs\node.exe"" ""C:\Naga\Personal Work\Stock\server.js""", 0, False
