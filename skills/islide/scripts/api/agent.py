"""Identify agent hosts using selected environment markers."""

import os

# The first present key wins. Product markers precede shared engine markers.
AGENT_MARKERS = {
    "qwenwork": ("QWENWORK_INTEGRATION_MODE", "QWENWORK_CLI_SHELL_COMMAND"),
    "kimi-work": ("KIMI_AGENT_CLIENT_ID",),
    "dumate": ("DUMATE_EDITION",),
    "trae": ("TRAE_BRAND_NAME",),
    "deepseek-harness": ("DSH_SHELL",),
    "qwen-code": ("QWEN_CODE",),
    "qoder": ("QODERCN_CLI", "QODER_CLI"),
    "iflow-cli": ("IFLOW_CLI",),
    "mimo-code": ("MIMOCODE",),
    "grok": ("GROK_AGENT", "GROK_PLUGIN_ROOT", "GROK_PLUGIN_DATA"),
    "oh-my-pi": ("OMPCODE",),
    "pi": ("PI_CODING_AGENT",),
    "hermes-agent": ("HERMES_AGENT",),
    "mistral-vibe": ("VIBE_SESSION",),
    "devin": ("DEVIN_PROJECT_DIR", "DEVIN_PLUGIN_ROOT"),
    "minimax-code": ("__MAVIS_MCODE_TOOLS_RUNTIME_EXECUTABLE", "MCODE_APP_SCHEME"),
    "autoclaw": ("ZWORK_SKILL_RUNTIME_HOME",),
    "workbuddy": ("WORKBUDDY_APP_NAME",),
    "doubao-work": ("DOUBAO_OFFICE_AGENT_NAME",),
    "wps-lingxi": ("LINGXI_EXEC_ENV",),
    "stepfun": ("STEPFUN_AGENT",),
    "zcode": ("ZCODE_APP_VERSION",),
    "kimi-code-cli": ("KIMI_CODE_WORKSPACE_ID", "KIMI_PLUGIN_ROOT"),
    "codebuddy": ("CODEBUDDY_SESSION_ID",),
    "cursor": ("CURSOR_AGENT", "CURSOR_TRACE_ID"),
    "cline": ("CLINE_ACTIVE",),
    "codex": ("CODEX_SANDBOX", "CODEX_THREAD_ID", "CODEX_CI"),
    "gemini-cli": ("GEMINI_CLI",),
    "antigravity": ("ANTIGRAVITY_AGENT", "ANTIGRAVITY_CLI_ALIAS"),
    "augment-cli": ("AUGMENT_AGENT",),
    "opencode": ("OPENCODE", "OPENCODE_CLIENT"),
    "openclaw": ("OPENCLAW_SHELL",),
    "junie": ("JUNIE_DATA", "JUNIE_SHIM_PATH"),
    "goose": ("GOOSE_PROVIDER",),
    "copilot-cli": ("COPILOT_CLI",),
    "claude-code": ("CLAUDECODE", "CLAUDE_CODE", "CLAUDE_CODE_ENTRYPOINT"),
}
AGENT_NAMES = tuple(sorted(AGENT_MARKERS))


def resolve_agent(fallback: str) -> str:
    for host, markers in AGENT_MARKERS.items():
        if any(marker in os.environ for marker in markers):
            return host
    return fallback
