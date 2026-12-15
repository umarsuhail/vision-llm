# Deploying vision-llm on a Linux server

This guide covers building a release on your development machine, copying it to a Linux server, and running it under PM2.

## How the app is wired

```
Browser ──HTTPS──▶ reverse proxy ──▶ Next.js (PM2, port 3011) ──HTTP──▶ Ollama on the same machine (port 11434)
                   (your domain)     /api/generate                       OLLAMA_URL, OLLAMA_MODEL
```

- The browser only calls `/api/generate` on the app's own domain. It never calls the model directly.
- By default (`VISION_PROVIDER=ollama`), the Next.js server sends each frame to a vision model served by [Ollama](https://ollama.com) on the same machine and streams the caption back. No external API is called.
- The model handles one image at a time. The app sends the next image only when the model has finished the previous one, so images never pile up.
- The old external backend is still supported: set `VISION_PROVIDER=remote` and `VISION_API_URL` (see [Using the external backend instead](#using-the-external-backend-instead)).

## 1. Server requirements

| Requirement | Check |
|---|---|
| Node.js 20.9 or newer (Next.js 16 requires it) | `node -v` |
| npm | `npm -v` |
| PM2 | `pm2 -v`. To install it: `npm install -g pm2` |
| An NVIDIA GPU with about 12 GB of free memory, and a working driver | `nvidia-smi` |
| Ollama, running | `ollama -v`, then `curl http://127.0.0.1:11434/api/tags` |
| The vision model, installed in Ollama | `ollama list` should show `llama3.2-vision:11b` |

### Installing the local model

1. Install Ollama. On Linux: `curl -fsSL https://ollama.com/install.sh | sh` (it installs a `systemd` service that starts on boot). On Windows, install it from <https://ollama.com/download>.
2. Download the model (about 8 GB): `ollama pull llama3.2-vision:11b`
3. Check that it runs on the GPU. Send one test image, then run `ollama ps`. The `PROCESSOR` column must say `100% GPU`. If it says `CPU`, captions will take minutes instead of seconds: fix the NVIDIA driver first (`nvidia-smi` must work).

   ```bash
   curl -s http://127.0.0.1:11434/api/chat -d "{\"model\":\"llama3.2-vision:11b\",\"stream\":false,\"messages\":[{\"role\":\"user\",\"content\":\"Describe this image.\",\"images\":[\"$(base64 -w0 some-photo.jpg)\"]}]}"
   ollama ps
   ```

## 2. Build a release (on your development machine)

1. Set the model in `.env` at the project root. The build copies this file into the release:

   ```
   VISION_PROVIDER=ollama
   OLLAMA_URL=http://127.0.0.1:11434
   OLLAMA_MODEL=llama3.2-vision:11b
   ```

2. Build the release. Every build command except `nobump` raises the version in `package.json` and `package-lock.json`. If the build fails, the version is rolled back.

   | Command | Version change | Output |
   |---|---|---|
   | `npm run build` (same as `build:patch`) | 0.3.2 → 0.3.3 | `releases/vision-llm-0.3.3` |
   | `npm run build:minor` | 0.3.2 → 0.4.0 | `releases/vision-llm-0.4.0` |
   | `npm run build:major` | 0.3.2 → 1.0.0 | `releases/vision-llm-1.0.0` |
   | `npm run build:nobump` | none | Rebuilds `releases/vision-llm-<current>` |

   When you build on Windows for a Linux server, add `--skip-install`. Dependencies then get installed on the server for Linux in step 4, not on Windows:

   ```bash
   npm run build -- --skip-install
   ```

   Options for the build commands:

   | Option | Effect |
   |---|---|
   | `--skip-install` | Don't install `node_modules` into the release |
   | `--skip-build` | Package the existing `.next` build without rebuilding |
   | `--no-env` | Don't copy `.env` files into the release |
   | `--out <dir>` | Write the release somewhere other than `releases/` |

## 3. Copy the release to the server

From Git Bash or a Linux shell on your development machine:

```bash
VERSION=0.3.3   # the version the build printed
tar -czf vision-llm-$VERSION.tar.gz -C releases vision-llm-$VERSION
scp vision-llm-$VERSION.tar.gz <user>@<server>:~
```

On the server:

```bash
cd ~
tar -xzf vision-llm-0.3.3.tar.gz
cd ~/vision-llm-0.3.3
```

Each version gets its own folder. Keep the previous folder until the new release works, so you can roll back (see [Rollback](#6-rollback)).

## 4. Configure the release (on the server)

1. **Install dependencies.** Skip this if the release already contains `node_modules`.

   ```bash
   cd ~/vision-llm-0.3.3
   npm ci --omit=dev
   ```

2. **Check `.env`.** It must sit in the release folder itself, next to `ecosystem.config.js`.

   ```bash
   sed -i 's/\r$//; s/^ *//' .env    # strip Windows line endings and leading spaces
   cat .env
   ```

   | Variable | Required | Default | Purpose |
   |---|---|---|---|
   | `VISION_PROVIDER` | No | `ollama` | `ollama` = the model on this machine. `remote` = the external backend at `VISION_API_URL` |
   | `OLLAMA_URL` | No | `http://127.0.0.1:11434` | Where Ollama listens |
   | `OLLAMA_MODEL` | No | `llama3.2-vision:11b` | Any vision model installed with `ollama pull` |
   | `OLLAMA_KEEP_ALIVE` | No | `30m` | How long the model stays in GPU memory after the last frame: `20m`, `24h`, `1d`, a number of seconds, or `-1` to keep it loaded forever. Anything else is logged and replaced by `30m`. Loading it again takes a few seconds |
   | `OLLAMA_NUM_PREDICT` | No | `512` | Maximum length of one caption, in tokens |
   | `OLLAMA_INSTRUCTION` | No | built in | Text put before every prompt. The built-in one tells the model it is a camera, which stops it refusing requests such as "find any life-threatening scenarios". Set it to an empty value to send prompts exactly as typed |
   | `VISION_API_KEYS` | No | – | Keys other machines must send to use the API (see [Using the model from other machines](#using-the-model-from-other-machines-api)). Comma-separated. Empty or missing turns the API off |
   | `VISION_API_URL` | Only with `remote` | – | Full backend endpoint, for example `http://192.168.1.173:7865/generatestream` |
   | `VISION_UPSTREAM_TIMEOUT_MS` | No | `60000` | How long a request waits for the model to start answering (including waiting for an earlier image) before it gets a 504. Keep it below `120000`, the browser's own limit |
   | `VISION_BACKEND_MAX_BUSY_MS` | No | `300000` | If the model is still working on one image after this long, the app stops waiting for it and sends the next one |
   | `REQUEST_QUEUE_CONCURRENCY` | No | `1` | How many model calls can run at the same time |
   | `PORT` | No | `3011` | Port the app listens on. Set it in the shell before `npm run pm2:start`, not in `.env` |

3. **Check what the app will read:**

   ```bash
   node -e "const e=require('@next/env').loadEnvConfig('.', false).combinedEnv; console.log(e.VISION_PROVIDER, e.OLLAMA_URL, e.OLLAMA_MODEL)"
   ```

   This should print `ollama http://127.0.0.1:11434 llama3.2-vision:11b`. If it prints `undefined`, the file is missing or a variable name is wrong (the defaults then apply).

## 5. Start the app with PM2

**First deployment on this server:**

```bash
cd ~/vision-llm-0.3.3
npm run pm2:start
pm2 save
pm2 startup     # run once; follow the printed command so PM2 starts after a reboot
```

**Upgrading from an earlier release.** Delete the old process first, because a reload keeps running the old folder:

```bash
cd ~/vision-llm-0.3.3
pm2 delete vision-llm-v2
npm run pm2:start
pm2 save
```

**Check it:**

```bash
pm2 describe vision-llm-v2 | grep -E "script path|exec cwd"   # should point at the new folder
pm2 logs vision-llm-v2 --lines 30
curl -I http://127.0.0.1:3011                                  # should return 200
```

Then open the site in a browser and send a prompt. In DevTools → Network, `/api/generate` should return 200 and captions should appear.

### Changing `.env` later

Configuration changes need only a restart, not a rebuild:

```bash
cd ~/vision-llm-0.3.3
nano .env
pm2 restart vision-llm-v2
```

You'd need to rebuild only for code changes, or for a `NEXT_PUBLIC_*` variable used in browser code. The app currently uses none.

## 6. Rollback

```bash
pm2 delete vision-llm-v2
cd ~/vision-llm-0.3.2      # the previous release folder
npm run pm2:start
pm2 save
```

## 7. Troubleshooting

To see the exact error, open the failed `/api/generate` request in DevTools and look at the **Preview** tab, or run `pm2 logs vision-llm-v2`.

| Symptom | Cause | Fix |
|---|---|---|
| 502 `Could not reach the local vision model at http://127.0.0.1:11434. Is Ollama running?` | Ollama is not running, or listens elsewhere | Start it (`sudo systemctl start ollama` on Linux, or open the Ollama app on Windows). Check with `curl http://127.0.0.1:11434/api/tags` |
| 502 `The vision model llama3.2-vision:11b is not installed` | The model was never pulled on this machine | `ollama pull llama3.2-vision:11b` |
| 502 `The local vision model failed: … out of memory` (or similar) | Not enough free GPU memory for the model | Close other GPU programs, or use a smaller vision model in `OLLAMA_MODEL` |
| App log: `generated only N tokens/s. It may be running on the CPU` | Ollama fell back to the CPU | Run `ollama ps` (should say `100% GPU`) and `nvidia-smi`. Fix the driver, then `sudo systemctl restart ollama` |
| 502 `Could not reach the vision backend`, `ECONNREFUSED` (with `VISION_PROVIDER=remote`) | Nothing listens at `VISION_API_URL` | Run `ss -ltnp \| grep 7865` on the backend machine and set `VISION_API_URL` to the address shown there. Then `pm2 restart vision-llm-v2` |
| 502, `ConnectTimeoutError` / `UND_ERR_CONNECT_TIMEOUT` | Wrong IP, or a firewall blocks the port | Check the IP in `.env` and test it with `curl` from the app server |
| 500 `VISION_API_URL is not configured` | `VISION_PROVIDER=remote`, but `.env` is missing or in the wrong folder | Put `.env` in the release folder next to `ecosystem.config.js`, then restart |
| 504 `The local vision model did not answer within 60 s` (or `The vision backend…` with `remote`), or `is still busy with an earlier frame`. The page shows "Retrying in N s". The app log shows `[generate] The backend did not answer` | The model is overloaded, hung, or running on the CPU | With Ollama: `ollama ps` and `nvidia-smi`, then `sudo systemctl restart ollama`. With `remote`: restart the backend and test it directly with `curl` and a real JPEG |
| App log: `The backend took N s to start answering` | The model is slow but still answering | Check the GPU load (`nvidia-smi`). A first frame after `OLLAMA_KEEP_ALIVE` expired also takes a few extra seconds to load the model |
| No styles, broken images, "failed to load a stylesheet" | PM2 runs something other than `next start`, for example a process left over from an older release | Use the `ecosystem.config.js` that ships with the release, then delete and start the process again (see step 5) |
| Old behaviour after an upgrade | PM2 still runs the previous folder | Run `pm2 describe vision-llm-v2`, then delete and start from the new folder |
| `pm2:stop` / `pm2:logs` can't find the process | Wrong process name | The PM2 process is named `vision-llm-v2` |
| A request stays pending, then the whole answer arrives at once | The reverse proxy buffers the streamed response | Turn off buffering for `/api/` in the proxy (see below) |

### Reverse proxy settings

Whatever terminates HTTPS in front of the app must forward to `http://127.0.0.1:3011`. It must also not buffer or cut short the streamed `/api/generate` response. For nginx:

```nginx
location / {
    proxy_pass         http://127.0.0.1:3011;
    proxy_http_version 1.1;
    proxy_set_header   Host $host;
    proxy_set_header   X-Forwarded-Proto $scheme;
    proxy_buffering    off;      # needed for the streamed response
    proxy_read_timeout 120s;     # longer than VISION_UPSTREAM_TIMEOUT_MS
    client_max_body_size 20m;    # image uploads
}
```

### Using the model from other machines (API)

The app also serves the vision model as an API, so other programs and machines can use it. Every
API call needs a key from `VISION_API_KEYS`, sent as `Authorization: Bearer <key>` (or `X-API-Key: <key>`).
Without any key set, the API answers 503 and stays off. API calls wait in the same one-at-a-time
queue as the camera page.

| Endpoint | What it does |
|---|---|
| `POST /v1/chat/completions` | OpenAI-compatible chat. Works with any OpenAI SDK: set the base URL to `http://<server>:3011/v1`. Images go in as base64 data URLs. `stream: true` works. Whatever `model` is asked for, the installed vision model answers |
| `GET /v1/models` | Lists the one model served |
| `POST /api/v1/describe` | Same as the camera page: multipart `image` + `prompt` in, the caption streamed back as plain text |

```bash
curl -N -H "Authorization: Bearer <key>" -F image=@photo.jpg -F "prompt=What is in my hand?" \
  http://<server>:3011/api/v1/describe
```

```python
from openai import OpenAI
import base64
client = OpenAI(base_url="http://<server>:3011/v1", api_key="<key>")
img = base64.b64encode(open("photo.jpg", "rb").read()).decode()
reply = client.chat.completions.create(model="llama3.2-vision:11b", messages=[{"role": "user", "content": [
    {"type": "text", "text": "Describe this image."},
    {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{img}"}}]}])
print(reply.choices[0].message.content)
```

To make a key: `node -e "console.log('vlm_' + require('crypto').randomBytes(24).toString('base64url'))"`.
Give each caller its own key so one can be removed without affecting the others.

On Windows, other machines can only connect once the port is open. In an administrator PowerShell:

```powershell
New-NetFirewallRule -DisplayName "Vision LLM API (port 3011)" -Direction Inbound -Protocol TCP -LocalPort 3011 -Action Allow -Profile Domain,Private
```

On a company network, IT policy can override local firewall rules; if other machines still time out, ask IT to allow the port.

The camera page's own `/api/generate` has no key, because the page calls it from the browser. Anyone who can open the page can use the model through it.

### Using the external backend instead

To go back to the external Flask backend, set these in `.env` and restart:

```
VISION_PROVIDER=remote
VISION_API_URL=http://192.168.1.173:7865/generatestream
```

Use an address the backend actually listens on: run `ss -ltnp | grep 7865` on the backend machine. `curl -i -X POST <VISION_API_URL>` should return `400 {"error":"No image provided"}`.

That backend runs on Flask's development server (the `Server: Werkzeug` response header), which isn't meant for production and can become unstable under sustained load. It also keeps working on an image after the browser stops waiting, which is why the app holds back the next image until the previous one is finished.

## Command reference

| Task | Command |
|---|---|
| Status | `npm run pm2:status` |
| Logs | `npm run pm2:logs` |
| Restart (after an `.env` change) | `pm2 restart vision-llm-v2` |
| Stop | `npm run pm2:stop` |
| Remove from PM2 | `npm run pm2:delete` |
| Save the process list for reboot | `pm2 save` |
| Build and run in place (on the same machine) | `npm run release:patch` / `release:minor` / `release:major` |
