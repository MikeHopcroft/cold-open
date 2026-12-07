# Foundry agents

Explore configuring, deploying, and using Azure Foundry agents with subagents
and reuse of saved context.

Demonstrate a parent agent delegating work and a later interaction resuming
saved context. Record the setup and any context-sharing limitations.

## Plan

Start with a standalone Node.js script before adding UI. Verify authentication,
delegation, and context persistence independently.

### Authenticate with Azure CLI

- Run `az login` on the user's machine, selecting the appropriate tenant and
  subscription.
- Use `AzureCliCredential` explicitly so the script uses the Azure CLI identity
  rather than another credential selected by `DefaultAzureCredential`.
- Configure the Foundry project endpoint separately. Signing in does not select
  a project or grant access; the user needs appropriate project permissions.
- Report missing login, expired authentication, and insufficient permissions
  clearly. Do not automatically launch interactive login from an HTTP request.
- Use no application secrets.

If a UI is added, keep Azure authentication and Foundry calls in the local Node
server, not in the browser:

```text
React UI -> local Node server -> Azure Foundry
                   |
            AzureCliCredential
                   |
                az login
```

Keep Azure access tokens out of React. The local server acts as the Foundry
client using the user's CLI identity.

### Demonstrate delegation and saved context

1. Invoke a Foundry agent from the standalone script using the CLI identity.
2. Demonstrate a parent agent delegating work to a subagent. Document the
   identities and permissions involved, and what context is shared.
3. Persist the identifiers needed to resume the conversation. Demonstrate a
   later client process resuming saved context rather than relying on in-memory
   state.
4. Record setup steps, observed behavior, and context-sharing limitations.

## Scope boundary

Azure CLI authentication covers the local client calling Foundry. It does not
automatically authenticate Foundry calls to remote tools; explore that separately
in the [authenticated remote tools spike](../foundry-remote-tools/README.md).
