# Media storage: Cloudflare first

Every recording, upload and attached file the Studio and the survey runtime
store now goes to Cloudflare R2, directly from the browser, and is served
back through a short-lived signed URL the application redirects to after
checking who is asking. Nothing already stored is moved.

Migration `0039_media_cloudflare_first.sql`. Packages `@rescript/storage`
(the provider, the uploader, the completion rules) and `@rescript/media` (the
lifecycle, now over an `ObjectStore` seam).

## What was wrong

The survey product had two storage worlds. The interviews app used R2 through
`@rescript/storage`: browser-direct multipart uploads, resume, 15-minute
signed URLs, verified deletion. Studio and runtime used Supabase Storage
through a six-method shim, and around it had grown:

| Path | Problem |
|---|---|
| `POST /api/upload` (respondent files) | the whole file POSTed **through** the serverless function — 25 MB allowed by the route, 4.5 MB allowed by Vercel — and **no session check at all** |
| `POST /api/surveys/[id]/audio` (localization audio) | the same, 20 MB, with a five-year signed URL back |
| `/d/[id]` delivery link | read every recording out of storage into the function and built a ZIP in memory — the largest origin-transfer path in the product |
| question video, answer audio | one PUT, no resume, no retry beyond "try the whole thing again"; 150 MB question videos on a 50 MB default Supabase project ceiling |
| signed URLs | **one and five years**, baked into survey definitions, answers and every CSV export — a bearer credential to a respondent's voice in a file that leaves the platform |
| deletion | `remove()` returned 200 and the row was deleted; nothing checked the object was gone, and a store outage orphaned bytes for ever |
| survey clone | the copy pointed at the original's video file; deleting the original broke the clone |
| images, PDFs, documents | pasted URLs to somewhere else |

## What it is now

```
browser ──PUT (signed, 8 MB parts, resumable)──▶ Cloudflare R2
browser ◀──302 to a 15-minute signed URL──── /api/media/<id>  (access check, no bytes)
```

- **`ObjectStore`** (`packages/media/src/objectStore.ts`) is the vocabulary
  the lifecycle needs — grant an upload, prove an object landed, sign a
  download, read, remove-and-verify, copy. Two adapters: `providerObjectStore`
  over `@rescript/storage` (R2, or the in-memory double), and
  `supabaseObjectStore` over the Supabase client.
- **`media_objects.storage_provider`** says which store holds each row:
  `supabase` for everything before 0039, `cloudflare-r2` for everything after.
  Reads, deletes and download URLs dispatch on it. The legacy long-lived URLs
  keep working because their objects are exactly where they were.
- **Buckets became prefixes.** `rescript-video` → `video/…`,
  `rescript-uploads` → `uploads/…`, `rescript-audio` → `audio/…`,
  `rescript-assets` → `assets/…`, inside one R2 bucket per environment.
- **Stable URLs.** A provider-stored object is kept in the definition or
  answer as `/api/media/<id>/<file name>`. Both apps host that route: the
  Studio gates on `project.read`; the runtime serves stimulus kinds for any
  live survey and a respondent's own recording only to the session that made
  it (`?s=<sessionId>`, appended by the renderer at play time, never stored).
  Exports make it absolute with `STUDIO_PUBLIC_URL`; behind a sign-in, not a
  bearer credential.
- **One uploader for every product.** `RecordingUploader` moved from
  `@rescript/interviews` to `@rescript/storage/uploader`. Studio's question
  video recorder, the localization audio studio, the new asset upload button,
  the renderer's interview recorder and its file/photo/signature uploads all
  use it: parts of 8 MB, six attempts each, resume from what the store has,
  a `clientToken` so a retried or refreshed take is the same upload, and a
  confirm that asks the store before anything is called saved. Objects up to
  16 MB go as one PUT.
- **Ticket / parts / confirm** in both apps speak the uploader's protocol.
  `media/parts` is new (resume). `confirm` assembles a multipart upload from
  its etags, then HEADs the object; the recorded size is the store's.
- **Delivery link** (`/d/<id>?k=…`) is a page of direct download links, each
  a 15-minute signed URL from whichever store holds the file. Bytes never pass
  through Vercel. `?zip=1` still builds the archive for anyone who needs one
  file.
- **Deletion is verified and written down.** `removeMedia` deletes, HEADs,
  and only then drops the row; a row whose object is still there is kept for
  the next sweep, and `media_deletions` records every removal with its
  verification. A delivery is marked `deleted` only when every object went;
  otherwise it stays `expired` and `rescript_media_deliveries_expiring` offers
  it again.
- **Clone copies media.** `copyMedia` duplicates the object inside the store
  (R2 `CopyObject`; Supabase `copy`) and the clone names its own row.
- **`survey_asset`** is a new kind — images, PDFs, documents up to 50 MB —
  behind an **Upload** button on every media URL field in the builder.
- **Retired:** `POST /api/upload` and `POST /api/surveys/[id]/audio` answer
  410 with a sentence.

## The asset library (0040)

Survey Studio has an **Assets** tab: every image, logo, video, audio clip
and document a survey uses, as `media_objects` rows of kind `survey_asset`,
in the same R2 bucket through the same browser-direct uploader. The user
never leaves the Studio to upload or manage media.

- **Upload** with a real progress bar (parts of 8 MB, resumable), multi-file
  and drag-and-drop. The browser hashes the file first and asks
  `POST /media/lookup`; an identical file already in the library is reused,
  so the same logo dragged in three times is one object.
- **Server-side allowlist** (`ASSET_MIME_TYPES` in `plan.ts`): images,
  video, audio, PDF and Office documents; never HTML, archives or
  executables. Ceilings per family (`ASSET_MAX_BYTES`): 25 MB pictures,
  50 MB audio and documents, 200 MB video. Refused in the browser with the
  same sentence before a byte moves.
- **Name, alt text, share.** `display_name` and `alt_text` are the
  library's; `shared` offers the asset to every survey of the customer
  (`GET /media` lists own + shared; `/api/media/<id>` lets any member of the
  customer read a shared asset). The row keeps its `survey_id`; only the
  owning survey may rename, share or delete it.
- **Choose asset** wherever media goes — question media, option images, the
  branding logo, block media, A/B arm media, and inside any rich text via the
  editor's 🖼 button. One picker (`AssetPicker`), with search, type filter,
  preview and an upload button of its own.
- **Deletion asks first.** `GET /media/<id>` returns where the asset is used
  — every survey of the customer whose draft or published version carries
  its URL (`rescript_media_usage`, a text scan bounded by the customer) —
  and the Studio searches this survey's own definition place by place. The
  researcher sees "Q3 option 2, Branding logo; also S2 (live)" and chooses:
  remove the references here and delete, delete anyway, or keep it.
  `DELETE /media/<id>` refuses with 409 and the list unless `?force=1`.
- **Replace** uploads a new file and points every reference in this survey
  at it, then deletes the old object.

Routes: `GET /api/surveys/:id/media`, `POST …/media/lookup`,
`GET|PATCH|DELETE …/media/:mediaId`; `ticket` accepts `survey_asset`
without a `questionId` (a library asset belongs to the survey, and
`purgeQuestionMedia` deletes by question). Store: `listAssets`, `assetFor`,
`findDuplicateAsset`, `updateAsset`. Migration `0040_media_assets.sql`.

## Deploying it

### The bucket

One bucket per environment, separate from the interviews buckets so the two
products keep their own CORS and lifecycle settings:

- `rescript-media-prod`, `rescript-media-dev`
- Public access **off**. Lifecycle rule: abort incomplete multipart uploads
  after 7 days.
- CORS on each bucket, with **both** the Studio and the runtime origins:

```json
[{
  "AllowedOrigins": ["https://<studio>.vercel.app", "https://<runtime>.vercel.app"],
  "AllowedMethods": ["PUT", "GET", "HEAD"],
  "AllowedHeaders": ["content-type"],
  "ExposeHeaders": ["ETag"],
  "MaxAgeSeconds": 86400
}]
```

`ExposeHeaders: ["ETag"]` is what makes multipart work; without it long
uploads fail and short ones succeed. Add `http://localhost:3000` and
`http://localhost:3001` to the **dev** bucket only.

#### When the product's address changes, this list must change with it

`AllowedOrigins` is matched exactly. On 1 January 2027 the Studio moved to a custom
domain; the list still held the old address, and every upload failed: the browser
refused to send (nothing reaches R2, so nothing is logged there), and the
confirmation recorded `the object was not found in storage`. A custom domain, a
renamed Vercel project and a preview deployment are each a new origin. List
**every** address people use, for example:

```json
"AllowedOrigins": ["https://studio.example.com", "https://runtime.example.com"]
```

Three things now soften and explain this fault, none of which replaces the list:

- **A file of 4 MB or less is carried by the application.** When the browser gets
  no answer from the store, the uploader hands the file to
  `/api/surveys/:id/media/relay` (Studio) or `/api/session/media/relay` (runtime),
  which writes it with the server's credentials and logs `upload_completed` with
  `via: "relay"`. A steady stream of those lines means the CORS list is wrong.
  4 MB because a serverless host refuses larger request bodies.
- **A larger file still needs the direct route** and fails with a message that says so.
- **The row says why.** When an object is missing, the confirmation sends the
  store the browser's own preflight for the page's origin. If the store does not
  allow it, `media_objects.error` reads `the object was not found in storage —
  the bucket's CORS policy does not list https://…` and the Studio shows a
  sentence naming the setting.

- An R2 API token with Object Read & Write scoped to these two buckets.
  `claude/r2-setup.md` in the project walks through the Cloudflare screens.

### The variables

On **both** the Studio and the runtime Vercel projects:

| Variable | Value |
|---|---|
| `R2_ACCOUNT_ID` | the account id |
| `R2_BUCKET` | `rescript-media-prod` (Production) / `rescript-media-dev` (Preview, Development) |
| `R2_ACCESS_KEY_ID` | from the token |
| `R2_SECRET_ACCESS_KEY` | from the token — Sensitive |
| `R2_REGION` | `auto` |
| `STUDIO_PUBLIC_URL` | Studio only; makes exported media links absolute |

`MEDIA_STORAGE=memory` selects the in-memory double for local work with no
Cloudflare account (refused in production unless `MEDIA_ALLOW_MEMORY_STORAGE=1`).

### The order

1. Apply `0039` and `0040`. Both additive; the app keeps working on Supabase.
2. Deploy. With no `R2_*` set, `buildMediaStores` logs
   `Supabase Storage is primary — R2 is not configured` and behaves as before.
3. Set the variables and redeploy. From then on new uploads go to R2; the log
   line says so.
4. `node scripts/r2-check.mjs https://<studio>` against each bucket proves
   CORS, multipart and the public-access setting from your own machine.

### Watching it

`media_objects.storage_provider` counts tell you the split;
`media_deletions` with `verified = false` is what to look at when storage was
down. The delivery cron's JSON reply now says how many objects it could not
yet remove.

## Not moved, deliberately

Objects already in Supabase Storage stay there, readable and deletable through
the legacy store. A one-off copy to R2 is possible later — `copyMedia` and the
`storage_provider` column are what it would use — and would be a script, not
a code change. The legacy `apps/studio/lib/surveyUploads.ts` sweep still
cleans the old `rescript-uploads` bucket for objects that predate
`media_objects`.

## Tests

- `packages/storage` — 93: the uploader and completion rules (moved with
  their tests), plus `copy`.
- `packages/media` — 88: the legacy path unchanged (57), and 31 over the real
  in-memory store: single PUT, multipart assembled at confirm, resume finds
  the same row, verified deletion written to the audit, clone copies, legacy
  rows dispatch to the legacy store while new rows go to the primary.
- `0039` exercised on a fresh Postgres: default provider, token uniqueness
  and its release on failure, the deletions table, the claim returning the
  store.
