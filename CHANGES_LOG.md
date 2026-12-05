# Slot-AI Change & Problem Log

This file records every problem or change requested by the user along with a detailed explanation of the root cause, the changes made, and verification results.

---

## Entry 1 — 2026-12-04: Voice Call `503 (Service Unavailable)` on `/api/voice/connect` & Gemini Model Update

### Problem Reported by User
1. When starting a Gemini voice call to ask a question, the assistant did not answer and the browser console logged:
   `POST http://127.0.0.1:4186/api/voice/connect 503 (Service Unavailable)` (`openStt @ stream-client.js:42`, `start @ audio.js:328`, `$.onclick @ app.js:427`).
2. Even after updating `DEEPGRAM_API_KEY` in `.env`, the same `503 (Service Unavailable)` error occurred on `/api/voice/connect`.
3. The user also reported that their configured Gemini API key uses the `gemini-3.5-flash-lite` model rather than `gemini-flash-latest`.

### Root Cause Analysis
1. **Deepgram API Key Scope Rejection (`503` on `/api/voice/connect`):**
   - `POST /api/voice/connect` in `server.mjs` calls `stt.connect()` in `stream-stt.mjs`, which connects via WebSocket to `wss://api.deepgram.com/v1/listen` using `DEEPGRAM_API_KEY`.
   - Direct verification against `https://api.deepgram.com/v1/auth/token` showed that both the original key and the newly generated key in `.env` carried only `"scopes": ["account:write"]` and lacked the project `usage:write` scope required for Deepgram Speech-to-Text (`wss://api.deepgram.com/v1/listen` and `POST /v1/listen` both returned `401 INVALID_AUTH: "Invalid credentials."`).
   - Because `server.mjs` wrapped any `stt.connect()` failure in an HTTP `503` response without logging or falling back, the browser console showed a `503 (Service Unavailable)` error and aborted the voice call before speech could be transcribed.
   - Additionally, the running server process must be restarted after `.env` changes because Node loads `.env` only at startup.
2. **Gemini Model Configuration:**
   - `.env`, `.env.example`, and the default `model` parameter in `gemini.mjs` (`createGemini`) were set to `gemini-flash-latest`, which was also returning intermittent HTTP `503 UNAVAILABLE` ("experiencing high demand") responses from Google's API.
   - Direct testing confirmed `gemini-3.5-flash-lite` responds with HTTP `200 OK` using the configured `GEMINI_API_KEY`.

### Solution Implemented
1. **Updated Gemini Model to `gemini-3.5-flash-lite`:**
   - Updated `GEMINI_MODEL=gemini-3.5-flash-lite` in `.env` and `.env.example`.
   - Updated the default `model` parameter in `gemini.mjs` (`createGemini`) from `'gemini-flash-latest'` to `'gemini-3.5-flash-lite'`.
2. **Added Server Diagnostics & Browser SpeechRecognition Fallback for `/api/voice/connect`:**
   - In `server.mjs`:
     - Added `console.error` logging for `/api/voice/connect` and `/api/voice/check` failures so backend errors are visible in server logs.
     - Updated `POST /api/voice/connect` so that when `DEEPGRAM_API_KEY` and the selected cloud provider key are configured, `body.browserSpeechFallback` is `true`, and `stt.connect()` fails (e.g. Deepgram `401` credential rejection), the endpoint returns HTTP `200` with `{ fallback: 'browser', reason: error.message }` instead of failing with `503`. Missing-key checks (`!DEEPGRAM_API_KEY` or disabled cloud provider) and non-fallback callers continue returning `503`.
   - In `stream-client.js`:
     - Detected browser `window.SpeechRecognition || window.webkitSpeechRecognition` support and passed `browserSpeechFallback: Boolean(SpeechRecognition)` in the `/api/voice/connect` request body.
     - Implemented `openBrowserStt(signal, events, SpeechRecognition)` providing the same `{ close, cleanTurn, finish, mute, send }` interface and `speech` / `partial` / `final` / `unheard` events expected by `audio.js`, including continuous listening, interim/final transcript handling, pause-while-speaking (`mute`), turn resets (`cleanTurn`), manual finalization (`finish`), and error recovery.
     - When `/api/voice/connect` returns `{ fallback: 'browser' }`, `openStt` cleanly closes the unused WebRTC peer connection, logs a warning in the browser console, and starts `openBrowserStt` so voice calls work with Gemini even when Deepgram credentials fail.

### Verification
- Syntax checks: `node --check server.mjs` and `node --check stream-client.js` exited `0`.
- Test suite: `npm test` passed (`10/10` tests passed).
- Live server verification (on port `4186`):
  - `POST /api/voice/check` returned `200 {"ready":true}`.
  - `POST /api/voice/connect` without fallback returned `503` with the Deepgram credentials message.
  - `POST /api/voice/connect` with `browserSpeechFallback: true` returned `200 {"fallback":"browser","reason":"Deepgram refused the speech credentials. Check DEEPGRAM_API_KEY and streaming access."}`.
  - `POST /api/desk` with `mode: "gemini"` returned `200` with valid scheduling results.

---

## Entry 2 — 2026-12-04: Allow General / Outside Questions Instead of Returning "That information is unavailable."

### Problem Reported by User
When asking general questions outside of appointment scheduling or business hours/FAQs during a Gemini call (or text chat), the assistant always replied with `"That information is unavailable. Choose a time in the appointment book or use Manage booking."` instead of answering the question.

### Root Cause Analysis
1. **Forced Tool-Calling Mode (`ANY` / `required`):**
   - In `gemini.mjs`, `toolConfig.functionCallingConfig.mode` was set to `'ANY'`, forcing Gemini to always invoke one of the three scheduling functions (`business_info`, `find_slots`, `request_action`) and preventing it from returning normal text replies.
   - Similarly, `freemodel.mjs` used `tool_choice: 'required'`.
2. **Scheduling-Only System Instruction & `interpret()` Return Shape:**
   - `schedulingInstruction` in `gemini.mjs` instructed the model to route every caller request through a scheduling tool.
   - `interpret()` in both `gemini.mjs` and `freemodel.mjs` only looked for `functionCall` / `tool_calls` and ignored plain text tokens.
3. **Fallback Behavior in `desk.mjs`:**
   - Because the model was forced to pick a tool for non-scheduling questions, it called `business_info` with an unknown topic, which caused `info()` in `desk.mjs` to return `"That information is unavailable. Choose a time in the appointment book or use Manage booking."`

### Solution Implemented
1. **`gemini.mjs`:**
   - Changed `toolConfig.functionCallingConfig.mode` from `'ANY'` to `'AUTO'` so Gemini can invoke scheduling tools when appropriate or reply directly with text for general questions.
   - Updated `schedulingInstruction` to still enforce tool usage for appointments, openings, prices, hours, and FAQs (and forbid inventing slots or confirming bookings), while instructing the model to answer general/unrelated questions directly, accurately, and concisely in plain spoken sentences.
   - Updated `interpret()` to accumulate `part.text` chunks alongside checking `part.functionCall`, returning `{ text: trimmed }` when the model provides a direct text reply.
2. **`freemodel.mjs`:**
   - Changed `tool_choice` from `'required'` to `'auto'`.
   - Updated `interpret()` to accumulate `delta.content` and return `{ text: trimmed }` if no scheduling tool call was emitted.
3. **`desk.mjs`:**
   - Updated `desk.command()` so that when `provider.interpret()` returns `{ text }` (without tool `args`), it returns `response(session, call.text.trim())`, preserving any existing pending proposal or verified appointment state.
4. **`desk.test.mjs`:**
   - Added unit test `"general questions return direct model text without altering pending proposals"`.

### Verification
- Syntax checks: `node --check gemini.mjs`, `node --check freemodel.mjs`, and `node --check desk.mjs` passed.
- Test suite: `npm test` passed (`11/11` tests passed).
- Server restarted on port `4186` (`SlotSwitch listening on port 4186`).
- Live `/api/desk` verification with `mode: "gemini"`:
  - `"What is the capital of France?"` -> `200 "The capital of France is Paris."`
  - `"Can I book a haircut tomorrow afternoon?"` -> `200 "Available Saturday, December 5: 12:00 PM, 12:15 PM, 12:30 PM, 12:45 PM. More times are in the appointment book."`
  - `"What are your opening hours?"` -> `200 "MON 08:00–21:00 · TUE 08:00–21:00 · ..."`

---

## Entry 3 — 2026-12-04: Switch Gemini Voice Output to Gemini TTS (`Alnilam` Voice) with Browser Fallback

### Problem / Request Reported by User
The user requested switching the Gemini voice output from the browser's `window.speechSynthesis` voice to Gemini's **`Alnilam`** AI voice (`gemini-2.5-flash-preview-tts`), while keeping the change easy to revert if they decide to go back.

### Root Cause / Technical Findings
1. Previously, `app.js` routed all non-local voice replies (`mode !== 'local'`) directly to `audio.speakReply()`, which used browser `window.speechSynthesis`, and `server.mjs` only created `session.voiceReply` / handled `/api/voice/speak` for `mode === 'local'` (Piper).
2. `audio.js` `play()` also had an early guard `if (!ready || !local || muted || token !== epoch) return;` that blocked WebAudio WAV playback in cloud (`!local`) modes and did not mute streaming STT during `play()`.
3. Testing `gemini-2.5-flash-preview-tts` with `prebuiltVoiceConfig.voiceName = 'Alnilam'` confirmed it returns `audio/L16;codec=pcm;rate=24000` (raw 16-bit mono PCM), which requires a 44-byte RIFF/WAVE header for WebAudio `decodeAudioData()`, and short inputs like `"Hello!"` must be framed as `"Read the following text aloud verbatim without adding or replying anything:\n..."` so the TTS model generates audio instead of trying to answer with text.

### Solution Implemented
1. **`gemini.mjs`:**
   - Added `pcmToWav()` to wrap raw 16-bit signed PCM (`24000 Hz` default or parsed `rate=`) in a standard RIFF/WAVE header.
   - Added `ttsModel` (default `'gemini-2.5-flash-preview-tts'`) and `voice` (default `'Alnilam'`) options to `createGemini()`.
   - Implemented `synthesize(text, signal)` calling `:generateContent` with `responseModalities: ['AUDIO']` and `prebuiltVoiceConfig: { voiceName: voice }`.
2. **`server.mjs`:**
   - Passed `GEMINI_TTS_MODEL` and `GEMINI_TTS_VOICE` env overrides into `createGemini()`.
   - Updated `/api/desk` to store `session.voiceReply` and attach `voiceReplyId` for both `local` and enabled `gemini` voice turns.
   - Updated `/api/voice/speak` to synthesize WAV audio via `gemini.synthesize()` when `reply.mode === 'gemini'` (and `local.synthesize()` for `local`).
3. **`audio.js`:**
   - Removed the `!local` guard in `play()` so cloud modes (`gemini`) can play server-synthesized WAV audio through `AudioContext`.
   - Called `streaming?.mute(true)` when `play()` starts speaking so microphone STT does not pick up speaker playback.
4. **`app.js`:**
   - Tracked `lastVoiceReplyId` and updated `playReply()` to fetch `/api/voice/speak` for `gemini` turns with `voiceReplyId`, automatically falling back to browser `audio.speakReply()` if Gemini TTS fails (e.g., quota or network error).
   - Updated the **Replay reply** button (`#repeat-voice`) to replay via `playReply()` using `lastVoiceReplyId` as well.

### Verification
- Syntax checks (`node --check`) on `gemini.mjs`, `server.mjs`, `audio.js`, and `app.js` passed.
- `npm test` passed (`11/11` tests passed).
- Live end-to-end check on port `4186`:
  - `POST /api/desk` (`mode: "gemini", voice: true`, `"Say hello in one word."`) -> `200` with `reply: "Hello."` and `voiceReplyId`.
  - `POST /api/voice/speak` with that `voiceReplyId` -> `200 audio/wav`, `42810` bytes, valid `RIFF`/`WAVE` header.

---

## Entry 4 — 2026-12-04: Implement SlotSwitch MCP Server (Stdio + Streamable HTTP `/mcp`)

### Request Reported by User
The user requested implementing an MCP (Model Context Protocol) server for the SlotSwitch (`Slot-AI`) project.

### Solution Implemented
Implemented a standard JSON-RPC 2.0 MCP server (`protocolVersion` `2025-03-26` / `2024-11-05`) backed directly by SlotSwitch's existing `schedule.mjs` rules and SQLite `store.js` database, supporting both **stdio** (`mcp-server.mjs`) and **Streamable HTTP** (`POST /mcp` in `server.mjs`) transports without adding external dependencies:

1. **`mcp.mjs` (`createMcp`):**
   - Implemented MCP JSON-RPC 2.0 lifecycle and discovery methods: `initialize`, `notifications/initialized`, `notifications/cancelled`, `ping`, `tools/list`, `tools/call`, `resources/list`, `resources/read`, `prompts/list`, and `prompts/get` (plus batch request support).
   - Exposed 7 appointment & business tools:
     - `get_business_info` — Business profile, services, pricing, hours, staff, and FAQs.
     - `find_slots` — Search available start times by date (`YYYY-MM-DD`, `today`, `tomorrow`, or weekday), service, staff, and time filters.
     - `next_available` — Find the earliest opening in the next 31 days.
     - `book_appointment` — Atomically reserve a slot via `store.commit()` (accepts `slotId` or `day` + `time`).
     - `list_appointments` — List upcoming appointments for an owner (`"mcp"` by default).
     - `reschedule_appointment` — Atomically move an appointment (`ref`) to a new slot.
     - `cancel_appointment` — Cancel an appointment by `ref`.
   - Exposed 2 MCP resources: `slotswitch://business` and `slotswitch://appointments`.
   - Exposed 1 MCP prompt: `receptionist_assistant`.
2. **`mcp-server.mjs`:**
   - Added standalone stdio MCP server entrypoint reading newline-delimited JSON-RPC from `stdin` and writing responses to `stdout`, with clean SQLite shutdown on exit.
3. **`server.mjs`:**
   - Added `POST /mcp` (returns `200` JSON-RPC or `202` for notifications, with same-origin / JSON checks) and `GET /mcp` (`405 Allow: POST`) to expose the MCP server over HTTP at `http://127.0.0.1:4186/mcp`.
4. **`package.json` & `build.mjs`:**
   - Added `"mcp": "node --env-file-if-exists=.env mcp-server.mjs"` script to `package.json`.
   - Added `mcp.mjs` and `mcp-server.mjs` to `build.mjs` sources.
5. **`mcp.test.mjs`:**
   - Added 3 unit/integration tests covering MCP protocol handshake, resources, prompts, full booking/reschedule/cancel lifecycle with conflict detection, and spawning `mcp-server.mjs` over stdio.

### Verification
- Syntax checks: `node --check mcp.mjs`, `node --check mcp-server.mjs`, and `node --check server.mjs` passed.
- Full test suite: `npm test` passed (`14/14` tests passed).
- Live HTTP `/mcp` verification on port `4186`:
  - `initialize` returned `200` (`protocolVersion: "2025-03-26"`, `serverInfo.name: "slotswitch"`).
  - `notifications/initialized` returned `202`.
  - `tools/list` returned all `7` tools.
  - `next_available` -> `book_appointment` -> `cancel_appointment` succeeded end-to-end against SQLite.

---

## Entry 5 — 2026-12-04: Add Full Groq Provider Support (Whisper STT + Llama Chat/Tools + General Q&A)

### Request Reported by User
The user requested keeping the Gemini setup unchanged as-is, and adding **Groq** (`groq.com`) as a selectable model option in the dropdown so that selecting **Groq** handles everything: voice speech-to-text, appointment scheduling/tools, business Q&A, and general questions (with browser speech output).

### Solution Implemented
1. **`groq.mjs` (`createGroq`):**
   - Implemented `check(signal)` against `https://api.groq.com/openai/v1/chat/completions` (`llama-3.3-70b-versatile` by default via `GROQ_MODEL`).
   - Implemented `transcribe(audio, mime, signal)` against `https://api.groq.com/openai/v1/audio/transcriptions` (`whisper-large-v3-turbo` by default via `GROQ_STT_MODEL`) for 16 kHz WAV voice recordings—requiring no Deepgram key or browser SpeechRecognition.
   - Implemented `interpret(text, context, signal)` using OpenAI-compatible streaming chat completions with `schedulingTools`, `schedulingInstruction`, and `tool_choice: 'auto'` so Groq handles both scheduling tool calls and direct general Q&A text replies.
2. **`desk.mjs`:**
   - Added optional `groq` parameter to `createDesk(schedule, store, gemini, local, freemodel, groq)`.
   - Routed `body.mode === 'groq'` to `groq` for both `op: 'text'` and `op: 'audio'` (transcribing WAV audio via `groq.transcribe()` before command/model processing).
3. **`server.mjs`:**
   - Wired `createGroq` using `GROQ_API_KEY`, `GROQ_MODEL`, and `GROQ_STT_MODEL` from `.env`.
   - Updated `/api/config` (`groq: groq.enabled`), `cloudProvider()`, `/api/voice/check`, and `op: 'detectSpeech'` (supporting Groq barge-in speech verification).
4. **`index.html`, `app.js`, & `audio.js`:**
   - Added `<option value="groq">Groq</option>` to the `#mode` selector in `index.html`.
   - Updated `app.js` to persist `groq` in `localStorage`, check `GROQ_API_KEY` readiness, run Groq voice calls with automatic VAD + Push-to-Talk WAV capture (`pushToTalk: true`), pass the active `mode` to `detectSpeech`, and play replies via `audio.speakReply()`.
   - Updated `audio.js` barge-in speech check (`monitorCaller`) to check `player || utterance` so interruption detection works during browser `speechSynthesis` playback in Groq mode as well.
5. **`.env`, `.env.example`, `build.mjs`, & `groq.test.mjs`:**
   - Added `GROQ_API_KEY=`, `GROQ_MODEL=llama-3.3-70b-versatile`, and `GROQ_STT_MODEL=whisper-large-v3-turbo` placeholders to `.env` and `.env.example`.
   - Added `groq.mjs` to `build.mjs`.
   - Added unit tests in `groq.test.mjs` covering Groq `op: 'audio'` + `op: 'text'` routing and WAV/key validation.
   - Left all Gemini (`gemini.mjs`) behavior untouched.

### Verification
- Syntax checks: `node --check` passed on `groq.mjs`, `desk.mjs`, `server.mjs`, `app.js`, and `audio.js`.
- Test suite: `npm test` passed (`16/16` tests passed).
- Live server verification on port `4186`:
  - `/api/config` returned `{ gemini: true, freemodel: true, groq: false }` (pending user's `GROQ_API_KEY` in `.env`).
  - `/api/voice/check` (Gemini) returned `200 {"ready":true}` (unchanged).
  - `/api/voice/check?mode=groq` returned `503 {"error":"Set GROQ_API_KEY in .env and restart SlotSwitch."}`.
  - `/index.html` served `<option value="groq">Groq</option>`.

---

## Entry 6 — 2026-12-04: Fix Groq `503` Model Mismatch & Tool Schema Validation

### Problem Reported by User
After adding `GROQ_API_KEY` to `.env` and selecting **Groq** in the UI, starting a voice call failed with:
`POST http://127.0.0.1:4186/api/voice/check?mode=groq 503 (Service Unavailable)`.

### Root Cause Analysis
1. **Server Restart Needed:** The running server process had started before `GROQ_API_KEY` was added to `.env`.
2. **Groq Account Available Models Mismatch:** Querying `https://api.groq.com/openai/v1/models` with the new `GROQ_API_KEY` showed that `llama-3.3-70b-versatile` was not enabled on this Groq project; the available chat/tool-capable models were `openai/gpt-oss-120b`, `openai/gpt-oss-20b`, and `qwen/qwen3.8-27b`, alongside `whisper-large-v3-turbo` and `whisper-large-v3` for STT.
3. **JSON Schema Draft 2020-12 Type Casing:** Testing `groq.interpret()` against `openai/gpt-oss-120b` failed with HTTP `400` because `schedulingTools` in `gemini.mjs` uses uppercase Gemini schema types (`OBJECT`, `STRING`, `INTEGER`), whereas Groq strictly requires lowercase JSON Schema types (`object`, `string`, `integer`).

### Solution Implemented
1. **`groq.mjs`:**
   - Added `toJsonSchema()` to convert `schedulingTools` schema `type` values recursively to lowercase (`groqTools`) without modifying `gemini.mjs`.
   - Updated the default `model` from `'llama-3.3-70b-versatile'` to `'openai/gpt-oss-120b'` (which tested cleanly for both scheduling tool calls and general Q&A, whereas `qwen/qwen3.8-27b` hallucinated invalid tool names).
2. **`.env` & `.env.example`:**
   - Updated `GROQ_MODEL=openai/gpt-oss-120b` (keeping `GROQ_STT_MODEL=whisper-large-v3-turbo`).
3. **Server Restart & Verification:**
   - Verified `whisper-large-v3-turbo` transcription (`200 OK`) and `openai/gpt-oss-120b` tool calling + general Q&A.
   - Ran `npm test` (`16/16` tests passed).
   - Restarted the server on port `4186` and verified live `/api/config` (`groq: true`), `/api/voice/check?mode=groq` (`200 {"ready":true}`), and `/api/desk` (`mode: "groq"`).

---

## Entry 7 — 2026-12-04: Fix Groq Whisper Wrong-Language & Silence Hallucinations

### Problem Reported by User
When asking `"what is the capital of india"` in Groq voice mode, Groq replied with an unrelated answer in a different language.

### Root Cause Analysis
1. **No Language Constraint or Context Prompt on Groq Whisper:** `groq.mjs` (`transcribe`) did not send `language` or `prompt` to `whisper-large-v3-turbo`, allowing Whisper auto-language-detection to misclassify short/accented or noisy microphone clips into unrelated languages, which `openai/gpt-oss-120b` then answered in that wrong language.
2. **Unfiltered Silence & Unboosted Quiet Mic Audio:** Unlike the WebRTC path (`stream-stt.mjs`), `groq.mjs` sent raw quiet/silent WAV clips straight to Whisper. Silence or low-level background noise caused Whisper to hallucinate phrases (e.g., `"Thank you."`) or foreign words, and quiet speech was not amplified before transcription.
3. **Markdown / Language Guidance:** `groq.mjs` shared the bare `schedulingInstruction` without instructing `openai/gpt-oss-120b` to reply in plain spoken English sentences without markdown bullets.

### Solution Implemented
1. **`groq.mjs`:**
   - Added `normalizeSpeechWav()` to reject clips shorter than 250 ms or below speech energy thresholds (`rms < 18 || peak < 120`), returning `''` so `desk.mjs` reports `"I didn’t hear a request. Try again."` instead of feeding silence hallucinations to the LLM.
   - Amplified quiet speech (`peak < 2000`, up to `8x` gain) before sending audio to `whisper-large-v3-turbo`.
   - Passed `language` (`sttLanguage`, defaulting to `'en'` via `GROQ_STT_LANGUAGE`) and a domain `prompt` (`"Appointment scheduling, business hours, services, and general questions."`) to `whisper-large-v3-turbo`.
   - Added `groqInstruction` so `openai/gpt-oss-120b` replies in plain spoken sentences without markdown and answers in English unless the caller explicitly asks for another language.
2. **`server.mjs`, `.env`, & `.env.example`:**
   - Wired `GROQ_STT_LANGUAGE=en` into `createGroq()` and added it to `.env` and `.env.example`.
3. **`groq.test.mjs`:**
   - Added assertion verifying silent WAV clips return `''` locally without calling Whisper.

### Verification
- Syntax checks: `node --check groq.mjs` and `node --check server.mjs` passed.
- `npm test` passed (`16/16` tests passed).
- Live server verification on port `4186`:
  - Silent WAV to `POST /api/desk` (`mode: "groq", op: "audio"`) returned `200` `"I didn’t hear a request. Try again."` (no hallucination).
  - `"What is the capital of India?"` (`mode: "groq", op: "text"`) returned `200` `"The capital of India is New Delhi."`.

---

## Entry 8 — 2026-12-04: Add ElevenLabs TTS Voice Playback for Groq Mode

### Request Reported by User
The user provided `ELEVENLABS_API_KEY` and `ELEVENLABS_VOICE_ID=21m00Tcm4TlvDq8ikWAM` and requested changing only the voice output via ElevenLabs while leaving Gemini and all other features unchanged.

### Technical Finding
- Testing `POST https://api.elevenlabs.io/v1/text-to-speech/21m00Tcm4TlvDq8ikWAM` directly with the provided API key returned HTTP `402 payment_required` (`"Free users cannot use library voices via the API. Please upgrade your subscription to use this voice."`).
- Querying `GET https://api.elevenlabs.io/v1/voices` confirmed `26` account voices including `premade` voices (such as `EXAVITQu4vr4xnSDxMaL` / Sarah and `CwhRBWXzGAHq8TQ4Fs17` / Roger) that succeed with HTTP `200 OK` on `eleven_flash_v2_5` under the free tier.

### Solution Implemented
1. **`elevenlabs.mjs` (`createElevenLabs`):**
   - Implemented `synthesize(text, signal)` calling `https://api.elevenlabs.io/v1/text-to-speech/<voiceId>` (`eleven_flash_v2_5` by default) and returning `{ audio, contentType }` (`audio/mpeg`).
2. **`server.mjs`:**
   - Wired `createElevenLabs` using `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID`, and `ELEVENLABS_MODEL_ID`.
   - Updated `/api/desk` to create `session.voiceReply` and return `voiceReplyId` when `mode === 'groq'` and `elevenlabs.enabled` is true.
   - Updated `/api/voice/speak` to synthesize audio via `elevenlabs.synthesize()` for `reply.mode === 'groq'` while keeping `gemini` (`Alnilam`) and `local` (`Piper`) completely unchanged.
3. **`app.js` & `build.mjs`:**
   - Updated `playReply()` to also fetch `/api/voice/speak` for `mode === 'groq'` when `voiceReplyId` is present, automatically falling back to browser `speechSynthesis` if ElevenLabs returns an error.
   - Added `elevenlabs.mjs` to `build.mjs`.
4. **`.env`, `.env.example`, & `groq.test.mjs`:**
   - Configured `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID=EXAVITQu4vr4xnSDxMaL` (free-tier premade Sarah voice, since library voice `21m00Tcm4TlvDq8ikWAM` returned `402`), and `ELEVENLABS_MODEL_ID=eleven_flash_v2_5`.
   - Added unit test `createElevenLabs validates key and voiceId configuration` in `groq.test.mjs`.

### Verification
- Syntax checks: `node --check elevenlabs.mjs`, `node --check server.mjs`, and `node --check app.js` passed.
- Test suite: `npm test` passed (`17/17` tests passed).
- Live end-to-end verification on port `4186`:
  - `POST /api/desk` (`mode: "groq", voice: true`, `"What is the capital of India?"`) returned `200` with `voiceReplyId`.
  - `POST /api/voice/speak` returned `200 audio/mpeg` (`33061` bytes).
