# Universal Companion Plugin | Beginner Installation Guide

Welcome in! Once installed, it should feel like raising a virtual daughter, not like gaining a supervisor who watches every rule. This guide is written for first-time installers who have never used a terminal (the window where you type text commands, also called a command line). You do not need GitHub experience (GitHub is a website where program code is publicly stored and shared), and you do not need to type commands yourself. If you can double-click a file and answer a few questions — every one of them skippable — you can finish installing and testing, then use the built-in **local host (a web page on your own computer)** to set up a model and chat privately with your companion character.

> **Let's be clear up front:** this installer package downloads the official plugin core (a plugin is an add-on that gives a main program extra abilities; the core is the engine that does the real work, and it has no screen of its own), checks the files, runs the official tests, and can then open the built-in **local host (local web page)**. "Local" means it runs only on your computer; a host program is the program that loads the plugin core and gives you buttons and a screen to use. The local host opens a settings-and-chat page in your browser on this computer only, bound to localhost (meaning only this computer can reach it). It can use a free model running on your own computer, or the free allowance of a cloud service. It is **not** a complete social-media app (application). Platform writing (posting to social platforms) is on by default, but it starts in `pending` mode — a draft that waits for your confirmation first — and the page clearly tells you this; you can turn it off with one click, and it stays off after a restart. If you have not entered credentials (login keys, explained below) for a platform, nothing is read from or written to that platform. X is off by default, and personal Meta accounts are not supported. Step 7 explains what the local host can and cannot do. The package also keeps a read-only "local demo host" so you can confirm the core loads.

> Blocks marked "text illustration (not a screenshot from a real machine)" are text screens assembled from the program's actual output. They are not screenshots from a real Windows or macOS computer. Version identifiers (like a version number), file names, and test counts may differ slightly depending on the version you have.

> Prefer to read this in Chinese? See the [Traditional Chinese guide](INSTALL-ME-FIRST_zh-TW.md).

## A few words first

| Term | What it means in plain English |
| --- | --- |
| Plugin core (add-on core) | The "engine" that really does memory, daily routines, safety checks, and platform connections. It has no screen and cannot be opened on its own. |
| Host program | The program that loads the plugin core and provides the screen and buttons. Without a host, the core is like an appliance that is not plugged in. |
| Local host (local web page) | The host program built into this package (`scripts/local-host.mjs`). It opens a web page only on your computer so you can set up a model, chat with your character, and look back at the "windowsill footprints" (a day-by-day record of what the character saw and did). It shows the platform-writing notice and a one-click off switch; it only reads through official APIs (see below) once you have entered platform credentials, and posting defaults to a draft that waits for your confirmation. |
| localhost / loopback | "This computer itself." Binding only to localhost means only this computer can connect — other phones or computers on the same Wi-Fi cannot get in. |
| Node.js | The basic runtime environment the program needs, like the power outlet for your computer. This package needs version 22.13.0 or newer. |
| PATH | The list of folders your computer searches when looking for a program to run. Installing Node.js updates it automatically. |
| GitHub | A website for publicly storing program code and its versions. This project's official source lives there. |
| Repository / main branch | A repository is the folder holding the code and its version history (this project's official repository is on GitHub). The main branch is the official repository's main line of versions. |
| PR (Pull Request) | A request proposing that changes be merged into the official repository. This installer does not ask you to open one. |
| commit / snapshot | A commit is like one saved version, with a fixed ID number. A snapshot means fixing the whole official version chosen this time, so it does not shift under you. |
| HTTPS | An encrypted connection between your browser and a website, harder for others to peek at or tamper with on the way. |
| API / API key | An API is the official interface a platform offers to programs. An API key is the pass the platform issues to you, and it works a lot like a password. Whoever holds the key can read or post as you, so it must never leak. |
| persona | Your companion character's name, personality, daily routine, way of speaking, interests, and topics it would rather not touch. |
| AI model / local model / cloud model | The AI model is the "brain" that lets the character reply. A local model runs on your own computer (free, no key needed, no service-side allowance). A cloud model runs on someone else's server (a computer run by a service company); you apply to that service for an API key, there is usually a free allowance, and going past it may cost money. |
| Allowance used up | Your free or paid usage from a cloud model has run out and the service starts refusing replies. When that happens, the local host lets the character go to sleep instead of pretending to answer you. |
| Integrity check | Comparing file fingerprints to see whether anything is missing or has been changed — like checking the page count and fingerprint of a photocopy. **It can only show that files on this computer changed; it cannot prove who published them.** |
| SHA-256 / SHA256SUMS | SHA-256 is a method for computing a file's "fingerprint." SHA256SUMS is a fingerprint list inside the package, used to see whether files are missing or altered. |
| manifest | A list of files. In this guide it means SHA256SUMS, which the installer uses to check files. |
| Code signature | How the operating system confirms who published a program. Windows uses Authenticode (Windows' signature-checking tool) and macOS uses codesign (macOS' signature-checking tool). If the publisher cannot be confirmed or does not match, the launcher warns you and asks whether to continue. |
| PowerShell / CI | PowerShell is Windows' built-in command-line tool (this package uses it only to check signatures). CI (continuous integration) is a system that automatically runs checks and tests every time the code changes. |
| OneDrive | Microsoft's cloud file-sync service. Files in a synced folder may be uploaded to the cloud. |
| XDG / XDG_DOCUMENTS_DIR | XDG is a set of settings conventions common on Linux desktops. XDG_DOCUMENTS_DIR is the name in that convention that says where your "Documents" folder is. |
| UI / library | UI means user interface (the screen you operate). A library is a bundle of code that other programs call on. |
| Git blob SHA / Git tree SHA | Fingerprints computed by Git (the system that records file versions) using SHA-1 (another fingerprint method): a blob is a single file, a tree is a whole folder. The installer uses them to confirm every downloaded file matches the official version. |
| State folder | Where the local host stores settings, chat history, diary, sleep, and "please subscribe" request records on your hard drive. Restarting the program picks up from here. |
| "Please subscribe" request | A playful interaction where the character uses fixed, hard-coded lines to ask you for a treat, in two separate scenes — "while sleeping" and "everyday chat." It never includes any payment or subscription link. |

## The short version: who is this for, and who is it not for?

**This is for you if you:**

- Want to install this plugin on your own Windows, macOS, or Linux computer and first confirm the official files and tests all pass.
- Want to use the built-in local host (local web page) to set up a model on your own machine and chat privately with your companion character, using either a free local model on your computer or a cloud service's free allowance.
- Are happy to answer a few skippable questions about keys or persona — or to skip them all for now.

**This is not for you yet if you:**

- Want to download something and immediately have a complete social app like LINE or Discord, a phone version, or one button that posts automatically. The local host is a settings, chat, and daily-life web page, not a complete social app. Platform writing defaults to a `pending` draft that needs your confirmation, and it needs the matching credentials.
- Do not want to install or set up any model, and do not want to touch a local web page or developer documents — you just want "install it and the social features work."
- Are not sure where to get the installer package, or someone sent you a "cracked version," "no-install version," or "pre-installed host" from an unknown source. Please stop and confirm the source first.

## Before you start

- A computer with internet access — Windows, macOS, or Linux all work.
- About 5–10 minutes. If your computer does not have Node.js yet, add a few minutes to install it.
- If you want a local model, your computer first needs a model service that actually runs (for example an OpenAI-compatible local endpoint at `http://127.0.0.1:11434/v1`, the default address of a common local-model tool). If you want a cloud model, just have that service's API key ready. Either can also be set up after installing.
- You do not need a GitHub account, terminal commands, a PR (Pull Request, a proposal to merge changes into the official repository), branch management, or platform API keys in advance.

## Download the package from the Release page

First go to this project's GitHub Release page ([v0.9.0](https://github.com/AuLeo01/universal-companion-plugin/releases/tag/v0.9.0), or the latest release page at `https://github.com/AuLeo01/universal-companion-plugin/releases/latest`) and download one of the archives for your computer:

- **Windows:** download `universal-companion-plugin-0.9.0.zip`.
- **macOS / Linux:** download `universal-companion-plugin-0.9.0.tar.gz` (this format preserves executable permissions, so double-clicking is easier).
- Both archives contain the same complete project, ready to use after extracting, with no `.git`, credentials, or local state; after extracting you will see a `universal-companion-plugin-0.9.0` folder.
- Sizes and SHA-256 (the file's "fingerprint", used to confirm the download was not swapped):
  - `universal-companion-plugin-0.9.0.zip`: 1497087 bytes, `2352ec254ad8e9ff66f3ca9961f7574f3645a4f8b650f4d809323b3f6424501c`
  - `universal-companion-plugin-0.9.0.tar.gz`: 1448176 bytes, `12c0d3ff216549030830f990e1f0182dd608e86fc0d2aaf638dbf571a7ea69ed`
- The archive includes `SHA256SUMS`; after extracting, run `sha256sum -c SHA256SUMS` in the folder (if macOS does not have `sha256sum`, use the built-in `shasum -a 256 -c SHA256SUMS`) to check every file's fingerprint at once (on Windows you can use PowerShell's `Get-FileHash` or skip this step for now).

### From download to start: six steps at a glance

1. **Download the matching archive:** `.zip` on Windows, `.tar.gz` on macOS / Linux.
2. **Extract it:** on Windows, right-click the `.zip` and choose "Extract All"; on macOS, double-click the `.tar.gz`; on Linux, extract it with your file manager. Then open the `universal-companion-plugin-0.9.0` folder.
3. **Double-click the launcher:** `START_HERE_WINDOWS.bat` on Windows; `START_HERE_MAC.command` on macOS; on Linux, right-click `START_HERE_LINUX.sh` and choose "Run as a Program". Step 1 has the platform details.
4. **If the system shows a warning:** on Windows SmartScreen, click "More info" → "Run anyway"; on macOS Gatekeeper, right-click the file in Finder (or hold Control and click) → "Open" → "Open" again, or go to "System Settings" → "Privacy & Security" and click "Open Anyway". Only do this if you are sure the file came from this project's Release page; stop if your company or school policy does not allow it.
5. **Wait for it to finish:** on most computers this takes about 5–10 minutes, and on slower computers it may take a dozen minutes or more (depending on your computer and connection). There is no fixed time limit, so let the text window keep running and leave it open; you do not need to type commands or run `npm install`.
6. **Answer a few setup questions and open the local page:** when the run finishes it first asks a few setup questions (API/model keys, quiet hours, time zone, persona); to try it out first you can press Enter to skip them all. After the questions, the text window shows "安裝與官方測試完成" (Installation and official tests complete) and "安裝位置：…" (install location, in your Documents folder). At the final question "要現在開啟本地宿主看看嗎？（y/N）：" (Open the local host now?), type `y` and press Enter to start the local host; it then shows "本機網頁：http://127.0.0.1:..." (Local page) and "按 Ctrl+C 或關閉此視窗即可結束" (Press Ctrl+C or close this window to finish). Your browser usually opens this local page automatically, and only this computer can reach it. To stop at any time, press Ctrl+C or simply close the launcher window; closing the browser tab does not stop the program.

## Step 1: Double-click the start file

If you downloaded and extracted the package from the Release page above, open the extracted `universal-companion-plugin-0.9.0` folder and pick the file for your operating system (if you received another installer package from the maintainer, do the same inside its extracted folder):

- **Windows:** double-click `START_HERE_WINDOWS.bat`.
- **macOS:** double-click `START_HERE_MAC.command`. If macOS **Gatekeeper** (the built-in guard that checks new programs) says it does not recognize the file the first time, that is a normal warning: in Finder (the macOS file manager), hold Control and click the file (or right-click it), choose "Open," then choose "Open" again on the system confirmation screen.
- **Linux:** in your file manager (the equivalent of Windows File Explorer), right-click `START_HERE_LINUX.sh` and choose "Run as a program" or a similar option. If there is no such option, open the file's Properties, find the "Permissions" settings, tick "Allow executing file as program," then double-click again.

### If Windows SmartScreen or macOS Gatekeeper stops you

**Windows SmartScreen:** after double-clicking `START_HERE_WINDOWS.bat`, if a blue "Windows protected your PC" screen appears, first click "More info," then click "Run anyway." This means Windows has no reputation record for this newly downloaded file yet — it is not a virus verdict. Only click it if you are sure the file came from the maintainer or the official repository. If the screen says an administrator has blocked it, or your company/school policy does not allow running it, please stop. Do not work around it; use a computer where you have permission, or ask the maintainer.

```text
Windows 已保護您的電腦
Microsoft Defender SmartScreen 已封鎖無法辨識的應用程式。
[更多資訊]  [不要執行]
  更多資訊 → [仍要執行]  [不要執行]
（文字示意，非真機截圖；只有信任來源才按「仍要執行」；被組織原則封鎖時請停止）
```

In English, that screen says "Windows protected your PC / Microsoft Defender SmartScreen prevented an unrecognized app from starting," with buttons [More info] and [Don't run]; "More info" reveals [Run anyway]. (Text illustration, not a real screenshot; only choose "Run anyway" for a trusted source, and stop if an organization policy blocks you.)

**macOS Gatekeeper:** if Finder says the file "cannot be opened because it is from an unidentified developer," right-click the file in Finder (or hold Control and click), choose "Open," then click "Open" on the confirmation screen. Or go to "System Settings" → "Privacy & Security" and click "Open Anyway" near the bottom. Only do this if you are sure the file came from the maintainer or the official repository. If your company/school MDM (mobile device management — the system an organization uses to control devices) or a lock screen does not allow it, please stop. Do not turn off system security settings.

```text
「START_HERE_MAC.command」無法打開，因為它來自未識別的開發者。
[打開]  [取消] → 再按 [打開]（或在「隱私權與安全性」按「仍要打開」）
（文字示意，非真機截圖；只有信任來源才打開；被 MDM／組織原則封鎖時請停止）
```

In English: "'START_HERE_MAC.command' cannot be opened because it is from an unidentified developer," with [Open] and [Cancel], then [Open] again (or "Open Anyway" under Privacy & Security). (Text illustration, not a real screenshot; only open it for a trusted source, and stop if MDM or an organization policy blocks you.)

### If your computer does not have a suitable Node.js

The launcher shows, and tries to open, the official Node.js download page: `https://nodejs.org/en/download` (the `https://` part means HTTPS, an encrypted web connection). PATH on that screen is the "search path" list your computer uses to find programs; installing Node.js updates it automatically. The Windows Installer is the Windows setup program (an `.msi` file); the macOS Installer (`.pkg` file) and Linux Binary (`.tar.xz` archive) are the equivalent packages for those systems. The screen looks like this:

```text
============================================================
需要 Node.js 22.13.0 或更新版本。
官方下載頁：https://nodejs.org/en/download
即將開啟 Node.js 官方下載頁。請選 Windows Installer (.msi)，依照安裝畫面完成安裝。
安裝完成後回到此視窗按 Enter，程式會刷新 PATH 並自動重新檢查；若取消安裝，請關閉視窗
============================================================
（文字示意，非真機截圖；macOS 會顯示 macOS Installer .pkg，Linux 會顯示 Linux Binary .tar.xz）
```

In English: "Node.js 22.13.0 or newer is required. Official download page: https://nodejs.org/en/download. The official Node.js download page is about to open. Please choose the Windows Installer (.msi) and follow the setup screens. When installation finishes, come back to this window and press Enter; the program will refresh PATH and re-check automatically. If you cancel the installation, please close this window." (Text illustration, not a real screenshot; macOS shows the macOS Installer .pkg, Linux shows the Linux Binary .tar.xz.)

On the download page, pick the installer for your system:

- **Windows:** download the Windows Installer (`.msi` file) and click through the setup screens.
- **macOS:** download the macOS Installer (`.pkg` file) and follow the screens.
- **Linux:** choose the Linux Binary (`.tar.xz` archive) for your processor and download it into `Downloads`. **Do not extract it yourself.** The launcher reads `SHASUMS256.txt` (the official fingerprint list from Node) from the Node website, compares the archive's fingerprint first, and only then extracts it into your local user folder. If your system is missing `curl`, `sha256sum`, or `tar` (three small command-line tools, for downloading, computing fingerprints, and extracting archives respectively), instead install Node.js 22.13.0 or newer through your Linux distribution's graphical software manager (the app-store-style window; a distribution is a complete Linux system such as Ubuntu). Automatic extraction supports x64, ARM64, and ARMv7l (common processor architectures).

When the install or download finishes, come back to the launcher window and press Enter. The launcher searches again and checks the version; once it passes, things continue automatically. You do not need to type `node --version` or any install command. If Linux has no `xdg-open` or `gio` (small Linux tools for opening web pages), type the official address above into your browser's address bar instead.

**If the system warns that Node.js's signature cannot be confirmed:** Windows may say it cannot confirm the publisher signature of this `node.exe`, and macOS may show that `codesign` (macOS' signature-checking tool) cannot confirm it. That means the system cannot verify this Node.js really came from the Node.js Foundation. Only type `Y` if you are sure you installed it from the official `nodejs.org` page. If you are unsure, or downloaded it from somewhere else, type `N` and reinstall from the official download page.

## Step 2: Wait for the local checks, download, and official tests

After starting, you first see a screen like this. (UI means user interface, the screen you operate; a "library" is a bundle of code other programs call on; "security regression tests" confirm that security problems fixed before have not come back.)

```text
============================================================
Universal Companion Plugin｜新手安裝與官方來源自我檢查
此安裝包包含插件核心與內建本地宿主（本機網頁）；可用本機模型或雲端免費額度聊天，平台寫入預設開啟但先停在待確認草稿，並可一鍵關閉。
目前 Node.js：22.13.0

第 1 步：先檢查你開啟的安裝套件本機完整性與安全回歸測試。
完整性檢查通過：已比對 NN 個檔案的 SHA-256，且 src/test/scripts 無漏列檔案。
本機 secret 掃描完成：檢查 NN 個文字檔案，未發現疑似金鑰或密碼。
✔ 多項自動測試通過
...
安裝套件本機自我檢查通過。這項 manifest 只驗本機完整性，不證明程式來源。
============================================================
（文字示意，非真機截圖）
```

In English, that screen says: "Universal Companion Plugin | Beginner installation and official-source self-check. This package contains the plugin core and the built-in local host (local web page); you can chat using a local model or a cloud free allowance. Platform writing is on by default but stops at a draft awaiting your confirmation, and can be turned off with one click. Current Node.js: 22.13.0. Step 1: first check the local integrity of the package you opened, and run the security regression tests. Integrity check passed: compared the SHA-256 of NN files, and no files under src/test/scripts are missing from the list. Local secret scan complete: checked NN text files, no suspected keys or passwords found. ✔ Many automated tests passed… Package local self-check passed. This manifest only verifies local integrity; it does not prove where the program came from." (Text illustration, not a real screenshot.)

Then the installer does the following. You just wait for it to finish:

1. **Check the package's local integrity.** It reads the `SHA256SUMS` list and compares each file's fingerprint. If a file is missing, altered, or the folder that runs the program contains a file not on the list, it stops. This step is like checking a photocopy's page count: **it can only show whether files on this computer changed; it cannot prove who published them.**
2. **Scan locally for accidentally included keys or passwords.** This only reads files on your computer. Nothing is uploaded, and matched values are never printed; if a suspected key or password is found, only the file, line number, and type are listed.
3. **Fetch the same version of the source code from the official GitHub.** The installer first computes the Git tree (the whole-folder fingerprint) of all files in this package, then checks the latest commit (one saved version, with a fixed ID) of the official `main` branch (the main version line) and other public branches. When it finds a branch whose Git tree is exactly the same, it downloads that branch's fixed version (for example, a package from `review/installer` matches `review/installer`). If no matching branch is found (for example the branch was deleted, is not public, or there are too many branches), the installer stops. It does not create an installation folder and does not switch to installing the latest official `main`; it only explains why on screen / in the console message (no `INSTALL-RESULT.txt` is written in that case). Please download the newest package from the maintainer, or wait for the official branch to update and try again. Once the version is fixed, it downloads file by file from the official HTTPS (encrypted connection) file source. Every file's Git blob SHA-1 (Git's content fingerprint for a single file; SHA-1 is another fingerprint method) and size are recomputed and compared, and any mismatch stops the process. If the downloaded version is missing local-host files, the installer stops and explains why rather than opening a broken host.
4. **Run the official tests.** In the freshly downloaded folder it runs `node scripts/check.mjs` (a syntax check looks for mistakes in the program text; the automated tests actually run a round of checks). The tests use simulated data. They do not use your API keys, do not connect to social platforms, and do not post anything.
5. **Write down the result.** After the tests pass, the version, a test summary, and platform information are saved as `INSTALL-RESULT.txt` in the installation folder.

During download and testing you will see something like this. ("Snapshot" means the whole official version fixed for this installation; the official commit is that version's saved-version ID, the official tree is the whole folder's fingerprint, and KB is a file-size unit.)

```text
正在向官方 GitHub API 解析與這個安裝包相同版本的官方來源，並固定本次安裝使用的單一快照……
安裝包本機 Git tree：<資料夾指紋>
官方 commit：<版本識別碼>
官方來源分支：<分支>（Git tree 與這個安裝包完全相同）
官方 tree：<資料夾指紋>；檔案 NN 個，約 NN KB。
官方來源檔案驗證進度：NN/NN
...
正在執行剛從官方來源取得的 node scripts/check.mjs（Node.js 語法檢查與自動測試）。
測試使用模擬資料，不會使用你的 API 金鑰或發送平台貼文。
...
官方來源檢查通過：NN 個測試。
============================================================
（文字示意，非真機截圖）
```

In English: "Resolving, through the official GitHub API, the official source matching this package's version, and fixing the single snapshot used for this installation… Package local Git tree: <folder fingerprint>. Official commit: <version ID>. Official source branch: <branch> (Git tree exactly the same as this package). Official tree: <folder fingerprint>; NN files, about NN KB. Official source file verification progress: NN/NN… Running node scripts/check.mjs (Node.js syntax check and automated tests) just fetched from the official source. The tests use simulated data and will not use your API keys or send platform posts.… Official source check passed: NN tests." (Text illustration, not a real screenshot.)

**Risk reminder: an integrity check is not a guarantee of origin.** Even if every fingerprint matches, that only means "the files in your hands match the list." If the package itself was swapped, the list inside could have been swapped along with it. The official API, HTTPS, and Git fingerprint comparison are not an independent publisher signature. Only get the package from the maintainer or the official repository (the online folder holding the official code); do not use modified versions from unknown sources.

The downloaded official program goes into a new folder in your Documents folder named `Universal-Companion-Plugin-<version ID>`. If a folder with that name already exists, a new name is chosen automatically — the old one is never overwritten. The test process does not inherit environment variables (settings the system passes to programs) whose names contain key, token, secret, password, or credentials.

**Install location, permissions, and synced folders:** the install location follows your system's Documents folder. Windows reads the known folder (including OneDrive redirection, so the path may look like `C:\Users\YourName\OneDrive\Documents`); macOS uses `~/Documents` (if iCloud Drive "Desktop & Documents" sync is on, that folder lives inside iCloud Drive); Linux reads `XDG_DOCUMENTS_DIR` (XDG is the Linux desktop settings convention) and falls back to the Documents folder in your home directory if it is not set. Paths containing spaces or a Chinese user name (for example `C:\Users\王小明\Documents\...` or `/Users/王小明/Documents/...`) are handled by the installer. Those cases are covered by automated simulated tests, but that does not mean double-clicking on a real Windows/macOS machine has been verified.

After creating the folder, the installer checks whether the destination is inside OneDrive or iCloud sync range. If it is, a warning is shown on screen (your `.env` keys and state files could be synced to the cloud). The installer only warns — it does not change your path or delete files for you. If the current account has no permission to write to the Documents folder, the installer stops and says in plain language, in effect, "no permission to write here… please use a folder the current account can write to, or open the installer with an account that has permission," instead of throwing only a system error code at you.

If the installer stops, first read the plain-language message in the launcher window and follow it; if it says a check did not pass, look up at the lines marked ✖, and if it was a test failure, note the name of the first failed test, and report it if it still fails after rerunning (you can also include your Node.js version and operating system). When a check does not pass, the installer does not go on to the key or persona questions.

## Step 3: Key questions (you can skip them all)

After the official tests pass, you are asked whether you want to set up API/model keys. **On a first install, we recommend just pressing Enter or typing `N` to skip.** Without platform keys you can still finish installing, run the tests, and chat in the local host (a local model needs no key, and a cloud model's API key can be entered later on the local web page).

```text
第 2 步：設定皆可略過；它們不參與剛才的測試。
要現在設定可選的 API／模型金鑰嗎？（y/N）：N
已略過金鑰設定；內建測試不需要金鑰。
============================================================
（文字示意，非真機截圖）
```

In English: "Step 2: all settings are skippable; they played no part in the tests just run. Set up the optional API/model keys now? (y/N): N. Key setup skipped; the built-in tests do not need keys." (Text illustration, not a real screenshot.)

If you choose `y`, you are asked item by item. What you type is not shown on screen, and every item can be skipped by pressing Enter:

| Name | What it is for | First time? |
| --- | --- | --- |
| `YOUTUBE_API_KEY` | Reading public YouTube data | Skip for now |
| `YOUTUBE_ACCESS_TOKEN` | Optional short-lived OAuth token (YouTube read/write; OAuth is the sign-in authorization flow explained in Step 7) | Skip for now |
| `YOUTUBE_CLIENT_ID` / `YOUTUBE_CLIENT_SECRET` / `YOUTUBE_REFRESH_TOKEN` | YouTube OAuth automatic token renewal | Skip for now |
| `X_BEARER_TOKEN` | X app-only Bearer token (public search) | Skip for now |
| `X_CLIENT_ID` / `X_CLIENT_SECRET` / `X_REFRESH_TOKEN` | X user OAuth automatic token renewal | Skip for now |
| `META_ACCESS_TOKEN` | Meta fallback when the dedicated fields below are empty | Skip for now |
| `META_FACEBOOK_PAGE_TOKEN` | Facebook Page posts | Skip for now |
| `META_INSTAGRAM_ACCESS_TOKEN` | Instagram business-account media | Skip for now |
| `META_THREADS_ACCESS_TOKEN` | Threads posts | Skip for now |
| `MODEL_API_KEY` | Cloud model service (skippable; a local model does not need it) | Skip for now |

`X_DAILY_BUDGET_USD` is not a password; it is a daily cap in US dollars. X is off by default and only turns on when this is greater than 0. For how to apply for each field, costs, and when tokens expire, see ["How to apply for platform API credentials (in plain language)"](#how-to-apply-for-platform-api-credentials-in-plain-language) in Step 7.

**Risk reminder: a key is a password, and `.env` (the key settings file) is a plain-text sticky note with no lock on it.** Values you enter are written to the `.env` file in the installation folder. The installer does not upload them and does not encrypt them for you; anyone who can open files on your computer, plus backup programs and sync services, may be able to see them. If the installation folder is inside OneDrive (Microsoft's cloud file-sync service) or iCloud Drive sync range, the installer warns you first, because the sync service may upload `.env` to the cloud:

```text
警告：安裝資料夾位於 OneDrive 同步範圍，寫入的 .env 金鑰可能會被同步上雲。
仍要在此設定金鑰嗎？（y/N）：N
已略過金鑰設定。
============================================================
（文字示意，非真機截圖）
```

In English: "Warning: the installation folder is inside OneDrive sync range; `.env` keys written here may be synced to the cloud. Set up keys here anyway? (y/N): N. Key setup skipped." (Text illustration, not a real screenshot.)

Please only set up keys on a computer you trust and do not share with others. The plugin core **does not read `.env` by itself**; the built-in local host reads `.env` at startup and passes the values to the plugin, and other hosts must load it themselves too. You can also enter a cloud model key later in the settings field on the local web page; the local host only writes it into that same `.env` (on POSIX systems — the Unix-like family including macOS and Linux — with permission `0600`, readable only by your user) and keeps it in memory. It is not shown on screen and not written into state files. Never paste keys into chat rooms, screenshots, or source code (the text files the program is written in).

## Step 4: Quiet hours and time zone questions (skippable)

After the key questions and before the persona questions, the installer asks about "do not disturb late at night (quiet hours)" and your time zone. The installer, chat, and settings screen share one copy of these settings, and the most recent change wins.

- **Quiet hours (late-night do not disturb):** the default is 22:30 to 07:30 the next morning, and it can cross midnight. The screen states the default range plainly; both start and end can be skipped with Enter (skipping uses the default). The format is `HH:MM` (hour:minute), and start and end cannot be the same. Quiet hours only block proactive contact (the character reaching out first), automatic platform posting (which counts as a proactive action), and push notifications. They never block replies when you come to chat. Later, changing quiet hours in chat accepts **only three fixed Chinese sentence patterns**, because the program recognizes those exact patterns and no others. When a message matches, it is written directly — no candidate is proposed first — and the reply gives the new range and how to change it. When it does not match, the character asks back with examples and writes nothing. The three patterns are shown in Step 7, in Chinese, with English explanations. A candidate (a proposed new range waiting for your yes) is only valid for the very next message: only if the immediately following message is exactly 「可以」 ("okay"), 「好」 ("good/yes"), or 「確定」 ("confirmed") — allowing only surrounding spaces and a final 「。」, 「！」, or 「!」; a question mark or ellipsis does not count as agreement — does it count as consent, and only then is the candidate written. Any other reply immediately clears the candidate and writes nothing. That includes variants and vague or negative short replies such as 「好吧」, 「好啊」, 「好喔」, 「好的」, 「嗯」, 「對」, 「沒問題」, 「可以喔」, 「同意」, 「OK」, 「好的，謝謝」, 「太早了，不要」, 「先不要，謝謝」, 「不要改太多」, 「不要改時間」, 「不要改了吧」, 「不改」, 「先不改」, 「暫時不改」, 「先別改」, 「先不用」, 「不要改動」, 「不要改設定」, 「這個設定不要改」, 「我不要改這個設定」, 「算了」, 「算了吧」, and 「太早了呢」 (roughly: "fine…", "sure", "sounds good", "okay", "mm", "right", "no problem", "okay then", "I agree", "OK", "okay, thanks", "too early, no", "not for now, thanks", "don't change too much", "don't change the time", "let's not change it", "not changing", "not changing for now", "not changing for the moment", "don't change it yet", "not needed for now", "don't make changes", "don't change the settings", "don't change this setting", "I don't want to change this setting", "forget it", "never mind", "too early, isn't it"). On a refusal, the reply says quiet hours stay at the current range. Other non-consent replies clear the candidate and ask back, inviting you to reply 「可以」 or say a fixed pattern again. Ordinary chat with no recognized change intent gets an ordinary reply and also clears the candidate. A candidate does not survive across messages, restarts, or proactive messages; messages blocked by the safety gate and messages sent while the character is sleeping also clear it. If a new fixed pattern arrives while a candidate exists, the new pattern is written directly and the old candidate is not kept. Changing quiet hours on the settings screen also clears any candidate. Polite short sentences like 「請勿打擾」, 「勿打擾」, 「不要打擾」 ("please do not disturb", "do not disturb", "don't disturb me"), including ones with sentence-ending particles such as 「不要打擾我了」, 「別吵我啦」, 「不要吵我好不好」 ("stop disturbing me", "quit bothering me", "don't bother me, okay?"), day-shift words paired with quiet-hours or change clues (隔天 / 次日, "the next day / the following day") or time-of-day words (早上 / 凌晨, "morning / small hours"), and vague change requests (改晚一點, "make it a bit later") all get an ask-back and clear any old candidate. A plain time range by itself (such as 「8:00到10:00要開會」 or 「明天8:00到10:00要開會」, "I have a meeting 8:00 to 10:00" / "tomorrow 8:00 to 10:00 I have a meeting") and everyday chat like 「不要打擾他」 ("don't disturb him"), 「一點」 ("a little / one o'clock"), 「安靜」 ("quiet"), or 「靜音」 ("mute") get ordinary replies. Filling in the settings screen and the installer questions works the same as before.
- **Time zone:** by default the operating system's time zone is detected automatically and shown on screen; just press Enter to use it. To change it, type an IANA time zone name (for example `Asia/Taipei`); type `list` to see the full list. IANA is the organization that maintains the standard list of time zone names. If the system time zone cannot be detected, the screen says plainly, in effect, "could not detect the system time zone, and I will not guess" — please type one, or press Enter to skip and choose later from the drop-down list on the settings screen.
- **Where answers are saved:** into `host-settings.json` in the installation folder (POSIX permission `0600`; if the file already exists it is not overwritten). The local host reads and applies it on first startup, before any host state exists; afterwards you can change it in chat or on the settings screen.

```text
【深夜不打擾與時區】安裝、聊天與設定畫面共用同一份設定，以最後一次修改為準。
深夜不打擾（安靜時段）只會擋主動聯繫、自動平台發文（屬主動行為）與推送，不會擋你來聊天時的回覆；跨午夜也會正確處理。
預設區間是 22:30 到隔天 07:30；開始與結束都可直接按 Enter 略過，略過就用預設值。
安靜時段開始（HH:MM；Enter 用預設 22:30）：
安靜時段結束（HH:MM；Enter 用預設 07:30）：
已使用預設安靜時段：22:30 到隔天 07:30。
已自動抓取系統時區：Asia/Taipei。直接按 Enter 使用；要改可輸入 IANA 時區名稱（輸入 list 顯示清單）。
時區（Enter 使用自動抓取的 Asia/Taipei）：
已寫入安裝時設定（host-settings.json）；本地宿主首次啟動會讀取並套用。
============================================================
（文字示意，非真機截圖）
```

In English: "[Late-night do not disturb and time zone] The installer, chat, and settings screen share one copy of these settings; the most recent change wins. Late-night do not disturb (quiet hours) only blocks proactive contact, automatic platform posting (a proactive action), and push notifications; it does not block replies when you come to chat, and crossing midnight is handled correctly. The default range is 22:30 to 07:30 the next morning; both start and end can be skipped with Enter, and skipping uses the default. Quiet hours start (HH:MM; Enter for the default 22:30): … Quiet hours end (HH:MM; Enter for the default 07:30): … Using default quiet hours: 22:30 to 07:30 the next morning. System time zone detected automatically: Asia/Taipei. Press Enter to use it; to change it, type an IANA time zone name (type list to show the list). Time zone (Enter to use the detected Asia/Taipei): … Installer settings written (host-settings.json); the local host will read and apply them on first startup." (Text illustration, not a real screenshot.)

## Step 5: Persona questions (skippable)

Next you are asked whether to create a persona file. **You can also press `N` to skip** and look at the example later; even if you skip, the local host shows the official example persona. The time zone question here wants an international standard time zone name (the IANA-maintained style, like `Asia/Taipei`). The time-range format `HH:MM-HH:MM` means "hour:minute-hour:minute." The emoji (picture-symbol) options `never` / `sparingly` / `often` mean never / occasionally / often. The "time zone" and "quiet hours" in this step are fields stored in the persona file; the quiet hours and time zone the built-in local host actually uses are the shared settings written in the previous step, "Quiet hours and time zone questions" (changeable later in chat and on the settings screen).

```text
要現在建立 persona 人設檔嗎？（y/N）：y
逐題輸入即可；清單以逗號分隔，多數欄位可按 Enter 略過。
人設名稱（必填）：小葵
個性特質（逗號分隔，可略過）：溫和, 好奇
個性描述（可略過）：喜歡把複雜的東西拆成小塊慢慢看
時區（IANA 名稱，例 Asia/Taipei；Enter 略過）：Asia/Taipei
活躍時段（格式 HH:MM-HH:MM，可用逗號分隔；Enter 略過）：20:00-23:00
安靜時段（格式 HH:MM-HH:MM，可用逗號分隔；Enter 略過）：02:00-09:00
說話語氣（可略過）：口語、短句
口頭禪（逗號分隔，可略過）：欸這個有趣
emoji 使用頻率（never／sparingly／often，預設 sparingly）：
貼文最長字數（1–100000；Enter 略過）：280
興趣主題（逗號分隔，可略過）：工廠自動化, 空間解謎
避免提及的主題（逗號分隔，可略過）：賭博
其他界線說明（可略過）：不碰個人帳號內容；不確定就不發。
============================================================
（文字示意，非真機截圖）
```

In English, the questions are: "Create a persona file now? (y/N): y. Just answer question by question; lists are comma-separated and most fields can be skipped with Enter. Persona name (required): 小葵 (Xiaokui, a sample name). Personality traits (comma-separated, skippable): 溫和, 好奇 (gentle, curious). Personality description (skippable): 喜歡把複雜的東西拆成小塊慢慢看 (likes taking complicated things apart into small pieces and looking slowly). Time zone (IANA name, e.g. Asia/Taipei; Enter to skip): Asia/Taipei. Active hours (format HH:MM-HH:MM, comma-separated allowed; Enter to skip): 20:00-23:00. Quiet hours (format HH:MM-HH:MM, comma-separated allowed; Enter to skip): 02:00-09:00. Speaking tone (skippable): 口語、短句 (casual, short sentences). Catchphrases (comma-separated, skippable): 欸這個有趣 ("oh, this is interesting"). Emoji frequency (never / sparingly / often, default sparingly): … Maximum post length (1–100000; Enter to skip): 280. Interest topics (comma-separated, skippable): 工廠自動化, 空間解謎 (factory automation, spatial puzzles). Topics to avoid (comma-separated, skippable): 賭博 (gambling). Other boundary notes (skippable): 不碰個人帳號內容；不確定就不發 (don't touch personal-account content; if unsure, don't post)." (Text illustration, not a real screenshot.)

How to fill in each question:

- **Persona name** is required; most other fields can be left blank.
- **Time ranges** look like `09:00-18:00`, and can cross the night, for example `02:00-09:00`. Separate multiple ranges with commas. The local host's proactive messages only happen inside the persona's active hours.
- **Emoji frequency:** type `never`, `sparingly`, or `often`. Pressing Enter defaults to `sparingly`.
- **Maximum post length:** a whole number from 1 to 100000, or press Enter for no limit.
- **Interest / avoid topics:** comma-separated. If you are unsure, leave them blank for now.

When you finish, the content first goes to the official **validator** in `src/persona.mjs` (think of it as a form-checking clerk) to confirm the persona body's required fields, time zone, and formats are correct, and that no key or computer path was accidentally mixed in. Only then is it saved as `persona.local.json` in the installation folder (JSON is a plain-text settings format, used here to store the persona). Core validation only looks at the persona body and ignores the optional `host` section. If you later add a `host` section with custom lines to `persona.local.json`, the built-in local host validates that section at the host layer, in `src/host/persona.mjs`. The installer does not wire anything up for you; the built-in local host reads and passes in the persona itself, and other hosts must read it themselves.

Going further: you can add an optional `host` section to `persona.local.json` to customize the local host's lines. The format is in [`docs/persona/template.json`](docs/persona/template.json) and [`docs/persona/README.md`](docs/persona/README.md): `host.sleepFarewell` (the sleep farewell; `null` uses the default), `host.sleepRequestLines` (the pool of sleep-scene "please subscribe" lines), and `host.dailyRequestLines` (the everyday-scene pool, kept separate from the sleep pool). Leave them empty to use the built-in default lines. Custom "please subscribe" lines and the sleep farewell (`host.sleepFarewell`) that contain payment, subscription, or sponsorship wording, or links/URLs — including versions disguised with punctuation, hyphens, zero-width characters, or separators between letters — are rejected by host-layer validation. Other safe text can still be customized. The persona example is in [`docs/persona/example.json`](docs/persona/example.json) and the blank template is in [`docs/persona/template.json`](docs/persona/template.json).

## Step 6: The success screen and what comes next

When installation, download, and the official tests are all done, the screen looks like this:

```text
安裝與官方測試完成。
安裝位置：C:\Users\你的名字\Documents\Universal-Companion-Plugin-<版本識別碼>
下一步：先開啟本地宿主（本機網頁）確認插件核心可以載入，並設定模型後在私人通道聊天。
本地宿主只綁 localhost；平台寫入預設開啟（pending 草稿先等你確認），有一鍵關閉，沒有憑據的平台不讀不寫。本專案仍沒有完整社群介面，也沒有官方相容宿主清單。
本地宿主會讀取 .env 與 persona.local.json；金鑰與平台憑據只留在本機 .env 與記憶體，不寫進狀態檔。
安靜時段與時區可在安裝問答、聊天或設定畫面修改，三處共用同一份設定；預設安靜時段 22:30–07:30，時區預設自動抓取作業系統／瀏覽器時區，抓不到時請從設定畫面的下拉清單選。
persona 範例：docs/persona/example.json；空白模板：docs/persona/template.json。
本次使用官方 GitHub API/HTTPS 與固定 commit/tree；檔案逐一比對 Git blob SHA。這不是發布者簽章，仍應確認你啟動的是從維護者提供處取得的安裝器。
...
要現在開啟本地宿主看看嗎？（y/N）：y
============================================================
（文字示意，非真機截圖）
```

In English: "Installation and official tests complete. Install location: `C:\Users\YourName\Documents\Universal-Companion-Plugin-<version ID>`. Next step: open the local host (local web page) to confirm the plugin core loads, set up a model, and chat in the private channel. The local host binds only to localhost; platform writing is on by default (`pending` drafts wait for your confirmation), with a one-click off switch, and platforms without credentials are neither read nor written. This project still has no complete social interface and no official list of compatible hosts. The local host reads `.env` and `persona.local.json`; keys and platform credentials stay only in the local `.env` and in memory, never in state files. Quiet hours and time zone can be changed in the installer questions, in chat, or on the settings screen — all three share one copy of the settings. Default quiet hours are 22:30–07:30; the time zone defaults to automatic detection from the operating system/browser, and if detection fails, please choose from the drop-down list on the settings screen. Persona example: `docs/persona/example.json`; blank template: `docs/persona/template.json`. This run used the official GitHub API/HTTPS with a fixed commit/tree; files were compared one by one by Git blob SHA. This is not a publisher signature — still make sure the installer you launched came from the maintainer. … Open the local host now and take a look? (y/N): y." (Text illustration, not a real screenshot.)

At this point, "installation and official tests complete" means: the official source files were compared file by file, the syntax check and automated tests passed, and your optional settings were written into the installation folder. **It does not mean any platform account is connected.** Reading only happens once you enter the matching platform credentials; platforms without credentials are neither read nor written. Platform writing is on by default but in `pending` draft mode — nothing is sent until you press confirm — and it can be turned off with one click (the off state survives restarts). "Keys stay only in memory" in the local host means model keys and platform credentials are not written into state files; if you set them in `.env`, they still remain as plain text in the installation folder's `.env`.

## Step 7: Open the local host (local web page)

Answer `y` on the success screen and the local host opens right away. To open it again later, go into the `Universal-Companion-Plugin-<version ID>` installation folder in Documents and double-click the same platform's `START_HERE_WINDOWS.bat`, `START_HERE_MAC.command`, or `START_HERE_LINUX.sh`. When the installer sees `INSTALL-RESULT.txt` in the folder, it first re-runs the local integrity check, then opens the local host — it does not download and install again.

The launcher window shows a summary like this. ("State folder" on screen means where settings, chat, diary, and other records are stored; restarting picks up from there.)

```text
============================================================
Universal Companion Plugin｜本地宿主（本機網頁）
只綁 127.0.0.1（localhost）；只有這台電腦連得上，區網其他裝置連不到。
平台寫入：開啟（預設模式 pending 草稿先等你確認；可在設定一鍵關閉）
網路平台：YouTube：未設定憑據（不讀取）；X：關閉（每日費用上限 0）；Meta：粉專未設定／IG未設定／Threads未設定（個人帳號不支援；憑據只存在本機 .env，不顯示內容）
生活閉環：主動頻率 restraint（永遠開啟）；推送只到本機網頁（瀏覽器通知未開）；Email／Webhook 只留欄位未實作
窗台足跡：可依日期回看，已保存
模型：local / llama3.2（本機模型不需要金鑰）
模型狀態：設定完成（第一次聊天時才會連線）
人設：小葵
撒嬌設定：睡眠撒嬌：開啟；日常討食：開啟
狀態資料夾：C:\Users\你的名字\AppData\Roaming\UniversalCompanion（重開會接續）
本機網頁：http://127.0.0.1:<連接埠>/
請在開啟的本機網頁設定模型與聊天。按 Ctrl+C 或關閉此視窗即可結束。
============================================================
（文字示意，非真機截圖；模型、人設與路徑會依你的設定不同）
```

In English: "Universal Companion Plugin | Local host (local web page). Bound only to 127.0.0.1 (localhost); only this computer can connect, other devices on the local network cannot. Platform writing: on (default mode `pending`, drafts wait for your confirmation; can be turned off with one click in settings). Network platforms: YouTube: no credentials set (not read); X: off (daily cost cap 0); Meta: Page not set / IG not set / Threads not set (personal accounts not supported; credentials exist only in the local `.env` and their contents are not shown). Daily-life loop: proactive frequency `restraint` (always on); push goes only to the local web page (browser notifications off); Email/Webhook are fields only, not implemented. Windowsill footprints: can be reviewed by date, saved. Model: local / llama3.2 (a local model needs no key). Model status: setup complete (connects on first chat). Persona: 小葵. 'Please subscribe' settings: sleep scene on; everyday scene on. State folder: `C:\Users\YourName\AppData\Roaming\UniversalCompanion` (restarting picks up from here). Local web page: `http://127.0.0.1:<port>/`. Please set up the model and chat on the local web page that opened. Press Ctrl+C or close this window to finish." (Text illustration, not a real screenshot; model, persona, and paths vary with your settings.)

The window automatically opens your browser at `http://127.0.0.1:<port>/`. If it does not open by itself, copy the address into your browser's address bar. Only your computer can reach this page.

### What you can do on the web page

- **Choose a model:** at the top you can pick the model source (`local` for a local model, `openai`, `anthropic`, `gemini`), the model name, and the API key it needs. With `local`, you can enter a local endpoint (the common default is `http://127.0.0.1:11434/v1`, the address a common local-model tool opens on your computer). To use a non-default local endpoint, you must tick the box saying, in effect, "I understand this is my own local endpoint." After saving, type in the chat box below.
- **Private-channel chat:** the conversation exists only in the state folder on your computer; chatting itself does not connect to YouTube, X, or Meta. Platform reading and posting happen only through official APIs, when you have set the matching credentials and the core's writing policy allows it. The character replies based on its persona and recent conversation, and does not pretend to know things that never happened.
- **Platform-writing notice and one-click off:** the notice provided by the core is shown on first open, on the settings page, and wherever writing is re-enabled (platform writing is on by default, what will happen, cost risks, how to turn it off, and where the setting lives). The settings screen has a clearly visible "turn off platform writing with one click" control. Once off, the state is saved and stays off after restart; turning it back on requires first confirming you have read the notice. Platforms without credentials are never written to.
- **Quiet hours and time zone:** the settings screen can change the quiet-hours start and end. It shares one copy of the settings with the installer questions and chat, and the most recent change wins; filling in the settings screen and installer questions works the same as before. The default is 22:30–07:30, crossing midnight is fine, and it only blocks proactive contact, automatic platform posting (a proactive action), and push notifications — never replies to you. **Changing quiet hours in chat accepts only these three fixed Chinese sentence patterns** (the program recognizes the Chinese patterns; an English translation of them will not work, so copy the Chinese and adjust the times):
  1. `安靜時段改成 23:00 到 07:00` — "Change quiet hours to 23:00 to 07:00."
  2. `以後晚上十一點後不要吵我` — "From now on, don't bother me after eleven at night."
  3. `深夜不要打擾我，23:00 到 07:00` — "Don't disturb me late at night, 23:00 to 07:00."
  Times can be 24-hour, or 上午 / 下午 / 晚上 (morning / afternoon / evening) plus an hour count, for example `晚上11點` ("11 in the evening") or `上午七點半` ("half past seven in the morning"). Pattern 2 has only one time: the start changes to that time and the end stays as currently set. Patterns 1 and 3 are complete ranges; in pattern 3 the comma and 「深夜不要打擾我」 ("don't disturb me late at night") come first. When a message matches a pattern, it is written directly — no candidate is proposed first — and the reply gives the new range and how to change it (for example 「安靜時段改成晚上23:00到隔天07:00……要再改，請照固定句型說：安靜時段改成 23:00 到 07:00、以後晚上十一點後不要吵我、深夜不要打擾我，23:00 到 07:00」, "Quiet hours changed to 23:00 at night to 07:00 the next morning… to change again, please use a fixed pattern: …"), so you can see and adjust it on the spot. If the new range is the same as the current one, the reply says it is already that range and no change is needed. A candidate is only valid for the very next message: only when a candidate already exists and the immediately following message is exactly 「可以」 ("okay"), 「好」 ("good/yes"), or 「確定」 ("confirmed") — allowing only surrounding spaces and a final 「。」, 「！」, or 「!」; a question mark or ellipsis does not count as agreement — does it count as consent, and only then is the candidate written. Any other reply immediately clears the candidate and writes nothing, including variants such as 「好吧」, 「好啊」, 「好喔」, 「好的」, 「嗯」, 「對」, 「沒問題」, 「可以喔」, 「同意」, 「OK」, 「好的，謝謝」, vague wording (such as 「晚一點」, 「再晚一點」, 「早一點」, "a bit later", "even later", "a bit earlier"), and refusals (such as 「不要」, 「太早了，不要」, 「先不要，謝謝」, 「不要改太多」, 「不要改時間」, 「不要改了吧」, 「不改」, 「先不改」, 「暫時不改」, 「先別改」, 「先不用」, 「不要改動」, 「不要改設定」, 「這個設定不要改」, 「我不要改這個設定」, 「算了」, 「算了吧」, 「太早了呢」). On a refusal, the reply says quiet hours stay at the current range. Other non-consent replies (including variants and vague wording) clear the candidate and ask back, inviting you to reply 「可以」 or say a fixed pattern again. Ordinary chat with no recognized change intent gets an ordinary reply and also clears the candidate. A candidate does not survive across messages, restarts, or proactive messages: ordinary chat, a message blocked by the safety gate, a message sent while the character is sleeping, restarting the host, or a proactive message in between all clear it. If a new fixed pattern arrives while a candidate exists, the new pattern is written directly and the old candidate is not kept. Changing quiet hours on the settings screen also clears any candidate. Sentences that do not match a fixed pattern, contain a negation, are vague, contain multiple ranges, contain other content, or are unrelated scheduling are not change requests: sentences carrying a quiet-hours clue or a change-the-time clue get an ask-back with the three fixed-pattern examples, write nothing, and clear any old candidate. A sentence that merely mentions a time range with no quiet-hours or change clue (for example 「8:00到10:00要開會」 or 「明天8:00到10:00要開會」) and completely unrelated chat get ordinary chat replies. Polite short sentences like 「請勿打擾」, 「勿打擾」, 「不要打擾」, including ones with sentence-ending particles such as 「不要打擾我了」, 「別吵我啦」, 「不要吵我好不好」, day-shift words paired with a quiet-hours or change clue (隔天 / 次日 / 明天, "next day / following day / tomorrow") or time-of-day words (早上 / 凌晨 / 中午 / 傍晚, "morning / small hours / midday / dusk"), and vague changes (改晚一點, 調整成早一點, "make it a bit later", "adjust it a bit earlier") likewise only get an ask-back and write nothing. A plain time range (such as 「8:00到10:00要開會」 or 「明天8:00到10:00要開會」) and everyday chat like 「不要打擾他」 ("don't disturb him") get ordinary replies. Sentences with no recognized change intent go to ordinary chat; the model saying something out loud does not write settings. The settings screen and the windowsill footprints show the current quiet hours (the windowsill includes the configured time zone), so you can check the actual range. After a direct chat change or a settings change, the quiet-hours fields on the settings screen and the windowsill display update in sync (fields you are currently editing, or have changed but not yet saved, are not overwritten for the moment). Late night takes priority: when quiet hours overlap a routine window (a scheduled awake period), the routine window keeps only its remaining part (it is trimmed) — it is not postponed and nothing is made up later. If quiet hours begin in the middle of a routine window and that window already has a wake-up plan, the window is marked as needing rescheduling; when quiet hours end it does not wake immediately to make up for it, but picks a new future time within the same window's remaining time (checking the per-window and daily caps before rescheduling; if no time is available or a cap is reached, that window is skipped). If there is no wake-up plan yet at that point, then after quiet hours end the normal flow applies: first roll the chance of skipping the whole window, then pick a time. If quiet hours cover an entire wake window, that window is cancelled outright (no waking that day). The end of quiet hours does not trigger back-to-back proactive contact; cooldowns and daily caps are counted as usual. The time zone defaults to automatic detection from the operating system/browser, and the settings screen has an IANA time zone drop-down list. If detection fails, the page says so and asks you to choose from the list; it does not guess. After a change, quiet hours, routine windows, proactive contact, and diary dates immediately follow the new time zone.
- **Daily-life loop and windowsill footprints:** the host saves the daily-life loop state (including each time window's wake-up plan) and acts on schedule during the core's wake windows (09:00–11:30 and 19:00–22:00). At the start of each window it first decides and saves whether to skip the whole window (default 20% chance); otherwise it picks a non-round-hour time inside the window to wake up, runs `browse` and `organize`, fetches content within the core's caps (YouTube comments default to at most 3 videos per wake-up, 3 comments each, adjustable; it stops on quota limits or a 429 response), lets the core decide whether to note it down, share it, post it, or stay silent, and records what it saw, its plans, what it wants to say, and its diary in the windowsill footprints. Sharing and posting results are written into memory and the diary, the web page lets you review them day by day, and every entry carries its source. While sleeping it does not wake, fetch, post proactively, or comment proactively. A request already being sent when sleep began, if the platform accepts it, is honestly marked `sentDuringSleep` (the sent record is kept; it is not resent). Routine windows, wake times, diary, and windowsill dates follow the configured time zone, and time zone changes take effect immediately. Late night takes priority: when quiet hours overlap a routine window, the routine window keeps only its remaining part (trimmed), with no postponement and no making up. If quiet hours begin mid-window and that window already has a wake-up plan, it is marked for rescheduling; when quiet hours end it does not wake immediately to make up for it, but picks a new future time in the same window's remaining time (checking per-window and daily caps first; if no time is available or a cap is reached, the window is skipped). If there is no wake-up plan yet, after quiet hours end the normal flow applies — first roll the whole-window skip chance, then pick a time. If quiet hours cover a whole wake window, that window is cancelled outright (no waking that day). The end of quiet hours does not cause back-to-back proactive contact; cooldowns and daily caps count as usual.
- **Proactive messages:** while the local host is open, the character sends proactive messages according to the core's proactive-contact policy (restrained / standard / eager, quiet hours, cooldowns, and slowing down when ignored) and the persona's active hours. If it has not seen you for a long time it will check in on you, but those long-absence check-ins also count toward the daily cap, minimum interval, and cooldown, so it will not flood you. With no conversation history, or outside active hours, it does not disturb you proactively. Quiet hours (default 22:30–07:30, can cross midnight, computed in your time zone) only block proactive contact, automatic platform posting (a proactive action), and push notifications — never replies when you come to chat.
- **The two "please subscribe" scenes:** when the character goes to sleep because the model allowance ran out, there is a 0.001 (one in a thousand) chance it uses a line from the sleep pool (other sleep reasons, such as the model being unreachable, do not trigger it). After a successful everyday chat reply, there is a 0.001 chance it uses a line from the everyday pool. Both pools are hard-coded in the program, not generated by the model, and include no payment or subscription link. The two scenes record triggers and cooldowns separately and can each be turned off on the web page. If you reply with a refusal (for example 「不要」 "no", 「不行」 "not allowed", 「別再提」 "don't bring it up again") or do not reply for over a day, that scene cools down for 7 days and will not keep asking. Custom lines and `persona.host.sleepFarewell` containing payment or subscription wording or links/URLs (including versions disguised with punctuation, zero-width characters, or separators between letters) are rejected; affectionate request lines also block exclusive-attachment and "if you leave I die" templates (for example only-love-me, cannot-live-without-you, 離開我就會死, you belong to me, if you leave me I will die), and blocked requests are neither sent nor sent to the model. The default lines and how to customize them are in [`docs/persona/README.md`](docs/persona/README.md).
- **Sleep and waking:** when the model allowance runs out (for example a cloud free allowance expiring) or the model cannot be reached, the character first says its farewell line (default 「我餓到無法動了，去睡覺囉」 — "I'm so hungry I can't move; off to sleep I go" — customizable via `persona.host.sleepFarewell`), then goes to sleep. While asleep it does not post proactively (a request already being sent, if the platform accepts it, is honestly marked `sentDuringSleep`, the sent record is kept, and it is not resent), does not pretend to reply, and does not make things up. The chat window shows a sleeping notice and sends no model request, and your messages do not wake it automatically. To wake it, press the "wake up / reconnect" button on the web page (it tries the model right away), or change the model settings on the page (model source, name, local endpoint, or API key) and press save: the local host tries to connect once, and if it connects, the character wakes and first reports that it is okay; if not, it keeps sleeping. Memory and diary from before and after sleep are both kept.
- **Settings and platform credentials:** the settings screen lets you adjust proactive-contact frequency (restrained / standard / eager) and policy fields (quiet hours, daily cap, minimum interval, cooldown, long-absence threshold), the time zone drop-down list (IANA time zones; defaults to automatic detection from the operating system/browser, says so plainly and asks you to choose from the list if detection fails, never guesses; changes take effect immediately), sharing thresholds and topic cooldown, wake windows/counts, fetch caps (including the YouTube comment cap), memory retention and recall, plans, the daily writing cap, three recall-type switches, tastes (liked/disliked keywords and accounts), writing mode (`pending` draft awaiting confirmation / `auto` send directly), the writing on/off switch, the browser-notification switch, the support-resource region and AI identity reminder switch, and each platform's reading options and credential fields (password fields that never echo current values back). Next to each platform credential field you can expand a Chinese explanation and official links. Browser notifications require you to explicitly turn them on. Email/Webhook are fields only, marked "not implemented," and nothing is sent out through them.
- **Platform reading and posting (only with credentials):** YouTube can read search results, videos, and comments (capped per wake-up, default 3 videos × 3 comments, adjustable), and, with OAuth, subscriptions and new videos. When captions cannot be obtained, only the title, description, and comments are read, and that is marked. X is off by default; enter a positive daily cost cap to enable it, and it can read the timeline of accounts you follow and keyword search results. Meta can read Facebook Page posts, Instagram business-account media, and Threads posts; personal accounts are not supported and the page says so. When the daily-life loop finds something worth sharing, it first shares it in local chat and records it on the windowsill. On X/Meta, when writing is on and credentials exist, it creates a draft awaiting confirmation (`pending`) or sends according to `auto` mode (subject to the core's daily posting cap). An unclear result is marked `unknown` and is never automatically resent. The local host's daily-life loop currently never posts to YouTube automatically; it only records on the windowsill.
- **Platform connection self-check (does not post):** the settings page has three "connection self-check (does not post)" buttons (YouTube / X / Meta). Pressing one only reads basic platform data. It does not post, create comments or likes, or write to the posting journal (the local posting record). Self-check results, windowsill footprints, the settings page, chat/wake error notices, and chat-history system errors all go through one shared error module and never show raw platform or model error messages. Success shows 「連線成功」 ("connection successful"). Failure shows only a plain-language category (credential error / insufficient permission / allowance used up / network problem / other problem) and a suggested next step, and every error carries this fixed reminder in Chinese: `⚠️該訊息可能有你的密鑰，如果你要截圖或分享，請先確認會自行遮住以及勿公開散布，另外我是不會記住這訊息，已遺忘。` In English that reminder says: "⚠️ That message may contain your secret key. If you want to screenshot or share it, please first make sure you will cover it up yourself and do not spread it publicly. Also, I will not remember that message — already forgotten." Normal interaction (chat replies, proactive contact, sharing comments, the wake-up "I'm okay" report) does not count as an error, carries no reminder, and is not altered. Local record files (the journal, writes records, state files, chat history, and local-host records) store only four fields for an error: category, time, platform, and the screen where it happened. The screen is a plain-text label (自檢 self-check / 窗台 windowsill / 設定 settings / 聊天 chat / 叫醒 wake-up / 聊天紀錄 chat history); no screenshot or screen content is stored, and neither is the raw error message. The YouTube self-check reads the authorized channel when OAuth is present, and reads a public video when only an API key is present (neither posts; each uses 1 quota unit). The X self-check reads `GET /2/users/me`, costs at most **US$0.010**, counts against the X daily budget, and requires the daily budget to be greater than 0. Meta checks according to the Page/Instagram/Threads account IDs you have entered. All of the above has only been tested with simulated data and has not yet been tested with real credentials.
- **Local crisis support and AI identity reminder:** crisis rules run only on your computer as fixed local rules, with zero extra model calls, no network request, and no sensitive content sent to a third party. Everyday exaggeration (such as 累死, 想睡覺, 笑死, 想死你了) is excluded before classifying as `none`, `elevated`, or `crisis`. On a crisis signal it skips model role-play generation, returns a non-role-play support message with the configured region's resources, and clears pending quiet-hours, affectionate-request, and wake candidates without deleting your saved settings; crisis messages are not error notices and carry no credential reminder. Support resources default to Taiwan (安心專線 1925, 生命線 1995, 張老師 1980, 立即危險 110／119) and can be switched in Settings to Hong Kong, Japan, the United States, the United Kingdom, or other regions. The AI identity reminder is on by default: on first launch, after 3 hours or 50 messages of continuous chat, on identity questions, or on exclusive promises, a non-role-play banner shows 「提醒：目前對話對象為 AI 程式，並非真人。」; it can be dismissed or turned off, with the consequence stated before and when turning it off (those triggers stop showing the reminder, so remember the conversation partner is an AI program, not a real person). See `docs/wellbeing.md`.
- **Posting costs, out in the open:** before sending, an estimated cost is shown; after sending, the actual usage is recorded. Drafts and windowsill footprints label them separately as 「費用：預估 …｜實際 …（來源）」 ("Cost: estimated … | actual … (source)"), never mixing estimate and actual into one number. For anything not yet sent (a draft, blocked by the sleep guard, refused locally, or failed before sending), actual usage is 0. Meta has no local quota ledger, so the source is marked as not reported by the platform. For X/YouTube, "actual" is a local-ledger estimate — the platform does not report per-action costs — and when the result is unclear it is marked as only a local estimate. This has not yet been tested against real bills.
- **Rapid-fire settings edits:** when you change settings fields in quick succession, the most recent change wins. If you save, then change the same field again before the old response comes back, the old response will not overwrite the value you are editing or have already changed; a successful save only updates fields with no newer edit.

### Sharing in six steps: from waking up to your reply

1. **Wake up:** at the start of each routine window, the character first decides whether to skip the whole window (default 20% chance). If not skipped, it picks a non-round-hour time inside the window to wake. During quiet hours and sleep it does not wake, fetch, post proactively, or comment proactively, and the end of quiet hours does not trigger an immediate make-up wake-up.
2. **Fetch content:** it only fetches platforms with credentials set, within the core's caps (for example, YouTube comments default to at most 3 videos per wake-up, 3 comments each, adjustable). On quota limits, rate limits, or sleep/stop guards, it stops fetching.
3. **Score and decide:** the core scores each item by taste (liked keywords and accounts, topic score, freshness, mood, desire to share). Below the "record threshold" it stays silent; between the "record threshold" and the "share threshold" it only records the item in the windowsill footprints and does not bother you.
4. **Check whether sharing is allowed:** after reaching the "share threshold," an item still has to pass topic cooldown, proactive-contact cooldown/daily cap, quiet hours, and similar checks before it is shared. If settings allow platform posting and the day's posting cap still has room, it may take the posting branch first, but it still shows in local chat first. When blocked by cooldown, sleep, or quiet hours, it only records and does not share.
5. **Share and record:** in local chat it attaches the title, link, and "why this is worth sharing," and writes to the windowsill footprints, short-term memory, and diary. The sharing branch updates `lastShare` and pushes to the local web page or browser notifications according to your settings (browser notifications require you to explicitly turn them on).
6. **Your reply and platform posting:** replying 「喜歡」 ("like"), 「不喜歡」 ("dislike"), or 「忽略」 ("ignore") updates tastes, mood, and preferences. Platform posting follows the writing mode: `pending` creates a draft and waits for your confirmation; only `auto` sends directly (X/Meta; YouTube never posts automatically). An unclear result (`unknown`) is only marked, never automatically resent.

### How to apply for platform API credentials (in plain language)

This section lists official websites only. Actual screens, prices, and quotas may change; the official pages win. The first time, you can skip all of this and just chat, then come back and apply when you want the character to read platforms or post. Paste every value only into the `.env` file in your local installation folder or the password fields on the local host settings page — never into chat, screenshots, or source code.

**First, how the fields divide the work:**

- YouTube: `YOUTUBE_API_KEY` reads public data. `YOUTUBE_ACCESS_TOKEN` is an optional short-lived token (a temporary pass). When `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`, and `YOUTUBE_REFRESH_TOKEN` are all filled in together, the plugin automatically renews the access token through Google's official token endpoint (the official address that issues tokens).
- X: `X_BEARER_TOKEN` reads public post search. When `X_CLIENT_ID`, `X_CLIENT_SECRET`, and `X_REFRESH_TOKEN` are all filled in together, it can read the timeline of accounts you follow and post. `X_DAILY_BUDGET_USD` is the daily US-dollar cap that must be greater than 0 to enable X.
- Meta: `META_FACEBOOK_PAGE_TOKEN` (Facebook Page posts), `META_INSTAGRAM_ACCESS_TOKEN` (Instagram business-account media), `META_THREADS_ACCESS_TOKEN` (Threads posts). `META_ACCESS_TOKEN` is only a fallback when none of the three dedicated fields is filled in.

#### YouTube Data API v3

Official links: [getting started](https://developers.google.com/youtube/v3/getting-started), [registering an application](https://developers.google.com/youtube/v3/registering_an_application), [quota costs](https://developers.google.com/youtube/v3/determine_quota_cost), [server-side OAuth](https://developers.google.com/youtube/v3/guides/auth/server-side-web-apps), [Google Cloud Console](https://console.cloud.google.com/), [configuring the OAuth consent screen](https://developers.google.com/workspace/guides/configure-oauth-consent), [quota extension form](https://support.google.com/youtube/contact/yt_api_form), [Google's official OAuth 2.0 Playground](https://developers.google.com/oauthplayground).

Plain-language steps (API key — reads search results, video information, and public comments):

1. Sign in to Google Cloud Console with your Google account and create a new project at the top right (any name is fine).
2. On the left, go to "APIs & Services" → "Enabled APIs & services" → "Enable APIs and services," search for "YouTube Data API v3," and enable it.
3. Go to "Credentials" → "Create credentials" → "API key," copy the generated key, and paste it into `YOUTUBE_API_KEY`.
4. We recommend restricting the API key so it can only call the YouTube Data API v3 (optional).

Plain-language steps (OAuth — reads new videos from your own subscriptions, comments, and likes; OAuth is the flow where you sign in and approve access instead of handing over your password):

1. In the same project: "APIs & Services" → "OAuth consent screen." Choose "External," fill in an app name and contact email. During testing, add your own Google account under "Test users."
2. "Credentials" → "Create credentials" → "OAuth client ID," with application type "Web application." The redirect URI (the address Google sends you back to after approval) can be `http://localhost:8080` for testing.
3. Note the client ID and client secret (the secret is shown only once) and paste them into `YOUTUBE_CLIENT_ID` and `YOUTUBE_CLIENT_SECRET`.
4. Go to Google's official OAuth 2.0 Playground, use the client ID/secret you just made, and tick a scope (a permission range): read-only subscriptions can use `https://www.googleapis.com/auth/youtube.readonly`; writing such as comments and likes uses `https://www.googleapis.com/auth/youtube.force-ssl`. After authorizing, generate a refresh token (a longer-lived pass used to get fresh short-lived ones) and paste it into `YOUTUBE_REFRESH_TOKEN`.
5. If you would rather not set up a refresh token, you can paste a short-lived access token into `YOUTUBE_ACCESS_TOKEN` instead. It expires in about 1 hour; after that the plugin marks reading as unavailable and you need to get a new one.

- **Permissions:** an API key can only read public data. Subscription content and any writing require OAuth.
- **Cost and quota:** there is no charge, but each Google Cloud project has a daily quota: search (`search.list`) 100 times per day; all other endpoints together 10,000 units per day. Quota resets at midnight Pacific Time. Common costs: search 1, video information 1, channel information 1, comment list 1, adding/replying to a comment 50, liking 50 units. For more quota you must fill in the official quota extension form, and it only increases if approved.
- **Token expiry:** an API key stays valid long-term unless you delete it. An OAuth access token lasts about 1 hour. A refresh token in "External + Testing" status lasts about 7 days; after publishing and passing verification it lasts longer. Revoking access, 6 months without use, or changing your password also invalidates it. Authorizing an unverified app shows an "unverified app" warning; for your own use only, add your account as a test user during the testing stage.
- **Common failures:** "API not enabled" means you forgot to enable the YouTube Data API v3. "Quota used up" means wait for the Pacific Time midnight reset. Authorization failing is usually because the authorizing account is not on the test-user list. A 401 means the token expired or was revoked. Captions being unreadable is because the YouTube Data API does not allow downloading other people's video captions; the plugin only reads the title, description, and comments, and marks that.

#### X API

Official links: [developer console](https://console.x.com), [official documentation](https://docs.x.com), [getting access](https://docs.x.com/x-api/getting-started/getting-access), [app settings](https://docs.x.com/resources/fundamentals/developer-apps), [OAuth 2.0 authorization code flow](https://docs.x.com/fundamentals/authentication/oauth-2-0/authorization-code), [pricing](https://docs.x.com/x-api/getting-started/pricing), [rate limits](https://docs.x.com/x-api/fundamentals/rate-limits), [free credits explained](https://docs.x.com/x-api/getting-started/free-credits).

Plain-language steps:

1. Sign in to the developer console with your X account, accept the developer agreement, and fill in the basic details.
2. Create an App (name, description, purpose). Generated keys are shown only once, so copy and save them first.
3. To read public post search: copy the App's Bearer Token and paste it into `X_BEARER_TOKEN`.
4. Reading the timeline of accounts you follow, posting, replying, and liking need user authorization. In the App settings, turn on OAuth 2.0 (Client ID / Client Secret), set the redirect URL to `http://127.0.0.1` (it must match exactly), and tick at least `tweet.read`, `users.read`, `follows.read`, and `offline.access` (add `tweet.write` and `like.write` if you want posting). Paste the Client ID/Secret into `X_CLIENT_ID` and `X_CLIENT_SECRET`.
5. Getting a refresh token: authorize your own account through the OAuth 2.0 authorization-code-plus-PKCE flow (PKCE is an extra safety check in that flow) and obtain a refresh token, then paste it into `X_REFRESH_TOKEN`. This step is harder for general users. If there is no ready-made button, ask a friend who knows OAuth to help, or start with just `X_BEARER_TOKEN` for public search.
6. Buy usage credits in the developer console, and set `X_DAILY_BUDGET_USD` in the plugin settings (the daily cap, in US dollars). X is off by default and only turns on when the daily cap is greater than 0.

- **Permissions:** `tweet.read`, `users.read`, and `follows.read` read posts, user data, and following lists. `tweet.write` and `like.write` post, reply, and like (leave them off if you only read). Only `offline.access` gets you a refresh token.
- **Cost (official pricing page checked 2026-12-27):** pay-as-you-go, no monthly subscription. Buy credits first; usage is deducted as you go. Reading: each post $0.005; user data $0.010; following/follower lists $0.010; like/mute/block lists $0.001. Posting: a normal post $0.015; a post containing a link $0.200; a reply $0.015; a like $0.015. Reading your own account's content is $0.001 per item. Reading the same data repeatedly within 24 hours is deduplicated, but that is not guaranteed. Each billing cycle allows at most 3,000,000 post reads; beyond that needs an enterprise plan. New users can get $20 in credits on their first purchase (the first purchase must be completed first), and the first automatic top-up is matched up to $50, for a total of up to $70, expiring after 3 months.
- **Uncertainty, stated plainly:** the old plan page at `developer.x.com` (Free / Basic $200 / Pro $5,000) does not agree with the pay-as-you-go pricing page at `docs.x.com`. What `console.x.com` shows is what counts. Some endpoints may require a higher plan; the program is implemented against the official v2 endpoints, so if you hit a 403, compare against the official plan descriptions.
- **Token expiry:** a Bearer Token stays valid long-term unless regenerated or revoked. An OAuth 2.0 user access token lasts about 2 hours; only with `offline.access` is there a refresh token for automatic renewal. Refresh tokens are single-use. The plugin renews through the official `POST https://api.x.com/2/oauth2/token`, refreshing the same credential only once at a time; when a new refresh token arrives it is written back atomically (all at once, never half-written) to the local `.env` with permission `0600`, and is not logged, printed, or put in state files. OAuth 1.0a keys (API Key/Secret, Access Token/Secret) are already disabled for new Apps and retire on 2027-03-31; do not use them.
- **Common failures:** 401 means the credential is wrong or revoked. 403 means insufficient permission (an endpoint needing user authorization was given only a Bearer Token) or the plan does not open that endpoint. 429 means the rate limit was exceeded or credits are insufficient (requests are blocked when the balance is negative). With no daily cost cap set, X stays off and neither reads nor posts.

#### Meta Graph API (Facebook Pages, Instagram business accounts, Threads)

Official links: [app dashboard](https://developers.facebook.com/apps), [developer registration](https://developers.facebook.com/documentation/development/register), [creating an app](https://developers.facebook.com/documentation/development/create-an-app), [Graph API overview](https://developers.facebook.com/docs/graph-api/overview), [rate limiting](https://developers.facebook.com/docs/graph-api/overview/rate-limiting), [long-lived tokens](https://developers.facebook.com/docs/facebook-login/guides/access-tokens/get-long-lived), [app modes](https://developers.facebook.com/docs/development/build-and-test/app-modes), [access levels](https://developers.facebook.com/docs/graph-api/overview/access-levels), [App Review](https://developers.facebook.com/documentation/resp-plat-initiatives/individual-processes/app-review), [business verification](https://developers.facebook.com/documentation/development/release/business-verification), [Instagram platform overview](https://developers.facebook.com/documentation/instagram-platform/overview), [Instagram business login](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/business-login), [creating an Instagram app](https://developers.facebook.com/documentation/instagram-platform/create-an-instagram-app), [Threads getting started](https://developers.facebook.com/docs/threads/get-started), [Threads overview](https://developers.facebook.com/documentation/threads/overview), [Threads long-lived tokens](https://developers.facebook.com/documentation/threads/get-started/long-lived-tokens), [Graph API changelog](https://developers.facebook.com/docs/graph-api/changelog).

Plain-language steps:

1. Register as a developer on the Meta developer site with your Facebook account (phone and email verification codes, choose an occupation).
2. Create an app in the app dashboard and pick its purpose: for a Page choose "Manage everything on your Page"; for Instagram choose "Manage messaging & content on Instagram"; for Threads choose "Access the Threads API." Note the App ID and App Secret.
3. Apps start in "development mode": only app roles (you) can authorize, and using it yourself needs no App Review. Letting other people use it is what requires App Review and business verification.
4. Facebook Page: you need a Page you manage. Use the official Graph API Explorer (`https://developers.facebook.com/tools/explorer`) to get a user token for the app, then exchange it for the Page's Page access token (`GET /me/accounts`) and paste it into `META_FACEBOOK_PAGE_TOKEN`. Permissions needed: `pages_show_list` and `pages_read_engagement` (reading posts); add `pages_manage_posts` to post.
5. Instagram: only business or creator accounts are supported; personal accounts are not. Add the Instagram product to the app, set up Instagram business login (note the Instagram App ID/App Secret), authorize, obtain a long-lived token, and paste it into `META_INSTAGRAM_ACCESS_TOKEN`. Permissions needed: `instagram_business_basic` (reading media); add `instagram_business_content_publish` to post.
6. Threads: add the Threads product to the app, add the test account as a Threads Tester, and accept the invitation under the Threads account's settings → website permissions. After authorizing, obtain a long-lived token and paste it into `META_THREADS_ACCESS_TOKEN`. Permissions needed: `threads_basic` (reading posts); add `threads_content_publish` to post.
7. When all three platforms are only for your own accounts, they can all be used in development mode with standard access. Paste tokens only into the local `.env`.

- **Permissions:** Page: `pages_show_list`, `pages_read_engagement`, `pages_manage_posts` (only needed for posting), `business_management` (when using a business system user). Instagram: `instagram_business_basic`, `instagram_business_content_publish` (only needed for posting). Threads: `threads_basic`, `threads_content_publish` (only needed for posting), `threads_read_replies` (only needed for reading replies). Personal Facebook accounts and personal Instagram accounts are not supported, and the plugin does not try to read them. The official documentation gives the Page-reading permission name inconsistently in two places (`pages_read_engagement` and `pages_manage_read_engagement`); this guide uses `pages_read_engagement`.
- **Cost and rate limits:** Meta has not published a Graph API price or per-call pricing page. The current official documentation lists only rate limits, with no per-call fee; if pricing is published later, the official word wins. With a Page token, the limit is 4,800 × the number of engaged users per 24 hours. Instagram and Threads allow 4,800 × impressions per 24 hours (Threads counts a minimum of 10). The app as a whole also has an hourly call cap. An Instagram business account can make at most 100 API posts per 24 hours; Threads allows 250 posts and 1,000 replies per 24 hours.
- **Token expiry:** short-lived tokens last only a few hours. A long-lived user token lasts about 60 days. A long-lived Page access token has no expiry date (changing your password or revoking authorization still invalidates it). Instagram long-lived tokens last 60 days and can be renewed. Threads long-lived tokens last 60 days, can only be renewed after at least 24 hours, expire if not renewed within 60 days, the authorization itself lasts 90 days, and private profiles cannot be extended. The plugin uses Graph API v25.0 (officially usable until 2028-07-29); the official latest is v27.0 (released 2026-11-04).
- **Common failures:** 401/190 means the token expired or is invalid — get a new long-lived token. 403 means insufficient permission (missing `pages_read_engagement`, `instagram_business_basic`, `threads_basic`, and so on) or the app is in development mode and the authorizing account is not an app role. Not being able to read a Page means no content-creation or management permission for that Page. Not being able to read Instagram means a personal account instead of a business/creator account, or no linked Page. Not being able to read Threads means the account was not added as a Threads Tester and did not accept the invitation, or the app is unpublished / has not passed App Review (which only affects users who are not app roles). Error codes 4/17/32 are rate limits — wait for the cooldown and try again. The app-role list holds at most 15 accounts not linked to a verified business.

#### Things that could not be confirmed, or are uncertain

- X's pricing disagrees between two official pages (pay-as-you-go vs the old subscription plans). This is marked above; what `console.x.com` shows is what counts.
- Meta has no official Graph API pricing page, so all we can say is that no fee has been officially published.
- The official documentation gives the Page-reading permission name inconsistently in two places; this guide uses `pages_read_engagement`.
- The details of Google's "Personal mode" for personal use and verification exemptions were not checked item by item; this guide only covers test users and the unverified-app warning.

### How model costs work (in everyday words)

- **Local model:** runs on your own computer. No subscription, no key, no service-side allowance limit. As long as the computer is on and can handle it, you can keep using it. It does use your computer's memory and electricity.
- **Cloud model:** connects to someone else's server using your own API key. Many services have a free allowance; when it runs out or you go past it, charges may begin. The local host **will not ask you for a credit card, will not charge you automatically, and will not buy a plan for you**. Whether to pay, and for which plan, is between you and that service — please check its prices and free allowance yourself.
- **When the allowance runs out:** the character goes to sleep as described in Step 7 under ["What you can do on the web page"](#what-you-can-do-on-the-web-page), in the "Sleep and waking" item. It does not secretly switch to another paid service, and it does not ask you to subscribe.

### Where state is stored

- Local host state (settings including writing mode, proactive frequency, tastes, push and platform IDs, support-resource region and AI identity reminder switch; chat, diary, sleep and "please subscribe" records, writing-control state, daily-life loop snapshots, windowsill footprints, statistics): by default in the folder named by `UCP_STATE_DIR`; otherwise Windows uses `%APPDATA%\UniversalCompanion`, macOS uses `~/Library/Application Support/UniversalCompanion`, and Linux uses `$XDG_DATA_HOME/universal-companion` (or `~/.local/share/universal-companion` if that is not set).
- Plugin core state and quotas: the `core` subfolder inside that same state folder.
- The layered boundary: the core keeps routine, mood, desire to share, memory, diary, and quota state. Presentation state — sleep state, "please subscribe" records, local chat messages, proactive-message times, and the like — stays in the host. If the daily-life loop later needs to remember interaction, sleep, or refusal events, the host will report those events to the core as facts. This split does not change the state file format.
- Keys and platform credentials: only in the installation folder's `.env` (POSIX `0600`) and in program memory. They are never written into state files, web page snapshots, logs, or the startup summary. The temporary passcode for the web page session exists only in memory; it is not stored on disk and not shown in the startup summary.
- Starting over: close the local host, then back up or rename that state folder. Do not directly delete a diary and chat history you still want to keep.

### The read-only local demo host (still here)

If you only want to confirm "the plugin core loads on this computer," without opening a web page or setting up a model, run `node scripts/minimal-host.mjs --check` in a terminal in the installation folder (or choose the read-only demo when the launcher asks). It shows something like this:

```text
============================================================
Universal Companion Plugin｜本地示範宿主（唯讀）
這不是社群 App，不會連線到平台，也不會發文。

【已載入】
插件核心：成功建立
發文：關閉（預設）
唯讀模式：是
網路平台：全部關閉（此示範不連線）
金鑰：未找到 .env，或沒有可用的金鑰欄位
人設：小葵（官方範例 docs/persona/example.json）
人設活躍時段：20:00–23:00（Asia/Taipei）
狀態儲存：本次示範不寫入檔案

下一步：這只證明插件核心能在你的電腦載入。真正的聊天、讀取或發文，需要另一個支援此插件的宿主；目前本專案沒有內建完整社群介面。

按 Enter 關閉視窗。
============================================================
（文字示意，非真機截圖）
```

In English: "Universal Companion Plugin | Local demo host (read-only). This is not a social app; it does not connect to platforms and does not post. [Loaded] Plugin core: created successfully. Posting: off (default). Read-only mode: yes. Network platforms: all off (this demo does not connect). Keys: no `.env` found, or no usable key fields. Persona: 小葵 (official example `docs/persona/example.json`). Persona active hours: 20:00–23:00 (Asia/Taipei). State storage: this demo writes no files. Next step: this only proves the plugin core loads on your computer. Real chatting, reading, or posting needs another host that supports this plugin; this project currently has no built-in complete social interface. Press Enter to close the window." (Text illustration, not a real screenshot.)

What this demo host does:

- Creates a companion object (the companion character the plugin core builds) with the official plugin core, confirming the core really loads on your computer.
- Reads the installation folder's `.env` (if present) and `persona.local.json` (if present), showing only how many key fields there are, never the key contents.
- Shows the current settings: posting off, read-only mode on, all network platforms off.
- Does not connect to the network, read social platforms, post, or write state files (memory, diary, and other record files).

**What it does not do:** it has no chat window, does not fetch YouTube/X/Meta content, does not post for you, and is not a complete host. It is a "smallest runnable example." To chat, use the local host (local web page) above.

### So what is the real next step?

The built-in local host already lets you **set up a model on your own computer, chat privately, receive proactive messages, experience sleep and waking, and view the daily-life loop and windowsill footprints**. With platform credentials filled in, it can also read YouTube/X/Meta through official APIs and, when writing is on, create drafts awaiting confirmation (or send according to `auto` mode). But this project still has no built-in complete social interface, and no official list saying "download this host and the social features just work." If you later want to use more social features for real:

1. You need a Node.js host program that supports this plugin. Core logic loads from `src/index.mjs` (the core can use optional state storage through `src/state.mjs`, which the core may depend on). The host-layer API (the local host, host-layer persona validation and the "please subscribe" module, and the compatibility-exported state storage) loads from `src/host-entry.mjs`. Follow that host's own documentation for account authorization, keys, platform rules, and posting switches. The "please subscribe" module `src/host/requests.mjs` is pure logic with no dependence on Node's HTTP/file-system modules, so other hosts can reuse it directly.
2. To use platform keys or a persona, the host must read `.env` and `persona.local.json` itself and pass them into the plugin; the plugin core does not read them automatically.
3. The **Smallest working example** in the README (the project description file) is an API example for developers, not host installation or connection steps. Run with default settings it may need platform credentials (such as keys or login authorization), and it cannot be used directly as a chat app.
4. If a third-party host appears in the future (made by neither the official project nor you), first confirm its source and license (who made it, and what use is allowed). Do not hand your keys to an unknown program just for "one-click activation."

Until you find a trustworthy social host, this package **is suited** to verifying official files, running tests, practicing the optional settings, chatting with the local host, and running the local read-only demo. It **is not suited** to being a complete social app or an automatic posting tool.

## Six risk reminders, in everyday words

1. **Keys are like passwords:** `.env` is a plain-text file with no encryption, and in a synced folder it may be synced and uploaded. Skip it the first time; only set up a model service once you are sure you will use it.
2. **Be careful with synced folders:** sync services like OneDrive back folders up to the cloud. The installer warns you, but whether to set anything up there is finally your decision.
3. **Read signature confirmations carefully:** if Windows Authenticode or macOS codesign cannot confirm Node.js's publisher, the launcher asks you. If it was not installed from the official `nodejs.org`, choose `N` — do not casually type `Y`.
4. **An integrity check cannot prove origin:** `SHA256SUMS` only helps you discover missing or altered local files; it cannot prove who made the package. Get it from the maintainer or the official repository.
5. **Watch model costs yourself:** a local model is free with no service-side allowance. A cloud model uses your key and free allowance, and may start charging when that runs out. The local host does not bind a card or charge automatically, but you must check the prices and allowance of the service you use. When the allowance runs out, the character goes to sleep; it does not secretly spend money.
6. **Posting is on by default, but you must be told:** both the core and the local host default to writing on (`pending` mode). First use, the settings page, and the enable point all tell you clearly, and provide a one-click off switch (the off state survives restarts). Without platform credentials nothing is written; X is off by default and personal Meta accounts are not supported. The local host's daily-life loop never posts to YouTube automatically, and the read-only demo host does not connect to the network either. If another host uses the core defaults, we likewise recommend starting in "draft awaiting confirmation" mode rather than automatic posting.

## What has been verified so far, and what has not

- **The latest status, test counts, and past verification/CI records are gathered in [docs/STATUS.md](docs/STATUS.md).** Only the points users need are kept here: automated tests (Linux) and CI passing only mean the automated checks passed. **Even passing CI is not the same as double-click verification on a real machine.** The **Windows and macOS installation flows** (including PowerShell, Gatekeeper, SmartScreen, and file-manager interaction) have **not yet been natively tested**. Until they are verified on real Windows/macOS machines, we do not claim cross-platform double-clicking is complete. The Windows/macOS screens in this guide are text illustrations, not real screenshots.
- **Covered by automated simulated tests:** Windows/macOS launcher-flow paths containing spaces, Chinese user names, OneDrive/iCloud synced folders, and insufficient permissions (simulated tests, not real-machine runs); install location following the system Documents folder (Windows known folder including OneDrive redirection, macOS `~/Documents`, Linux `XDG_DOCUMENTS_DIR`). When the home directory itself contains spaces, the official older tests' handling of the full path may still fail; that remains in the unverified range.
- **Not yet tested with real credentials or real bills:** platform connection self-checks, posting cost estimates and actual usage, actual reading and posting on each platform's API, real OAuth authorization and refresh, X plan endpoint availability, and Meta permissions and App Review have all only been verified with simulated data. The Windows/macOS Node.js-missing branch and local host operation on real machines, manually allowing browser system notifications, and real model connections have also not been run natively. Image URL checking only canonicalizes the initial URL and does a best-effort DNS check; DNS rebinding or HTTP redirects when a platform later fetches the image itself cannot be completely prevented locally.
- **Linux automatic extraction:** needs `curl`, `sha256sum`, and `tar`. On unsupported processor architectures, install a suitable Node.js through your distribution's graphical software manager.

## When something goes wrong

**Node.js still not found after pressing Enter:** confirm the official install or download finished and the version is at least 22.13.0. On Linux, if you downloaded a `.tar.xz`, confirm the file stayed in `Downloads`; the launcher verifies and extracts it itself. Official download page: `https://nodejs.org/en/download`.

**The Linux Node archive cannot be verified:** confirm your network is working and re-download the `.tar.xz` for your processor architecture from the official Node download page. Do not skip the SHA-256 comparison.

**The GitHub API temporarily refuses requests:** check your network connection and double-click the start file again later. At that point the official source has not finished downloading.

**Git blob SHA or Git tree verification fails:** the installer stops and does not run the downloaded content. Please note down the error; do not manually skip the comparison.

**The official tests fail:** look up at the lines marked ✖; if it was a test failure, note the name of the first failed test, and report it if it still fails after rerunning (you can also include your Node.js version and operating system). Double-clicking the start file again creates another new installation folder and does not overwrite the previous one.

**The Linux start file will not run:** in your file manager, open the file's properties and set the start file to "allow executing as program," then double-click it. Do not drag the file into a text editor.

**The local host does not appear, or the web page does not open:** confirm you double-clicked `START_HERE_*` inside the installation folder in Documents, or run the package again and answer `y` on the success screen. If the browser did not open by itself, paste the `http://127.0.0.1:<port>/` address printed in the launcher window into your browser. If you see a "local host could not start" message, note down the error message and your operating system.

**The platform connection self-check, windowsill, chat, or wake-up shows a credential error / insufficient permission / allowance used up / network problem / other problem:** every error screen goes through the same shared error module and shows only a plain-language category and a suggested next step, never raw platform or model error messages. Every error carries this reminder: 「⚠️該訊息可能有你的密鑰，如果你要截圖或分享，請先確認會自行遮住以及勿公開散布，另外我是不會記住這訊息，已遺忘。」 ("⚠️ That message may contain your secret key. If you want to screenshot or share it, please first make sure you will cover it up yourself and do not spread it publicly. Also, I will not remember that message — already forgotten.") Local records store only four fields — category, time, platform, and the screen where it happened (one of 自檢 self-check / 窗台 windowsill / 設定 settings / 聊天 chat / 叫醒 wake-up / 聊天紀錄 chat history). Follow the suggestion to check credentials, permissions, allowance, or network, then try again.

**The character says 「我餓到無法動了，去睡覺囉」 ("I'm so hungry I can't move; off to sleep I go"):** the model allowance ran out or the model cannot be reached. Check your network, cloud key, and free allowance, or switch to a local model on the web page. Press the "wake up / reconnect" button, or save a model-settings change; once the model is back, the character wakes and first reports that it is okay. While asleep it does not reply or post, and memory and diary are kept.

**Chat never replies, and the character has not gone to sleep either:** confirm a model is selected at the top of the web page and you pressed "save settings." For a local model, make sure that service is actually running on your computer and that the endpoint address and model name are correct. The real connection only happens on the first chat.

---

Looking for the Chinese version of this guide? See the [Traditional Chinese guide](INSTALL-ME-FIRST_zh-TW.md).
