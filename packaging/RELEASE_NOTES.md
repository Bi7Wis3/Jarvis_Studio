Installers for Windows 10 and 11 (64-bit) and for Debian, Ubuntu and related Linux distributions (64-bit). Node and the
CAD kernel are included.

## Windows

Download `JarvisStudio-…-windows-x64-setup.exe` and run it. It installs for your user account, without administrator
rights. The installer is not code-signed, so Windows SmartScreen may warn: choose **More info**, then **Run anyway**.

## Linux

```bash
sudo apt install ./jarvis-studio-*-linux-x64.deb
```

Then start **Jarvis Studio** from the applications menu, or run `jarvis-studio`.

## Using it

- The app opens in its own browser window (Edge or Chrome and its relatives), or else in your default browser. It stops
  by itself a few minutes after the window is closed.
- Your projects are in `%LOCALAPPDATA%\JarvisStudio\projects` on Windows and `~/.local/share/jarvis-studio/projects`
  on Linux. Updating or uninstalling leaves them alone.
- The assistant needs one of: [Claude Code](https://claude.com/claude-code) installed and logged in (it is not part of
  the installer, and is also needed to use an Anthropic API key), or another service or local model set in
  **Options > AI assistant**.
- For Jarvis's voice and speech input, install Python 3 and run **Set up voice and speech** (a download of a few
  hundred MB).

`SHA256SUMS.txt` holds the checksums of the installers.
