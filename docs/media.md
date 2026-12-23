# Media

Recording the microphone to a file, playing audio, the daemon's jobs, and
transcription on this machine. Setting up `ffmpeg` and whisper.cpp is
./development.md § Local tools; how the daemon confines them
(`ffmpeg` never gets a path, the job queue, the sidecar's shape) is
./backend.md § Design Decisions; the byte routes a recording uploads
through are ./files.md § File bytes.

## Recording

`Recorder` (`recorder.svelte.ts`) is an app-level cell that records the
microphone to a file on disk. Being app-level, a recording carries on across
route changes; `RecorderIndicator` in the status bar shows it — status,
duration, pause and stop — on every workbench page until the recording is
saved.

Two places record, over the same `Recorder`: the explorer's record button
(beside new file and new folder; disabled without an open project) records
in the active project (`Diskfiles.new_files_dir`), and the recordings page
records to `recordings/` in the app directory (§ The recordings page).

It's two layers. `AudioCapture` (`audio_capture.svelte.ts`) owns the
microphone — the user-gesture check, the format, `MediaRecorder`, pause and
resume, duration and level — and hands each chunk to an `AudioCaptureSink`
it is given, knowing nothing about the app or where chunks go. `Recorder`
supplies the sink (a `ChunkUpload` to a file) and owns what happens after:
the path, finalizing, and transcribing. Capture has no backend or AI
dependency, so another app can record into its own sink.

```
click → Recorder.start(dir)
          ├─ a user gesture is in effect, or it refuses
          ├─ pick_recording_format    Opus in WebM, else Ogg, else MP4
          ├─ getUserMedia({audio})    status: starting
          ├─ ChunkUpload.create       POST   /api/files/bytes?path=…   (exclusive, empty)
          └─ MediaRecorder.start(chunk_duration)                       status: recording
dataavailable → ChunkUpload.enqueue   PATCH  /api/files/bytes?path=…&offset=N
Recorder.stop()                                                        status: stopping
          ├─ MediaRecorder.stop       the last chunk arrives before `stop`
          ├─ close the microphone
          ├─ ChunkUpload.flush        every chunk has landed
          └─ media_finalize           remux, so the file has a duration and seeks
```

**The file is the recording.** It is created under its final name — the
local time it started, like `2026-01-31_09-05-07.webm` — in the directory
`start` is given, and grows in place as chunks arrive — the filer sees it
grow, broadcasting a `change` with the new size on each chunk. Nothing is
buffered for the length of the recording: a crashed tab loses only what
isn't uploaded yet, which is the audio not handed over (up to
`chunk_duration`, a few seconds) and any chunk still queued, and the file
left behind still plays.

**Chunks land exactly once, in order.** `ChunkUpload` (`chunk_upload.ts`)
sends one chunk at a time, each as an append at the offset it expects
(./files.md § File bytes). A request that gets no answer, or a server
error, is retried with backoff; when the retry is refused because the file
already grew by exactly this chunk, the first attempt landed and only its
reply was lost. Any other refusal — the file changed on disk, the session
ended — fails the upload, which ends the recording with the reason in
`Recorder.error`; the file keeps what landed.

**Stopping finalizes.** A browser's `MediaRecorder` streams its output, so
the file's header has no duration or seek index. Once every chunk has
landed, `media_finalize` has the daemon rewrite the file in place with both
(an `ffmpeg` stream copy — nothing is re-encoded). If finalizing fails the
recording is kept as it is, and `Recorder.error` says so.

**The microphone.** Capture starts in exactly one place,
`AudioCapture.start` (which `Recorder.start` calls), and it refuses unless a
user gesture is in effect (`navigator.userActivation`; a browser without
that API can't be asked, and is let through) — so it follows a click or a
key press, and nothing the backend sends can open the microphone.
`Recorder.active` is true from the permission prompt until the recording is
saved; while it is, the indicator shows in the status bar and leaving the
page asks first (`confirm_unload_while_recording`). Disposing the app — a logout,
a session found revoked — closes the microphone and doesn't finalize; the
chunks the uploader already holds, and the last one the browser hands over
as it stops, are still sent. A track that ends on its own (the device
unplugged, the permission revoked) stops the recording normally.

The browser's side of all this — `getUserMedia`, `MediaRecorder`, the clock
— is behind `AudioCaptureDeps`, which `RecorderDeps` extends with `fetch`,
so tests stand in for the microphone and the network.

## Playing audio

A file's tab routes a file to its view by content kind (./files.md § File
views); audio gets `DiskfileAudioView`, with finalize, download, and
delete.

The audio view (with its transcript beside it, § Transcription) is an
`<audio>` element whose `src` is the file's byte-route URL (./files.md
§ File bytes); the browser streams
and seeks with `Range` requests, so the file is never loaded into the app. A
file's content being unloaded means its `content` can't show that it
changed, so `Diskfile.mtime` — the disk node's modification time, kept
current by every `filer_change` — keys the player: when it moves (a
finalize, an external write) the player remounts and loads the new bytes.
While the recorder is writing a file, its view says so and shows no player.
The view's finalize button runs `media_finalize` on the file — for a
recording cut off before it was saved, which plays but has no duration.

## Jobs

Some work takes minutes — a transcription — and can't be tied to one
request: closing the tab or dropping the socket would end it. A **job** is
that work on the daemon (`crates/zzz_server/src/job_manager.rs`), reported
to the frontend as it changes.

The daemon's side — the queue, cancellation, a panic's containment — is
./backend.md § Design Decisions → Jobs.

- A job has an id, a kind, a status (`queued`, `running`, `succeeded`,
  `failed`, `cancelled`), a progress, the file it works on, the file it
  wrote, the command lines it ran, and — when it failed — why, with the tail
  of the tool's stderr (`job_types.ts`).
- Jobs run **one at a time**, in the order they were asked for. The rest wait as `queued`.
- A job belongs to the account that created it. Each kind has its own create
  action (`transcription_create`); what works on any job is generic:
  `job_cancel`, and the `job_changed` notification, which carries the job's
  whole state on every change.
- Jobs live in the daemon's memory, like terminals: a restart forgets them.
  Finished ones are kept as a bounded history.

On the frontend, `Jobs` (`jobs.svelte.ts`) mirrors the backend's list and
holds nothing of its own: `job_changed` adds or updates a `Job` in place,
and every session snapshot (`session_load`'s `jobs`) replaces the collection
— so a reload shows the running job again, and after a daemon restart the
list is empty. The `/jobs` page lists them plainly; the place a
transcription is actually watched is the audio file's view.

## Transcription

`transcription_create` transcribes an audio file with a speech model that
runs **on this machine** (whisper.cpp). Nothing is sent anywhere: there is
no hosted transcription.

```
transcribe → transcription_create {path}         → {job_id}, a queued job
job runs:    hash the audio (blake3)
             ffmpeg: decode to 16 kHz mono PCM     (handles only)
             whisper-cli: PCM on stdin
               ├─ each segment as it's decoded   → transcription_progress
               └─ progress                       → job_changed
             write <name>.<model>.transcript.json  (exclusive)
```

**The transcript is a sidecar file** beside the audio
(`transcript_types.ts`): timed segments, each with its words and their
probabilities, plus provenance — the audio's hash and size, the backend and
its version, the model and its hash, the parameters. It's tool output, so it
is **written once and never edited**: the model's name is in the file name,
so a better model's transcript sits beside it rather than replacing it, and
transcribing again with the same model is refused until the sidecar is
deleted. **The name is the link** between a sidecar and its audio:
`<audio name>.<model slug>.transcript.json`, the slug never holding a `.`,
so the audio's name parses back out of the sidecar's
(`to_transcript_source_name`) and a sidecar is found for an audio file by
name alone (`find_transcripts`). The audio's hash in the content is its
identity, wherever it lives.

**Batch, with a preview.** The transcript is made from the finished file.
The recognizer decodes in windows and reports segments as it goes, so
`transcription_progress` fills in `Job.live_segments` while the job runs;
when it succeeds the sidecar arrives through the file index and replaces the
preview.

**Reading it.** An audio file's view shows its transcript under the player —
the one on disk (a picker when there are several models'), or the running
job's preview — and clicking a segment plays from there; with none, a
transcribe button. A sidecar opened on its own (`DiskfileTranscriptView`)
shows the same segments read-only, with the audio's player when the audio is
beside it.

**Editing a copy.** "Edit a copy" (`transcript_to_text`) creates `<name>.md`
beside the audio — a link to it, then the speech as paragraphs split at
pauses — and opens it in the editor. That file is yours; the sidecar stays
as the tool wrote it.

**Transcribe on stop.** The recorder queues a transcription for a recording
once it's saved, when its `transcribe_on_stop` toggle is on (the default;
with no speech model set up it quietly doesn't).
That's the person's choice, made by leaving the toggle on — nothing else
starts one, and a file that merely appears in a project is never decoded or
transcribed.

A transcript's text is whatever was said near the microphone. It's rendered
as text, and nothing places it in a chat, a prompt, or a terminal on its
own.

## The recordings page

`/recordings` is the purpose-built view over the same pieces: a record
button with a level meter (`Recorder.level`, read from a Web Audio analyser
on the live stream), and the recordings with their transcripts' first lines.
It records to `recordings/` in the app directory, so it works with no
project open and keeps voice notes out of a repository. Deleting there
removes a recording with its transcripts; in the explorer, exactly the
file selected. Recordings, transcripts, and jobs are all ordinary files and
cells — a file's tab and the jobs page show the same things raw.

## Known limitations

- **One recording at a time, per tab**
- **A recording cut off isn't finalized** — a crashed or closed tab loses
  what isn't uploaded yet and leaves a file that still plays but has no
  duration, until `media_finalize` is run on it (the audio view's finalize
  button)
- **Without the tools** — without `ffmpeg`, recording still saves the
  audio, but every stop reports that it couldn't finalize, and the file
  has no duration; without whisper.cpp or a model the operator placed and
  pointed `ZZZ_WHISPER_CPP_MODEL` at, recording still works and
  transcribing says what's missing (./development.md § Local tools)
- **Transcription is batch, not live** — the transcript is made from the
  finished file, and text fills in while the job runs (whisper.cpp decodes
  in windows of about thirty seconds), not while you speak. One job runs
  at a time, the model loads on every job, and audio longer than six hours
  isn't transcribed
- **Formats go by the extension** — the UI offers transcription on audio
  extensions (`.webm`, `.ogg`, `.mp3`, `.wav`, `.flac`, `.m4a`, …); the
  action itself takes any container `ffmpeg` is told how to read here, a
  `.mkv` or `.mp4` included, and transcribes its first audio stream. The
  format is taken from the extension, so a mislabeled file fails to
  decode. A file's view goes by the extension too — the file index
  carries no type — so a `.webm` holding video plays as its audio, and a
  text file named `.ogg` gets a player that can't play it. Video has no
  viewer yet
- **Transcripts** — the language is detected unless given; word timings
  are whisper.cpp's own estimates; a transcript isn't checked against its
  audio afterward — if the audio's bytes change, the sidecar still shows
  (its recorded hash no longer matches); a sidecar over `diskfile_read`'s
  4 MiB limit wouldn't load in the UI
- **Jobs are in memory** — jobs and their history are lost on a daemon
  restart, and a crash mid-transcription can leave a `.zzz-tmp-*` scratch
  directory in the app directory's `cache/` (hidden from the file index)
