import { AIProjectClient } from '@azure/ai-projects';
import { AzureCliCredential } from '@azure/identity';
import type { Item, ModelClient } from './loop.ts';

/**
 * A ModelClient for a model deployment in an Azure AI Foundry project, using
 * the az CLI's sign-in (az login). Configuration comes only from the
 * environment, so no endpoint, tenant, or deployment is ever written to disk:
 *
 *   FOUNDRY_ENDPOINT    the project endpoint (https://<resource>.services.ai.azure.com/api/projects/<project>)
 *   FOUNDRY_DEPLOYMENT  the model deployment name
 *   FOUNDRY_TENANT      optional: the tenant to request tokens from, if not az's default
 *
 * Requests use store: false, so the service keeps no history; the loop
 * resends it each step and carries reasoning forward in encrypted form.
 */

export interface FoundryConfig {
  readonly endpoint: string;
  readonly deployment: string;
  readonly tenant?: string;
}

export function foundryConfig(environment: NodeJS.ProcessEnv = process.env): FoundryConfig {
  const missing = ['FOUNDRY_ENDPOINT', 'FOUNDRY_DEPLOYMENT'].filter((name) => !environment[name]);
  if (missing.length) {
    throw new Error(`Set ${missing.join(' and ')} in the environment (not in a file); FOUNDRY_TENANT is optional.`);
  }
  return {
    endpoint: environment.FOUNDRY_ENDPOINT!, deployment: environment.FOUNDRY_DEPLOYMENT!,
    ...(environment.FOUNDRY_TENANT ? { tenant: environment.FOUNDRY_TENANT } : {}),
  };
}

export function foundryClient(config: FoundryConfig): ModelClient {
  const credential = new AzureCliCredential(config.tenant ? { tenantId: config.tenant } : {});
  const openai = new AIProjectClient(config.endpoint, credential).getOpenAIClient();
  return {
    async create(request) {
      const response = await openai.responses.create({
        model: config.deployment,
        instructions: request.instructions,
        tools: request.tools as never,
        input: request.input as never,
        store: false,
        include: ['reasoning.encrypted_content'],
      });
      return { model: response.model, output: response.output as unknown as Item[], usage: response.usage ?? undefined };
    },
  };
}
