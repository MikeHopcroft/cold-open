import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import type { FoundryConfig } from './foundry.ts';

/**
 * Reads a deployment's per-minute quotas with read-only az commands, so they
 * need no configuration and follow changes made in the portal. The resource
 * name comes from the endpoint's host; the subscription is found among those
 * of the configured tenant (or all, if none is configured), starting with az's
 * default. Each takes seconds to search, so someone who can see many should make
 * the right one the default, with `az account set`.
 */

export interface Quota {
  readonly tokensPerMinute: number;
  readonly requestsPerMinute: number;
}

const run = promisify(exec);

/** How long to go on searching other subscriptions, in milliseconds. */
const patience = 60_000;

async function az(args: readonly string[]): Promise<string> {
  // az is a .cmd script on Windows, so it runs through the shell; arguments are quoted for it.
  const command = ['az', ...args.map((arg) => `"${arg.replace(/"/g, '\\"')}"`)].join(' ');
  const { stdout } = await run(command, { windowsHide: true, maxBuffer: 10 * 1024 * 1024 });
  return stdout.trim();
}

export function resourceName(endpoint: string): string {
  return new URL(endpoint).hostname.split('.')[0]!;
}

/** A tenant's ID, from its public OpenID discovery document when given a domain such as contoso.onmicrosoft.com. */
async function tenantId(tenant: string): Promise<string> {
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(tenant)) return tenant;
  const response = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(tenant)}/v2.0/.well-known/openid-configuration`);
  const { issuer } = await response.json() as { issuer: string };
  return new URL(issuer).pathname.split('/')[1]!;
}

/** The deployment's quotas, or undefined if they cannot be read (the caller then uses defaults). */
export async function readQuota(config: FoundryConfig): Promise<Quota | undefined> {
  try {
    const resource = resourceName(config.endpoint);
    const tenant = config.tenant ? await tenantId(config.tenant) : undefined;
    const accounts = JSON.parse(await az(['account', 'list', '--all', '-o', 'json'])) as { id: string; tenantId: string; isDefault: boolean }[];
    const subscriptions = accounts.filter((account) => !tenant || account.tenantId === tenant)
      .sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
    const deadline = Date.now() + patience;
    for (const subscription of subscriptions) {
      if (Date.now() > deadline) break;
      const group = await az(['cognitiveservices', 'account', 'list', '--subscription', subscription.id,
        '--query', `[?name=='${resource}'].resourceGroup | [0]`, '-o', 'tsv']).catch(() => '');
      if (!group) continue;
      const limits = JSON.parse(await az(['cognitiveservices', 'account', 'deployment', 'show', '--subscription', subscription.id,
        '-g', group, '-n', resource, '--deployment-name', config.deployment, '--query', 'properties.rateLimits', '-o', 'json'])) as
        { key: string; count: number; renewalPeriod: number }[];
      const perMinute = (key: string) => {
        const limit = limits.find((item) => item.key === key);
        return limit ? (limit.count * 60) / limit.renewalPeriod : undefined;
      };
      const tokensPerMinute = perMinute('token');
      const requestsPerMinute = perMinute('request');
      if (tokensPerMinute && requestsPerMinute) return { tokensPerMinute, requestsPerMinute };
    }
  } catch {
    // Fall through: the caller uses conservative defaults.
  }
  return undefined;
}
