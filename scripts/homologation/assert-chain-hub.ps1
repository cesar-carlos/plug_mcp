param([Parameter(Mandatory = $true)] [string] $HubCheckout)

$ErrorActionPreference = 'Stop'
$project = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$version = (Get-Content -LiteralPath (Join-Path $project '.nvmrc') -Raw).Trim()
$node = Join-Path $project "node_modules/.cache/node-$version/node-v$version-win-x64/node.exe"
if (!(Test-Path -LiteralPath $node)) { $node = 'node' }
& $node (Join-Path $project 'node_modules/tsx/dist/cli.mjs') (Join-Path $PSScriptRoot 'hub-fixture.ts') $HubCheckout
if ($LASTEXITCODE -ne 0) { throw 'Failed to validate persona_chain_hub.cts in plug_server.' }
