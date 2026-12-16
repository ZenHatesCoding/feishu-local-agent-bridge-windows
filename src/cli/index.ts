import { Command } from 'commander';
import pkg from '../../package.json';
import { formatAgentPreflightDiagnostic, getAgentPreflightDiagnostic } from '../agent/preflight';
import { runMigrate } from './commands/migrate';
import { runKillCli, runPs } from './commands/ps';
import {
  runSecretsGet,
  runSecretsList,
  runSecretsRemove,
  runSecretsSet,
} from './commands/secrets';
import {
  runProfileCreate,
  runProfileExport,
  runProfileList,
  runProfileRemove,
  runProfileUse,
} from './commands/profile';
import {
  runServiceRestart,
  runServiceStart,
  runServiceStatus,
  runServiceStop,
  runServiceUnregister,
} from './commands/service';
import { runStart } from './commands/start';
import { runLocalContext } from './commands/local-context';
import { runMemoryCommand, type MemoryCommandOptions } from './commands/memory';
import {
  runArtifactPublish,
  runArtifactRegisterGit,
  runArtifactResolve,
  runCollaborationAction,
  runCollaborationHub,
} from './commands/hub';
import { runLanCenter, runLanSim, runLanWorker } from './commands/lan';

const program = new Command();

program
  .name('lark-channel-bridge')
  .description('Bridge Feishu/Lark messenger with local CLI coding agents')
  .version(pkg.version, '-v, --version');

const localContext = program
  .command('local-context')
  .description('Read this computer\'s observed topic ledger; never queries the Hub');

const memory = program.command('memory').description('Worker-local bounded topic memory, sources and recovery');
for (const mode of ['status','doctor','read','history','search','inspect','expand','checkpoint','prepare','maintain','observe','migrate','export','backup','rollback']) {
  memory.command(mode)
    .option('--root <directory>', 'unbound local administration only: instance memory root')
    .option('--owner <id>', 'unbound local administration: instance owner')
    .option('--tenant <id>', 'unbound local administration: tenant')
    .option('--scope <topic>', 'unbound local administration: topic scope')
    .option('--binding <path>', 'host-provided run binding (Hermes); cannot override an ambient binding')
    .option('--query <text>', 'search keywords')
    .option('--id <id>', 'event or summary ID')
    .option('--file <path>', 'candidate input or export/backup destination')
    .option('--after <sequence>', 'ledger cursor')
    .option('--limit <count>', 'bounded page size')
    .option('--offset <characters>', 'source expansion cursor')
    .option('--revision <number>', 'revision to restore as a new revision')
    .option('--confirmed-owner', 'explicitly confirm ownership/visibility of a legacy ledger')
    .action((opts: MemoryCommandOptions) => runMemoryCommand(mode, opts));
}

for (const mode of ['read', 'search'] as const) {
  localContext
    .command(mode)
    .requiredOption('--scope <chat-or-topic>', 'chat ID, or chatId:threadId for a topic')
    .option('--query <keywords>', 'required for search; space-separated words')
    .option('--limit <count>', 'maximum records to return (default 12, maximum 50)')
    .action(async (opts: { scope: string; query?: string; limit?: string }) => {
      if (mode === 'search' && !opts.query?.trim()) throw new Error('search requires --query');
      await runLocalContext(opts);
    });
}

const hub = program
  .command('hub')
  .description('Run the experimental Feishu multi-agent collaboration control plane');

hub
  .command('run')
  .description('Run the collaboration hub in the foreground')
  .requiredOption('-c, --config <path>', 'path to collaboration hub config')
  .action(async (opts: { config: string }) => {
    await runCollaborationHub(opts);
  });

for (const action of ['reply', 'handoff', 'ask', 'return', 'complete'] as const) {
  hub
    .command(action)
    .description(`Submit a structured collaboration ${action} action`)
    .requiredOption('--task <id>', 'collaboration task id')
    .requiredOption('--actor <agent>', 'calling agent id')
    .option('--target <agent>', 'target agent id (required for reply, handoff and ask)')
    .requiredOption('--content <text>', 'objective, question, result, or summary')
    .option('--caused-by-dispatch <id>', 'active dispatch that caused this action; defaults to bridge environment')
    .option('--idempotency-key <key>', 'stable retry key; generated when omitted')
    .action(async (opts: {
      task: string;
      actor: string;
      target?: string;
      content: string;
      idempotencyKey?: string;
      causedByDispatchId?: string;
    }) => {
      await runCollaborationAction(action, opts);
    });
}

const artifact = hub
  .command('artifact')
  .description('Publish and register shared task artifacts');

artifact
  .command('publish')
  .description('Snapshot a local file, send it to Feishu, and register it with the task')
  .requiredOption('--task <id>', 'collaboration task id')
  .requiredOption('--actor <agent>', 'publishing agent id')
  .requiredOption('--path <path>', 'local file path')
  .option('--name <name>', 'shared file name')
  .option('--chat-id <id>', 'target Feishu chat id')
  .option('--reply-to <id>', 'message id to reply to')
  .option('--reply-in-thread', 'send the reply inside the Feishu topic')
  .action(runArtifactPublish);

artifact
  .command('register-git')
  .description('Register a committed Git file as a portable task artifact')
  .requiredOption('--task <id>', 'collaboration task id')
  .requiredOption('--actor <agent>', 'publishing agent id')
  .requiredOption('--path <path>', 'local path used to hash and cache the file')
  .requiredOption('--repository <url>', 'Git repository clone URL')
  .requiredOption('--commit <sha>', 'immutable Git commit SHA')
  .option('--repo-path <path>', 'path to the file inside the repository')
  .option('--name <name>', 'shared file name')
  .action(runArtifactRegisterGit);

artifact
  .command('resolve')
  .description('Resolve one visible task artifact on demand, or list compact metadata')
  .requiredOption('--task <id>', 'collaboration task id')
  .requiredOption('--actor <agent>', 'requesting agent id')
  .option('--id <artifact-id>', 'exact artifact id')
  .option('--name <name>', 'exact artifact name')
  .option('--list', 'list visible artifact metadata without paths or locators')
  .action(runArtifactResolve);

// === process-level commands (work directly on bridge processes) ===

program
  .command('run')
  .description('Run the bridge in the foreground (was `start` in older versions)')
  .option('-c, --config <path>', 'path to config file')
  .option('--profile <name>', 'profile name to run')
  .option('--agent <kind>', 'agent kind for a new profile (claude, codex, antigravity, deepseek-harness, or minimax-code)')
  .option('--workspace <path>', 'initial working directory for first-run profile bootstrap')
  .option('--app-id <id>', 'use an existing Lark/Feishu app instead of QR app creation')
  .option('--app-secret <secret>', 'App Secret for --app-id; prefer interactive input on shared machines')
  .option('--tenant <tenant>', 'tenant for --app-id (feishu or lark; default feishu)')
  .option('--skip-check-lark-cli', 'skip lark-cli pre-flight check (auto-install + bind)')
  .action(async (opts: {
    config?: string;
    profile?: string;
    agent?: string;
    workspace?: string;
    appId?: string;
    appSecret?: string;
    tenant?: string;
    skipCheckLarkCli?: boolean;
  }) => {
    await runStart(opts);
  });

program
  .command('migrate')
  .description('Migrate legacy bridge config/state into the current profile layout')
  .option('-c, --config <path>', 'path to config file')
  .option('--profile <name>', 'target profile name for legacy v1 config migration')
  .option('--agent <kind>', 'agent kind for legacy v1 profile migration (claude, codex, antigravity, deepseek-harness, or minimax-code)')
  .action(async (opts: { config?: string; profile?: string; agent?: string }) => {
    await runMigrate(opts);
  });

const profile = program
  .command('profile')
  .description('Manage local bridge profiles');

profile
  .command('list')
  .description('List configured profiles')
  .action(async () => {
    await runProfileList();
  });

profile
  .command('create <name>')
  .description('Create a profile from QR registration or existing app credentials')
  .option('--agent <kind>', 'agent kind (claude, codex, antigravity, deepseek-harness, or minimax-code)')
  .option('--workspace <path>', 'initial working directory for this profile')
  .option('--app-id <id>', 'use an existing Lark/Feishu app instead of QR app creation')
  .option('--app-secret <secret>', 'App Secret for --app-id; prefer interactive input on shared machines')
  .option('--tenant <tenant>', 'tenant for --app-id (feishu or lark; default feishu)')
  .action(async (name: string, opts: {
    agent?: string;
    workspace?: string;
    appId?: string;
    appSecret?: string;
    tenant?: string;
  }) => {
    await runProfileCreate(name, opts);
  });

profile
  .command('use <name>')
  .description('Set the active profile')
  .action(async (name: string) => {
    await runProfileUse(name);
  });

profile
  .command('remove <name>')
  .description('Archive a profile and its local state')
  .option('--purge', 'permanently delete profile state instead of archiving')
  .option('--yes', 'confirm destructive profile deletion')
  .action(async (name: string, opts: { purge?: boolean; yes?: boolean }) => {
    await runProfileRemove(name, { purge: opts.purge, yes: opts.yes });
  });

profile
  .command('export <name>')
  .description('Export one profile as JSON')
  .option('--output <path>', 'write export JSON to a file instead of stdout')
  .option('--force', 'overwrite an existing output file')
  .option('--include-secrets', 'include secret provider configuration and app secret values')
  .option('--yes', 'confirm exporting secrets')
  .action(async (name: string, opts: {
    output?: string;
    force?: boolean;
    includeSecrets?: boolean;
    yes?: boolean;
  }) => {
    await runProfileExport(name, {
      output: opts.output,
      force: opts.force,
      includeSecrets: opts.includeSecrets,
      yes: opts.yes,
    });
  });

program
  .command('ps')
  .description('List running bridge processes on this machine')
  .action(() => {
    runPs();
  });

program
  .command('kill <target>')
  .description('Kill a running bridge process by short id or list index (SIGTERM, then SIGKILL after 2s). Was `stop <target>` in older versions.')
  .action(async (target: string) => {
    await runKillCli(target);
  });

// === service-level commands (OS-managed daemon: launchd/systemd/schtasks) ===

program
  .command('start')
  .description('Install (if needed) and start the bridge as an OS-managed daemon')
  .option('--profile <name>', 'profile name (defaults to active profile)')
  .option('--agent <kind>', 'agent kind for first-run profile bootstrap (claude, codex, antigravity, deepseek-harness, or minimax-code)')
  .option('--workspace <path>', 'initial working directory for first-run profile bootstrap')
  .option('--app-id <id>', 'use an existing Lark/Feishu app instead of QR app creation')
  .option('--app-secret <secret>', 'App Secret for --app-id; prefer interactive input on shared machines')
  .option('--tenant <tenant>', 'tenant for --app-id (feishu or lark; default feishu)')
  .option('--skip-check-lark-cli', 'skip lark-cli pre-flight check (auto-install + bind)')
  .action(async (opts: {
    profile?: string;
    agent?: string;
    workspace?: string;
    appId?: string;
    appSecret?: string;
    tenant?: string;
    skipCheckLarkCli?: boolean;
  }) => {
    await runServiceStart(opts);
  });

program
  .command('stop')
  .description('Stop the OS-managed daemon (unload from launchd; plist stays)')
  .option('--profile <name>', 'profile name (defaults to active profile)')
  .action(async (opts: { profile?: string }) => {
    await runServiceStop({ profile: opts.profile });
  });

program
  .command('restart')
  .description('Restart the OS-managed daemon')
  .option('--profile <name>', 'profile name (defaults to active profile)')
  .action(async (opts: { profile?: string }) => {
    await runServiceRestart({ profile: opts.profile });
  });

program
  .command('status')
  .description('Show OS service status (pid, last exit, log paths)')
  .option('--profile <name>', 'profile name (defaults to active profile)')
  .action(async (opts: { profile?: string }) => {
    await runServiceStatus({ profile: opts.profile });
  });

program
  .command('unregister')
  .description('Remove the OS service registration (bootout + delete plist)')
  .option('--profile <name>', 'profile name (defaults to active profile)')
  .action(async (opts: { profile?: string }) => {
    await runServiceUnregister({ profile: opts.profile });
  });

const secrets = program
  .command('secrets')
  .description('Manage the bridge\'s encrypted secret keystore (~/.lark-channel/secrets.enc)');

secrets
  .command('get')
  .description('Exec-provider protocol: read JSON request from stdin, write JSON response to stdout. Used by lark-cli config bind --source lark-channel.')
  .action(async () => {
    await runSecretsGet();
  });

secrets
  .command('set')
  .description('Encrypt and store an App Secret. Prompts for the secret without echoing.')
  .requiredOption('--app-id <id>', 'App ID (e.g. cli_xxxxxxxxxxxx)')
  .option('--profile <name>', 'profile name (defaults to active profile)')
  .action(async (opts: { appId: string; profile?: string }) => {
    await runSecretsSet(opts.appId, { profile: opts.profile });
  });

secrets
  .command('list')
  .description('List the IDs of secrets in the encrypted keystore (no secrets shown)')
  .option('--profile <name>', 'profile name (defaults to active profile)')
  .action(async (opts: { profile?: string }) => {
    await runSecretsList({ profile: opts.profile });
  });

secrets
  .command('remove')
  .description('Delete an entry from the encrypted keystore')
  .requiredOption('--app-id <id>', 'App ID to remove')
  .option('--profile <name>', 'profile name (defaults to active profile)')
  .action(async (opts: { appId: string; profile?: string }) => {
    await runSecretsRemove(opts.appId, { profile: opts.profile });
  });

const lan = program
  .command('lan')
  .description('Run the experimental LAN collaboration deployment (center, worker nodes, L0 simulation)');

lan
  .command('center')
  .description('Run a LAN collaboration center in the foreground')
  .requiredOption('-c, --config <path>', 'path to lan center config JSON')
  .action(async (opts: { config: string }) => {
    await runLanCenter(opts);
  });

lan
  .command('worker')
  .description('Run one LAN worker node in the foreground')
  .requiredOption('-c, --config <path>', 'path to lan worker config JSON')
  .action(async (opts: { config: string }) => {
    await runLanWorker(opts);
  });

lan
  .command('sim')
  .description('Run the single-machine L0 topology (center + fake workers on loopback)')
  .requiredOption('-c, --config <path>', 'path to lan sim config JSON')
  .action(async (opts: { config: string }) => {
    await runLanSim(opts);
  });

program.parseAsync(process.argv).catch((err: unknown) => {
  const diagnostic = getAgentPreflightDiagnostic(err);
  if (diagnostic) {
    console.error(formatAgentPreflightDiagnostic(diagnostic));
    process.exit(1);
  }
  if (err instanceof Error) {
    if (err.name === 'UserCancelledError') {
      console.log(err.message);
      process.exit(0);
    }
    console.error(`Error: ${err.message}`);
  } else {
    console.error(err);
  }
  process.exit(1);
});
