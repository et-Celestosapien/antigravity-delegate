<#
Keeps the skill's model facts current. Compares `agy models` (what you can actually launch) with the model ids
SKILL.md and references/routing.md route to, and on drift pulls price, context, effort levels and release date
from models.dev (open model database, no key) into ~/.agy-delegate/models.live.json.
  refresh-models.ps1          cheap check: asks agy; touches the network only on drift, no snapshot, or one older than -MaxAgeDays
  refresh-models.ps1 -Force   always fetch (use right after `model ... is not recognized as a known model`)
Exit 0 = nothing to do, 3 = drift (stdout says what), 2 = agy returned no model list.
Only ids, numbers and dates are copied from the web; descriptions and other free text never enter the snapshot.
shortcut: matches models.dev by exact base id (agy id minus the effort suffix); a renamed model shows up as unmatched, fix by hand.
#>
[CmdletBinding()]
param(
  [switch]$Force,
  [int]$MaxAgeDays = 7,
  [string]$SkillDir,
  [string]$Snapshot = [IO.Path]::Combine($HOME, '.agy-delegate', 'models.live.json'),
  [string]$Source = 'https://models.dev/api.json',   # URL or a local file (tests)
  [string[]]$AgyLines                                  # tests: stand-in for `agy models` output
)
$ErrorActionPreference = 'Stop'
if (-not $SkillDir) { $SkillDir = Split-Path (Split-Path $MyInvocation.MyCommand.Path) -Parent }  # $PSScriptRoot is empty in param defaults on 5.1
$effortRe = '-(low|medium|high|xhigh)$'

# agy prints a progress line on stderr; under 'Stop' Windows PowerShell 5.1 would turn it into an error
if (-not $AgyLines) { $ErrorActionPreference = 'Continue'; $AgyLines = @(& agy models 2>&1 | ForEach-Object { "$_" }); $ErrorActionPreference = 'Stop' }
$agy = @{}
foreach ($l in $AgyLines) {
  $p = $l -split "`t"
  if ($p.Count -ge 2 -and $p[0] -match '^[a-z0-9][a-z0-9.-]{2,60}$') { $agy[$p[0]] = $p[1] }
}
if ($agy.Count -eq 0) { 'agy models printed no ids (signed out, or agy missing): cannot check for drift.'; exit 2 }

$text = (Get-Content -Raw (Join-Path $SkillDir 'SKILL.md')) + (Get-Content -Raw (Join-Path $SkillDir 'references\routing.md'))
$routed = [regex]::Matches($text, '\b(?:gemini|claude)-[a-z0-9.-]*?-(?:low|medium|high|xhigh)\b') | ForEach-Object Value | Sort-Object -Unique
$stale = @($routed | Where-Object { -not $agy.ContainsKey($_) })

$prev = if (Test-Path $Snapshot) { Get-Content -Raw $Snapshot | ConvertFrom-Json } else { $null }
$old = if ($prev) { @($prev.agyIds) } else { @() }
$new = if ($prev) { @($agy.Keys | Where-Object { $old -notcontains $_ } | Sort-Object) } else { @() }
$gone = @($old | Where-Object { -not $agy.ContainsKey($_) } | Sort-Object)
$aged = (-not $prev) -or (([datetime]::UtcNow - [datetime]$prev.fetched).TotalDays -gt $MaxAgeDays)
$out = [System.Collections.Generic.List[string]]::new()
if ($stale) { $out.Add('STALE (routed by the skill, not listed by agy): ' + ($stale -join ', ')) }
if ($gone) { $out.Add('RETIRED since last snapshot: ' + ($gone -join ', ')) }
if ($new) { $out.Add('NEW in agy since last snapshot: ' + ($new -join ', ')) }

if ($Force -or $stale -or $gone -or $new -or $aged) {
  try {
    if (Test-Path -LiteralPath $Source) { $json = Get-Content -Raw -Encoding UTF8 -LiteralPath $Source }
    else {
      $r = Invoke-WebRequest $Source -UseBasicParsing -TimeoutSec 60   # RawContentStream: .Content mis-decodes UTF-8 on Windows PowerShell 5.1
      $json = [Text.Encoding]::UTF8.GetString($r.RawContentStream.ToArray())
    }
    $db = $json | ConvertFrom-Json
  }
  catch { $out.Add("database unreachable ($Source): $($_.Exception.Message). Ids above come from agy only; no snapshot written."); $db = $null }

  if ($db) {
    $models = @{}; $unmatched = @()
    foreach ($id in ($agy.Keys | Sort-Object)) {
      $base = $id -replace $effortRe, ''
      $hit = $null
      foreach ($prov in 'google', 'anthropic', 'openai') {
        $pm = $db.$prov.models
        if ($pm -and $pm.PSObject.Properties[$base]) { $hit = $pm.PSObject.Properties[$base].Value; break }
      }
      if (-not $hit) { if ($unmatched -notcontains $base) { $unmatched += $base }; continue }
      if (-not $models.ContainsKey($base)) {
        $models[$base] = [ordered]@{
          efforts = @(); label = $null
          dbEfforts = @($hit.reasoning_options | ForEach-Object { $_.values } | Where-Object { $_ -match '^[a-z]{2,8}$' })
          inputUsd = [double]$hit.cost.input; outputUsd = [double]$hit.cost.output; cacheReadUsd = [double]$hit.cost.cache_read
          context = [long]$hit.limit.context; maxOutput = [long]$hit.limit.output
          tools = [bool]$hit.tool_call; reasoning = [bool]$hit.reasoning; released = ([string]$hit.release_date -replace '[^0-9-]', '')
        }
      }
      $models[$base].efforts += ($(if ($id -match $effortRe) { $Matches[1] } else { 'default' }))
      if ($agy[$id] -match '^[\w .()+-]{1,60}$') { $models[$base].label = ($agy[$id] -replace ' \((Low|Medium|High|XHigh)\)$', '') }
    }
    foreach ($k in $models.Keys) {
      $o = if ($prev) { $prev.models.PSObject.Properties[$k] }
      if ($o -and ($o.Value.inputUsd -ne $models[$k].inputUsd -or $o.Value.outputUsd -ne $models[$k].outputUsd)) {
        $out.Add("PRICE CHANGED $k : $($o.Value.inputUsd)/$($o.Value.outputUsd) -> $($models[$k].inputUsd)/$($models[$k].outputUsd) USD per 1M in/out")
      }
    }
    foreach ($k in ($models.Keys | Sort-Object)) {
      if ($new | Where-Object { $_ -like "$k-*" -or $_ -eq $k }) {
        $m = $models[$k]; $out.Add("  new model $k : efforts $($m.efforts -join '/'), `$$($m.inputUsd)/`$$($m.outputUsd) per 1M, context $($m.context), released $($m.released), tools=$($m.tools)")
      }
    }
    if ($unmatched) { $out.Add('Not in the database (presets or renamed, handle by hand): ' + ($unmatched -join ', ')) }
    New-Item -ItemType Directory -Force (Split-Path $Snapshot) | Out-Null
    [ordered]@{ fetched = [datetime]::UtcNow.ToString('o'); source = $Source; agyIds = @($agy.Keys | Sort-Object); models = $models } |
      ConvertTo-Json -Depth 6 | Set-Content -Encoding UTF8 $Snapshot
    $out.Add("Snapshot written: $Snapshot")
  }
}
if ($out.Count -eq 0) { 'OK: every routed model is listed by agy; snapshot is fresh.'; exit 0 }
$out
if ($stale -or $gone -or $new -or $Force) { exit 3 } else { exit 0 }
