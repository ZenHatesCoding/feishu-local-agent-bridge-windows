$script:CollabRepoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$httpClientType = 'System.Net.Http.HttpClient' -as [type]
if (!$httpClientType) { Add-Type -AssemblyName System.Net.Http }
$script:CollabStateDir = Join-Path $script:CollabRepoRoot '.runtime'
$script:CollabLogDir = Join-Path $script:CollabStateDir 'logs'
$script:CollabPidFile = Join-Path $script:CollabStateDir 'pids.json'
$script:CollabManifestFile = if ($env:LARK_COLLAB_PILOT_CONFIG) { [IO.Path]::GetFullPath($env:LARK_COLLAB_PILOT_CONFIG) } else { Join-Path $script:CollabStateDir 'pilot.local.json' }

function Expand-CollabValue([object]$Value) {
  if ($null -eq $Value) { return '' }
  $expanded = [string]$Value
  $tokens = @{
    '${REPO_ROOT}' = $script:CollabRepoRoot
    '${STATE_DIR}' = $script:CollabStateDir
    '${USERPROFILE}' = $env:USERPROFILE
    '${LOCALAPPDATA}' = $env:LOCALAPPDATA
  }
  foreach ($token in $tokens.Keys) { $expanded = $expanded.Replace($token, [string]$tokens[$token]) }
  return [Environment]::ExpandEnvironmentVariables($expanded)
}

function Get-CollabPilotConfig {
  if (!(Test-Path -LiteralPath $script:CollabManifestFile)) {
    throw "Pilot config not found: $script:CollabManifestFile`nRun .\scripts\collab-pilot\Setup-CollabPilot.ps1, then edit the generated file."
  }
  $config = Get-Content -LiteralPath $script:CollabManifestFile -Raw | ConvertFrom-Json
  if ([int]$config.schemaVersion -ne 2) { throw 'Unsupported pilot config schemaVersion.' }
  if ($config.role -and $config.role -ne 'worker') {
    throw "The Worker distribution requires a worker manifest. Use the central Hub distribution for role '$($config.role)'."
  }
  return $config
}

function Get-CollabAgents([switch]$IncludeDisabled) {
  $agents = @((Get-CollabPilotConfig).agents)
  if ($IncludeDisabled) { return $agents }
  return @($agents | Where-Object { $null -eq $_.enabled -or $_.enabled })
}

function Get-CollabLocalAgents {
  return @(Get-CollabAgents | Where-Object { $null -eq $_.runOnThisNode -or $_.runOnThisNode })
}

function Get-CollabAgent([string]$Agent) {
  $match = @(Get-CollabLocalAgents | Where-Object { $_.id -eq $Agent })
  if ($match.Count -ne 1) { throw "Unknown, disabled, or non-local agent '$Agent'. Check $script:CollabManifestFile." }
  return $match[0]
}

function Set-CollabEnvironment([object]$Values) {
  if (!$Values) { return }
  foreach ($property in $Values.PSObject.Properties) {
    [Environment]::SetEnvironmentVariable($property.Name, (Expand-CollabValue $property.Value), 'Process')
  }
}

# Locate the real @larksuite/cli JavaScript entry used by Feishu delivery
# commands. The pilot `bin` directory is prepended to PATH and its lark-cli
# shims delegate to this entry via LARK_COLLAB_REAL_LARK_CLI_JS; when that
# variable is unset the shims exit with status 1, which makes a bridge
# pre-flight check report "lark-cli is not installed" even though the real CLI
# is present, and blocks collaboration handoffs. Prefer the launcher node.exe
# directory (npm prefix for standard Windows Node installs), then `npm root -g`
# (custom prefixes), then the %APPDATA%\npm default prefix.
function Find-CollabRealLarkCliJs([string]$LaunchFilePath) {
  $candidates = @()
  if ($LaunchFilePath) {
    $launcherDir = Split-Path -Parent (Expand-CollabValue $LaunchFilePath)
    $candidates += Join-Path $launcherDir 'node_modules\@larksuite\cli\scripts\run.js'
  }
  try {
    $npmRoot = (& npm.cmd root -g 2>$null | Select-Object -Last 1)
    if ($npmRoot) { $candidates += Join-Path $npmRoot '@larksuite\cli\scripts\run.js' }
  } catch {
    # npm is not on PATH in this process; fall through to the other candidates.
  }
  $candidates += Join-Path $env:APPDATA 'npm\node_modules\@larksuite\cli\scripts\run.js'
  foreach ($candidate in $candidates) {
    if ($candidate -and (Test-Path -LiteralPath $candidate)) { return $candidate }
  }
  return $null
}

# Export LARK_COLLAB_REAL_LARK_CLI_JS for the current agent process. An
# explicit pilot.larkCliJs wins; otherwise auto-resolve the installed
# @larksuite/cli entry so a worker works out of the box after a global npm
# install and never falls into the pilot-shim "lark-cli is not installed"
# false negative.
function Export-CollabRealLarkCliJs([object]$Pilot, [string]$LaunchFilePath) {
  $explicit = ''
  if ($Pilot -and $Pilot.larkCliJs) { $explicit = (Expand-CollabValue ([string]$Pilot.larkCliJs)).Trim() }
  if ($explicit) {
    [Environment]::SetEnvironmentVariable('LARK_COLLAB_REAL_LARK_CLI_JS', $explicit, 'Process')
    return
  }
  $resolved = Find-CollabRealLarkCliJs -LaunchFilePath $LaunchFilePath
  if ($resolved) {
    [Environment]::SetEnvironmentVariable('LARK_COLLAB_REAL_LARK_CLI_JS', $resolved, 'Process')
    Write-Warning "pilot.larkCliJs is empty; auto-resolved the real lark-cli entry at '$resolved'. Set larkCliJs in the pilot config to pin this explicitly."
    return
  }
  Write-Warning 'pilot.larkCliJs is empty and no @larksuite/cli install was found (npm global root or node_modules next to the launcher). Feishu delivery commands (collaboration handoffs, artifact publish) will fail; run "npm install -g @larksuite/cli" or set larkCliJs in the pilot config.'
}

function Invoke-CollabCommand([object]$Command, [string]$Description) {
  if (!$Command -or !$Command.filePath) { return }
  $filePath = Expand-CollabValue $Command.filePath
  $arguments = @($Command.arguments | ForEach-Object { Expand-CollabValue $_ })
  $workingDirectory = if ($Command.workingDirectory) { Expand-CollabValue $Command.workingDirectory } else { $null }
  Set-CollabEnvironment $Command.environment
  if ($workingDirectory) { Push-Location -LiteralPath $workingDirectory }
  try {
    & $filePath @arguments
    if ($LASTEXITCODE -ne 0 -and !$Command.ignoreExitCode) { throw "$Description failed with exit code $LASTEXITCODE." }
  } finally {
    if ($workingDirectory) { Pop-Location }
  }
}

function Initialize-CollabRuntimeState {
  New-Item -ItemType Directory -Force -Path $script:CollabStateDir, $script:CollabLogDir | Out-Null
}

function Get-CollabHubUrl {
  $url = [string](Get-CollabPilotConfig).hub.publicUrl
  if (!$url.Trim()) { throw 'hub.publicUrl must point to the central Hub.' }
  return $url.Trim().TrimEnd('/')
}

function Get-CollabTenantKey {
  $key = [string](Get-CollabPilotConfig).hub.tenantKey
  if (!$key.Trim()) { throw 'hub.tenantKey is required on a Worker.' }
  return $key.Trim()
}

function Get-CollabAgentToken([object]$Agent) {
  if ($Agent.credentialEnv) {
    $value = [Environment]::GetEnvironmentVariable([string]$Agent.credentialEnv, 'Process')
    if (!$value) { throw "Credential environment variable is not set: $($Agent.credentialEnv)" }
    return $value.Trim()
  }
  if ($Agent.credential) { return ([string]$Agent.credential).Trim() }
  throw "No Hub credential is configured for agent '$($Agent.id)'."
}

function Test-CollabHubHealth([int]$TimeoutSeconds = 5) {
  if (-not ('System.Net.Http.HttpClientHandler' -as [type])) {
    try { Add-Type -AssemblyName 'System.Net.Http' } catch { }
  }
  $url = "$(Get-CollabHubUrl)/health"
  for ($attempt = 1; $attempt -le 3; $attempt++) {
    $handler = [System.Net.Http.HttpClientHandler]::new()
    $handler.UseProxy = $false
    $client = [System.Net.Http.HttpClient]::new($handler)
    $client.Timeout = [TimeSpan]::FromSeconds($TimeoutSeconds)
    try {
      $json = $client.GetStringAsync($url).GetAwaiter().GetResult() | ConvertFrom-Json
      if ([bool]$json.ok) { return $true }
    } catch {
      # fall through to retry
    } finally {
      $client.Dispose()
      $handler.Dispose()
    }
    if ($attempt -lt 3) { Start-Sleep -Seconds 1 }
  }
  return $false
}

function Read-CollabPidTable {
  $table = [ordered]@{}
  if (!(Test-Path -LiteralPath $script:CollabPidFile)) { return $table }
  $saved = Get-Content -LiteralPath $script:CollabPidFile -Raw | ConvertFrom-Json
  foreach ($property in $saved.PSObject.Properties) { $table[$property.Name] = $property.Value }
  return $table
}

function Write-CollabPidTable([Collections.IDictionary]$Table) {
  $Table['updatedAt'] = [DateTime]::UtcNow.ToString('o')
  [IO.File]::WriteAllText($script:CollabPidFile, ($Table | ConvertTo-Json))
}

function Test-CollabPid([object]$ProcessId) {
  if (!$ProcessId) { return $false }
  return [bool](Get-Process -Id ([int]$ProcessId) -ErrorAction SilentlyContinue)
}

function Test-CollabHermesGateway([object]$Agent) {
  if (!$Agent.hermesHook -or !$Agent.hermesHook.enabled) { return $false }

  # `gateway status` exits successfully even when stopped, and may wait on the
  # Windows service manager. Prefer the native runtime PID record when present.
  $runtimeState = Join-Path (Expand-CollabValue $Agent.hermesHook.home) 'gateway_state.json'
  if (Test-Path -LiteralPath $runtimeState) {
    try {
      $gatewayState = Get-Content -LiteralPath $runtimeState -Raw -Encoding UTF8 | ConvertFrom-Json
      $gatewayPid = 0
      if (![int]::TryParse([string]$gatewayState.pid, [ref]$gatewayPid) -or $gatewayPid -le 0) { return $false }
      $gatewayProcess = Get-CimInstance Win32_Process -Filter "ProcessId=$gatewayPid" -ErrorAction SilentlyContinue
      return [bool]($gatewayProcess -and $gatewayProcess.CommandLine -match 'hermes' -and $gatewayProcess.CommandLine -match 'gateway')
    } catch { return $false }
  }

  $python = Expand-CollabValue $Agent.original.start.filePath
  $previousHermesHome = $env:HERMES_HOME
  try {
    $env:HERMES_HOME = Expand-CollabValue $Agent.hermesHook.home
    $statusOutput = & $python -c "import sys; from hermes_cli.main import main; sys.argv=['hermes','gateway','status']; main()" 2>$null
    return ($LASTEXITCODE -eq 0 -and ($statusOutput -join "`n") -match 'Gateway is running')
  } catch {
    return $false
  } finally {
    if ($null -eq $previousHermesHome) { Remove-Item Env:HERMES_HOME -ErrorAction SilentlyContinue }
    else { $env:HERMES_HOME = $previousHermesHome }
  }
}

function Start-CollabBackground([string]$Name, [string]$ScriptPath, [string[]]$ScriptArguments = @()) {
  $table = Read-CollabPidTable
  if (Test-CollabPid $table[$Name]) {
    # Keep this function's success stream to its PID return value only.
    Write-Verbose "$Name is already running (PID $($table[$Name]))."
    return [int]$table[$Name]
  }
  $arguments = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $ScriptPath) + $ScriptArguments
  $process = Start-Process -WindowStyle Hidden -PassThru -FilePath powershell.exe -ArgumentList $arguments `
    -RedirectStandardOutput (Join-Path $script:CollabLogDir "$Name.out.log") `
    -RedirectStandardError (Join-Path $script:CollabLogDir "$Name.err.log")
  $table[$Name] = $process.Id
  Write-CollabPidTable $table
  return $process.Id
}

function Stop-CollabProcessTree([int]$ProcessId) {
  $children = @(Get-CimInstance Win32_Process -Filter "ParentProcessId=$ProcessId" -ErrorAction SilentlyContinue)
  foreach ($child in $children) { Stop-CollabProcessTree -ProcessId $child.ProcessId }
  Stop-Process -Id $ProcessId -Force -ErrorAction SilentlyContinue
}

function Stop-CollabComponent([string]$Name) {
  $table = Read-CollabPidTable
  if (Test-CollabPid $table[$Name]) { Stop-CollabProcessTree -ProcessId ([int]$table[$Name]) }
  if ($table.Contains($Name)) { $table.Remove($Name) }
  Write-CollabPidTable $table
}

function Install-CollabAgentHook([object]$Agent) {
  if (!$Agent.hermesHook -or !$Agent.hermesHook.enabled) { return }
  $hermesHome = Expand-CollabValue $Agent.hermesHook.home
  $target = Join-Path $hermesHome 'hooks\feishu-collaboration-hub'
  New-Item -ItemType Directory -Force -Path $target | Out-Null
  Copy-Item -LiteralPath (Join-Path $script:CollabRepoRoot 'adapters\hermes\HOOK.yaml') -Destination $target -Force
  Copy-Item -LiteralPath (Join-Path $script:CollabRepoRoot 'adapters\hermes\handler.py') -Destination $target -Force
  Copy-Item -LiteralPath (Join-Path $script:CollabRepoRoot 'adapters\hermes\memory_synthesize.py') -Destination $target -Force
}

function Remove-CollabAgentHook([object]$Agent) {
  if (!$Agent.hermesHook -or !$Agent.hermesHook.enabled) { return }
  $hermesHome = [IO.Path]::GetFullPath((Expand-CollabValue $Agent.hermesHook.home))
  $hooksRoot = [IO.Path]::GetFullPath((Join-Path $hermesHome 'hooks'))
  $target = [IO.Path]::GetFullPath((Join-Path $hooksRoot 'feishu-collaboration-hub'))
  if (!$target.StartsWith($hooksRoot + '\', [StringComparison]::OrdinalIgnoreCase)) { throw "Unsafe Hook path: $target" }
  if (Test-Path -LiteralPath $target) { Remove-Item -LiteralPath $target -Recurse -Force }
}

function Stop-OriginalAgent([object]$Agent) { Invoke-CollabCommand $Agent.original.stop "Stopping original bridge for $($Agent.id)" }
function Start-OriginalAgent([object]$Agent) { Invoke-CollabCommand $Agent.original.start "Restoring original bridge for $($Agent.id)" }

function Stop-CollabRegisteredBridge([object]$Agent) {
  if (!$Agent.launch -or !$Agent.launch.environment -or !$Agent.launch.environment.LARK_CHANNEL_HOME) { return }
  $previousHome = [Environment]::GetEnvironmentVariable('LARK_CHANNEL_HOME', 'Process')
  try {
    [Environment]::SetEnvironmentVariable(
      'LARK_CHANNEL_HOME',
      (Expand-CollabValue $Agent.launch.environment.LARK_CHANNEL_HOME),
      'Process'
    )
    # Prefer the launcher's own filePath (often an absolute path on Windows installs
    # that don't have node.exe on the system PATH). Fall back to whatever node the
    # current PowerShell can resolve.
    $nodePath = if ($Agent.launch.filePath) {
      $expanded = Expand-CollabValue $Agent.launch.filePath
      if (Test-Path -LiteralPath $expanded) { $expanded } else { (Get-Command node.exe -ErrorAction SilentlyContinue).Source }
    } else {
      (Get-Command node.exe -ErrorAction SilentlyContinue).Source
    }
    if (-not $nodePath) {
      Write-Warning "node.exe not found on PATH and the launch filePath is missing; skipping in-bridge kill for $($Agent.id)."
      return
    }
    & $nodePath (Join-Path $script:CollabRepoRoot 'dist\cli.js') kill 1
    if ($LASTEXITCODE -ne 0) {
      Write-Warning "Current collaboration bridge for $($Agent.id) was not registered; the tracked launcher will be stopped as fallback."
    }
  } finally {
    [Environment]::SetEnvironmentVariable('LARK_CHANNEL_HOME', $previousHome, 'Process')
  }
}
