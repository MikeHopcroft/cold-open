# Bootstrap

A plan to get from the browser-git-authoring spike to a minimal web client.

## Technologies, Components, and High Level Architecture

1. Minimal server
   1. Functionality
      1. Initial
         1. Runs on dev machine
         2. / serves the static site directly from disk, which nginx does very well.
         3. /git/ goes to git-http-backend through fcgiwrap
         4. /api is not implemented on service - its functionality is in the client
         5. Client provides unauthenticated user info for commit.
         6. Exposed with ngrok
      2. Mature
         1. Runs in Azure, maybe as a container app with attached storage
         2. EasyAuth
         3. /git/ goes to @isomorphic-git/cors-proxy to GitHub with app authentication
         4. /api/ is reverse-proxied (proxy_pass) to your app server running on a local port.
2. Minimal client
   1. Repo clone lifecycle. 
      1. When is it cloned?
      2. When does push happen?
      3. Consider creating new branch for each run, initially, instead of wiping and recreating the repo.
      4. How does fetch/merge work. Even in a debug environment, we might have two clients running (either accidentally or because the coding copilot is running some for testing/debugging)
   2. GUI components and layout
      1. Decide on component approach. TSX?
      2. Top-level window layout
      3. Dockable panel layout manager
      4. Project tree panel with inline diff coloring and icons
      5. Markdown editor panel with inline diff editing and annotation icons
      6. Annotations panel with button to insert annotation into chat
      7. Fragments panel with button to insert fragment into chat
      8. Chat panel
      9. Type guide panel (could be functionality in project tree)
   3. React data change model (e.g. redux vs ?)
   4. Git repo lifecycle (clone, branching, commits, fetching, merging)
      1. Are we a one-project system, or one project per repo, or multiple projects in a repo?
   5. APIs
      1. LightningFS on IndexDB
      2. isomorphic-git
   6. Browser local storage for editor state (window layout, scroll positions, focus, selection)
   7. Minimal authentication story
      1. First no auth, but hard code user and agent for git history
      2. Maybe auth from ngrok
      3. Later, when hosted in Azure, EasyAuth

## Plan

Initial steps
1. Decide project folder layout and major component boundaries
2. Refactor from spike into main project
3. Cmdline tool uses API with agent calls to manually demonstrate editing.
4. Web client provides user experience over same API, but hosted in browser.

Later
1. Implement server
2. Authentication
3. GitHub integration
4. Expose with ngrok


Even Later
1. Host in Azure
2. EasyAuth