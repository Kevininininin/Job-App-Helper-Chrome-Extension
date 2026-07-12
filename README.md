# Local Job Application Helper

A privacy-first Manifest V3 Chrome extension that scans application fields, asks a local Ollama model for profile-grounded proposals, lets you review them, and fills only approved values. It never submits an application.

## First-time setup

Follow this order so Chrome can communicate with Ollama:

1. **Install the code.** Download this project, then open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select this project folder.
2. **Install Ollama.** Download and install [Ollama](https://ollama.com/download), then pull a local model, for example:
   ```sh
   ollama pull gemma3:4b
   ```
3. **Allow browser communication (macOS).** In Terminal, run this before launching or reopening the Ollama app:
   ```sh
   launchctl setenv OLLAMA_ORIGINS "chrome-extension://*"
   ```
   Then fully quit and reopen Ollama so it receives the setting. If you use the command-line server instead, run:
   ```sh
   OLLAMA_ORIGINS=chrome-extension://* ollama serve
   ```
4. **Connect the extension.** Open the extension side panel, paste applicant source text (such as a resume), go to **Settings**, choose **Test connection & load models**, and select the model you pulled.
5. **Use it.** Visit an application page and choose **Scan & propose**.

Turn on **Show live Ollama transcript** before scanning to inspect the exact minimized prompt and watch the structured response stream in real time. The transcript is diagnostic and does not bypass validation.

Pasted source text is saved automatically in `chrome.storage.local` and sent to the configured local Ollama endpoint as context during a scan. Model answers must include an exact supporting excerpt from that source (or reference an approved structured fact) to pass validation. **Save .txt file** also exports a backup through the browser.

For stronger isolation, replace the wildcard origin with `chrome-extension://YOUR_EXTENSION_ID` after Chrome assigns the unpacked extension an ID. Keep Ollama bound to loopback; do not expose port 11434 to your network.

## Safety boundaries

- Only extracted field descriptions, saved applicant source text, and approved profile facts go to Ollama.
- Existing field values are preserved.
- Sensitive answers require individual review.
- File uploads, passwords, CAPTCHAs, signatures, certification, navigation, and submission are excluded.
- Custom JavaScript comboboxes are detected but left untouched in this first iteration when deterministic interaction is not safe.

## Development

No build step is required. Run unit tests with:

```sh
npm test
```

After editing extension files, click **Reload** for the extension on `chrome://extensions`.

If every result says the model did not return a valid answer, enable the live transcript and scan again. The first iteration accepts canonical schema keys plus common `field_id`/`profile_evidence` aliases, while still rejecting unknown fields, unsupported options, and evidence that is not in the approved profile.
