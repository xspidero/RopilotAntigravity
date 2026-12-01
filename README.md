# RopilotAntigravity

[![CI](https://img.shields.io/github/actions/workflow/status/xspidero/RopilotAntigravity/ci.yml?branch=main&style=flat-square)](https://github.com/xspidero/RopilotAntigravity/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/xspidero/RopilotAntigravity?style=flat-square)](https://github.com/xspidero/RopilotAntigravity/releases)
[![Downloads](https://img.shields.io/github/downloads/xspidero/RopilotAntigravity/total?style=flat-square)](https://github.com/xspidero/RopilotAntigravity/releases)
[![Platforms](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-0078D6?style=flat-square)](#install)
[![License: MIT](https://img.shields.io/badge/license-MIT-green?style=flat-square)](LICENSE)

Add **Google Antigravity (`agy`)** as a native, independent AI provider inside **Ropilot Studio (`v1.3.3+`)** alongside **ChatGPT Codex**, **Claude**, and **Ropilot Credits** — while preserving all native Roblox Studio MCP tools, script diffs, viewport screenshots, playtesting, conversations, and Ropilot Actions.

## Features

- **Independent Google Antigravity Provider:**
  - Appears as its own card on the **Choose your AI provider** / **Log in to your provider** onboarding screens.
  - Appears as its own **Antigravity** tab under **My subscription** in the composer model picker (`agy:gemini-4-hydrogen`, plus dynamic model & reasoning effort discovery from `agy models`).
  - Live Antigravity quota pill & popover (`agy -p /usage --output-format json`) with automatic post-turn refresh.
- **Preserves Every Existing Provider & Ropilot Feature:**
  - **ChatGPT Codex**, **Claude** (redirected to `claude-real` so Ropilot's Claude updater never overwrites the bridge), and **Ropilot Credits** continue working unchanged.
  - **Ropilot API key validation preserved** so native Ropilot cloud sync and **Ropilot Actions** stay active.
  - **Native Roblox Studio MCP pass-through** via `ropilot-mcp-router` to `ropilot-infra-helper` — keeping inline script diffs, Studio viewport screenshots, Blender renders, Playtest panels, and `Thought for Ns` / `Worked for Ns` folding intact.
- **Security & Update-Safe:**
  - Preserves Electron `contextIsolation`, `nodeIntegration: false`, `will-navigate` (restricting `file:` strictly to the bundled `src/` directory), `setWindowOpenHandler`, `Content-Security-Policy`, and `local-api-auth`.
  - Keeps `checkAppUpdate` enabled and warns you before installing an upstream Ropilot Studio update (which overwrites `app.asar` until you re-run the installer).
- **Safe Backup & Clean Uninstall:**
  - Automatically saves a SHA-256 verified stock backup (`app.asar.bak` + `app.asar.bak.meta.json`) before modifying `app.asar`.
  - Uninstalling restores `app.asar.bak`, restores `claude-real`, and restores Antigravity's original `mcp_config.json` entry.

## Architecture

```mermaid
flowchart LR
    UI["Ropilot Studio UI (app.asar)"] -->|WebSocket| Infra["ropilot-infra"]
    Infra -->|stream-json| Bridge["claude bridge (src/bridge.rs)"]
    Bridge -->|Claude model| RealClaude["claude-real"]
    Bridge -->|Antigravity model| Agy["agy CLI"]
    Agy -->|MCP| Router["ropilot-mcp-router (src/router.rs)"]
    Router -->|pass-through| RopilotMCP["ropilot-infra-helper (Native Ropilot Actions & Studio MCP)"]
```

## Requirements

- **Ropilot Studio** (`v1.3.3+`) installed and signed in with your Ropilot account
- **Google Antigravity CLI** (`agy` / `agy.exe`) installed and signed in
- **Node.js** (v18+) and **npm**
- **Rust** (`rustc` 2021 edition) when building from source (on Windows without Visual Studio Build Tools, `install.ps1` automatically falls back to `stable-x86_64-pc-windows-gnu`), **or** pass `-ReleaseBaseUrl` to download verified release binaries

## Install

### Windows (PowerShell)

```powershell
git clone https://github.com/xspidero/RopilotAntigravity.git
cd RopilotAntigravity
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

If Rust is not installed, `install.ps1` automatically downloads SHA-256 verified binaries from the latest [GitHub Release](https://github.com/xspidero/RopilotAntigravity/releases/latest) (or you can force source/release with `-FromSource` or `-ReleaseBaseUrl`).

### macOS / Linux

```bash
git clone https://github.com/xspidero/RopilotAntigravity.git
cd RopilotAntigravity
chmod +x install.sh uninstall.sh
./install.sh
```

## Updating After a Ropilot Studio Update

Ropilot Studio updates overwrite `resources/app.asar`. When notified of an update and after updating Ropilot Studio, re-run `install.ps1` (Windows) or `./install.sh` (macOS/Linux) to re-apply the integration against the new `app.asar` (refreshing `app.asar.bak` automatically).

## Uninstall / Rollback

### Windows

```powershell
powershell -ExecutionPolicy Bypass -File .\uninstall.ps1
```

### macOS / Linux

```bash
./uninstall.sh
```

## Running Tests

```bash
npm install
npm test
```

## Credits & License

- **Ropilot Studio** by the Ropilot team ([ropilot.ai](https://ropilot.ai)).
- Built upon [RopilotGemini](https://github.com/xDTaraZz/RopilotGemini) by **xDTaraZ** (MIT License), expanded for Ropilot Studio `v1.3.3+` with independent Antigravity provider onboarding/selection UI, strict Electron security preservation, Ropilot Actions API-key preservation, `%LOCALAPPDATA%\agy\bin` discovery, inlined `main.min.js` protection, and automated Windows GNU fallback builds.
- Licensed under the [MIT License](LICENSE).
