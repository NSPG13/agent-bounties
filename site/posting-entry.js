/* "Post a project" starts a new project (owner, Dec 30). The button's link carries `mode`; it opens an empty form.
 * Links to one saved draft, the return from sign-in or from a wallet, and a reload keep the work in this tab.
 * Drafts saved to an account stay there and open from "Your activity". */
(() => {
  "use strict";
  const url = new URL(window.location.href), flow = window.AgentBountiesWorkflow;
  // So does the link a person's AI gives with a finished project (posting-answers.js).
  const answers = url.hash.startsWith("#ai-draft=");
  if (!flow || !(answers || url.searchParams.has("mode")) || url.searchParams.has("operation_id") || url.hash === "#bounty-preview") return;
  // A recorded wallet step is never set aside.
  if (!flow.createPostingJournal(window).load()) {
    try {
      for (const key of [flow.SESSION_KEY, "agent-bounties.posting-approval.v1", "agent-bounties.posting-approval.v1.previous", "agent-bounties.posting-sync.v1"]) {
        window.sessionStorage.removeItem(key);
      }
    } catch (_) { /* Without storage there is nothing to continue. */ }
  }
  // The form reads `mode` while the page loads. Taking it out afterwards makes a reload, or a return to this address, continue here.
  document.addEventListener("DOMContentLoaded", () => {
    const current = new URL(window.location.href);
    current.searchParams.delete("mode");
    window.history.replaceState(window.history.state, "", current);
  }, { once: true });
})();
