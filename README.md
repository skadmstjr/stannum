<p align="center">
  <img src="icon.png" width="56" alt="Stannum logo">
</p>

<h1 align="center">Stannum</h1>

<p align="center">
  Press a hotkey, click anywhere on your screen, and get an AI annotation right there.
</p>

<p align="center">
  <b>English</b> · <a href="README.ko.md">한국어</a>
</p>

<p align="center">
  <img src="docs/demo.gif" width="720" alt="Press Alt+Q, click a chart, ask a question, and the answer streams in beside it while the source sentences get highlighted">
</p>

---

## Why

Some AI tools for reading papers let you ask about a figure directly, translate with one click, or mark the important parts. With an ordinary AI chat, though, you have to take a screenshot, move it into the chat window, and type your question again every time.

Stannum removes those steps. You ask right on top of whatever you are looking at, and the answer appears in the same spot. Papers, lecture slides, code, web pages: anything on your screen works.

> **About the name** — Stannum is the Latin name for tin (Sn). The app was first called 주석 (*jusuk*), which in Korean means both "annotation" and "tin". Tin is used to plate a thin layer over other metals, and this app lays a thin layer over your screen.

## Features

| | |
| --- | --- |
| **Ask anywhere** | Whatever program you are in, press the hotkey (`Alt+Q` by default) and click where you have a question. |
| **Answer in place** | A line extends from the point you clicked, and the answer streams in at its end. No separate window opens. |
| **Quick actions (+ menu, / commands)** | Send common requests like Explain, Translate, Summary, Solve and Review with one button or a command like `/translate`. You can add and edit your own. |
| **Web search** | When the screen alone is not enough or you need current information, the AI searches the web and names its sources. |
| **Attachments** | Send PDFs, images, code and other files along with the screen. You can drag them onto the input bar. |
| **Speak and listen** | Ask by voice with Windows voice typing, and have answers read aloud. |
| **Highlight the source** | When an answer comes from text on your screen, Stannum highlights the sentences it is based on. The **Highlight** action marks just the key sentences on screen. |
| **Follow-up questions** | Hover over an answer to get a box for continuing the same conversation. |
| **Many notes at once** | Notes stay until you close them. Pin several around the screen to compare, and drag them where you like. |
| **Stays out of the way** | Clicks outside notes go straight to the program underneath. Keep notes open while you watch a video or keep working. |
| **Choose your AI** | Pick Claude, GPT or Gemini. Click the AI name in the input bar to switch for each question. |
| **Your subscription or an API key** | Use the Claude, ChatGPT or Google subscription you already have, or connect with an API key. |
| **Setup guide** | On first launch, buttons walk you through choosing an AI, installing, signing in and checking the connection. |
| **Auto-update** | New versions download in the background and apply the next time you start Stannum. |
| **English and Korean** | The app and AI answers can be in English or Korean. A new install follows your Windows language. |

<p align="center">
  <img src="docs/ask.png" width="360" alt="The input bar with the + menu open">
  <img src="docs/hover.png" width="360" alt="Hovering over an answer shows its background and menu">
</p>

## Install

### 1. Download the installer

**Download `Stannum-Setup-<version>.exe` from the [Releases page](https://github.com/skadmstjr/stannum/releases/latest) and run it.** It installs in a few seconds and adds Stannum to your desktop and Start menu. No admin rights or Node.js needed.

> **If you see "Windows protected your PC"** — this warning appears because the app is made by an individual and has no Microsoft code-signing certificate. Click **More info**, then **Run anyway**.

You need Windows 10 or 11 and one of the following.

| AI | With a subscription | With an API key |
| --- | --- | --- |
| Claude | A paid Claude plan (Pro or higher) | An Anthropic API key |
| GPT | A ChatGPT plan (Plus or higher) | An OpenAI API key |
| Gemini | A Google account | A Google AI Studio API key |

### 2. Follow the setup guide

When the install finishes, Stannum starts and the setup guide opens. Use the **English / 한국어** buttons at the top right to change the language.

1. **Choose AI** — Pick Claude, GPT or Gemini. Anything already on your computer is marked "Ready to use".
2. **Connection** — If you have a subscription, choose **Connect with your subscription** (recommended, no extra charge). Otherwise choose **Connect with an API key** (pay for what you use).
3. **Connect**
   - Subscription: **Install** sets up the company's official command-line tool (Claude Code, Codex CLI or Antigravity CLI) for you. Then click **Open sign-in** and sign in when your browser opens. Finally, **Check** sends a short question to confirm everything works.
   - API key: create a key from the **Create a key** link, paste it, and click **Check and save**.
4. **Done** — Press `Alt+Q` and click where you have a question.

Signing in and creating an API key use your own account, so you do those yourself. The guide does the rest. To connect another AI later, click **Setup Guide** in Settings.

<details>
<summary><b>Run from source (for development)</b></summary>

Requires Node.js 18 or later.

```powershell
git clone https://github.com/skadmstjr/stannum.git
cd stannum
npm install
npm start
```

`start.bat` does the above in one step, and `make-shortcut.bat` creates a shortcut that starts without a console window. Build the installer with `npm run dist`. Pushing a tag that starts with `v`, or running the **Release** workflow from the Actions tab, makes GitHub Actions build the installer and publish it to Releases.
</details>

## Usage

### The basics

1. On any screen, press **`Alt+Q`**. The screen brightens slightly and a hint appears at the top.
2. **Click** where you have a question. An input bar appears there.
3. Type a question and press **Enter**, or press **+** to pick a quick action. The **Nearby / Full screen** button in the input bar chooses how much of the screen to send with this question.
4. A line extends from the point you clicked and the answer streams in.

Press `Esc` to cancel picking a point or typing.

### Quick actions (+ menu)

Press **+** on the right of the input bar and a circle with an icon for each action fans out around it. Hover a circle to see its name. Click a circle, or with the menu open press the **number key** shown at its top left, to send it right away.

| Key | Icon | Name | Area sent | What it does |
| --- | --- | --- | --- | --- |
| 1 | Light bulb | Explain | Around the click | Explains simply what the pointed part is and what it means. |
| 2 | Translate | Translate | Around the click | Translates into natural English, or into Korean if it is already English. |
| 3 | List | Summary | Full screen | Summarizes the whole screen in three lines. |
| 4 | Check | Solve | Around the click | Gives the answer to the pointed problem with step-by-step working. |
| 5 | Magnifier | Review | Around the click | Points out mistakes or things to fix in text or code, without rewriting it. |
| 6 | Highlighter | Highlight | Full screen | Highlights the 3 to 5 most important sentences on screen, with one line on why each matters. |

If you type something before clicking an action, it is sent along as an extra request. For example, type "in the context of this paper" and click **Explain** to get an explanation that fits the paper.

In Korean mode the default actions have Korean names and prompts (설명, 번역, 요약, 풀이, 검토, 핵심), and Translate goes into Korean.

### Slash commands

Type `/` in the input bar to list the quick actions. Pick one with the arrow keys, fill it in with `Tab` or `Enter`, and add an extra request if you like.

```
/translate
/explain like I'm in high school
/solve just the answer
```

You only need the first letters: `/tr` is enough to pick Translate from the list. If you rename an action in Settings, its command changes too.

### Attachments

- Click **File** in the input bar, or drag files onto it. Up to 5 files at a time, 30 MB each.
- Click an attached file's name to remove it.
- Files the AI can read (PDF, images, text, code) work best. For formats that are hard to read, such as .hwp or .docx, convert to PDF first.

### Speak and listen

- **Ask by voice**: click **Voice** in the input bar to open Windows voice typing (`Win+H`). When your words appear in the box, press `Enter`. The first time, you may need to allow voice typing in Windows settings.
- **Listen to answers**: hover over an answer and click **Listen**. Click again to stop. Turn on *Read answers aloud when they finish* in Settings to hear every answer automatically.

### Highlights

- **Sources**: when you ask about text on your screen, the sentences the answer is based on get highlighted. Answers that do not come from on-screen text are not highlighted.
- **Key sentences**: the **Highlight** action (key 6) or `/highlight` marks the key sentences on screen.
- **Which answer**: hover over an answer to darken its highlights.
- **Show or hide**: hover over an answer and click **Unhighlight** to hide them. You can turn the feature off entirely in Settings.
- **When you scroll**: highlights are drawn where the text was when you asked. If the screen underneath changes (scrolling, switching windows), Stannum notices, hides the highlights and shows **Find again** below the answer. Clicking it finds the same sentences on the current screen by text, without asking the AI again.

### Working with answers

- **Normally**: answers float as text with no background, so they do not cover the screen.
- **On hover**: a white background appears for easier reading, with **Listen**, **Copy** and **Close** at the top right and a follow-up box at the bottom.
- **Move**: drag an answer by its title line. It stays connected to the point you clicked.
- **Clear all**: right-click the ※ icon in the tray and choose **Clear all notes**.

## Settings

Click the ※ icon in the tray to open Settings. Click **Save** at the bottom to apply changes.

| Setting | Description |
| --- | --- |
| **Language** | Language for the app and for AI answers: English or 한국어. If you never edited the quick actions, their names and prompts switch too. |
| **Hotkey** | Click the box, then press the combination you want. Include Ctrl or Alt so it does not clash with other programs. |
| **AI** | The default AI for questions. Each card shows its connection status. |
| **Connection** | For each AI, choose **Subscription** (sign in through its command-line tool) or **API key**. |
| **API key** | With the API key connection, add or remove the key. It is stored only on this computer, locked with Windows encryption, and never shown again. |
| **Model** | Pick the model from the list: default, fast, balanced, thorough. Models not in the list can be entered with "Other (type a name)". Remembered separately for each AI and connection. |
| **Program path** | A collapsed field for the subscription connection. If you installed the AI tool somewhere else, enter the full path to its program. |
| **Font** | Orbit (futuristic), Pretendard (clean) or the system font. |
| **Area for typed questions** | How much of the screen typed questions send by default: around the click or the full screen. You can also switch per question in the input bar. |
| **Allow web search** | Lets the AI search the web when needed. While it searches, the answer shows "Searching the web". |
| **Highlight sources** | Highlights the on-screen sentences an answer is based on. Turning it off also skips text recognition, making answers 1 to 3 seconds faster. |
| **Read aloud** | Reads every answer aloud when it finishes. |
| **Start with Windows** | Starts Stannum in the tray when you turn on your computer. Installed version only. |
| **Capture size around the click** | How much the "around the click" area crops, centered on your click. Default 900×560. |
| **Quick actions** | Add, edit, delete and reorder the + menu actions. |

### Make your own quick actions

A quick action is really **a saved request**. What you put in decides what Stannum is for.

- **Name**: shown on the answer and used as the `/name` command. Up to 12 characters.
- **Menu label**: shown when you hover the circle, and also works as a `/command`. Up to 12 characters.
- **Icon**: the picture inside the + menu circle, chosen from 13 such as light bulb, translate, chart and code.
- **Area**: *Around click* sends only the area near the point; *Full screen* sends the whole monitor.
- **Request**: the text sent to the AI when you click the button.

Some ideas:

| Name | Area | Request |
| --- | --- | --- |
| Cite | Around click | Explain why this citation is used here and what evidence it provides for the sentence. |
| Figure | Around click | Explain what this figure or chart shows, focusing on the axes and the main trend. |
| Error | Around click | Tell me the cause of this error message and how to fix it. |
| Word | Around click | Give the meaning, pronunciation and an example sentence for this word. |
| Notes | Full screen | Turn what is on screen into study notes focused on the key concepts. |

## How it works

```
Alt+Q ─▶ capture the current monitor ─▶ pick a point ─▶ crop around it and save a PNG
                                                              │
        shown live on screen ◀─ answer streams ◀─ chosen AI (claude / codex / agy / API)
```

1. When you press the hotkey, Stannum captures the monitor your mouse is on.
2. It crops the image around the point you click and saves it to a temp folder (`%TEMP%\stannum`).
3. If highlighting is on, Windows' built-in text recognition (Windows.Media.Ocr, `ocr.ps1`) reads the text and its position line by line, and numbers each line.
4. The image, click position, numbered text and your request go to the chosen AI (`claude -p`, `codex exec`, `agy`, or the company's API). The question is passed only through standard input, never as a command-line argument.
5. The answer streams onto the screen as the AI writes it. If it ends with source line numbers (`<<source: 3, 7>>`, or `<<근거: 3, 7>>` in Korean mode), Stannum removes them from view and highlights those lines at their real positions. The AI only picks numbers and the positions come straight from text recognition, so highlights never land in the wrong place.
6. Follow-up questions continue the same conversation with the AI that answered first.
7. While highlights are visible, Stannum checks the screen under them every 1.5 seconds and hides them if it changed.

AI tools only get read access. Claude Code can only read files (`Read`) and, if allowed, search the web (`WebSearch`, `WebFetch`); Codex CLI runs in a read-only sandbox (`--sandbox read-only`); Antigravity CLI runs in plan mode (`--mode plan`). So nothing is changed on your computer through Stannum. Attachments are read from copies in the temp folder, not the originals.

The note window covers the whole screen only while you pick a point; after that it covers just the area with notes. A window that stays over the whole screen makes browsers like Chrome think they are hidden, and they stop playing video and repainting. When you close all notes, the window disappears.

## Privacy and usage

- When you ask, **the captured screen image is sent to the AI company you chose (Anthropic, OpenAI or Google)**. Be careful with screens showing passwords, personal information or confidential work.
- Captures and attachment copies are stored in `%TEMP%\stannum` and deleted on a later start once they are a day old.
- Voice typing is a Windows feature, so what you say is handled according to your Windows speech settings.
- The subscription connection **counts toward your plan's usage**; the API key connection **is billed by each company for what you use**. Setting a spending limit where you created the key is a good idea.
- Stannum has no server. Questions and keys go straight from your computer to each company.
- Settings and the log are stored in `%APPDATA%\Stannum` as `config.json` and `stannum-log.txt`. API keys are kept in `config.json` only in encrypted form, locked with Windows encryption, so they cannot be unlocked on another computer.

## Troubleshooting

<details>
<summary><b>Install fails in the setup guide</b></summary>

- Check your internet connection and click **Try again**.
- Work or school computers may block install scripts by policy. In that case choose **Connect with an API key**, which needs no install.
- Details are logged in `%APPDATA%\Stannum\stannum-log.txt`.
</details>

<details>
<summary><b>The connection check says "Not connected"</b></summary>

Usually the sign-in is not finished yet. Click **Open sign-in** again, finish signing in in the browser, then click **Check**.
</details>

<details>
<summary><b>The answer says the AI tool is signed out</b></summary>

Subscription sign-ins expire from time to time. Click **Sign in again** under the message, finish signing in in your browser, then ask again. You can also sign in from Settings → **Setup Guide**.
</details>

<details>
<summary><b>The answer says "Could not read a response from …"</b></summary>

- In PowerShell, check that the tool you use works: `claude --version`, `codex --version` or `agy --version`.
- Run that tool once by itself and make sure you are signed in.
- If you installed it somewhere else, enter the full path to its program in Settings → **Program path**.
- If Gemini says "This client is no longer supported", the old Gemini CLI was used. Install Antigravity CLI (`agy`).
- Details are logged in `%APPDATA%\Stannum\stannum-log.txt`.
</details>

<details>
<summary><b>Nothing happens when I press the hotkey</b></summary>

Another program may be using the same hotkey. Pick a different combination in Settings. If registration fails, Stannum opens Settings when it starts.
</details>

<details>
<summary><b>Answers are slow</b></summary>

Stannum starts the AI tool fresh for each question, so the first words take a few seconds. Choosing a "fast" model in Settings → **Model** helps. Codex CLI shows its answer all at once when it is done.
</details>

<details>
<summary><b>The capture is black</b></summary>

Copy-protected (DRM) video such as Netflix is blocked from capture by Windows and shows up black. This is expected.
</details>

<details>
<summary><b>Nothing gets highlighted</b></summary>

- Answers based on pictures or general knowledge rather than on-screen text are not highlighted.
- Text recognition uses the languages installed in Windows (Settings → Time & language → Language). English or Korean must be installed.
- Very small text, formulas and handwriting may be misread.
- If `stannum-log.txt` shows `OCR failed`, check the details there.
</details>

<details>
<summary><b>Voice typing does not open</b></summary>

Check that voice typing is on in Windows Settings → Time & language → Speech. Also try pressing `Win+H` yourself to see whether it opens.
</details>

<details>
<summary><b>How do I quit Stannum?</b></summary>

Click **Quit Stannum** at the bottom left of Settings, or right-click the ※ icon in the tray and choose **Quit**.
</details>

## Files

| File | Role |
| --- | --- |
| `main.js` | Hotkey, screen capture and cropping, building the request, settings |
| `i18n.js` | Every piece of text the app shows (English and Korean) and the instructions sent to the AI |
| `agents.js` | Installing and running Claude Code, Codex CLI and Antigravity CLI, and reading their output |
| `apiAgents.js` | Calling the Anthropic, OpenAI and Google APIs directly with an API key |
| `setup.html` · `setup.css` · `setup.js` | The setup guide shown on first launch |
| `overlay.html` · `overlay.css` · `overlay.js` | The transparent window over the screen: picking a point, the input bar, the + menu, answer notes |
| `settings.html` · `settings.css` · `settings.js` | The settings window |
| `preload.js` · `setup-preload.js` | The bridge between the windows and the main process |
| `ocr.ps1` | Reads text and its position from an image with Windows' built-in text recognition |
| `fonts/` | Orbit and Pretendard fonts (SIL Open Font License) |
| `.github/workflows/release.yml` | Builds the installer and publishes it to Releases on a tag or manual run |
| `start.bat` | (Development) installs and runs from source in one step |
| `make-shortcut.bat` | (Development) creates desktop and Start menu shortcuts that start without a console window |

## Roadmap

- [x] Highlight sources and key sentences (text recognition, with the AI picking only line numbers)
- [ ] Draw arrows or circles on non-text areas (pictures, charts)
- [x] One-click installer (.exe) and setup guide
- [x] Start with Windows
- [x] Connect with an API key
- [x] Choose between Claude, GPT and Gemini
- [x] English and Korean
- [ ] macOS support

## License

- Code: [MIT License](LICENSE)
- Fonts: [Orbit](fonts/orbit/LICENSE.txt), [Pretendard](fonts/Pretendard-LICENSE.txt) — both under the SIL Open Font License 1.1
