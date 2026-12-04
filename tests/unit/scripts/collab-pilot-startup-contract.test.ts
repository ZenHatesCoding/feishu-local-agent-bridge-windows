import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const readPilotScript = (name: string) =>
  readFileSync(join(process.cwd(), 'scripts', 'collab-pilot', name), 'utf8');

describe('Collaboration Pilot Windows startup contract', () => {
  it('keeps a long-lived supervisor alive and repairs missing components', () => {
    const source = readPilotScript('Run-CollabPilotSupervisor.ps1');
    expect(source).toContain('[Threading.Mutex]::new');
    expect(source).toContain('while ($true)');
    expect(source).toContain("'Start-CollabPilot.ps1'");
    expect(source).toContain('Start-Sleep -Seconds $PollSeconds');
    expect(source).toContain('[int]$PollSeconds = 300');
    expect(source).toContain("Invoke-CollabRepairStep -Name 'pilot'");
    expect(readPilotScript('Repair.Common.ps1')).toContain('registered components preserved');
    expect(readPilotScript('Start-CollabPilot.ps1')).toContain('other components were still checked');
    expect(source).toContain('supervisor fatal:');
    expect(source).toContain('exit 1');
  });

  it('loads the HTTP client assembly in a clean Windows PowerShell process', () => {
    const source = readPilotScript('Pilot.Common.ps1');
    expect(source).toContain("'System.Net.Http.HttpClient' -as [type]");
    expect(source).toContain('Add-Type -AssemblyName System.Net.Http');
  });

  it('keeps PID-returning background launches free of success-stream status text', () => {
    const source = readPilotScript('Pilot.Common.ps1');
    expect(source).toContain('function Start-CollabBackground');
    expect(source).toContain('Write-Verbose "$Name is already running');
    expect(source).not.toContain('Write-Output "$Name is already running');
  });

  it('registers a current-user logon task with restart and unlimited runtime', () => {
    const source = readPilotScript('Install-CollabPilotStartup.ps1');
    expect(source).toContain('New-ScheduledTaskTrigger -AtLogOn');
    expect(source).toContain('-LogonType Interactive');
    expect(source).toContain('-ExecutionTimeLimit ([TimeSpan]::Zero)');
    expect(source).toContain('-RestartCount 3');
    expect(source).toContain('Start-ScheduledTask');
    expect(source).toContain('Timed out stopping existing Windows startup task');
  });

  it('stops the registered collaboration bridge before terminating its launcher', () => {
    const common = readPilotScript('Pilot.Common.ps1');
    const stop = readPilotScript('Stop-CollabAgent.ps1');

    expect(common).toContain('function Stop-CollabRegisteredBridge');
    expect(common).toContain("(Join-Path $script:CollabRepoRoot 'dist\\cli.js') kill 1");
    expect(common).toContain('$Agent.launch.environment.LARK_CHANNEL_HOME');
    expect(stop).toContain('Stop-CollabRegisteredBridge $agentConfig');
    expect(stop).not.toContain('Stop-OriginalAgent $agentConfig');
  });

  it('resolves the real lark-cli entry so pilot shims never shadow global lark-cli', () => {
    const common = readPilotScript('Pilot.Common.ps1');
    const run = readPilotScript('run-agent.ps1');

    expect(common).toContain('function Export-CollabRealLarkCliJs');
    expect(common).toContain('function Find-CollabRealLarkCliJs');
    expect(common).toContain("'LARK_COLLAB_REAL_LARK_CLI_JS'");
    expect(run).toContain('Export-CollabRealLarkCliJs -Pilot $pilot');
  });
  it('keeps Hermes hooks installed when its gateway detaches from the launcher', () => {
    const common = readPilotScript('Pilot.Common.ps1');
    const start = readPilotScript('Start-CollabAgent.ps1');
    const status = readPilotScript('Status-CollabPilot.ps1');

    expect(common).toContain('function Test-CollabHermesGateway');
    expect(common).toContain("'gateway_state.json'");
    expect(common).toContain('$gatewayProcess.CommandLine');
    expect(start).toContain('started as a detached Hermes gateway');
    expect(start.indexOf('already running as a detached Hermes gateway')).toBeLessThan(
      start.indexOf('Stop-OriginalAgent $agentConfig'),
    );
    expect(status).toContain('hermes-gateway (detached)');
  });

  it('supervises one agent per task without polling and clears both registrations', () => {
    const source = readPilotScript('Run-CollabAgentSupervisor.ps1');

    expect(source).toContain('[Parameter(Mandatory = $true)]');
    expect(source).toContain("'Start-CollabAgent.ps1'");
    expect(source).toContain('Wait-Process');
    expect(source).toContain('Stop-CollabComponent $Agent');
    expect(source).toContain('Stop-CollabRegisteredBridge $agentConfig');
    expect(source).not.toContain('while ($true) {\n      Repair-CollabPilot');
  });

  it('registers a per-agent task against the per-agent supervisor', () => {
    const source = readPilotScript('Install-CollabPilotStartup.ps1');

    expect(source).toContain("'Run-CollabAgentSupervisor.ps1'");
    expect(source).toContain('Lark Collaboration Agent $Agent');
    expect(source).toContain('$argument += " -Agent');
  });

  it('keeps one journal per agent and one journal file per topic', () => {
    const run = readPilotScript('run-agent.ps1');
    const ledger = readFileSync(
      join(process.cwd(), 'src', 'collab', 'local-topic-ledger.ts'),
      'utf8',
    );

    expect(run).toContain('LARK_COLLAB_NODE_LEDGER_ROOT = Join-Path $script:CollabStateDir "local-topic-ledger\\$Agent"');
    expect(ledger).toContain("'topics'");
    expect(ledger).toContain("'_chat.jsonl'");
    expect(ledger).toContain('legacyPath');
  });

  it('ships only Worker launchers and central Hub client commands', () => {
    const common = readPilotScript('Pilot.Common.ps1');
    const start = readPilotScript('Start-CollabAgent.ps1');
    const launcherDir = join(process.cwd(), 'scripts', 'collab-pilot');
    const cli = readFileSync(join(process.cwd(), 'src', 'cli', 'index.ts'), 'utf8');
    const library = readFileSync(join(process.cwd(), 'src', 'index.ts'), 'utf8');

    for (const name of ['Start-CollabHub.ps1', 'run-hub.ps1', 'Export-CollabWorkerConfig.ps1']) {
      expect(existsSync(join(launcherDir, name))).toBe(false);
    }
    expect(common).not.toMatch(/hub-token\.txt|agent-tokens\.json|hub-config\.json|New-CollabHexSecret/);
    expect(start).toContain('Test-CollabHubHealth');
    expect(readPilotScript('Setup-CollabPilot.ps1')).toContain('collaboration-worker.example.json');
    expect(cli).not.toContain('runCollaborationHub');
    expect(cli).toContain('runCollaborationDelegate');
    expect(cli).toContain('runArtifactPublish');
    expect(library).not.toContain('CollaborationHubServer');
    expect(library).toContain('CollaborationClient');
  });

});
