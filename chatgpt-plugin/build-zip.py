#!/usr/bin/env python3
"""
Builds the ByajBazaar ChatGPT plugin ZIPs for the OpenAI plugin portal (platform.openai.com/plugins → Upload).

  python3 chatgpt-plugin/build-zip.py

dist/byajbazaar-plugin-<version>.zip       — the package as OpenAI documents it (mcp.json declares OAuth under
                                             extensions["com.openai"].auth). Upload this one.
dist/byajbazaar-plugin-<version>-plain.zip — the same, with mcp.json limited to the strict Agent Plugins schema (auth
                                             found by OAuth discovery). Only if the portal rejects the first one.

plugin.json, mcp.json, skills/ and assets/ sit at the ZIP root. Nothing secret is in the package.
"""
from __future__ import annotations

import json
import pathlib
import re
import sys
import zipfile

ROOT = pathlib.Path(__file__).resolve().parent / "byajbazaar"
DIST = pathlib.Path(__file__).resolve().parent / "dist"


def check(manifest: dict) -> None:
    ui = manifest["extensions"]["com.openai"]["interface"]
    problems = []
    if not re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)*", manifest["name"]) or len(manifest["name"]) > 64:
        problems.append("name: lowercase letters, numbers and single hyphens, at most 64")
    for field, limit in (("displayName", 30), ("shortDescription", 30), ("longDescription", 4000), ("developerName", 80)):
        if not ui.get(field) or len(ui[field]) > limit:
            problems.append(f"interface.{field}: required, at most {limit} characters")
    for field in ("websiteURL", "supportURL", "privacyPolicyURL", "termsOfServiceURL"):
        if not str(ui.get(field, "")).startswith("https://"):
            problems.append(f"interface.{field}: HTTPS URL required")
    prompts = ui.get("defaultPrompt", [])
    if len(prompts) > 3 or any(len(p) > 128 or "@" in p for p in prompts) or len(set(prompts)) != len(prompts):
        problems.append("defaultPrompt: up to 3 unique prompts, at most 128 characters, no @mentions")
    if len(manifest.get("keywords", [])) > 25:
        problems.append("keywords: at most 25")
    if len(ui.get("capabilities", [])) > 20 or any(len(c) > 120 for c in ui.get("capabilities", [])):
        problems.append("capabilities: at most 20, 120 characters each")
    for field in ("composerIcon", "logo"):
        if not (ROOT / ui[field]).is_file():
            problems.append(f"interface.{field}: {ui[field]} is missing")
    cases = manifest["extensions"]["com.openai"].get("review", {}).get("test_cases", {})
    if len(cases.get("positive", [])) != 5 or len(cases.get("negative", [])) != 3:
        problems.append("review.test_cases: exactly 5 positive and 3 negative for MCP review")
    onboarding = manifest["extensions"]["com.openai"].get("onboardingSkill")
    if onboarding and not (ROOT / onboarding).is_file():
        problems.append(f"onboardingSkill: {onboarding} is missing")
    for skill in sorted((ROOT / "skills").glob("*/SKILL.md")):
        head = skill.read_text(encoding="utf-8").split("---")
        meta = dict(line.split(":", 1) for line in head[1].strip().splitlines() if ":" in line) if len(head) > 2 else {}
        if meta.get("name", "").strip() != skill.parent.name or not meta.get("description", "").strip():
            problems.append(f"{skill.relative_to(ROOT)}: frontmatter needs name (= folder) and description")
    if problems:
        sys.exit("Package problems:\n- " + "\n- ".join(problems))


def files() -> list[pathlib.Path]:
    wanted = [ROOT / "plugin.json", ROOT / "mcp.json"]
    wanted += sorted(p for p in (ROOT / "skills").rglob("*") if p.is_file())
    wanted += sorted(p for p in (ROOT / "assets").rglob("*") if p.is_file())
    return wanted


def build(path: pathlib.Path, mcp_override: dict | None = None) -> None:
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        for f in files():
            name = f.relative_to(ROOT).as_posix()
            info = zipfile.ZipInfo(name, date_time=(2026, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            data = f.read_bytes()
            if name == "mcp.json" and mcp_override is not None:
                data = (json.dumps(mcp_override, indent=2) + "\n").encode()
            z.writestr(info, data)
    print(f"{path}  ({path.stat().st_size // 1024} KB)")


def main() -> None:
    manifest = json.loads((ROOT / "plugin.json").read_text(encoding="utf-8"))
    mcp = json.loads((ROOT / "mcp.json").read_text(encoding="utf-8"))
    check(manifest)
    DIST.mkdir(exist_ok=True)
    version = manifest["version"]
    build(DIST / f"byajbazaar-plugin-{version}.zip")
    plain = {
        "$schema": mcp["$schema"],
        "mcpServers": {
            name: {k: v for k, v in server.items() if k in ("type", "url")}
            for name, server in mcp["mcpServers"].items()
        },
    }
    build(DIST / f"byajbazaar-plugin-{version}-plain.zip", plain)


if __name__ == "__main__":
    main()
