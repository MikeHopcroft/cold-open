import { AIProjectClient } from '@azure/ai-projects';
import { AzureCliCredential } from '@azure/identity';
import type { RateLimiter } from '../limiter.ts';
import { systemClock } from '../limiter.ts';
import type { Item, ModelClient, ModelRequest } from '../loop.ts';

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

export interface FoundryOptions {
  /** Paces requests to the deployment's quota; without one, requests go out at once. */
  readonly limiter?: RateLimiter;
  /** Caps each response, and so the tokens Azure reserves per request; default 2,000. */
  readonly maxOutputTokens?: number;
  /** Attempts after a 429 or 5xx; default 6. */
  readonly maxRetries?: number;
}

export interface FoundryStats {
  throttles: number;
  serverErrors: number;
}

/** The deployment's content filter blocked the request (input) or the response (output); retrying does not help. */
export class ContentFilterError extends Error {
  readonly side: 'input' | 'output';

  constructor(side: 'input' | 'output', detail: string) {
    super(`The content filter blocked the ${side}${detail ? `: ${detail}` : ''}.`);
    this.name = 'ContentFilterError';
    this.side = side;
  }
}

/** A filtered request: HTTP 400 with code content_filter. */
export function filteredRequest(error: unknown): ContentFilterError | undefined {
  const { status, error: body } = error as { status?: number; error?: { code?: string; message?: string } };
  return status === 400 && body?.code === 'content_filter' ? new ContentFilterError('input', body.message?.split('.')[0] ?? '') : undefined;
}

/** A filtered response: incomplete, with content_filter as the reason. */
export function filteredResponse(data: { status?: string; incomplete_details?: { reason?: string } | null }): ContentFilterError | undefined {
  return data.status === 'incomplete' && data.incomplete_details?.reason === 'content_filter'
    ? new ContentFilterError('output', 'the response was cut off') : undefined;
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

/** A generous estimate of a request's input tokens: about three characters per token, ignoring encrypted reasoning. */
export function estimateInputTokens(request: ModelRequest): number {
  const input = request.input.map((item) => (item.type === 'reasoning' ? { ...item, encrypted_content: undefined } : item));
  return Math.ceil(JSON.stringify({ instructions: request.instructions, tools: request.tools, input }).length / 3);
}

/** How long the server asks us to wait, from retry-after-ms or retry-after (seconds). */
function retryAfterMs(headers: Headers | undefined): number | undefined {
  const milliseconds = Number(headers?.get('retry-after-ms'));
  if (Number.isFinite(milliseconds) && milliseconds > 0) return milliseconds;
  const seconds = Number(headers?.get('retry-after'));
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : undefined;
}

export function foundryClient(config: FoundryConfig, options: FoundryOptions = {}): ModelClient & { readonly stats: FoundryStats } {
  const credential = new AzureCliCredential(config.tenant ? { tenantId: config.tenant } : {});
  // Retries are ours, so that every 429 is counted and paces all requests through the limiter.
  const openai = new AIProjectClient(config.endpoint, credential).getOpenAIClient({ maxRetries: 0 });
  const maxOutputTokens = options.maxOutputTokens ?? 2000;
  const maxRetries = options.maxRetries ?? 6;
  const stats: FoundryStats = { throttles: 0, serverErrors: 0 };
  return {
    stats,
    async create(request) {
      const estimate = estimateInputTokens(request) + maxOutputTokens;
      for (let attempt = 0; ; attempt++) {
        const permit = await options.limiter?.acquire(estimate);
        try {
          const { data, response } = await openai.responses.create({
            model: config.deployment,
            instructions: request.instructions,
            tools: request.tools as never,
            input: request.input as never,
            store: false,
            include: ['reasoning.encrypted_content'],
            max_output_tokens: maxOutputTokens,
          }).withResponse();
          const remaining = response.headers.get('x-ratelimit-remaining-tokens');
          options.limiter?.observe(remaining === null ? undefined : Number(remaining));
          permit?.settle((data.usage?.input_tokens ?? estimate) + maxOutputTokens);
          const filtered = filteredResponse(data);
          if (filtered) throw filtered;
          return { model: data.model, output: data.output as unknown as Item[], usage: data.usage ?? undefined };
        } catch (error) {
          if (error instanceof ContentFilterError) throw error;
          const filtered = filteredRequest(error);
          if (filtered) throw filtered;
          const status = (error as { status?: number }).status;
          const retryable = status === 429 || (status !== undefined && status >= 500);
          if (!retryable || attempt >= maxRetries) throw error;
          const wait = retryAfterMs((error as { headers?: Headers }).headers) ?? Math.min(60_000, 1000 * 2 ** attempt);
          if (status === 429) {
            stats.throttles++;
            options.limiter?.throttled(wait);
          } else {
            stats.serverErrors++;
          }
          // With a limiter, a 429's wait happens when the next attempt asks it for a permit.
          if (!options.limiter || status !== 429) await systemClock.sleep(wait);
        } finally {
          permit?.release();
        }
      }
    },
  };
}
