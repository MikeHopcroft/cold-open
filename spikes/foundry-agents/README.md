# Foundry agents

## Status: WIP - blocked on Azure access

The standalone A2A implementation and offline tests are in place. Live
deployment, delegation, and cross-process recall remain unverified because
Azure subscription access is unresolved. An IT support ticket is open.
Resume with the pending configuration questions and portal setup walkthrough
below once access is restored.

Explore configuring, deploying, and using Azure Foundry agents with A2A
delegation and reuse of saved context.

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
2. Demonstrate a parent agent delegating work to a second Foundry agent over
   A2A, rather than a native subagent. Document the identities and permissions
   involved, and what context is shared.
3. Persist the identifiers needed to resume the conversation. Demonstrate a
   later client process resuming saved context rather than relying on in-memory
   state.
4. Record setup steps, observed behavior, and context-sharing limitations.

## Implementation

The standalone TypeScript CLI uses the current Foundry Agents API,
`@azure/ai-projects`, and `AzureCliCredential`. It creates two prompt agents in
one existing project and attaches a generally available A2A 1.0 tool directly
to the parent. It does not use classic connected agents or the Copilot harness.

```text
Node CLI -- Azure CLI user identity --> Foundry parent
                                           |
                               A2A 1.0 / parent agent identity
                                           |
                                    Foundry specialist
```

The specialist has an agent card and incoming A2A enabled. A `RemoteA2A`
project connection targets its A2A base path and uses `AgenticIdentityToken`
with audience `https://ai.azure.com`. No credentials or access tokens are
written to state or response evidence.

Dependencies and commands are isolated in this directory; the application
package and UI are unchanged.

### Prerequisites

- Node.js 22.18 or newer, npm, and Azure CLI.
- An existing public-Azure Foundry project and a deployed model supporting
  tool calling. Infrastructure and model deployment are not created here.
- The signed-in user needs **Foundry User** to manage agents and
  **Foundry Project Manager** to create the project connection.
- An RBAC administrator must grant the parent identity **Foundry Agent
  Consumer** on the specialist agent. The CLI prints the exact command but
  does not create role assignments automatically. The administrator needs
  permission to manage role assignments at that scope.
- Access to your configured npm registry or supply-chain proxy. Keep
  machine-specific registry settings in your user-level npm configuration,
  not in this repository.

### Pending configuration questions

Live deployment is paused until these three questions can be answered:

1. **What is the Foundry project endpoint?**
   Set `FOUNDRY_PROJECT_ENDPOINT` to the project URL, for example
   `https://<account>.services.ai.azure.com/api/projects/<project>`.
   Do not use a model inference endpoint or an API key.
2. **What is the Foundry project's full Azure resource ID?**
   Set `FOUNDRY_PROJECT_RESOURCE_ID` to
   `/subscriptions/<subscription-id>/resourceGroups/<resource-group>/providers/Microsoft.CognitiveServices/accounts/<account>/projects/<project>`.
   This is the child project's ID, not just the resource group or parent
   Foundry account ID.
3. **What is the deployed model's deployment name?**
   Set `FOUNDRY_MODEL_NAME` to the deployment name shown in Foundry, which
   can differ from the underlying model name.

Collect these settings locally; never put access tokens, API keys, or other
credentials in this README. Complete the following infrastructure setup before
running the spike's `setup` command.

### Azure portal setup walkthrough

#### 1. Confirm subscription and permissions

In the [Azure portal](https://portal.azure.com), select the intended directory
and subscription. On the subscription or intended resource group, open
**Access control (IAM)** and use **View my access** to inspect your roles.
Activate an eligible role through your organization's normal process if needed.

Being able to sign into the portal does not necessarily grant permission to
create resources, deploy models, or assign roles. Have an administrator grant
the required access if creation is blocked. Resource creation and later Foundry
data-plane access are separate permissions; **Contributor** alone does not
grant the ability to assign roles.

#### 2. Choose a resource group

An existing resource group can be reused, but a dedicated group such as
`cold-open-foundry-rg` makes costs and ownership easier to track.

To create one, search for **Resource groups**, select **Create**, choose the
subscription, enter the group name, select an organization-approved region,
and choose **Review + create** followed by **Create**. Apply any required tags.
Alternatively, create the group from Foundry's advanced project options in
the next step.

Existing Azure Machine Learning workspaces, storage accounts, and key vaults
do not themselves constitute the new Foundry resource and project. Leave
unrelated existing resources unchanged.

#### 3. Create a new Foundry resource and project

1. Open [Microsoft Foundry](https://ai.azure.com) with the same directory and
   subscription. Select the **New Foundry** experience if a toggle is present.
2. On the project selector, choose **Create new project**. A first-time visit
   may show this option on the welcome screen.
3. Enter a project name such as `cold-open-a2a`.
4. Open **Advanced options**. Verify the subscription, select the chosen
   resource group, and select an approved location where your intended model
   has deployment availability and quota. East US 2 is a candidate only if
   those checks succeed; a resource group's location does not guarantee model
   availability.
5. Review the parent Foundry resource name, if shown, and create the project.
   The portal can create the parent Foundry resource automatically. Record its
   actual name; do not assume it matches the project name.
6. Wait for provisioning to finish and open the project overview.

Use the new Foundry resource/project path, not a classic hub-based project or
a standalone Azure OpenAI-only resource. If Azure Policy rejects the default
creation settings, follow your organization's approved provisioning process.
Do not disable required networking or security controls to bypass the error.

#### 4. Deploy a tool-capable model

1. In the new Foundry project, open **Build > Catalog > Model Catalog**.
2. Choose an available model supporting tool calling, such as `gpt-5-mini`.
3. Select **Deploy** and review the deployment settings. Prefer a
   pay-as-you-go Standard deployment appropriate to your organization's
   data-residency requirements; do not select provisioned throughput for
   this small experiment unless intentionally approved.
4. Give it a recognizable deployment name, for example `cold-open-model`.
   Choose a modest supported token quota and wait for successful deployment.
5. Use the model playground to send a short synthetic prompt and confirm a
   response. This verifies model access, not yet A2A delegation.

If the model has no available quota, select another approved region/model
combination or request quota. Creating more projects does not necessarily
increase subscription model quota. Review model pricing before testing.

#### 5. Confirm Foundry access and tracing

Ensure your identity has **Foundry User** and **Foundry Project Manager**
access at the project or an appropriate inherited scope, as described in
Prerequisites. Older portal labels may say **Azure AI User** and
**Azure AI Project Manager**.

Arrange for an RBAC administrator to be available after the script creates
the agents. Only then can it print the new parent identity's scoped
**Foundry Agent Consumer** assignment command. You do not need to create the
two agents or the A2A connection manually in the portal.

For inspecting delegation, connect an approved Application Insights resource
to the project using the
[Foundry tracing setup](https://learn.microsoft.com/en-us/azure/foundry/observability/how-to/trace-agent-setup).
An existing Application Insights resource is not automatically connected
merely because it shares a resource group. Verify your trace-reader access
and review tracing data retention and costs.

#### 6. Collect the three answers

- Copy the **project endpoint** from the Foundry project overview.
- Find the **project resource ID** in its Azure portal properties or JSON
  view. If the child project is not easy to locate in the portal, use the
  read-only CLI command below with the actual names from creation.
- Copy the **deployment name** from the model deployment details.

```powershell
az login
az account set --subscription "<subscription-id>"
az cognitiveservices account project show `
  --resource-group "<resource-group>" `
  --name "<foundry-account-name>" `
  --project-name "<project-name>" `
  --query id --output tsv
```

The CLI must select the same directory/subscription as the portal. The resource
ID output must end in `/accounts/<account>/projects/<project>`.

#### 7. Stop before agent setup

At this point the resource group, Foundry resource, project, and model deployment
should exist, and the three pending questions should have answers. Continue
with Install and configure only when ready to create the spike's agents and
connection. Model requests and monitoring can incur charges. A resource-group
budget alert can help track spending, but it is not a hard spending cap.

The spike's cleanup command does not remove this infrastructure or the model
deployment. Manage their lifecycle separately, without deleting unrelated
resources in a shared resource group.

### Install and configure

Run these commands from the repository root in PowerShell. Use `npm.cmd` if
PowerShell execution policy prevents running `npm.ps1`.

```powershell
Set-Location .\spikes\foundry-agents
npm.cmd install
az login --tenant "<tenant-id>"
az account set --subscription "<subscription-id>"

$env:FOUNDRY_PROJECT_ENDPOINT = "https://<account>.services.ai.azure.com/api/projects/<project>"
$env:FOUNDRY_PROJECT_RESOURCE_ID = "/subscriptions/<subscription-id>/resourceGroups/<resource-group>/providers/Microsoft.CognitiveServices/accounts/<account>/projects/<project>"
$env:FOUNDRY_MODEL_NAME = "<model-deployment-name>"

npm.cmd start -- setup
```

The endpoint and resource ID must identify the same project. Setup creates
uniquely named agents and a project connection, then prints the parent identity
and scoped `az role assignment create` and `delete` commands. Have an
administrator run the create command and allow time for RBAC propagation.
Creating the connection also uses an Azure Resource Manager token obtained
through the same CLI credential.

State is written to `.local\state.json` next to the script, independently of
the current working directory. It records project settings, resource names,
a synthetic verification code, and later the parent conversation ID. Subsequent
commands use the saved settings, not changed environment variables. Do not
edit or delete state while its Azure resources still exist.

### Verify delegation and resume in another process

```powershell
npm.cmd start -- start
# The command exits. The next invocation is a new Node process.
npm.cmd start -- resume
npm.cmd start -- status
```

`start` creates a parent conversation and saves its ID before the first
response request. It requires the parent to use its A2A tool. A random
verification code is supplied only in the specialist's instructions, never
in the parent instructions or client prompt. Success requires a completed
response with `remote_function_call` evidence and the exact code in its text;
an agent merely claiming to have delegated is insufficient.

`resume` reloads the conversation ID from disk and asks the parent to recall
the code. Tools are disabled for this request, and the expected code is not
sent in the prompt. Success requires the exact code and no remote tool calls.
This tests service-side conversation reuse across client processes, not
client-side transcript replay or specialist memory.

Each response, including an unsuccessful one returned by the service, is saved
as ignored JSON evidence under `.local`. A failed or incomplete response,
missing delegation evidence, or wrong code exits nonzero and does not mark
the check verified. Inspect the response JSON and Foundry trace for A2A task,
context, identity, and tool details. The `status` command reports local state
only; it does not assert that Azure resources still exist.

### Explore context sharing

```powershell
npm.cmd start -- chat "Ask the specialist for a mystery premise set in a silent lighthouse."
npm.cmd start -- chat "Ask the specialist to revise that premise. Explicitly pass along the lighthouse and silence constraints."
```

`chat` requires an existing parent conversation and uses the A2A tool. It
prints the response but does not claim that a context-sharing check passed.

- Parent conversation history and specialist A2A context are separate.
  Relevant constraints must be forwarded explicitly; the spike does not
  assume an automatic shared transcript.
- Resuming the parent does not establish that the specialist reused its own
  A2A context. Inspect the saved tool output and Foundry trace to determine
  whether A2A task/context identifiers were reused.
- The CLI does not currently manage specialist task/context IDs directly or
  offer branching, cross-project delegation, or durable long-term memory.
- Foundry documents A2A task/context retention as 60 days since the most recent
  write. Saved identifiers are not a permanent archive.
- No local services, shell tools, web tools, or native subagents are enabled.
  Use synthetic prompts; response evidence can contain prompt and story text.
- Model behavior is nondeterministic. Even a completed response can fail the
  exact-code check. Do not reinterpret a failed check as success.

### Recovery and cleanup

Setup records generated resource names before creating resources. After a
failure, retry `setup` with the same state to reuse existing agents, or run
`cleanup`. Running `setup` after successful setup reprints the RBAC commands.
A failed `start` may be retried in the same saved conversation after correcting
the underlying problem. Requests are not automatically retried; a timeout
does not prove the service did no work, so inspect its trace before retrying.

Before cleanup, have the RBAC administrator run the printed role-assignment
delete command. Then:

```powershell
npm.cmd start -- cleanup
```

Cleanup deletes only the recorded parent conversation, parent agent, project
connection, and specialist agent. It tolerates already-missing resources with
an explicit message. Other errors stop cleanup and retain state for retry.
It does not delete the project, model deployment, or automatically remove role
assignments. A2A task/context retention remains service-managed.

Local state is removed only after successful cleanup. Response evidence is
retained for inspection; remove specific evidence files when no longer needed.
Run one command at a time. If a process crashes and leaves
`.local\command.lock`, confirm it has stopped before removing only that lock
file. Keep the generated agents unchanged during an experiment.

### Validation

```powershell
npm.cmd run typecheck
npm.cmd test
```

Offline tests cover setup ordering, isolating the specialist's verification
code, state round-tripping, conversation reuse, failed-response evidence,
verification failures, and cleanup boundaries. They use a fake Foundry
adapter and do not call Azure or incur model charges.

Live deployment, A2A delegation, and cross-process recall require the project
configuration and role assignment above. They are not established by passing
the offline tests; record the `start` and `resume` evidence from a live run
before claiming the spike demonstrated those outcomes.

### References

- [Create Foundry resources and deploy a model](https://learn.microsoft.com/en-us/azure/foundry/tutorials/quickstart-create-foundry-resources)
- [Foundry A2A tool and connection configuration](https://learn.microsoft.com/en-us/azure/foundry/agents/how-to/tools/agent-to-agent)
- [Enable incoming A2A, endpoint access, and retention](https://learn.microsoft.com/en-us/azure/foundry/agents/how-to/enable-agent-to-agent-endpoint)
- [AzureCliCredential](https://learn.microsoft.com/en-us/javascript/api/@azure/identity/azureclicredential?view=azure-node-latest)

## Scope boundary

Azure CLI authentication covers the local client calling Foundry. It does not
automatically authenticate Foundry calls to remote tools. This spike configures
the parent-to-specialist A2A identity explicitly. Explore authentication for
arbitrary remote tools separately in the
[authenticated remote tools spike](../foundry-remote-tools/README.md).
