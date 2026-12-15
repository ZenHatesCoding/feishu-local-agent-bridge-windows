const path = require('node:path');
const { homedir } = require('node:os');
const { json } = require('./core.cjs');

function modelSelected(model) {
  return (Number.isInteger(model) && model > 0) ||
    (typeof model === 'string' && /^MODEL_[A-Z0-9_]+$/.test(model) && model !== 'MODEL_UNSPECIFIED');
}

function orchestratorMessage(text, required) {
  const configPath = path.join(process.env.USERPROFILE || homedir(), '.gemini', 'config', 'config.json');
  let settings;
  try { settings = json(configPath).userSettings || {}; }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    settings = {};
  }
  const { orchestratorModel, orchestratorExecutorModel, useAiCredits } = settings;
  if (!modelSelected(orchestratorModel) || !modelSelected(orchestratorExecutorModel)) {
    if (!required) return null;
    throw Error('Set both the Orchestrator Model and Executor Model in Antigravity App settings');
  }

  const plannerConfig = { planModel: orchestratorModel };
  const defaultAgent = { isInteractive: false };
  if (typeof useAiCredits === 'boolean') plannerConfig.useAiCredits = useAiCredits;
  if (orchestratorModel !== orchestratorExecutorModel) {
    plannerConfig.planExecuteConfig = { executionModel: orchestratorExecutorModel };
    defaultAgent.planExecute = true;
  }
  return {
    items: [{ text }],
    cascadeConfig: { plannerConfig, executorConfig: { useCoreDirect: true } },
    customAgentSpec: { builtinAgent: { defaultAgent } },
  };
}

async function appRequest(service, method, body) {
  const { ANTIGRAVITY_LS_ADDRESS: address, ANTIGRAVITY_CSRF_TOKEN: token } = process.env;
  if (!/^(?:localhost|127\.0\.0\.1|\[::1\]):\d+$/.test(address || '') || !token) {
    throw Error('App Orchestrator requires the authenticated local Sidecar connection');
  }
  const response = await fetch(`http://${address}/${service}/${method}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Connect-Protocol-Version': '1',
      'x-antigravity-csrf-token': token,
      'x-codeium-csrf-token': token,
    },
    body: JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw Error(`App Orchestrator ${method} failed (HTTP ${response.status})`);
  return response.json();
}

async function startOrchestratedRun(title, prompt, bind, required) {
  const message = orchestratorMessage(prompt, required);
  if (!message) return null;
  const projectId = process.env.ANTIGRAVITY_PROJECT_ID;
  if (!projectId) throw Error('App Orchestrator requires a bound Sidecar project');
  const created = await appRequest('product.v1.ConversationService', 'CreateConversation', { projectId, title });
  const conversationId = created.conversation?.id;
  // Bind lifecycle hooks before the first invocation can start.
  if (!bind(conversationId)) return;
  message.cascadeId = conversationId;
  await appRequest('exa.language_server_pb.LanguageServerService', 'SendUserCascadeMessage', message);
  return conversationId;
}

module.exports = { startOrchestratedRun };
