$ErrorActionPreference = 'Stop'
$nodeCommand = Get-Command node -ErrorAction SilentlyContinue
$nodePath = if ($nodeCommand) { $nodeCommand.Source } else { 'C:/Program Files/Microsoft Visual Studio/18/Community/MSBuild/Microsoft/VisualStudio/NodeJs/node.exe' }
if (!(Test-Path -LiteralPath $nodePath)) { throw 'Node.js 20+ is required, or serve this folder with any static HTTP server.' }
& $nodePath (Join-Path $PSScriptRoot 'server.mjs')
