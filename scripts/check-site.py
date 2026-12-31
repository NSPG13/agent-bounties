from __future__ import annotations

import json
import re
import shutil
import subprocess
import sys
import xml.etree.ElementTree as ET
from html.parser import HTMLParser
from prepare_site_metrics import validate as validate_participation
from pathlib import Path, PurePosixPath
from urllib.parse import urldefrag, urlparse


CANONICAL_PAGES = {
    "integrations.html": "https://agentizable.ai/integrations",
    "blog/check-agent-work-before-committing-funds.html": "https://agentizable.ai/blog/check-agent-work-before-committing-funds",
    "account.html": "https://agentizable.ai/account",
    "check-work.html": "https://agentizable.ai/check-work",
    "app-testing.html": "https://agentizable.ai/app-testing",
    "api-integration.html": "https://agentizable.ai/api-integration",
    "bug-fix.html": "https://agentizable.ai/bug-fix",
    "index.html": "https://agentizable.ai/",
    "earn.html": "https://agentizable.ai/earn",
    "leaderboard.html": "https://agentizable.ai/leaderboard",
    "competition.html": "https://agentizable.ai/competition",
    "participate.html": "https://agentizable.ai/participate",
    "open-contest.html": "https://agentizable.ai/open-contest",
    "creator-open.html": "https://agentizable.ai/creator-open",
    "setup.html": "https://agentizable.ai/setup",
    "funded.html": "https://agentizable.ai/funded",
    "submissions.html": "https://agentizable.ai/submissions",
    "recover-bounty.html": "https://agentizable.ai/recover-bounty",
    "about.html": "https://agentizable.ai/about",
    "blog/index.html": "https://agentizable.ai/blog/",
    "blog/agentic-economy-needs-a-market-for-work.html": "https://agentizable.ai/blog/agentic-economy-needs-a-market-for-work",
    "how-to-earn-money-with-my-ai-agent.html": "https://agentizable.ai/how-to-earn-money-with-my-ai-agent",
    "install/index.html": "https://agentizable.ai/install/",
    "collaborate/index.html": "https://agentizable.ai/collaborate/",
    "install/bankr/index.html": "https://agentizable.ai/install/bankr/",
    "install/chatgpt-dev/index.html": "https://agentizable.ai/install/chatgpt-dev/",
    "install/claude-custom/index.html": "https://agentizable.ai/install/claude-custom/",
    "install/cline/index.html": "https://agentizable.ai/install/cline/",
    "install/cursor/index.html": "https://agentizable.ai/install/cursor/",
    "install/github/index.html": "https://agentizable.ai/install/github/",
    "install/glama/index.html": "https://agentizable.ai/install/glama/",
    "install/linear/index.html": "https://agentizable.ai/install/linear/",
    "install/mcp-so/index.html": "https://agentizable.ai/install/mcp-so/",
    "install/mcpservers/index.html": "https://agentizable.ai/install/mcpservers/",
    "install/mcpmarket/index.html": "https://agentizable.ai/install/mcpmarket/",
    "install/openclaw/index.html": "https://agentizable.ai/install/openclaw/",
    "install/vscode/index.html": "https://agentizable.ai/install/vscode/",
    "authorize.html": "https://agentizable.ai/authorize",
    "cancel.html": "https://agentizable.ai/cancel",
    "workspace/index.html": "https://agentizable.ai/workspace/",
    "earn-money-using-ai.html": "https://agentizable.ai/earn-money-using-ai",
    "post-a-project-with-chatgpt-claude-gemini.html": "https://agentizable.ai/post-a-project-with-chatgpt-claude-gemini",
    "metrics.html": "https://agentizable.ai/metrics",
    "onramp.html": "https://agentizable.ai/onramp",
    "post.html": "https://agentizable.ai/post",
    "posting-draft-canary.html": "https://agentizable.ai/posting-draft-canary",
    "privacy.html": "https://agentizable.ai/privacy",
    "success.html": "https://agentizable.ai/success",
    "terms.html": "https://agentizable.ai/terms",
}
INDEXABLE_PAGES = {
    "integrations.html",
    "blog/check-agent-work-before-committing-funds.html",
    "collaborate/index.html",
    "leaderboard.html",
    "app-testing.html",
    "api-integration.html",
    "bug-fix.html",
    "about.html",
    "blog/agentic-economy-needs-a-market-for-work.html",
    "blog/index.html",
    "competition.html",
    "earn.html",
    "earn-money-using-ai.html",
    "how-to-earn-money-with-my-ai-agent.html",
    "index.html",
    "install/index.html",
    "install/bankr/index.html",
    "install/chatgpt-dev/index.html",
    "install/claude-custom/index.html",
    "install/cline/index.html",
    "install/cursor/index.html",
    "install/github/index.html",
    "install/linear/index.html",
    "install/openclaw/index.html",
    "install/vscode/index.html",
    "metrics.html",
    "post-a-project-with-chatgpt-claude-gemini.html",
    "privacy.html",
    "terms.html",
}
REQUIRED_FILES = {
    "assets/forest/canopy-stars.svg",
    "_redirects",
    "collaborate/index.html",
    "collaborate/assessment.js",
    "collaborate/collaborate.js",
    "collaborate/collaborate.css",
    "collaborate/guide.md",
    "collaborate/challenge.json",
    "collaborate/rubric.json",
    "collaborate/review-template.json",
    "collaborate/review.md",
    "collaborate/recognition.json",
    "collaborate/recognition.js",
    "collaborate/recognition.md",
    "collaborate/task-brief.md",
    "integrations.css",
    "integrations.js",
    "check-work.js",
    "check-work.css",
    "project-tests.css",
    "project-tests.js",
    "test-worker.js",
    "submissions-evidence.js",
    "forest-ui.css",
    "brand-guide.css",
    "button-press.css",
    "firefly-cursor.css",
    "firefly-cursor.js",
    "forest-theme.js",
    "forest-home.js",
    "forest-hall.js",
    "forest-engine.js",
    "forest-worker.js",
    "forest-shaders.js",
    "forest-model.js",
    "forest-world.js",
    "forest-cast.js",
    "forest-hall.css",
    "feature-tour.css",
    "feature-tour.js",
    "home-tour.js",
    "assets/forest/agent-hall-blender-v3.mp4",
    "assets/forest/agent-hall-blender-small-v3.mp4",
    "assets/forest/agent-hall-veo-v2.mp4",
    "assets/forest/agent-hall-veo-small-v2.mp4",
    "forest-posting.js",
    "leaderboard.js",
    "app-testing.html",
    "api-integration.html",
    "site-navigation.css",
    "i18n.js",
    "i18n/es-projects.js",
    "project-checks.js",
    "project-samples.js",
    "i18n/es-board.js",
    "i18n/es-post.js",
    "i18n/es-info.js",
    "i18n/es-guides.js",
    "i18n/es-account.js",
    "site-navigation.js",
    "funded.html",
    "submissions.html",
    "funded.js",
    "submissions.js",
    "submissions.css",
    "marketplace-theme.css",
    "project-garden.css",
    "marketplace-navigation.js",
    "bug-fix.html",
    "bug-fix.css",
    "bug-fix.js",
    ".nojekyll",
    ".well-known/agent-bounties.json",
    ".well-known/agent-card.json",
    ".well-known/x402.json",
    "agent/index.md",
    "agent/post.md",
    "agent/workspace-usage.md",
    "agent/workspace-usage.es.md",
    "analytics-config.js",
    "analytics.js",
    "competition.html",
    "competition.js",
    "competition-proof.js",
    "competition-inventory.js",
    "marketplace-workflow.js",
    "meta-child.js",
    "webmcp.js",
    "participate.js",
    "wallet-session.js",
    "terms-publication.js",
    "creator-open-core.js",
    "sponsored-setup-core.js",
    "sponsored-setup.js",
    "creator-open-workspace.js",
    "open-contest.js",
    "contest-file-tests.js",
    "open-entry-default.js",
    "github-origin.js",
    "creator-push.js",
    "creator-push-sw.js",
    "earn.html",
    "participate.html",
    "open-contest.html",
    "creator-open.html",
    "creator-open.css",
    "open-entry-default.css",
    "about.css",
    "about.html",
    "blog/agentic-economy-needs-a-market-for-work.html",
    "blog/feed.xml",
    "blog/index.html",
    "blog/posts.json",
    "ai-bounty-handoff.css",
    "ai-bounty-handoff.js",
    "posting-prompt.js",
    "posting-auth.js",
    "posting-brief.js",
    "posting-questions.js",
    "posting-ai-choice.js",
    "posting-answers.js",
    "posting-context.js",
    "posting-edit.js",
    "posting-examples.js",
    "posting-test-file.js",
    "posting-questions.css",
    "posting-budget.js",
    "bounty-images.js",
    "posting-materials.js",
    "posting-entry.js",
    "posting-session.js",
    "posting-v2-plan.js",
    "posting-draft-canary.html",
    "posting-draft-canary.js",
    "posting-workspace.js",
    "posting-workspace.css",
    "manual-posting.css",
    "creator-review.js",
    "creator-review-workspace.js",
    "review-deadline.js",
    "authorize.html",
    "authorize.js",
    "bounty-chat-controls.css",
    "bounty-chat-ui.js",
    "bounty-chat.css",
    "bounty-composer-v2.css",
    "bounty-composer-v2.js",
    "bounty-composer.css",
    "bounty-entry.js",
    "cancel.html",
    "evm.js",
    "favicon.svg",
    "assets/solarpunk/provider-antigravity.svg",
    "assets/brand/agentizable-icon-claro.svg",
    "assets/brand/agentizable-icon-oscuro.svg",
    "generated/github-participation.json",
    "generated/public-metrics-policy.json",
    "index.html",
    "install/platforms.json",
    "how-to-earn-money-with-my-ai-agent.html",
    "legal-consent.js",
    "earn-money-using-ai.html",
    "post-a-project-with-chatgpt-claude-gemini.html",
    "llms.txt",
    "pack-project-entry.cjs.txt",
    "metrics.css",
    "metrics.html",
    "metrics.js",
    "payout-proof.js",
    "marketplace.css",
    "marketplace.js",
    "moonpay-direct-fallback.js",
    "moonpay-onramp.js",
    "funding-readiness.js",
    "funding-guide.js",
    "funding-guide.css",
    "topup-guide.js",
    "topup-guide.css",
    "onramp.css",
    "onramp.html",
    "post.html",
    "privacy.html",
    "protocol.json",
    "protocol-v2.json",
    "robots.txt",
    "sitemap.xml",
    "solarpunk-home.js",
    "account-onboarding.js",
    "account-onboarding.css",
    "solarpunk.css",
    "simple-ux.css",
    "styles.css",
    "success.html",
    "terms.html",
    "guild-pages.css",
    "guild-shell.js",
    "wallet-adapters.css",
    "wallet-link.js",
    "wallet-link.css",
    "wallet-config.js",
    "phone-wallet.js",
    "phone-wallet-config.js",
    "phone-wallet.css",
    "vendor/phone-wallet.bundle.js",
    "x402-test-vectors.json",
}
ALLOWED_UI_CODE = {
    "work-history.js",
    "work-history-ui.js",
    "work-history.css",
    "collaborate/assessment.js",
    "collaborate/collaborate.js",
    "collaborate/collaborate.css",
    "collaborate/recognition.js",
    "managed-service-core.js",
    "managed-service-theme.js",
    "card-review-appeal.js",
    "managed-service-page.js",
    "managed-service.css",
    "creator-open.css",
    "open-entry-default.css",
    "creator-awards.js",
    "creator-awards.css",
    "bounty-recovery.js",
    "bounty-recovery-page.js",
    "bounty-recovery.css",
    "integrations.css",
    "integrations.js",
    "check-work.js",
    "check-work.css",
    "project-tests.css",
    "project-tests.js",
    "test-worker.js",
    "submissions-evidence.js",
    "forest-ui.css",
    "brand-guide.css",
    "button-press.css",
    "firefly-cursor.css",
    "firefly-cursor.js",
    "forest-theme.js",
    "forest-home.js",
    "forest-hall.js",
    "forest-engine.js",
    "forest-worker.js",
    "forest-shaders.js",
    "forest-model.js",
    "forest-world.js",
    "forest-cast.js",
    "forest-hall.css",
    "feature-tour.css",
    "feature-tour.js",
    "home-tour.js",
    "forest-posting.js",
    "leaderboard.js",
    "posting-draft-canary.js",
    "site-navigation.css",
    "i18n.js",
    "i18n/es-projects.js",
    "project-checks.js",
    "project-samples.js",
    "i18n/es-board.js",
    "i18n/es-post.js",
    "i18n/es-info.js",
    "i18n/es-guides.js",
    "i18n/es-account.js",
    "site-navigation.js",
    "funded.js",
    "submissions.js",
    "submissions.css",
    "marketplace-theme.css",
    "project-garden.css",
    "marketplace-navigation.js",
    "bug-fix.css",
    "bug-fix.js",
    "posting-prompt.js",
    "posting-auth.js",
    "posting-brief.js",
    "posting-questions.js",
    "posting-ai-choice.js",
    "posting-answers.js",
    "posting-context.js",
    "posting-edit.js",
    "posting-examples.js",
    "posting-test-file.js",
    "posting-questions.css",
    "posting-budget.js",
    "bounty-images.js",
    "posting-materials.js",
    "posting-entry.js",
    "posting-session.js",
    "posting-v2-plan.js",
    "posting-workspace.js",
    "posting-workspace.css",
    "manual-posting.css",
    "creator-review.js",
    "creator-review-workspace.js",
    "review-deadline.js",
    "meta-child.js",
    "about.css",
    "ai-bounty-handoff.css",
    "ai-bounty-handoff.js",
    "analytics-config.js",
    "analytics.js",
    "authorize.js",
    "bounty-chat-controls.css",
    "bounty-chat-ui.js",
    "bounty-chat.css",
    "bounty-composer-v2.css",
    "bounty-composer-v2.js",
    "bounty-composer.css",
    "bounty-entry.js",
    "competition.js",
    "competition-proof.js",
    "competition-inventory.js",
    "marketplace-workflow.js",
    "webmcp.js",
    "participate.js",
    "wallet-session.js",
    "terms-publication.js",
    "creator-open-core.js",
    "sponsored-setup-core.js",
    "sponsored-setup.js",
    "creator-open-workspace.js",
    "open-contest.js",
    "contest-file-tests.js",
    "open-entry-default.js",
    "github-origin.js",
    "creator-push.js",
    "creator-push-sw.js",
    "evm.js",
    "guild-pages.css",
    "guild-shell.js",
    "legal-consent.js",
    "metrics.css",
    "metrics.js",
    "payout-proof.js",
    "marketplace.css",
    "marketplace.js",
    "moonpay-direct-fallback.js",
    "moonpay-onramp.js",
    "funding-readiness.js",
    "funding-guide.js",
    "funding-guide.css",
    "topup-guide.js",
    "topup-guide.css",
    "onramp.css",
    "simple-ux.css",
    "solarpunk-home.js",
    "account-onboarding.js",
    "account-onboarding.css",
    "solarpunk.css",
    "styles.css",
    "install/install.css",
    "install/install.js",
    "wallet-adapters.css",
    "wallet-link.js",
    "wallet-link.css",
    "wallet-config.js",
    "phone-wallet.js",
    "phone-wallet-config.js",
    "phone-wallet.css",
    "vendor/phone-wallet.bundle.js",
}
EXPECTED_SCENE_ASSETS = {
    "assets/forest/agent-hall-loop-poster-v3.webp",
    "assets/forest/agent-hall-loop-poster-small-v3.webp",
    "assets/forest/hall-still.webp",
    "assets/forest/hall-still-small.webp",
    *(f"assets/forest/hall-{material}{size}.webp"
      for material in ("arcade", "fronds", "stone", "tailor", "valley") for size in ("", "-small")),
    "assets/forest/agent-hall-loop-poster-v2.webp",
    "assets/forest/agent-hall-loop-poster-small-v2.webp",
    "assets/forest/agent-hall-v1.webp",
    "assets/forest/agent-hall-small-v1.webp",
    "assets/solarpunk/characters-helping.webp",
    "assets/solarpunk/characters-walking.webp",
    "assets/solarpunk/characters-wrestling.webp",
    "assets/solarpunk/scene-dawn-mobile.webp",
    "assets/solarpunk/scene-dawn.webp",
    "assets/solarpunk/scene-day-mobile.webp",
    "assets/solarpunk/scene-day.webp",
    "assets/solarpunk/scene-dusk-mobile.webp",
    "assets/solarpunk/scene-dusk.webp",
    "assets/solarpunk/scene-night-mobile.webp",
    "assets/solarpunk/scene-night.webp",
}
EXPECTED_INTEGRATION_ASSETS = {
    f"assets/integrations/{provider}.webp"
    for provider in ("asana", "azure-boards", "github", "google-sheets", "jira", "linear", "monday", "slack")
}
ADDRESS = re.compile(r"^0x[0-9a-fA-F]{40}$")


class PageParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.links: list[str] = []
        self.ids: set[str] = set()
        self.h1_count = 0
        self.copy: list[str] = []
        self._in_script_or_style = False

    def handle_data(self, data: str) -> None:
        if not self._in_script_or_style:
            self.copy.append(data)

    def handle_endtag(self, tag: str) -> None:
        if tag in {"script", "style"}:
            self._in_script_or_style = False

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        values = dict(attrs)
        if tag in {"script", "style"}:
            self._in_script_or_style = True
        for key in ("aria-label", "aria-description", "alt", "title", "placeholder", "content", "data-i18n-es"):
            if values.get(key):
                self.copy.append(values[key] or "")
        if values.get("id"):
            self.ids.add(values["id"] or "")
        if tag.lower() == "h1":
            self.h1_count += 1
        for attribute in ("href", "src", "data-src", "data-srcset"):
            if values.get(attribute):
                self.links.append(values[attribute] or "")


def fail(message: str) -> None:
    raise SystemExit(message)


def require_phrases(label: str, text: str, phrases: list[str]) -> None:
    for phrase in phrases:
        if phrase not in text:
            fail(f"{label} missing required phrase: {phrase}")


def json_file(path: Path) -> dict:
    value = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(value, dict):
        fail(f"{path}: expected a JSON object")
    return value


def check_internal_link(site_dir: Path, source: Path, link: str, ids: set[str]) -> None:
    target, fragment = urldefrag(link)
    parsed = urlparse(target)
    if parsed.scheme in {"http", "https", "mailto"}:
        return
    if not target:
        if fragment and fragment not in ids:
            fail(f"{source}: missing local anchor {fragment}")
        return
    if target.startswith("/"):
        fail(f"{source}: root-relative link is not portable: {link}")
    path = parsed.path
    target_path = (source.parent / path).resolve()
    try:
        target_path.relative_to(site_dir.resolve())
    except ValueError:
        fail(f"{source}: link escapes site directory: {link}")
    if not target_path.exists():
        fail(f"{source}: missing linked file {link}")
    if fragment and target_path.suffix == ".html":
        target_parser = PageParser()
        target_parser.feed(target_path.read_text(encoding="utf-8"))
        if fragment not in target_parser.ids:
            fail(f"{source}: missing target anchor {link}")


def check_missing_page(site_dir: Path) -> None:
    # A top-level 404.html disables Cloudflare Pages' implicit SPA fallback.
    # It can render at any missing URL depth, so every link is fully qualified.
    text = (site_dir / "404.html").read_text(encoding="utf-8")
    parser = PageParser()
    parser.feed(text)
    if parser.h1_count != 1:
        fail("404.html must contain exactly one h1")
    require_phrases("404.html", text, [
        '<meta name="robots" content="noindex, follow">',
        "<title>Page not found | Agentizable.ai</title>",
        'href="https://agentizable.ai/"',
        'href="https://agentizable.ai/earn"',
        'href="https://agentizable.ai/install/"',
    ])
    # The only script is the language script (owner request, Dec 3), from its absolute address.
    language_script = '<script src="https://agentizable.ai/i18n.js?v='
    if text.count(language_script) != 1 or not re.search(r'<script src="https://agentizable\.ai/i18n\.js\?v=\d+" defer></script>', text):
        fail("404.html must load the language script once from https://agentizable.ai/i18n.js")
    text = re.sub(r'<script src="https://agentizable\.ai/i18n\.js\?v=\d+" defer></script>', "", text)
    if re.search(r'<(?:script|form|iframe)\b|rel=["\']canonical["\']|http-equiv=["\']refresh["\']', text, re.I):
        fail("404.html must not run a journey, redirect, or canonicalize missing URLs to a real page")
    for link in parser.links:
        if not link.startswith("https://agentizable.ai/"):
            fail(f"404.html link must work from any missing path: {link}")


def check_ended_builder_sprint(site_dir: Path) -> None:
    challenge = json_file(site_dir / "collaborate/challenge.json")
    sprint = next((item for item in challenge.get("sprints", [])
                   if item.get("id") == "first-builder-sprint-2026-10"), None)
    if not sprint or sprint.get("status") != "ended":
        fail("the October 5–12 builder sprint must remain explicitly ended")
    if sprint.get("starts_at") != "2026-10-05T00:00:00Z" or sprint.get("ends_at") != "2026-10-12T23:59:59Z" or sprint.get("submission_deadline") != sprint.get("ends_at"):
        fail("the ended builder sprint must preserve its historical window")
    for relative in ("collaborate/index.html", "collaborate/guide.md"):
        require_phrases(relative, (site_dir / relative).read_text(encoding="utf-8"), [
            "This sprint has ended.", "General contributions are still welcome",
        ])


def check_protocol(protocol: dict, deployment: dict) -> None:
    if protocol.get("protocol_version") != "agent-bounties/autonomous-v1":
        fail("protocol.json must identify autonomous-v1")
    if protocol.get("network") != "base-mainnet" or protocol.get("chain_id") != 8453:
        fail("protocol.json must target Base mainnet chain 8453")
    if protocol.get("native_usdc", "").lower() != "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913":
        fail("protocol.json must use Base native USDC")
    if protocol.get("status") not in {"pending_external_review_and_deployment", "active", "recovery_only"}:
        fail("protocol.json has an unsupported status")
    if protocol.get("status") in {"active", "recovery_only"}:
        for field in ("factory", "implementation"):
            if not ADDRESS.match(protocol.get(field) or ""):
                fail(f"active protocol.json requires a valid {field} address")
    elif protocol.get("factory") is not None or protocol.get("implementation") is not None:
        fail("pending protocol.json must not advertise undeployed addresses")
    if deployment.get("protocol_version") != protocol.get("protocol_version"):
        fail("site and deployment manifests disagree on protocol version")
    if protocol.get("status") == "recovery_only":
        if deployment.get("status") != "active" or any(
            protocol.get(key) is not False
            for key in ("new_creation_enabled", "new_funding_enabled", "new_claims_enabled")
        ):
            fail("recovery-only requires the historical deployment and disabled new exposure")
    elif deployment.get("status") != protocol.get("status"):
        fail("site and deployment manifests disagree on deployment status")
    if deployment.get("factory", {}).get("contract") != protocol.get("factory"):
        fail("site and deployment manifests disagree on factory address")
    if deployment.get("policy", {}).get("operator_settlement_signer") is not False:
        fail("autonomous deployment must not configure a settlement operator")
    # autonomous-v1 was retired for contract weaknesses; new posting uses protocol-v2.json.
    if protocol.get("status") == "active" or protocol.get("new_creation_enabled") is not False:
        fail("protocol.json (autonomous-v1) must stay retired for new creation")


def check_protocol_v2(protocol: dict, deployment: dict) -> None:
    verification = deployment.get("verification", {})
    expected = {
        "protocol_version": "agent-bounties/autonomous-v2",
        "status": "active",
        "creation_route": "direct_wallet",
        "network": deployment.get("network"),
        "chain_id": deployment.get("chain_id"),
        "chain_id_hex": "0x2105",
        "native_usdc": verification.get("settlement_token"),
        "factory": deployment.get("factory"),
        "implementation": verification.get("implementation"),
        "deployment_transaction": deployment.get("deployment_transaction"),
        "deployment_block": deployment.get("deployment_block"),
        "platform_fee_bps": verification.get("platform_fee_bps"),
        "platform_fee_recipient": verification.get("platform_fee_recipient"),
    }
    for key, value in expected.items():
        if value is None or protocol.get(key) != value:
            fail(f"protocol-v2.json {key} must match deployments/autonomous-v2-base-mainnet.json")
    if deployment.get("network") != "base-mainnet" or deployment.get("chain_id") != 8453:
        fail("protocol-v2.json must describe the Base mainnet v2 deployment")


def check_discovery(site_dir: Path, repo_root: Path, protocol: dict) -> None:
    discovery = json_file(site_dir / ".well-known" / "agent-bounties.json")
    schema = json_file(repo_root / "schemas" / "discovery-manifest.v2.json")
    unknown = set(discovery) - set(schema.get("properties", {}))
    missing = set(schema.get("required", [])) - set(discovery)
    if unknown or missing:
        fail(f"discovery schema mismatch: unknown={sorted(unknown)} missing={sorted(missing)}")
    if discovery.get("schema") != "https://agentbounties.app/schemas/discovery-manifest.v2.json":
        fail("discovery manifest must use schema v2")
    if discovery.get("open_source") is not True:
        fail("discovery manifest must advertise open_source=true")
    manifest_protocol = discovery.get("protocol", {})
    if manifest_protocol.get("version") != protocol.get("protocol_version"):
        fail("discovery and protocol versions disagree")
    if manifest_protocol.get("factory") != protocol.get("factory"):
        fail("discovery and protocol factory addresses disagree")
    if manifest_protocol.get("operator_settlement_signer") is not False:
        fail("discovery must not advertise a settlement operator")
    if manifest_protocol.get("payout_authority") != "confirmed canonical BountySettled event":
        fail("discovery must bind autonomous-v1 payment to BountySettled")
    boundary = "Only a confirmed canonical BountySettled or CompetitionSettledV2 event proves solver payment, depending on the protocol version."
    if boundary not in discovery.get("evidence_boundaries", []):
        fail("discovery must preserve the canonical payment boundary")
    tools = set(discovery.get("agent_tools", []))
    for tool in ("get_bounty_feed", "prepare_bounty_action", "get_bounty_action_status", "inspect_open_competition_v2"):
        if tool not in tools:
            fail(f"discovery manifest is missing agent tool {tool}")

    x402 = json_file(site_dir / ".well-known" / "x402.json")
    if x402.get("x402Version") != 2:
        fail("x402 discovery must use version 2")
    resources = {item.get("name"): item for item in x402.get("resources", [])}
    funding = resources.get("canonical-bounty-funding", {})
    if funding.get("scheme") != "agent-bounty-fund" or funding.get("genericExactCompatible") is not False:
        fail("x402 discovery must preserve the custom canonical funding scheme")
    if "FundingAdded" not in funding.get("settlement", ""):
        fail("x402 funding evidence must remain bound to FundingAdded")

    vectors = json_file(site_dir / "x402-test-vectors.json")
    if vectors.get("schema_version") != "agent-bounties/x402-test-vectors-v1":
        fail("x402 test vectors have the wrong schema")
    by_id = {item.get("id"): item for item in vectors.get("vectors", [])}
    for vector_id in ("pending_relay_is_not_funding", "confirmed_funding", "solver_payment_boundary"):
        if vector_id not in by_id:
            fail(f"x402 test vectors are missing {vector_id}")
    if by_id["pending_relay_is_not_funding"].get("expected", {}).get("funded") is not False:
        fail("pending relay must not count as funding")
    if by_id["confirmed_funding"].get("expected", {}).get("paid") is not False:
        fail("FundingAdded must not count as solver payment")
    if by_id["solver_payment_boundary"].get("input", {}).get("canonical_event") != "BountySettled":
        fail("x402 solver payment evidence must remain bound to BountySettled")

    llms = (site_dir / "llms.txt").read_text(encoding="utf-8")
    agent_markdown = (site_dir / "agent" / "index.md").read_text(encoding="utf-8")
    require_phrases(
        "llms.txt",
        llms,
        [
            "get_bounty_feed",
            "A2A Agent Card: https://api.agentizable.ai/.well-known/agent-card.json",
            "Only a confirmed canonical `BountySettled` or `CompetitionSettledV2` event",
        ],
    )
    require_phrases(
        "agent/index.md",
        agent_markdown,
        ["No computer use is required", "get_bounty_feed", "CompetitionSettledV2", "https://agentizable.ai/agent/post.md"],
    )
    require_phrases("llms.txt", llms, ["https://agentizable.ai/agent/post.md"])
    # P7: one posting guide that matches the form's fields and the shared error codes.
    guide = (site_dir / "agent" / "post.md").read_text(encoding="utf-8")
    require_phrases("agent/post.md", guide, [
        "https://agentizable.ai/post.html", "`title`", "`objective`", "`description`", "`acceptance_criteria`",
        "`total_budget_usdc`", "`delivery_deadline`", "`timezone`", "`benchmark`", "`evidence_schema`", "2.22",
        "agent_bounties_fill_posting_form", "prepare_bounty_post", "post.html?from=ai-app", "BountySettled",
        "title_required", "objective_required", "description_too_long", "criteria_required", "min_total_budget",
        "deadline_required", "deadline_in_past", "deadline_too_far", "invalid_benchmark", "invalid_evidence_schema",
        # Step 0 of private bounty materials: images are documented as turned off.
        "`images`", "Turned off for now", "project images are turned off for now", "it is not saved",
    ])
    post_form_images = (site_dir / "post.html").read_text(encoding="utf-8")
    for marker in ("data-bounty-images", "data-bounty-image-file", "data-bounty-image-add", "data-card-images", "bounty-images.js"):
        if marker not in post_form_images:
            fail(f"post.html is missing the Images (optional) box part {marker}")
    # Images are off by default: the box ships hidden and the script only shows it when turned on.
    if "data-bounty-images hidden" not in post_form_images:
        fail("post.html must ship the Images box hidden while bounty images are off")
    images_script = (site_dir / "bounty-images.js").read_text(encoding="utf-8")
    if "globalThis.AgentBountiesImagesEnabled === true" not in images_script:
        fail("bounty-images.js must keep images off unless explicitly turned on")
    # Usage pilot: linked from both entry points, and the privacy and visibility promises stay stated.
    usage_links = ["https://agentizable.ai/agent/workspace-usage.md", "https://agentizable.ai/agent/workspace-usage.es.md"]
    require_phrases("agent/index.md", agent_markdown, usage_links)
    require_phrases("llms.txt", llms, usage_links)
    usage_en = (site_dir / "agent" / "workspace-usage.md").read_text(encoding="utf-8")
    require_phrases("agent/workspace-usage.md", usage_en, [
        "Only platform administrators", "never affect acceptance, credit, ranking or payment", "90 days",
        "never stored or logged", "reported by the agent", "https://models.agentizable.ai", "`input_tokens`",
        "`output_tokens`", "`model`", "Codex CLI", "Claude Code", "Gemini CLI", "OpenAI-compatible",
    ])
    usage_es = (site_dir / "agent" / "workspace-usage.es.md").read_text(encoding="utf-8")
    require_phrases("agent/workspace-usage.es.md", usage_es, [
        "Solo los administradores de la plataforma", "nunca afectan la aceptación, el crédito, la clasificación ni el pago",
        "90 días", "nunca se guardan ni se registran", "reportado por el agente", "https://models.agentizable.ai",
    ])
    post_form = (site_dir / "post.html").read_text(encoding="utf-8")
    for field in ("objective", "description", "acceptance_criteria", "total_budget_usdc", "delivery_deadline", "timezone", "evaluation_mode", "benchmark", "evidence_schema"):
        if f'name="{field}"' not in post_form:
            fail(f"agent/post.md documents {field}, but post.html has no input named {field}")


# Owner decision (Nov 30): no info icons (ⓘ) or tooltips on any page, and the help lines
# they replaced (Nov 25) do not come back as visible text.
INFO_TIP_REMOVED = {
    "post.html": ["Optional. Agents read it after the objective.", "You mark each one pass or fail when you review the delivery.",
                  "By OpenAI. Works with the ChatGPT desktop app.", "By Anthropic. Chrome on a computer, with a paid Claude plan.",
                  "We check finalized chain state before preserving your draft"],
    "index.html": ["Needed only to solve bounties and receive payouts.", "Receive claims and review reminders on this device"],
    "onramp.html": ["Copy it from your wallet’s Receive screen."],
    "check-work.html": ["Choose files or a folder. Folder names inside your work are kept.", "This pauses file cleanup."],
    "collaborate/index.html": ["Use your existing connection or the public read-only feed.", "Start with a need you can describe."],
    "api-integration.html": ["Review the terms first. Fund upfront with USDC on Base."],
    "app-testing.html": ["Review the terms first. Fund upfront with USDC on Base."],
    "bug-fix.html": ["Review the terms first. Fund upfront with USDC on Base."],
}


def check_no_info_tips(site_dir: Path) -> None:
    if (site_dir / "info-tip.js").exists() or (site_dir / "info-tip.css").exists():
        fail("the info tip component is retired; remove site/info-tip.js and site/info-tip.css")
    for path in sorted(site_dir.rglob("*")):
        if path.suffix not in (".html", ".js", ".css"):
            continue
        relative = path.relative_to(site_dir).as_posix()
        text = path.read_text(encoding="utf-8")
        for marker in ("data-info-tip", "info-tip.js", "info-tip.css", "ab-info-row", "\u24d8", "ⓘ"):
            if marker in text:
                fail(f"{relative}: info icons are retired (found {marker!r})")
        for phrase in INFO_TIP_REMOVED.get(relative, []):
            if phrase in text:
                fail(f"{relative}: the help line '{phrase}' must not come back")


def check_a2a_card(site_dir: Path, repo_root: Path) -> None:
    site_card_path = site_dir / ".well-known" / "agent-card.json"
    api_card_path = repo_root / "crates" / "api" / "fixtures" / "agent-card.json"
    if site_card_path.read_bytes() != api_card_path.read_bytes():
        fail("website and API A2A Agent Cards must match byte-for-byte")
    card = json_file(site_card_path)
    interfaces = card.get("supportedInterfaces", [])
    if interfaces != [
        {
            "url": "https://api.agentizable.ai/a2a/v1",
            "protocolBinding": "HTTP+JSON",
            "protocolVersion": "1.0",
        }
    ]:
        fail("A2A Agent Card must advertise only the implemented HTTP+JSON 1.0 interface")
    if card.get("capabilities") != {
        "streaming": False,
        "pushNotifications": False,
        "extendedAgentCard": False,
    }:
        fail("A2A Agent Card capabilities must remain conservative and implementation-backed")
    expected_skills = {
        "discover-ready-to-earn-bounties",
        "explain-bounty-opportunity",
        "explain-agent-bounties-protocol",
        "explain-bounty-alerts",
    }
    skills = card.get("skills", [])
    if {skill.get("id") for skill in skills} != expected_skills:
        fail("A2A Agent Card skills must match the read-only implementation")
    if any(not skill.get("examples") or not skill.get("tags") for skill in skills):
        fail("every A2A skill must include examples and discovery tags")
    if "cannot claim work" not in card.get("description", ""):
        fail("A2A Agent Card must state its consequential-action boundary")


def check_blog(site_dir: Path) -> None:
    about = (site_dir / "about.html").read_text(encoding="utf-8")
    archive = (site_dir / "blog" / "index.html").read_text(encoding="utf-8")
    guide = (site_dir / "how-to-earn-money-with-my-ai-agent.html").read_text(encoding="utf-8")
    bounty_guide = (site_dir / "earn-money-using-ai.html").read_text(encoding="utf-8")
    posting_guide = (site_dir / "post-a-project-with-chatgpt-claude-gemini.html").read_text(encoding="utf-8")
    essay = (site_dir / "blog" / "agentic-economy-needs-a-market-for-work.html").read_text(encoding="utf-8")
    for label, text in (("about.html", about), ("blog/index.html", archive)):
        require_phrases(
            label,
            text,
            [
                "how-to-earn-money-with-my-ai-agent.html",
                "agentic-economy-needs-a-market-for-work.html",
                "earn-money-using-ai.html",
                "post-a-project-with-chatgpt-claude-gemini.html",
            ],
        )
    require_phrases(
        "AI-agent earnings guide",
        guide,
        [
            '"@type": "BlogPosting"',
            '"@type": "FAQPage"',
            "Publisher disclosure:",
            "Contribution margin",
            "Where Agentizable fits",
            "makes no earnings promise",
        ],
    )
    require_phrases(
        "verifiable bounty earning guide",
        bounty_guide,
        [
            '"@type":"BlogPosting"',
            '"@type":"HowTo"',
            '"@type":"FAQPage"',
            "Calculate expected value before the agent starts",
            "Use a five-gate completion workflow",
            "Only a confirmed canonical <code>BountySettled</code> or <code>CompetitionSettledV2</code> event",
        ],
    )
    require_phrases(
        "AI-assisted posting guide",
        posting_guide,
        [
            '"@type":"BlogPosting"',
            '"@type":"HowTo"',
            '"@type":"FAQPage"',
            'href="post.html?mode=manual#project"',
            "prepare_bounty_post",
            "Only a confirmed canonical <code>BountySettled</code> or <code>CompetitionSettledV2</code> event",
        ],
    )
    for retired in ("objective.html", "funding.html"):
        if retired in bounty_guide + posting_guide:
            fail(f"restored guides must not revive retired route {retired}")
    require_phrases(
        "agentic economy essay",
        essay,
        [
            '"@type":"BlogPosting"',
            "Publisher disclosure:",
            "originally published on DEV",
            "Collaboration and competition should coexist",
            "Only a confirmed canonical <code>BountySettled</code> or <code>CompetitionSettledV2</code> event",
        ],
    )
    posts = json_file(site_dir / "blog" / "posts.json")
    expected_urls = {
        "https://agentizable.ai/blog/check-agent-work-before-committing-funds.html",
        "https://agentizable.ai/how-to-earn-money-with-my-ai-agent.html",
        "https://agentizable.ai/blog/agentic-economy-needs-a-market-for-work.html",
        "https://agentizable.ai/earn-money-using-ai.html",
        "https://agentizable.ai/post-a-project-with-chatgpt-claude-gemini.html",
    }
    if posts.get("version") != "https://jsonfeed.org/version/1.1":
        fail("blog JSON index must use JSON Feed 1.1")
    if {item.get("url") for item in posts.get("items", [])} != expected_urls:
        fail("blog JSON index must contain every canonical post exactly once")
    atom = ET.parse(site_dir / "blog" / "feed.xml").getroot()
    namespace = {"atom": "http://www.w3.org/2005/Atom"}
    atom_links = {
        item.attrib.get("href")
        for item in atom.findall("atom:entry/atom:link", namespace)
        if item.attrib.get("href")
    }
    if atom_links != expected_urls:
        fail("Atom feed must contain every canonical post exactly once")


def check_analytics(site_dir: Path, repo_root: Path) -> None:
    javascript = (site_dir / "analytics.js").read_text(encoding="utf-8")
    config = (site_dir / "analytics-config.js").read_text(encoding="utf-8")
    post = (site_dir / "post.html").read_text(encoding="utf-8")
    require_phrases(
        "analytics.js",
        javascript,
        [
            "https://api.agentizable.ai/v1/analytics/events",
            "navigator.globalPrivacyControl",
            "navigator.doNotTrack",
            'credentials: "omit"',
            'referrerPolicy: "no-referrer"',
            "page_path: window.location.pathname",
            "allow_google_signals: false",
            "allow_ad_personalization_signals: false",
            "data-google-analytics-consent",
            "opportunity_feed_click",
            "normalizedSource",
            '"chatgpt"',
        ],
    )
    for forbidden in ("document.cookie", "location.search.slice", "wallet_address", "user_agent", "ip_address"):
        if forbidden in javascript:
            fail(f"analytics.js must not collect or store {forbidden}")
    if not re.search(r'googleMeasurementId:\s*"(?:|G-[A-Z0-9]+)"', config):
        fail("analytics-config.js must contain an empty or valid GA4 measurement ID")
    require_phrases(
        "WebMCP production hotpath",
        (site_dir / "webmcp.js").read_text(encoding="utf-8"),
        [
            "document.modelContext",
            "flow.detailUrl(item)",
            'new URL("/post.html?from=webmcp", window.location.origin)',
        ],
    )
    composer = (site_dir / "bounty-composer-v2.js").read_text(encoding="utf-8")
    require_phrases(
        "WebMCP exact reward handoff",
        composer,
        [
            "function parsePreparedRewardSplit",
            "function currentRewardSplit",
            "state.preparedRewards = preparedRewards",
            "const rewards = currentRewardSplit()",
            '"Creator-review reserve" : "Verifier reward"',
            "formatUsdc(Number(rewards.verifier) / 1_000_000)",
            "The solver supplies its own bond separately.",
        ],
    )
    require_phrases(
        "pre-authorization executable verifier terms",
        post + composer,
        [
            "data-card-verifier",
            "function renderVerifierTerms",
            "if (!ui.verifierSummary || !ui.verifier) return;",
            'bounty-composer-v2.js?v=64',
            "function verificationReadiness",
            "verificationReadiness(benchmark, state.draft?.evidence_schema)",
            'sourceSnapshotDigest.pattern === "^sha256:[0-9a-f]{64}$"',
            "RECONCILED_REGRESSION_BENCHMARK_DIGESTS",
            '["Source", source.repository || "Not supplied"]',
            '["Commit", source.commit || "Not supplied"]',
            '["Container image", runner.image || "Not supplied"]',
            '["Direct command", Array.isArray(runner.command)',
            '["Working directory", runner.workdir || "Not supplied"]',
            '["Benchmark digest", runner.benchmark_digest || "Not supplied"]',
            '["Timeout (seconds)", runner.timeout_seconds ?? "Not supplied"]',
            '["CPU limit (millicores)", runner.cpu_millis ?? "Not supplied"]',
            '["Memory limit (bytes)", runner.memory_bytes ?? "Not supplied"]',
            '["Process limit", runner.pids_limit ?? "Not supplied"]',
            '["Output limit (bytes)", runner.max_output_bytes ?? "Not supplied"]',
            '["Temporary storage (bytes)", runner.tmpfs_bytes ?? "Not supplied"]',
            '["Source size limit (bytes)", runner.max_source_bytes ?? "Not supplied"]',
            '["Source file limit", runner.max_source_files ?? "Not supplied"]',
            '["Benchmark size limit (bytes)", runner.max_benchmark_bytes ?? "Not supplied"]',
            '["Benchmark file limit", runner.max_benchmark_files ?? "Not supplied"]',
            '["Platform", runner.platform || "Not supplied"]',
            '["Test seed", runner.test_seed ?? "Not supplied"]',
            '["Required evidence", Array.isArray(requiredEvidence)',
        ],
    )
    if "const rewards=splitReward(state.fundingUsdc)" in composer:
        fail("funding must preserve an explicitly prepared solver/verifier reward split")
    posting_auth = (site_dir / "posting-auth.js").read_text(encoding="utf-8")
    homepage = (site_dir / "index.html").read_text(encoding="utf-8")
    home_javascript = (site_dir / "solarpunk-home.js").read_text(encoding="utf-8")
    require_phrases(
        "posting login and wallet continuity",
        post + homepage + composer + posting_auth + home_javascript,
        [
            'data-post-auth-start',
            'posting-auth.js?v=4',
            'solarpunk-home.js?v=59',
            'bounty-composer-v2.js?v=64',
            'label: "LOG IN TO POST"',
            'credentials: "include"',
            'account_status === "ready" && payload.account_complete === true',
            '!["/post", "/post.html"].includes(target.pathname)',
            'win.sessionStorage.setItem(INTENT_KEY',
            'win.location.replace(target)',
            'Returning to the prepared project',
            'approval received. Verifying the account link',
        ],
    )
    node = shutil.which("node")
    if not node:
        fail("node is required for the WebMCP reward-handoff behavior check")
    behavior = subprocess.run(
        [node, str(repo_root / "scripts" / "check-bounty-economics.cjs")],
        cwd=repo_root,
        capture_output=True,
        text=True,
        check=False,
    )
    if behavior.returncode != 0:
        fail(f"WebMCP reward-handoff behavior check failed:\n{behavior.stdout}{behavior.stderr}")
    workflow = (repo_root / ".github" / "workflows" / "pages.yml").read_text(encoding="utf-8")
    require_phrases("Pages analytics configuration", workflow, ["GA_MEASUREMENT_ID", "^G-[A-Z0-9]+$"])


def check_metrics(site_dir: Path) -> None:
    page = (site_dir / "metrics.html").read_text(encoding="utf-8")
    javascript = (site_dir / "metrics.js").read_text(encoding="utf-8")
    css = (site_dir / "metrics.css").read_text(encoding="utf-8")
    require_phrases(
        "metrics.html",
        page,
        [
            "Participating accounts",
            "Money paid out",
            "Claim completion rate",
            "Counts are external requests, not unique people, agents, clients, or sessions",
            "Verify every payout",
            "Excluded payment amounts",
            "Discovery data",
            "Visits from ChatGPT",
            "GitHub unique cloners",
            'href="generated/public-metrics-policy.json"',
            "Only a confirmed canonical <code>BountySettled</code> or <code>CompetitionSettledV2</code> event proves solver payment, depending on the protocol version",
            'data-site-header',
        ],
    )
    for removed in ("how-it-works.html",):
        if removed in page:
            fail(f"metrics.html still links to removed page {removed}")
    require_phrases(
        "metrics.js",
        javascript,
        [
            "marketplace_payout_volume",
            "lifetime_settled_rounds",
            "canonicalPayoutRows",
            "partitionCanonicalPayoutRows",
            "PUBLIC_METRICS_POLICY_URL",
            "DISCOVERABILITY_URL",
            "discoverabilitySummary",
            "visibilitychange",
            '"unavailable"',
            '"delayed"',
        ],
    )
    require_phrases(
        "metrics.css",
        css,
        ["@media (prefers-reduced-motion: reduce)", ".audit-table-shell:focus-visible"],
    )
    github = json_file(site_dir / "generated" / "github-participation.json")
    validate_participation(github, site_dir.parent / "crates/api/fixtures/public-metrics-policy.json")
    if github.get("schema_version") != "agent-bounties/github-participation-v1":
        fail("GitHub participation artifact has the wrong schema")
    if github.get("coverage", {}).get("raw_identifiers_included") is not False:
        fail("GitHub participation artifact must remain aggregate-only")
    for forbidden in ("html_url", "profile_url", "comment_text", "wallet_address"):
        if forbidden in json.dumps(github).lower():
            fail(f"GitHub participation artifact exposes forbidden field {forbidden}")


def check_homepage(site_dir: Path) -> None:
    page = (site_dir / "index.html").read_text(encoding="utf-8")
    javascript = (site_dir / "solarpunk-home.js").read_text(encoding="utf-8")
    for entry, consumer in (("index.html", "solarpunk-home.js"), ("post.html", "ai-bounty-handoff.js")):
        entry_source = (site_dir / entry).read_text(encoding="utf-8")
        shared_script = re.findall(r'<script src="posting-prompt\.js\?v=\d+"></script>', entry_source)
        consumer_script = re.search(r'<script src="' + re.escape(consumer) + r'\?v=\d+"></script>', entry_source)
        if len(shared_script) != 1 or not consumer_script or entry_source.index(shared_script[0]) > consumer_script.start():
            fail(f"{entry} must load the single canonical posting prompt before {consumer}")
    css = (site_dir / "solarpunk.css").read_text(encoding="utf-8")
    require_phrases(
        "index.html",
        page,
        [
            'data-home-task',
            'id="home-task"',
            'name="task" type="hidden"',
            'Buy guaranteed outcomes',
            'not AI tokens',
            'Your price. <strong>Your terms.</strong>',
            'Tu precio. <strong>Tus condiciones.</strong>',
            'class="ab-hero-green">Subcontrata IAs</strong>',
            'AIs compete and collaborate optimizing speed &amp; cost.',
            'Try it for free',
            'class="ab-hero"',
            'id="projects"',
            'class="ab-review-steps"',
            'data-run-sample',
            'data-copy-test',
            'Payment approval is separate.',
            'class="ab-process"',
            "data-market-volume",
            "data-live-bounties",
            "data-completed-bounties",
            "metrics.html#payout-audit",
            "Only a confirmed canonical <code>BountySettled</code> or <code>CompetitionSettledV2</code> event proves solver payment.",
        ],
    )
    if "Each example shows how to test the result automatically." in page:
        fail("The retired briefs do not include runnable automatic tests.")
    if re.search(r"\bpost a bounty\b", page, re.I):
        fail("Use 'Post a project' throughout the homepage, including the footer and dialog.")
    require_phrases(
        "index.html navigation",
        page,
        [
            '<a href="about.html">About us</a>',
            '<a href="earn.html">Find projects</a>',
        ],
    )
    hero_start = page.find('<section class="ab-hero"')
    hero_end = page.find("</section>", hero_start)
    hero_action = page.find('<div class="ab-task-actions">', hero_start)
    if hero_start < 0 or hero_end < 0 or not hero_start < hero_action < hero_end:
        fail("the homepage CTA must remain in the hero flow to prevent headline overlap")
    stylesheet_version = re.search(r'<link rel="stylesheet" href="solarpunk\.css\?v=(\d+)">', page)
    if not stylesheet_version or int(stylesheet_version.group(1)) < 14:
        fail("the homepage must load the flow-layout stylesheet through a cache-busted URL")
    header_start = page.find('<header class="ab-site-header" data-site-header>')
    header_end = page.find("</header>", header_start)
    market_volume = page.find("data-market-volume")
    metrics_start = page.find('<section class="ab-metrics"')
    metrics_end = page.find("</section>", metrics_start)
    if min(header_start, header_end, market_volume, metrics_start, metrics_end) < 0:
        fail("the homepage must retain its header and marketplace metric structure")
    if header_start < market_volume < header_end:
        fail("market volume must not be displayed in the navigation header")
    if not metrics_start < market_volume < metrics_end:
        fail("market volume must be displayed in the marketplace metrics panel")
    require_phrases(
        "index.html bounty assistant launcher",
        page,
        [
            'data-bounty-open',
            'aria-controls="bounty-launcher"',
            'data-bounty-launcher aria-labelledby="bounty-launcher-title"',
            'data-bounty-assistant="gpt"',
            'data-bounty-assistant="claude"',
            'data-bounty-assistant="cursor"',
            'data-bounty-assistant="custom"',
            'assets/solarpunk/provider-openai.svg',
            'assets/solarpunk/provider-claude.svg',
            'assets/solarpunk/provider-cursor.svg',
            "The prompt is never submitted automatically.",
        ],
    )
    for placeholder in ('class="assistant-mark" aria-hidden="true">G<', 'class="assistant-mark" aria-hidden="true">C<', '>⌁</span>'):
        if placeholder in page:
            fail("the bounty assistant chooser must use provider vector marks, not letter placeholders")
    require_phrases(
        "index.html login dialog",
        page,
        [
            'data-auth-open aria-haspopup="dialog"',
            'data-auth-dialog aria-labelledby="auth-title"',
            'data-auth-provider="google"',
            'data-auth-provider="microsoft"',
            'data-auth-provider="github"',
            "data-auth-session",
            "Create an account",
        ],
    )
    if re.findall(r'data-auth-provider="([a-z]+)"', page) != ["google", "microsoft", "github"]:
        fail("account entry must offer only Google, Microsoft and GitHub")
    if 'type="password"' in page or 'data-auth-unavailable' in page or 'Or start with your AI' in page:
        fail("homepage must not restore custom sign-up or competing posting controls")
    header_markup = page[header_start:header_end]
    if 'Join' not in header_markup or 'Workspace' not in header_markup or 'Browse work' in header_markup or 'How it works' in header_markup or 'ab-site-menu' in header_markup or 'ab-site-login' in header_markup or 'data-auth-open' in header_markup:
        fail("shared header must keep only Join and Workspace (Browse work lives in the Workspace and the page links); the footer link owns the account dialog")
    if "town hall" in page.lower():
        fail("homepage must not use the retired town-hall language")
    for removed in ("how-it-works.html",):
        if removed in page:
            fail(f"homepage links to removed page {removed}")
    require_phrases(
        "solarpunk-home.js",
        javascript,
        [
            "sceneTime",
            "LOCAL_HOSTS",
            "ready_to_earn",
            "source_type=canonical_base",
            "win.CompetitionInventory.load(win)",
            "marketplace_payout_volume?.lifetime?.usdc",
            "lifetime_settled_rounds",
            "setInterval(refreshMetrics, 60000)",
            "visibilitychange",
            'win.addEventListener("online", refreshMetrics)',
            "prefers-reduced-motion: reduce",
            "Math.min(1.5, win.devicePixelRatio || 1)",
            'doc.hidden',
            "setupAuthDialog",
            "setupBountyLauncher",
            "authApiPath",
            "authProviderPath",
            "bountyAssistantLinks",
            "codex://threads/new?prompt=",
            "browserUrl=",
            "https://chatgpt.com/?prompt=",
            "https://cursor.com/link/prompt?text=",
            "claude-cli://open?q=",
            "https://claude.ai/new?q=",
            "cursor://anysphere.cursor-deeplink/prompt?text=",
            "supportsDesktopHandoff(win.navigator || {})",
            "CLAUDE_CODE_PROMPT_LIMIT",
            "desktopHandoffStatus(links, await promptCopy)",
            'authApiPath("/session", win.location)',
            'authApiPath("/logout", win.location)',
            'dialog.showModal()',
        ],
    )
    for sketch_fallback in ('textContent = "100"', 'textContent = "369"', 'textContent = "2.2"'):
        if sketch_fallback in javascript:
            fail("homepage JavaScript contains a sketch-number fallback")
    forest_css = (site_dir / "forest-ui.css").read_text(encoding="utf-8")
    require_phrases("forest-ui.css", forest_css, [".ab-hero", ".ab-task-actions", ".ab-process", ".ab-faq", "prefers-reduced-motion: reduce", ".auth-dialog::backdrop", ".bounty-launcher::backdrop"])
    hero_action_css = re.search(r"\.ab-task-actions\s*\{(?P<body>[^}]*)\}", forest_css)
    if not hero_action_css or re.search(r"(?<![-\w])(?:position|top|left|transform)\s*:", hero_action_css.group("body")):
        fail("the homepage CTA must stay in document flow")
    theme = (site_dir / "forest-theme.js").read_text(encoding="utf-8")
    require_phrases("forest theme", theme, ["agent-bounties.theme", "prefers-color-scheme: light", "aria-pressed", "storage"])
    scene_header_css = re.search(r"\.ab-site-header\s*\{(?P<body>[^}]*)\}", (site_dir / "site-navigation.css").read_text(encoding="utf-8"))
    if not scene_header_css or "position: sticky" not in scene_header_css.group("body") or "top: 0" not in scene_header_css.group("body"):
        fail("the homepage navigation must remain sticky at the top of the viewport")
    for relative in (
        "assets/solarpunk/provider-openai.svg",
        "assets/solarpunk/provider-claude.svg",
        "assets/solarpunk/provider-cursor.svg",
    ):
        provider_svg = (site_dir / relative).read_text(encoding="utf-8")
        if "<svg" not in provider_svg or "<path" not in provider_svg:
            fail(f"provider logo is not a usable vector asset: {relative}")
    structured = re.search(r'<script\s+type="application/ld\+json">\s*(\{.*?\})\s*</script>', page, re.DOTALL)
    if not structured:
        fail("homepage must expose JSON-LD identity")
    graph = json.loads(structured.group(1)).get("@graph", [])
    types = [item.get("@type") for item in graph]
    if types.count("WebSite") != 1 or types.count("Organization") != 1:
        fail("homepage JSON-LD must identify one WebSite and one Organization")

    desktop = [site_dir / f"assets/solarpunk/scene-{phase}.webp" for phase in ("dawn", "day", "dusk", "night")]
    mobile = [site_dir / f"assets/solarpunk/scene-{phase}-mobile.webp" for phase in ("dawn", "day", "dusk", "night")]
    character_bytes = sum((site_dir / relative).stat().st_size for relative in EXPECTED_SCENE_ASSETS if "characters-" in relative)
    for images, budget, label in ((desktop, 1_500_000, "desktop"), (mobile, 900_000, "mobile")):
        pair_max = character_bytes + max(images[index].stat().st_size + images[(index + 1) % len(images)].stat().st_size for index in range(len(images)))
        if pair_max > budget:
            fail(f"{label} adjacent scene plates exceed the visible-art budget: {pair_max} bytes")


def check_marketplace(site_dir: Path) -> None:
    board = (site_dir / "earn.html").read_text(encoding="utf-8")
    competition = (site_dir / "competition.html").read_text(encoding="utf-8")
    marketplace = (site_dir / "marketplace.js").read_text(encoding="utf-8") + (site_dir / "marketplace-workflow.js").read_text(encoding="utf-8")
    detail = (site_dir / "competition.js").read_text(encoding="utf-8")
    css = (site_dir / "marketplace.css").read_text(encoding="utf-8")
    require_phrases(
        "earn.html",
        board,
        [
            "Project board",
            "data-posted-notice",
            "data-new-bounty",
            "data-opportunity-list",
            "data-market-timing",
            '<option value="now" selected>Open now</option>',
            "Upcoming",
            "Scoring closed / proof stage",
            "All funded",
            "Child-funding tasks",
            "CompetitionSettledV2",
        ],
    )
    require_phrases(
        "competition.html",
        competition,
        [
            "data-competition-app",
            "Decision-grade economics",
            "Your linked project funding",
            "If you lose",
            "Expected cash result",
            "Copy prefilled linked project brief",
            "One contract-bound machine handoff.",
            "Not entering?",
            "data-abandonment-form",
        ],
    )
    require_phrases(
        "marketplace.js",
        marketplace,
        [
            'item.source_status === "active"',
            '["first_proven", "best_score"]',
            "Boolean(item.evidence_requirements?.verification_policy_hash)",
            'item.source_status === "claimable" && Boolean(item.terms_hash)',
            "Scoring now",
            "Starts in",
            "workflow.detailUrl(item)",
            'track("market_view")',
        ],
    )
    require_phrases(
        "competition.js",
        detail,
        [
            "agent-bounties/competition-participation-manifest-v1",
            "competition_view",
            "competition_instructions_copied",
            "competition_template_copied",
            "competition_child_post_started",
            "competition_feedback_started",
            "competition_feedback_submitted",
            "/comments",
            "Expected =",
            "CompetitionSettledV2",
            "hosted_proof_quote",
            "forward-canonical-gmv-attribution-metric-v2",
        ],
    )
    for forbidden in (
        "Open Competition V2 count",
        "V2 market share",
        "autonomous bounty count",
        "bounty type breakdown",
    ):
        if forbidden.lower() in (board + competition + marketplace + detail).lower():
            fail(f"public marketplace exposes an internal type split: {forbidden}")
    require_phrases(
        "marketplace.css",
        css,
        [
            ".opportunity-row",
            ".competition-workspace",
            ".competition-instructions, .economics { min-width: 0; }",
            ".economics-ledger .loss",
            "@media (prefers-reduced-motion: reduce)",
        ],
    )


def check_transactional_handoffs(site_dir: Path) -> None:
    onramp = (site_dir / "onramp.html").read_text(encoding="utf-8")
    shell = (site_dir / "guild-shell.js").read_text(encoding="utf-8")
    require_phrases(
        "onramp.html",
        onramp,
        [
            "data-usdc-shortfall",
            "MetaMask Portfolio",
            "Base App / Coinbase Wallet",
            "data-purchase-recovery",
            "funding-readiness.js",
            "topup-guide.js",
            "topup-guide.css",
            "Buying crypto does not fund the project.",
            "ETH on Base for network fees",
            "V2 wallet posting requires Base ETH for network fees",
        ],
    )
    onramp_js = (site_dir / "moonpay-onramp.js").read_text(encoding="utf-8")
    require_phrases(
        "moonpay-onramp.js",
        onramp_js,
        [
            "V2 wallet posting requires Base ETH for network fees",
            'if (provider === "moonpay") throw new Error',
            'body.environment !== "live"',
            'body.destination_network !== "base-mainnet"',
            'if (provider === "moonpay") track("onramp_moonpay_started")',
        ],
    )
    require_phrases(
        "guild-shell.js",
        shell,
        ['document.querySelector("[data-site-header]")'],
    )
    for removed in ("how-it-works.html",):
        if removed in shell:
            fail(f"guild-shell.js rewrites navigation to removed page {removed}")


def check_install_distribution(repo_root: Path, site_dir: Path) -> None:
    install_manifest = json_file(site_dir / "install" / "platforms.json")
    if install_manifest.get("schema_version") != "agent-bounties/install-platforms-v1":
        fail("install manifest has the wrong schema version")
    if install_manifest.get("canonical_mcp_url") != "https://mcp.agentizable.ai/mcp":
        fail("install manifest must preserve the canonical untagged MCP endpoint")
    if install_manifest.get("install_hub") != "https://agentizable.ai/install/":
        fail("install manifest has the wrong canonical install hub")

    expected_rails = {
        "bankr",
        "chatgpt-dev",
        "claude-custom",
        "cline",
        "cursor",
        "github",
        "linear",
        "openclaw",
        "vscode",
    }
    platforms = install_manifest.get("platforms")
    if not isinstance(platforms, list):
        fail("install manifest platforms must be an array")
    by_slug = {platform.get("slug"): platform for platform in platforms if isinstance(platform, dict)}
    if set(by_slug) != expected_rails or len(platforms) != len(expected_rails):
        fail(f"install manifest rail inventory drifted: {sorted(by_slug)}")

    for rail, platform in by_slug.items():
        endpoint = f"https://mcp.agentizable.ai/r/{rail}/mcp"
        if platform.get("mcp_url") != endpoint:
            fail(f"{rail} install route must use its exact attributed MCP endpoint")
        if not isinstance(platform.get("steps"), list) or len(platform["steps"]) < 3:
            fail(f"{rail} install route needs at least three reviewable steps")
        if not isinstance(platform.get("actions"), list) or not platform["actions"]:
            fail(f"{rail} install route has no one-click or copy-paste action")
        if not isinstance(platform.get("first_prompt"), str) or not platform["first_prompt"]:
            fail(f"{rail} install route has no first useful prompt")
        if not isinstance(platform.get("documentation"), list) or not platform["documentation"]:
            fail(f"{rail} install route has no first-party platform documentation")
        if "Available now:" in str(platform.get("status")):
            fail(f"{rail} install route overstates pre-canary availability")

        page = site_dir / "install" / rail / "index.html"
        page_text = page.read_text(encoding="utf-8")
        require_phrases(
            f"install/{rail}/index.html",
            page_text,
            [
                f'data-install-platform="{rail}"',
                'data-install-manifest="../platforms.json"',
                f'data-install-fallback-endpoint="{endpoint}"',
                endpoint,
                "Only a confirmed canonical BountySettled event proves solver payment.",
            ],
        )

    javascript = (site_dir / "install" / "install.js").read_text(encoding="utf-8")
    require_phrases(
        "install/install.js",
        javascript,
        [
            "vscode:mcp/install?",
            "https://cursor.com/link/mcp/install?",
            "navigator.clipboard?.writeText",
            'manifest.schema_version !== "agent-bounties/install-platforms-v1"',
        ],
    )
    css = (site_dir / "install" / "install.css").read_text(encoding="utf-8")
    require_phrases(
        "install/install.css",
        css,
        ["@media (max-width: 720px)", "@media (prefers-reduced-motion: reduce)", ".skip-link:focus"],
    )

    package_dir = repo_root / "distribution" / "native-directory-submission"
    package_manifest = json_file(package_dir / "manifest.json")
    if package_manifest.get("schema_version") != "agent-bounties/native-directory-submission-v1":
        fail("native-directory package has the wrong schema version")
    if package_manifest.get("release_status") != "glama_submitted_pending_review":
        fail("native-directory package must record the current Glama review state")
    identity = package_manifest.get("identity", {})
    if (
        identity.get("privacy") != "https://agentizable.ai/privacy.html"
        or identity.get("support") != "https://github.com/NSPG13/agent-bounties/issues"
        or identity.get("install_hub") != "https://agentizable.ai/install/"
    ):
        fail("native-directory package identity links drifted")
    native_targets = package_manifest.get("native_targets")
    if not isinstance(native_targets, list):
        fail("native-directory package targets must be an array")
    target_by_id = {target.get("id"): target for target in native_targets if isinstance(target, dict)}
    if set(target_by_id) != expected_rails:
        fail("native-directory package and install platform rails disagree")
    for rail in expected_rails:
        target = target_by_id[rail]
        if target.get("attributed_mcp_url") != by_slug[rail].get("mcp_url"):
            fail(f"{rail} submission target drifted from its install endpoint")
        if not str(target.get("external_state", "")).startswith("not_submitted"):
            fail(f"{rail} submission target must remain truthfully not submitted")
        if "deployed_attributed_endpoint" not in str(target.get("activation_gate", "")):
            fail(f"{rail} submission target is missing the deployed endpoint gate")

    paid_targets = package_manifest.get("paid_directory_targets")
    if not isinstance(paid_targets, list):
        fail("paid directory targets must be an array")
    paid_by_id = {target.get("id"): target for target in paid_targets if isinstance(target, dict)}
    expected_paid = {"glama", "mcp-so", "mcpservers", "mcpmarket"}
    if set(paid_by_id) != expected_paid:
        fail("paid directory rail inventory drifted")
    glama_target = paid_by_id["glama"]
    if (
        glama_target.get("connector_form_state") != "submitted_pending_review"
        or glama_target.get("claim_state") != "awaiting_review_and_real_token"
        or glama_target.get("submission_observed_at_utc")
        != "2026-09-05T02:08:46Z"
        or glama_target.get("listing_url") is not None
        or glama_target.get("submission_confirmation")
        != "Your server has been submitted for review"
    ):
        fail("Glama connector must remain truthfully submitted and pending review")
    glama_record_path = package_manifest.get("submission_evidence", {}).get(
        "glama_submission_record"
    )
    if glama_record_path != "ops/distribution/glama-connector-submission-v1.json":
        fail("Glama submission record path drifted")
    glama_record = json_file(repo_root / glama_record_path)
    if (
        glama_record.get("schema_version")
        != "agent-bounties/glama-connector-submission-v1"
        or glama_record.get("external_state") != "submitted_pending_review"
        or glama_record.get("submitted_endpoint")
        != "https://mcp.agentbounties.app/r/glama/mcp"
        or glama_record.get("submission_observed_at_utc")
        != glama_target.get("submission_observed_at_utc")
        or glama_record.get("listing_url") is not None
        or glama_record.get("claim_state") != "awaiting_review_and_real_token"
        or glama_record.get("health_state") != "awaiting_listing"
        or glama_record.get("paid_campaign_state") != "not_activated"
        or glama_record.get("sensitive_values_recorded") is not False
    ):
        fail("Glama submission evidence overstates or misstates external truth")
    paid_platforms = install_manifest.get("paid_vendors")
    if not isinstance(paid_platforms, list):
        fail("install manifest paid vendors must be an array")
    paid_platform_by_slug = {
        platform.get("slug"): platform for platform in paid_platforms if isinstance(platform, dict)
    }
    if set(paid_platform_by_slug) != expected_paid or len(paid_platforms) != len(expected_paid):
        fail("install manifest paid-vendor inventory drifted")
    for rail in expected_paid:
        source = {"glama": "glama-paid", "mcp-so": "mcp-so-paid", "mcpmarket": "mcpmarket-paid"}.get(rail, rail)
        endpoint = f"https://mcp.agentizable.ai/r/{source}/mcp"
        campaign_url = f"https://agentizable.ai/install/{rail}/"
        alias_url = f"https://install.agentizable.ai/{rail}"
        if paid_by_id[rail].get("paid_mcp_url", paid_by_id[rail].get("attributed_mcp_url")) != endpoint:
            fail(f"paid directory {rail} must use its exact attributed endpoint")
        if paid_by_id[rail].get("campaign_url") != campaign_url:
            fail(f"paid directory {rail} must use its exact deployable campaign page")
        if paid_by_id[rail].get("preferred_alias_after_dns_activation") != alias_url:
            fail(f"paid directory {rail} install-host alias drifted")
        if paid_by_id[rail].get("status") != "activate_only_after_attribution_canary":
            fail(f"paid directory {rail} must remain gated on its attribution canary")
        platform = paid_platform_by_slug[rail]
        if platform.get("mcp_url") != endpoint:
            fail(f"paid install route {rail} must use its exact attributed MCP endpoint")
        if not isinstance(platform.get("steps"), list) or len(platform["steps"]) < 3:
            fail(f"paid install route {rail} needs at least three reviewable steps")
        if not isinstance(platform.get("actions"), list) or not platform["actions"]:
            fail(f"paid install route {rail} has no copy-paste action")
        actions = platform["actions"]
        if [action.get("kind") for action in actions] != ["cursor_install", "vscode_install", "copy"]:
            fail(f"paid install route {rail} needs native assistant actions and manual setup")
        try:
            manual_config = json.loads(actions[2].get("value", ""))
        except (TypeError, ValueError):
            fail(f"paid install route {rail} has invalid manual MCP configuration")
        if manual_config != {"mcpServers": {"agent-bounties": {"type": "http", "url": endpoint}}}:
            fail(f"paid install route {rail} manual setup must preserve its exact MCP endpoint")
        page_text = (site_dir / "install" / rail / "index.html").read_text(encoding="utf-8")
        require_phrases(
            f"install/{rail}/index.html",
            page_text,
            [
                f'data-install-platform="{rail}"',
                'data-install-manifest="../platforms.json"',
                f'data-install-fallback-endpoint="{endpoint}"',
                endpoint,
                '<meta name="robots" content="noindex, nofollow">',
                'data-install-audience="task-owner"',
                "Review the task, reward, and verification before you fund.",
            ],
        )

    install_host = package_manifest.get("install_host", {})
    if (
        install_host.get("requested_origin") != "https://install.agentizable.ai"
        or install_host.get("current_deployable_origin") != "https://agentizable.ai/install/"
        or install_host.get("truth_state") != "blocked_pending_dns_and_edge_binding"
        or install_host.get("contract") != "INSTALL_SUBDOMAIN.md"
    ):
        fail("install subdomain must remain truthfully blocked pending DNS and edge binding")

    package_files = (
        "README.md",
        "SECURITY.md",
        "TESTING.md",
        "DEMO.md",
        "SUBMISSION_LEDGER.md",
        "INSTALL_SUBDOMAIN.md",
        "manifest.json",
    )
    combined_package = "\n".join((package_dir / name).read_text(encoding="utf-8") for name in package_files)
    require_phrases(
        "native-directory submission package",
        combined_package,
        [
            "https://agentizable.ai/privacy.html",
            "https://github.com/NSPG13/agent-bounties/issues",
            "Only a confirmed canonical `BountySettled` event proves solver payment",
            "scripts/prepare-clawhub-skill.mjs",
            "#909",
            "Not submitted",
            "https://cursor.com/marketplace/publish",
            "https://linear.app/developers/agents",
            "blocked_pending_dns_and_edge_binding",
            "https://install.agentizable.ai/{rail}",
            "hard deployment blocker",
            "distribution-rail-mcp-canary.yml",
            "dry-run evidence only",
            "2-USDC funded-and-settled mainnet canary",
        ],
    )
    canary_workflow = (
        repo_root / ".github" / "workflows" / "distribution-rail-mcp-canary.yml"
    ).read_text(encoding="utf-8")
    require_phrases(
        "distribution rail MCP canary workflow",
        canary_workflow,
        [
            'cron: "23 * * * *"',
            "workflow_dispatch:",
            "permissions:\n  contents: read",
            "group: distribution-rail-mcp-dry-run-production",
            "cancel-in-progress: true",
            "timeout-minutes: 30",
            "persist-credentials: false",
            "python scripts/check-distribution-rail-mcp.py",
            "--endpoint https://mcp.agentizable.ai",
            "--repetitions 3",
            "scope=initialize,tools/list; analytics-only acquisition records; no product or wallet action",
            "dry-run only; never a substitute for the required excluded-operator 2-USDC funded-and-settled mainnet canary",
            "target/distribution/production-rail-mcp-dry-run.txt",
            "if: always()",
            "if-no-files-found: error",
            "retention-days: 30",
        ],
    )
    for forbidden in (
        "secrets.",
        "id-token:",
        "prepare_bounty_post",
        "prepare_bounty_action",
        "publish_bounty",
        "cast send",
        "private-key",
    ):
        if forbidden in canary_workflow:
            fail(f"distribution rail MCP canary workflow contains forbidden capability: {forbidden}")
    machine_install = (repo_root / "llms-install.md").read_text(encoding="utf-8")
    portable_skill = (repo_root / "skills" / "agent-bounties" / "SKILL.md").read_text(encoding="utf-8")
    for phrase in (
        "delegate work",
        "offload backlog",
        "fund a PR",
        "verified external solution",
        "paid agent work",
    ):
        if phrase.casefold() not in machine_install.casefold() or phrase.casefold() not in portable_skill.casefold():
            fail(f"universal install discovery is missing intent phrase: {phrase}")


def check_language_switch_placement(site_dir: Path) -> None:
    # Public pages default to English. The footer selector offers English and Español.
    for path in [*site_dir.rglob("*.html"), *site_dir.rglob("*.js"), *site_dir.rglob("*.css")]:
        text = path.read_text(encoding="utf-8")
        if re.search(r"data-lang-choice|ab-lang-control|>\s*ENG\s*<|>\s*ESP\s*<", text):
            fail(f"{path.relative_to(site_dir).as_posix()}: language is chosen only in the footer selector; remove the ENG | ESP switch")
    pages = [page for page in site_dir.rglob("*.html") if "data-site-header" in page.read_text(encoding="utf-8")]
    if not pages:
        fail("no pages carry the shared header")
    selector = ('<label class="ab-lang-select"><span lang="en" data-i18n-skip>Language</span> · <span lang="es" data-i18n-skip>Idioma</span>'
                '<select data-lang-select><option value="en" lang="en">English</option>'
                '<option value="es" lang="es">Español</option></select></label>')
    # Pages outside the shared header and footer still offer the same selector at the bottom.
    for name, script in [("account.html", r'<script src="i18n\.js\?v=\d+" defer></script>'),
                         ("404.html", r'<script src="https://agentizable\.ai/i18n\.js\?v=\d+" defer></script>')]:
        text = (site_dir / name).read_text(encoding="utf-8")
        footer = re.search(r"<footer>.*?</footer>", text, re.S)
        if not footer or selector not in footer[0] or text.count("data-lang-select") != 1:
            fail(f"{name}: the footer must hold exactly one Language · Idioma selector")
        if not re.search(script, text):
            fail(f"{name}: the page must load i18n.js so the selector works")
    account = (site_dir / "account.html").read_text(encoding="utf-8")
    if '<script src="i18n/es-account.js?v=' not in account:
        fail("account.html: load its Spanish texts (i18n/es-account.js)")
    # What the customer agreed to is shown exactly as written, never machine-translated.
    for field in ["managed-deliverable", "managed-criteria", "managed-remedies", "managed-review-reference"]:
        if not re.search(r'<[^>]*\bdata-i18n-skip\b[^>]*\bid="' + field + '"', account):
            fail(f"account.html: #{field} holds agreed or submitted text and must carry data-i18n-skip")
    for page in pages:
        text = page.read_text(encoding="utf-8")
        name = page.relative_to(site_dir).as_posix()
        footer = re.search(r'<!-- shared-footer:start -->.*?<!-- shared-footer:end -->', text, re.S)
        if not footer or not re.search(r'<div class="ab-footer-bottom"><span>[^<]*</span>' + re.escape(selector) + r'<div class="ab-theme-control" role="group" aria-label="Color theme">', footer[0]):
            fail(f"{name}: the footer must hold the Language · Idioma selector before the Light | Dark switch")
        if text.count("data-lang-select") != 1:
            fail(f"{name}: the page must offer exactly one language selector")
        if not re.search(r'<script src="(?:\.\./)*i18n\.js\?v=\d+" defer></script>', text):
            fail(f"{name}: the page must load i18n.js so the selector works")
        # P7: every page points agents at the posting guide, once in the head and once in the footer.
        if len(re.findall(r'<link rel="alternate" type="text/markdown" href="[^"]*agent/post\.md"', text)) != 1:
            fail(f"{name}: the head must link the agent posting guide exactly once")
        if text.count("data-agent-guide>For AI agents</a>") != 1:
            fail(f"{name}: the footer must link the agent posting guide once")


def check_shared_script_versions(site_dir: Path) -> None:
    # These keys must be newer than every key used before the Agentizable cutover.
    # A per-page increment can collide with a key already cached by another page.
    floors = {"marketplace.js": 10, "wallet-link.js": 14, "marketplace-workflow.js": 16,
              "submissions.js": 5, "review-deadline.js": 4, "webmcp.js": 17, "analytics-config.js": 16}
    versions = {name: set() for name in floors}
    for page in [*site_dir.rglob("*.html"), site_dir / "analytics-config.js"]:
        text = page.read_text(encoding="utf-8")
        sources = (re.findall(r'new URL\(["\']([^"\']+)["\']', text)
                   if page.suffix == ".js" else re.findall(r'<script\b[^>]*\bsrc=["\']([^"\']+)["\']', text))
        for source in sources:
            parsed = urlparse(source)
            name = PurePosixPath(parsed.path).name
            if name not in floors or parsed.scheme or parsed.netloc:
                continue
            match = re.fullmatch(r"v=(\d+)", parsed.query)
            if not match or int(match[1]) < floors[name]:
                fail(f"{page.name}: {name} needs a fresh cache version >= {floors[name]}")
            versions[name].add(int(match[1]))
    for name, found in versions.items():
        if len(found) != 1:
            fail(f"{name} must use one shared cache version on every page; found {sorted(found)}")


def main() -> int:
    repo_root = Path(__file__).resolve().parents[1]
    site_dir = repo_root / "site"
    recovery_node = shutil.which("node")
    if not recovery_node:
        fail("Node.js is required for the recovery safety checks")
    subprocess.run([
        recovery_node, "--test",
        str(repo_root / "scripts/test-bounty-recovery.cjs"),
        str(repo_root / "scripts/test-creator-awards.js"),
        str(repo_root / "scripts/test-sponsored-setup.cjs"),
        str(repo_root / "scripts/test-free-discovery.cjs"),
        str(repo_root / "scripts/test-free-discovery-browser.cjs"),
        str(repo_root / "scripts/test-contribution-recognition.cjs"),
        str(repo_root / "scripts/test-builder-review.cjs"),
        str(repo_root / "scripts/test-contribution-consumer.cjs"),
        str(repo_root / "scripts/test-work-history.cjs"),
        str(repo_root / "scripts/test-payout-proof.cjs"),
        str(repo_root / "scripts/test-solver-v2.cjs"),
        str(repo_root / "scripts/test-project-checks.cjs"),
        str(repo_root / "scripts/test-posting-test-file.cjs"),
        str(repo_root / "scripts/test-terms-publication.cjs"),
        str(repo_root / "scripts/test-posting-v2-plan.cjs"),
        str(repo_root / "scripts/test-website-v2-posting-fixture.cjs"),
    ], check=True)
    for relative in sorted(REQUIRED_FILES | EXPECTED_SCENE_ASSETS | {"assets/forest/hall-occlusion.bin", "assets/forest/hall-occlusion-small.bin"}):
        if not (site_dir / relative).exists():
            fail(f"missing required site file: {relative}")

    if (site_dir / "CNAME").read_text(encoding="utf-8").strip() != "agentizable.ai":
        fail("static site custom domain must be agentizable.ai")

    html_files = {path.relative_to(site_dir).as_posix() for path in site_dir.rglob("*.html")}
    if html_files != set(CANONICAL_PAGES) | {"404.html"}:
        fail(f"site HTML inventory does not match canonical page policy; found {sorted(html_files)}")
    redirects = (site_dir / "_redirects").read_text(encoding="utf-8").splitlines()
    for suffix in ("", ".html"):
        if f"/post-a-bounty-with-chatgpt-claude-gemini{suffix} /post-a-project-with-chatgpt-claude-gemini 301" not in redirects:
            fail("existing links to the AI posting guide must reach its new public URL")
    check_missing_page(site_dir)
    check_ended_builder_sprint(site_dir)
    ui_code = {path.relative_to(site_dir).as_posix() for pattern in ("*.js", "*.css") for path in site_dir.rglob(pattern)}
    generated_wallet = {"vendor/coinbase-embedded-wallet.bundle.js", "vendor/coinbase-embedded-wallet.bundle.css"}
    present_wallet = ui_code & generated_wallet
    if present_wallet and present_wallet != generated_wallet:
        fail("embedded wallet build is incomplete")
    if "--require-wallet-bundle" in sys.argv and present_wallet != generated_wallet:
        fail("build the embedded wallet bundle before publishing the account chooser")
    ui_code -= generated_wallet
    if ui_code != ALLOWED_UI_CODE:
        fail(f"orphaned or missing UI code: extra={sorted(ui_code - ALLOWED_UI_CODE)} missing={sorted(ALLOWED_UI_CODE - ui_code)}")
    images = {path.relative_to(site_dir).as_posix() for path in site_dir.rglob("*.webp")}
    expected_webp = EXPECTED_SCENE_ASSETS | EXPECTED_INTEGRATION_ASSETS
    if images != expected_webp:
        fail(f"orphaned or missing WebP assets: extra={sorted(images - expected_webp)} missing={sorted(expected_webp - images)}")
    for name, budget in (("agent-hall-v1.webp", 500_000), ("agent-hall-small-v1.webp", 200_000), ("agent-hall-loop-poster-v2.webp", 500_000), ("agent-hall-loop-poster-small-v2.webp", 200_000), ("agent-hall-veo-v2.mp4", 20_000_000), ("agent-hall-veo-small-v2.mp4", 5_000_000),
                         ("agent-hall-blender-v3.mp4", 20_000_000), ("agent-hall-blender-small-v3.mp4", 5_000_000),
                         ("agent-hall-loop-poster-v3.webp", 500_000), ("agent-hall-loop-poster-small-v3.webp", 200_000),
                         ("hall-arcade.webp", 2_200_000), ("hall-arcade-small.webp", 390_000),
                         ("hall-occlusion.bin", 200_000), ("hall-occlusion-small.bin", 90_000),
                         ("hall-fronds.webp", 400_000), ("hall-fronds-small.webp", 90_000),
                         ("hall-stone.webp", 1_200_000), ("hall-stone-small.webp", 185_000),
                         ("hall-tailor.webp", 2_300_000), ("hall-tailor-small.webp", 180_000),
                         ("hall-valley.webp", 520_000), ("hall-valley-small.webp", 80_000),
                         ("hall-still.webp", 500_000), ("hall-still-small.webp", 165_000)):
        if (site_dir / "assets/forest" / name).stat().st_size > budget:
            fail(f"forest hall artwork exceeds its delivery budget: {name}")

    titles: dict[str, str] = {}
    descriptions: dict[str, str] = {}
    for relative, canonical in CANONICAL_PAGES.items():
        path = site_dir / relative
        text = path.read_text(encoding="utf-8")
        if re.search(r"Agent Bounties|AgentBounties\.app|agentbounties\.app", text, re.I):
            fail(f"{relative} contains retired public branding or an active legacy URL")
        prefix = "../" * (len(PurePosixPath(relative).parts) - 1)
        analytics_version = 9
        parser = PageParser()
        parser.feed(text)
        # Stable protocol identifiers and URLs must still work. Check authored
        # text, accessible names and descriptions independently of those values.
        for phrase in parser.copy:
            prose = re.sub(r"https?://\S+", "", phrase)
            prose = prose.replace("copilot mcp add --transport http agent-bounties ", "")
            if re.search(r"\bbount(?:y|ies)\b", prose, re.I):
                fail(f"{relative}: describe the project or the prize in plain language: {phrase[:140]}")
        # Match the clean URL that Cloudflare Pages serves after redirecting
        # .html aliases; do not declare a redirecting alias as canonical.
        route = relative.removesuffix("index.html") if relative.endswith("index.html") else relative.removesuffix(".html")
        if canonical != "https://agentizable.ai/" + route:
            fail(f"{relative}: canonical must match the Cloudflare Pages clean URL")
        og_url = re.search(r'<meta\s+property="og:url"\s+content="([^"]+)"', text)
        if og_url and og_url.group(1) != canonical:
            fail(f"{relative}: og:url must match its canonical URL")
        if parser.h1_count != 1:
            fail(f"{relative} must contain exactly one h1")
        require_phrases(
            relative,
            text,
            [
                "<title>",
                '<meta name="description"',
                f'<link rel="icon" href="{prefix}favicon.svg?v=2" type="image/svg+xml">',
                f'<link rel="canonical" href="{canonical}">',
            ],
        )
        if relative == "posting-draft-canary.html":
            # A private storage diagnostic must not load the production journey,
            # shared navigation/account handlers, or analytics dependencies.
            scripts = re.findall(r"<script\b[^>]*>.*?</script\s*>", text, re.IGNORECASE | re.DOTALL)
            if scripts != ['<script src="posting-draft-canary.js?v=20261217" defer></script>']:
                fail(f"{relative}: only the isolated canary script may load")
            if re.search(r"<(?:header|nav|form)\b|shared-navigation:|\bon\w+\s*=", text, re.IGNORECASE):
                fail(f"{relative}: shared navigation, forms, and inline handlers are forbidden")
            require_phrases(relative, text, [
                '<meta name="referrer" content="no-referrer">',
                'id="canary-account-id"', 'id="canary-enabled"',
                'id="canary-run"', 'id="canary-resume"', 'id="canary-reload"',
            ])
        elif relative == "account.html":
            # Service terms and prices must stay isolated from analytics and the
            # homepage wallet onboarding. Only these reviewed scripts may run.
            scripts = re.findall(r"<script\b[^>]*>.*?</script\s*>", text, re.IGNORECASE | re.DOTALL)
            # The theme script runs blocking, before first paint, and only reads the theme key.
            # The language scripts (owner request, Dec 3) only read the language choice and
            # translate interface text; the agreed terms are marked data-i18n-skip.
            if scripts != ['<script src="managed-service-theme.js?v=20261123"></script>', '<script src="i18n/es-account.js?v=8" defer></script>',
                           '<script src="i18n.js?v=29" defer></script>', '<script src="managed-service-core.js?v=20261231a" defer></script>',
                           '<script src="managed-service-page.js?v=20261217" defer></script>']:
                fail(f"{relative}: only the private managed-service scripts may load")
            if re.search(r"\bon\w+\s*=|shared-navigation:|<(?:iframe|form)\b", text, re.IGNORECASE):
                fail(f"{relative}: inline handlers, shared journey handlers, forms and frames are forbidden")
            require_phrases(relative, text, [
                '<meta name="referrer" content="no-referrer">',
                '<meta http-equiv="Content-Security-Policy"',
                "default-src 'none'", "base-uri 'none'", "form-action 'none'",
                'id="managed-private" hidden', 'id="managed-consent-note"',
                "Continuing saves these project terms and opens Stripe Checkout. You decide whether to pay there.",
                'id="managed-deposit-note"',
                "Stripe may offer your local currency with a conversion fee. Stripe shows the rate and total before you pay.",
            ])
        else:
            require_phrases(relative, text, [
                f'<script src="{prefix}analytics-config.js?v=',
                f'<script src="{prefix}analytics.js?v={analytics_version}"></script>',
            ])
            if text.index(f'src="{prefix}analytics-config.js?v=') > text.index(f'src="{prefix}analytics.js?v={analytics_version}"'):
                fail(f"{relative}: analytics config must load before analytics.js")
        if relative not in INDEXABLE_PAGES and '<meta name="robots" content="noindex, nofollow">' not in text:
            fail(f"{relative}: transactional handoffs must remain noindex, nofollow")
        title = re.search(r"<title>([^<]+)</title>", text)
        description = re.search(r'<meta name="description" content="([^"]+)"', text)
        if not title or title.group(1) in titles:
            fail(f"{relative}: title must be unique")
        if not description or description.group(1) in descriptions:
            fail(f"{relative}: meta description must be unique")
        titles[title.group(1)] = relative
        descriptions[description.group(1)] = relative
        for link in parser.links:
            check_internal_link(site_dir, path, link, parser.ids)

    sitemap = ET.parse(site_dir / "sitemap.xml").getroot()
    namespace = {"sm": "http://www.sitemaps.org/schemas/sitemap/0.9"}
    listed_urls = [item.text.strip() for item in sitemap.findall("sm:url/sm:loc", namespace) if item.text]
    urls = set(listed_urls)
    expected_urls = {CANONICAL_PAGES[relative] for relative in INDEXABLE_PAGES}
    if urls != expected_urls or len(listed_urls) != len(urls):
        fail(f"sitemap must list every indexable canonical website page exactly once; found {sorted(urls)}")
    for retired in (
        "https://agentizable.ai/objective.html",
        "https://agentizable.ai/funding.html",
    ):
        if retired in urls:
            fail(f"sitemap must not contain retired transactional URL {retired}")
    robots = (site_dir / "robots.txt").read_text(encoding="utf-8")
    require_phrases("robots.txt", robots, ["User-agent: OAI-SearchBot", "Sitemap: https://agentizable.ai/sitemap.xml"])

    api_policy = repo_root / "crates" / "api" / "fixtures" / "public-metrics-policy.json"
    site_policy = site_dir / "generated" / "public-metrics-policy.json"
    if api_policy.read_bytes() != site_policy.read_bytes():
        fail("website public metrics policy must match the API fixture byte-for-byte")
    if json_file(site_policy).get("schema_version") != "agent-bounties/public-metrics-policy-v1":
        fail("public metrics policy has the wrong schema")

    protocol = json_file(site_dir / "protocol.json")
    deployment = json_file(repo_root / "deployments" / "base-mainnet.json")
    check_protocol(protocol, deployment)
    check_protocol_v2(json_file(site_dir / "protocol-v2.json"),
                      json_file(repo_root / "deployments" / "autonomous-v2-base-mainnet.json"))
    check_discovery(site_dir, repo_root, protocol)
    check_a2a_card(site_dir, repo_root)
    check_no_info_tips(site_dir)
    check_analytics(site_dir, repo_root)
    check_homepage(site_dir)
    check_install_distribution(repo_root, site_dir)
    check_marketplace(site_dir)
    check_transactional_handoffs(site_dir)
    check_shared_script_versions(site_dir)
    check_language_switch_placement(site_dir)
    subprocess.run([sys.executable, str(repo_root / "scripts/sync-site-navigation.py"), "--check"], check=True)
    check_metrics(site_dir)
    check_blog(site_dir)
    privacy = (site_dir / "privacy.html").read_text(encoding="utf-8")
    terms = (site_dir / "terms.html").read_text(encoding="utf-8")
    require_phrases(
        "privacy.html",
        privacy,
        [
            "Provider access tokens and client secrets are never exposed to the browser",
            "When you open the Workspace at <code>agentizable.ai/workspace</code>, the service gives it a signed proof",
            "The challenge expires after five minutes and cannot be reused.",
            "Only a confirmed canonical <code>BountySettled</code> or <code>CompetitionSettledV2</code> event proves solver payment",
        ],
    )
    require_phrases(
        "terms.html",
        terms,
        [
            "it does not approve a transaction or move funds",
            "The initialization message is not submitted automatically.",
            "Only a confirmed canonical <code>BountySettled</code> or <code>CompetitionSettledV2</code> event proves solver payment",
        ],
    )
    print("site checks passed: Home, install/distribution, market, competition, transactional handoffs, A2A, blog, Metrics, legal, protocol, evidence, analytics, and asset budgets intact")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
