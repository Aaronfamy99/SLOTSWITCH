# SlotSwitch

SlotSwitch is a voice-enabled appointment receptionist. Speak to it, type a request, manage appointments in the calendar, or connect an MCP client. All four share the same availability rules and SQLite store.

## Quick start

Run these commands in PowerShell with Node.js 24 or newer.

```powershell
npm.cmd ci
if (!(Test-Path .env)) { Copy-Item .env.example .env }
npm.cmd start
```

Open the [reception desk](http://127.0.0.1:4186/index.html) or the [SlotSwitch home page](http://127.0.0.1:4186/). Try the starter calendar immediately. Configure a provider in the server's `.env` to enable its AI or voice features, then restart SlotSwitch.

## What you can do

| Feature | How it works |
| --- | --- |
| Browse the calendar | Pick a service, jump to a date, navigate by week, or filter by time of day. Openings account for business hours, service duration, staff availability, and existing bookings. |
| Find an opening | Ask for a day, a time, or a time window, such as “Find a haircut Friday after 5 PM.” The receptionist reads up to four matching times aloud and displays the full set in the calendar. You can choose a spoken option by number or say the exact time. |
| Find the next opening | Ask “What’s the next available appointment?” SlotSwitch searches up to 31 days ahead for the selected service and offers the first opening. Confirm before it is booked. |
| Book an appointment | Click **New appointment** if you are managing another booking, then pick an available slot. You can also say “Book a haircut Friday at 5 PM.” A precise voice request can save automatically. For a draft, click **Confirm booking** or say “Confirm the booking.” |
| View your appointments | Click **My appointments** or say “Show my appointments.” The app looks up upcoming bookings associated with this browser. If there are several, choose the one you want to manage. |
| Reschedule | Say “Move my appointment to Saturday at 11 AM,” or open **My appointments**, choose the appointment, and select a new slot. Confirm the move to save it. If someone takes the proposed slot first, the original appointment stays booked. |
| Cancel | Say “Cancel my appointment” to cancel a single matching booking immediately. If several match, SlotSwitch asks which one and makes the cancellation when you choose. In the calendar, select the appointment, then use **Request cancellation** and **Confirm cancellation**. |
| Name an appointment | Enter an optional name in the calendar, or say “Schedule a project review tomorrow at 3 PM” when the Personal service is configured. |
| Export an appointment | Choose **Save to calendar** to download an ICS file for one appointment or a confirmed group. |
| Ask business questions | Ask about opening hours, the price of the selected service, or an FAQ supplied by the business owner. The app reports when a price or answer is unavailable. |

By default, a single voice command with a named service, a day and an exact time can book immediately. Try “Book a haircut tomorrow at 5 PM.” Turn off **Automatically book single voice requests** to review each one. You can also say “Add an appointment” and answer the follow-up questions. Groups, custom requests, calendar selections and moves require confirmation. Say “Never mind” to leave an open proposal unchanged. Before saving, the backend checks that the slot is still free and the original appointment is current. It reports success only after SQLite commits the change. Repeating a confirmation for an already handled proposal cannot create a second booking.

## Confirm several appointments together

Choose **New appointment**, select a service and date, enter an optional appointment name and pick an available time. Choose **Review appointment**, then **Add another appointment**. Repeat for more dates and choose **Confirm all** once. Selections are temporary until confirmed. If any selected time is taken before confirmation, the entire group is rejected.

You can also say “Book a meeting tomorrow at 10 AM and a haircut Friday at 4 PM”, then “Confirm both”. To build the group one turn at a time, say “Add another appointment” after each proposed time and “Confirm all” after the last.

For Hinglish, say “Kal subah das baje meeting aur shaam paanch baje haircut book karo.” The review shows both appointments with their own times. Say “Dono confirm kar do” or “Dono book kar do” to save them together. “Ek aur kal shaam chhe baje meeting book karo” adds another appointment to the current selection. Hindi script works too.

You can remove individual appointments from a group while reviewing it. To abandon the entire draft, choose **Discard selection**.

## Daily and weekly appointments

In **New appointment**, choose a service, date, and time. Set **Repeat** to **Daily** or **Weekly**, choose a total of two to eight appointments, and review the dates before saving. Say “Book a meeting Friday at 3 PM weekly for three weeks” and “Confirm all”. For a daily series, say “Book a meeting tomorrow at 3 PM daily for three days.” Each occurrence is saved separately at the same business-local time. If an occurrence is unavailable, the group cannot be saved as proposed. Use **Save to calendar** on a receipt to download all the appointments in that receipt as an ICS file. Import it into a calendar app. Later changes in SlotSwitch require a fresh export.

## Try it with the starter schedule

The starter profile uses **Asia/Kolkata** and offers a 30-minute Haircut and a 15-minute Consultation. It opens daily from 8 AM to 9 PM. Meeting, Interview, Workout, Class, Reminder and Personal are also available. Try “Schedule a project review tomorrow at 3 PM” for a custom 30-minute appointment. Reminders are calendar entries only. These examples depend on the slot still being available. You can speak them in a call or enter them using **Type instead**.

1. “Find a haircut Friday after 5 PM.”
2. “The first one.”
3. “Confirm the booking.”
4. “Show my appointments.”
5. “Move my appointment to Saturday at 11 AM.”
6. “Confirm the move.”
7. “Cancel my haircut Saturday at 11 AM.”

When several appointments match a cancellation or move, the receptionist remembers the requested action. Answer with an appointment number, name, or date and time. You can also specify both times in one request, such as “Move my meeting from Thursday at 10 AM to 3 PM.”

You can also start with an exact request such as “Add a schedule for a haircut on Friday at 5 PM.” If the receptionist asks for missing details, give the service, day, or time it requests.

## Hindi, English, and Hinglish

Gemini, DeepSeek, and Groq accept mixed Hindi-English requests. You can type Romanized Hinglish or Hindi script and speak both languages within a sentence.

- “Kal shaam paanch baje haircut book karo.”
- “कल सुबह साढ़े दस बजे meeting बुक करो.”
- “Haan, confirm kar do.”
- “Doosra wala.”
- “Meri appointment cancel mat karna.”
- “Meri appointment cancel karo.”

Common phrases use the same scheduling rules as English. Hindi digits, weekdays, morning/evening expressions, half past, quarter past, and quarter to are recognized. Missing AM or PM triggers a follow-up. “Parson” and past-tense date wording prompt for an exact date. For future scheduling, “kal” is interpreted as tomorrow.

Gemini and DeepSeek use Deepgram multilingual transcription. Groq uses automatic language detection by default with Hindi-English transcription guidance. Set `GROQ_STT_LANGUAGE=auto` for mixed speech. A fixed language value forces that language in Groq. The browser recognition fallback uses `hi-IN`; its recognition quality depends on the browser's speech service. Provider configuration follows the [Deepgram multilingual documentation](https://developers.deepgram.com/docs/nova-3-language-prompting) and [Groq speech documentation](https://console.groq.com/docs/speech-to-text).

The models receive shared instructions to understand Hinglish and match the caller's language for conversational answers. Scheduling receipts and many built-in clarification messages use English. Hindi speech playback uses a Hindi browser voice when available. Live recognition and pronunciation depend on the configured provider and audio device.

## Voice calls and transcripts

Choose a provider next to **Start voice call**, then start the call and allow microphone access if prompted. After **Connecting**, wait for **Listening**. For everyday conversation, say one request and pause. SlotSwitch transcribes it, responds aloud, and automatically listens again. The console shows the current status, live partial transcription in streaming modes, and the latest exchange. The calendar updates as the conversation changes appointments.

- **Speaking** means the reply is playing. Say “stop” or “wait,” or speak a new request. The app checks the transcript against the current reply and compares microphone audio with decoded playback when available. Streaming recognition keeps the interrupted turn open. Recorded modes keep the microphone buffer while checking for speech.
- Turn off **Allow voice interruptions** for uninterrupted playback. The browser remembers your choice, and you can still use the **Interrupt** button.
- **Send question** finalizes a stalled cloud transcript. **Type instead** gives you an editable draft from the current transcript when one is available.
- **Mute** pauses microphone capture. **End call** releases the microphone. In streaming calls, say “Repeat that” to hear the last reply or “Hang up” to end the call. Use the **Replay reply** button when available.
- The conversation panel shows the latest exchange and keeps earlier turns accessible during the visit.
- For an unrelated question, the receptionist can relay a general AI answer. If interpretation is unavailable, times out, or returns no usable reply, the receptionist explains what it can help with and keeps any pending appointment proposal available.
- A startup error leaves you in control. Retry voice after addressing the reported microphone, configuration, or service error. You can also switch providers or choose typing.
- Changing providers stops the current audio session. Your calendar, transcript, and pending confirmation stay in the page. Start a new call to speak with the new provider.

## Providers and voice setup

Set the keys for the providers you want to use in `.env`, then restart the server. Gemini is selected on the first visit. The browser remembers the selected provider.

| Provider | Conversation | Voice input | Voice output |
| --- | --- | --- | --- |
| **Gemini** | `GEMINI_API_KEY`. Uses `gemini-3.5-flash-lite` by default. | Deepgram streaming with `DEEPGRAM_API_KEY`. | Gemini TTS by default when available, with browser speech as fallback. Set `GEMINI_TTS_MODEL` and `GEMINI_TTS_VOICE` to override the defaults. |
| **DeepSeek V4.1 Flash** | FreeModel with `FREEMODEL_API_KEY`. Override the model with `FREEMODEL_MODEL`. | Deepgram streaming with `DEEPGRAM_API_KEY`. | Browser speech by default. With `ELEVENLABS_API_KEY` configured, enable **Use ElevenLabs for DeepSeek replies** in the voice console. |
| **Groq** | `GROQ_API_KEY`. Defaults to `openai/gpt-oss-120b`. | Recorded turns transcribed by Groq Whisper. Defaults to `whisper-large-v3-turbo`. | ElevenLabs when configured, with browser speech as fallback. |
| **Local** | Ollama, with `qwen3:1.7b` by default. | Recorded turns transcribed by whisper.cpp. | Piper. |

ElevenLabs supports `ELEVENLABS_VOICE_ID` and `ELEVENLABS_MODEL_ID` overrides. Groq supports `GROQ_MODEL`, `GROQ_STT_MODEL`, and `GROQ_STT_LANGUAGE`. Keep provider keys in the server environment.

The calendar and common scheduling commands run without a text-model request. Voice calls still need the speech services for the selected provider. Gemini and DeepSeek send audio over WebRTC for Deepgram transcription and can use browser recognition if the configured streaming connection fails and the browser supports it. Recorded modes detect speech and submit the turn automatically after a pause.

Microphone access requires localhost or HTTPS. Remote WebRTC clients need network access to the server's ICE candidates and may need TURN. Interruption performance depends on the microphone, output device, and room acoustics.

## Configure the business

SlotSwitch uses `starter-business.json` on first launch. The calendar identifies the Asia/Kolkata starter schedule as for testing. Replace it with your business details in `business.json` or set `SLOTSWITCH_CONFIG` to an absolute owner configuration path, then restart. Owner configuration takes precedence and invalid settings are reported on the calendar. Appointments start empty.

| Field | Value |
| --- | --- |
| `name` | Display name |
| `timeZone` | IANA name such as `America/New_York` |
| `services` | Array of objects with unique `id`, `name`, integer `durationMinutes`, and optional `price` text including currency |
| `hours` | Object keyed by `mon`, `tue`, `wed`, `thu`, `fri`, `sat`, `sun`. A day's value is a list of local opening intervals such as `[["09:00","12:00"],["13:00","17:00"]]`. Omit closed days. Split overnight intervals at midnight, using `24:00` as the closing time. |
| `staff` | Optional array of objects with unique `id` and `name`, optional `hours` for individual availability, and optional `services` listing service IDs. An empty list uses one shared appointment resource. |
| `faqs` | Optional object mapping caller questions to owner-approved answers |
| `slotMinutes` | Optional interval between starts, 15 minutes by default |

## MCP integration

SlotSwitch exposes a Model Context Protocol server for booking agents and other MCP clients. It uses the same availability rules and database as the reception desk.

- **HTTP** runs with the web app at `http://127.0.0.1:4186/mcp`. Send JSON-RPC requests using HTTP POST.
- **Standard input and output** runs with `npm.cmd run mcp` from the project directory.

| Tool | What it does |
| --- | --- |
| `get_business_info` | Read business details, services, prices, hours, or FAQs. |
| `find_slots` | Search for openings by day, service, staff member, or time. |
| `next_available` | Find the next opening. |
| `book_appointment` | Save an appointment using an exact slot or date and time. |
| `list_appointments` | List a caller's appointments, with an option to include past bookings. |
| `reschedule_appointment` | Move an existing appointment to a new available slot. |
| `cancel_appointment` | Cancel an appointment by reference. |

The server also offers the `slotswitch://business` and `slotswitch://appointments` resources and the `receptionist_assistant` prompt. MCP tools use an optional owner identifier that defaults to `mcp`. The reception desk uses its browser cookie to identify appointments.

## Storage, testing, and build

Appointments persist in SQLite at `data/slotswitch.sqlite`. Set `SLOTSWITCH_DB_PATH` to use a different writable file. A new database starts empty. A one-year HttpOnly cookie links this browser profile to its bookings across restarts. Use **My appointments** on the same browser and host. Anyone sharing the browser profile can manage these appointments. Clearing cookies loses access. Older code-based bookings remain reserved and cannot be linked automatically. Pending proposals are temporary. The database stores appointments, while the transcript is held in the page for the current visit.

```powershell
npm.cmd test
npm.cmd run build
node --env-file-if-exists=.env dist/server.mjs
```

The build copies the current business config and runtime to `dist/`. Rebuild after changes or set `SLOTSWITCH_CONFIG` to an absolute owner config path. `PORT` defaults to `4186` and `HOST` defaults to `127.0.0.1`. Behind HTTPS termination, set `SLOTSWITCH_SECURE_COOKIE=1` for secure session cookies.


## Set up Local mode

Local text requires Ollama. Local voice also requires whisper.cpp and Piper.

### Start SlotSwitch and Ollama

If Ollama is already running, leave it running. Otherwise open Ollama or run this in its own PowerShell window.

```powershell
ollama serve
```

Check the installed model from a separate window.

```powershell
ollama list
```

Use the existing `qwen3:1.7b`. If it is missing, install it once with `ollama pull qwen3:1.7b`. From the SlotSwitch repository, start the backend.

```powershell
node --env-file-if-exists=.env server.mjs
```

Open the reception desk, select **Local**, and choose **Type instead** to use the installed Ollama model. Local text works with `GEMINI_API_KEY` unset. Business details still come from `business.json`.

The defaults are `OLLAMA_BASE_URL=http://127.0.0.1:11434` and `OLLAMA_MODEL=qwen3:1.7b`. The default address expects Ollama and the SlotSwitch backend on the same laptop. A publicly hosted backend needs its own reachable Ollama service. Set `OLLAMA_BASE_URL` to that private service URL. Local voice also needs backend access to the Whisper and Piper services. [Ollama API](https://docs.ollama.com/api/chat)

### One-time Local voice setup on Windows

1. Download the Windows x64 CPU bundle from the [whisper.cpp releases](https://github.com/ggml-org/whisper.cpp/releases/latest). Extract it and open PowerShell in the directory containing `whisper-server.exe`. Download the English model once, then leave the server running.

   ```powershell
   Invoke-WebRequest https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.en.bin -OutFile ggml-tiny.en.bin
   .\whisper-server.exe -m .\ggml-tiny.en.bin -l en -ng --host 127.0.0.1 --port 8080
   ```

   On later starts run only the second command. The app posts short 16 kHz PCM WAV turns to `/inference`. [whisper.cpp server](https://github.com/ggml-org/whisper.cpp/tree/master/examples/server)

2. In another PowerShell window with Python installed, choose a directory for the Piper voice files. Install Piper and download one voice there. Leave its server running.

   ```powershell
   python -m pip install "piper-tts[http]"
   python -m piper.download_voices en_US-lessac-medium
   python -m piper.http_server -m en_US-lessac-medium --host 127.0.0.1 --port 5000
   ```

   On later starts run only the last command from the same voice directory. [Piper HTTP setup](https://github.com/OHF-Voice/piper1-gpl/blob/main/docs/API_HTTP.md)

The defaults are `WHISPER_BASE_URL=http://127.0.0.1:8080` and `PIPER_BASE_URL=http://127.0.0.1:5000`. Set those in `.env` and restart SlotSwitch only if you use different service addresses. With the services up, start a Local call and say “Find me an appointment Friday after five.” Wait for the spoken reply, say the slot you want, then say “Confirm the booking.”

## Verification and integration scope

- The automated suite covers scheduling rules, booking conflicts, duplicate confirmations, appointment ownership, group review, recurring appointments, voice booking, interruption filtering, provider fallback, and MCP.
- The project exports ICS files for manual calendar import. A later reschedule or cancellation needs to be reflected in the external calendar separately. Reminder appointments are calendar entries. Waitlists, live calendar sync, and email or SMS confirmations are outside the current feature set.
- Live microphone interruption behavior depends on the device and room. Check it in a call with the audio setup you plan to use.
