import React, { useEffect, useRef, useState } from 'react'
import { Upload } from 'lucide-react'

import { findOrCreateFolder } from '../../lib/addFeedActions'
import { addScheduleNoticeFor } from '../../lib/feedScheduleCopy'
import { DEFAULT_POST_LIMIT, effectivePostLimit, POST_LIMIT_OPTIONS, showsPostLimitControl } from '../../lib/feedSeedLimit'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

// Step 5 (AC 13): the reader's inline Add Feed dialog. Opened from the sidebar
// so a feed is added without navigating away from the reading view. Two paths,
// both on existing endpoints (no new backend): "By URL" (add + folder assign,
// where the folder picker also replaces the free-text folder input Step 1
// removed) and "Import OPML" (upload → background import → report). The OPML
// folder mapping comes from the file's own nesting (the Step 1 relationship
// fix); interactive per-group remap from the design mock is deferred pending a
// preview/remap endpoint the plan deliberately excludes.
//
// BOTH paths are now handoffs. The dialog resolves what it can know before any
// work starts (an empty URL, a new folder's name, the folder id) and then hands
// off to the reader, which carries the work on a toast and survives this dialog
// closing. Nothing here awaits a feed fetch any more: the add runs as a
// background job, so the dialog closes on the enqueue rather than on the result.

type FolderOption = { id: string; name: string }

const NEW_FOLDER = '__new__'
const TOP_LEVEL = '__top__'

const selectClass =
  'h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring'

// Rendered on BOTH tabs. The two instances share one piece of state, so the id
// has to differ or the <label for> on the second one points at the first's
// <select> and clicking it focuses the wrong control.
function PostLimitField({
  idSuffix,
  value,
  onChange,
}: {
  idSuffix: string
  value: number
  onChange: (next: number) => void
}) {
  const id = `add-feed-post-limit-${idSuffix}`
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>Posts to start with</Label>
      <select
        id={id}
        data-testid={`post-limit-${idSuffix}`}
        className={selectClass}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      >
        {POST_LIMIT_OPTIONS.map((n) => (
          <option key={n} value={n}>
            {n} most recent
          </option>
        ))}
      </select>
      <p className="text-[0.78rem] text-muted-foreground">
        How much history to pull in per feed. New posts always arrive as they are published.
      </p>
    </div>
  )
}

export function AddFeedDialog({
  open,
  onOpenChange,
  folders,
  defaultFolderId = null,
  initialUrl = null,
  onAddFeed,
  onImportOpml,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  folders: FolderOption[]
  defaultFolderId?: string | null
  // Seeds the URL field, but ONLY on an open where it is set (AC 4): the retry
  // on a failed add reopens this dialog with the URL that failed. Every other
  // open keeps the existing blank-field behaviour, which is why this is a seed
  // on the open transition rather than a controlled value.
  initialUrl?: string | null
  // Hand the URL off to the reader, which enqueues the add and carries it on a
  // toast, exactly as `onImportOpml` below does for the OPML path. The add
  // outlives this dialog, so its result cannot be reported here.
  onAddFeed: (url: string, postLimit: number, folderId: string | null) => void
  // Hand the OPML file text off to the reader, which runs the import in the
  // background (toast + live sidebar) so the dialog can close immediately.
  onImportOpml: (opmlText: string, postLimit: number) => void
}) {
  const [tab, setTab] = useState<'url' | 'opml'>('url')

  // Shared by both tabs: how many posts each added feed seeds. One choice for
  // the whole dialog, because it means the same thing on either path and a
  // per-tab pair would just be two places to forget to set.
  const [postLimit, setPostLimit] = useState<number>(DEFAULT_POST_LIMIT)

  // URL path
  const [url, setUrl] = useState('')
  const [folderChoice, setFolderChoice] = useState<string>(defaultFolderId ?? TOP_LEVEL)
  const [newFolderName, setNewFolderName] = useState('')
  const [adding, setAdding] = useState(false)
  const [urlError, setUrlError] = useState<string | null>(null)

  // OPML path
  const [opmlName, setOpmlName] = useState<string | null>(null)
  const [opmlText, setOpmlText] = useState<string | null>(null)
  const [opmlError, setOpmlError] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const reset = () => {
    setTab('url')
    setUrl('')
    setFolderChoice(defaultFolderId ?? TOP_LEVEL)
    setNewFolderName('')
    setAdding(false)
    setUrlError(null)
    setOpmlName(null)
    setOpmlText(null)
    setOpmlError(null)
    setDragging(false)
    // Back to the default like every other field. The dialog is mounted for the
    // life of the reader page, so without this a 50 chosen once for a bulk
    // import silently becomes the setting for every later single add, with the
    // control showing 50 only if the user looks. Remembering the choice would
    // be defensible, but it would have to persist across reloads to mean
    // anything; a half-remembered value is neither.
    setPostLimit(DEFAULT_POST_LIMIT)
  }

  const close = () => {
    onOpenChange(false)
    // Defer the field reset so it doesn't flash during the close animation.
    setTimeout(reset, 200)
  }

  // AC 4: reopening from a failed add's retry brings the URL back, so the user
  // does not retype what the app already knows.
  //
  // Keyed on the CLOSED → OPEN transition, not on `open` alone, so a re-render
  // while the dialog is open cannot overwrite what the user is typing. The
  // asymmetry AC 4 asks for lives entirely in the `initialUrl` guard: with no
  // prefill this does nothing at all, and `reset()` (deferred by `close` above,
  // and long finished by the time a retry is clicked) leaves the field blank as
  // it always did.
  const wasOpen = useRef(false)
  useEffect(() => {
    const opening = open && !wasOpen.current
    wasOpen.current = open
    if (opening && initialUrl) setUrl(initialUrl)
  }, [open, initialUrl])

  const submitUrl = async () => {
    if (!url.trim()) return
    setAdding(true)
    setUrlError(null)

    // Resolve the destination folder first so the id exists before we assign.
    let folderId: string | null = null
    if (folderChoice === NEW_FOLDER) {
      const created = await findOrCreateFolder(newFolderName, folders)
      if (!created.ok || !created.id) {
        setAdding(false)
        setUrlError(created.error || 'Could not create that folder.')
        return
      }
      folderId = created.id
    } else if (folderChoice !== TOP_LEVEL) {
      folderId = folderChoice
    }

    // Hand off and close. The add is a background job now, so its outcome
    // arrives on the reader's toast, not here. That is why the only failures
    // this dialog still renders inline are the two above, both knowable before
    // any job exists.
    //
    // NOT the raw `postLimit`. Hiding the control does not unset it, and the two
    // tabs share one value, so a 50 chosen before the URL was pasted (or on the
    // OPML tab and carried back) would otherwise be submitted for a URL whose
    // control is off screen. For a real subreddit the server ignores it either
    // way; for the over-hidden remainder — a comment permalink, which IS seeded
    // by count — it is the difference between the accepted default and a 50 the
    // user cannot see. See `effectivePostLimit`.
    onAddFeed(url, effectivePostLimit(url, postLimit), folderId)
    setAdding(false)
    close()
  }

  // Shared by the file picker and drag-and-drop. Accepts .opml/.xml; anything
  // else is rejected before we read it (the server also revalidates).
  const acceptFile = async (file: File | undefined) => {
    if (!file) return
    if (!/\.(opml|xml)$/i.test(file.name)) {
      setOpmlError('Choose an .opml or .xml file.')
      return
    }
    setOpmlName(file.name)
    setOpmlError(null)
    setOpmlText(await file.text())
  }

  const onChooseFile = (e: React.ChangeEvent<HTMLInputElement>) => void acceptFile(e.target.files?.[0])

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault()
    setDragging(false)
    void acceptFile(e.dataTransfer.files?.[0])
  }

  // Derived on every keystroke rather than held in state. It is a pure function
  // of the field, so a second copy in state could only ever get out of sync
  // with the input the user is looking at.
  const scheduleNotice = addScheduleNoticeFor(url)

  // Nick, walkthrough 2026-08-06: hide the seed-limit control as soon as the URL
  // looks like a subreddit, because the choice does nothing on that path. The
  // rule is WIDER than the notice's above and `showsPostLimitControl` owns it:
  // it fires on the Reddit host plus a leading /r, so it hides at `reddit.com/r`
  // rather than one keystroke into the subreddit name.
  //
  // Derived on every keystroke, exactly like `scheduleNotice` above and for the
  // same reason. `postLimit` STATE IS DELIBERATELY LEFT ALONE while the control
  // is hidden, so a 50 chosen before the URL was pasted comes back when the URL
  // is corrected. WHAT IS SUBMITTED IS A SEPARATE QUESTION and `submitUrl` does
  // NOT send this value blind: see `effectivePostLimit` there.
  //
  // URL TAB ONLY. The OPML tab keeps its control unconditionally: one file can
  // carry hundreds of feeds of which a subreddit is at most a few, so the choice
  // still applies to the rest.
  const showPostLimit = showsPostLimitControl(url)

  // Hand the file to the reader and close immediately — the import runs in the
  // background there (toast progress + feeds streaming into the sidebar), so
  // the user is free to keep reading while dozens of feeds resolve.
  const startOpmlImport = () => {
    if (!opmlText) return
    onImportOpml(opmlText, postLimit)
    close()
  }

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? onOpenChange(true) : close())}>
      <DialogContent className="sm:max-w-[460px]" data-testid="add-feed-dialog">
        <DialogHeader>
          <DialogTitle>Add feed</DialogTitle>
          <DialogDescription className="sr-only">
            Subscribe to a feed by URL, or import many feeds from an OPML file.
          </DialogDescription>
        </DialogHeader>

        <Tabs value={tab} onValueChange={(v) => setTab(v as 'url' | 'opml')}>
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="url" data-testid="tab-url">
              By URL
            </TabsTrigger>
            <TabsTrigger value="opml" data-testid="tab-opml">
              Import OPML
            </TabsTrigger>
          </TabsList>

          {/* --- By URL --- */}
          <TabsContent value="url" className="mt-4 space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="add-feed-url">Feed or site URL</Label>
              <Input
                id="add-feed-url"
                data-testid="add-url"
                type="url"
                placeholder="https://example.com"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && url.trim() && !adding) void submitUrl()
                }}
                autoFocus
              />
              <p className="text-[0.78rem] text-muted-foreground">Paste a site URL and Riverbed finds the feed.</p>
              {/* AC 16. Shown BEFORE confirmation, as the URL is typed, because
                  the point is to set the expectation while the user can still
                  change their mind — a notice that only appears after Subscribe
                  is a receipt, not an explanation.

                  Two variants, and the split is HOST first then subreddit
                  shape. The host class is deliberately wider than the
                  canonicalized set: a /u/<name> feed or a comment permalink is
                  Reddit-hosted and inherits the daily cadence (which keys on
                  host), but never reaches the canonical top/.rss?t=day
                  endpoint, so promising it the day's top posts would be false.
                  `addScheduleNoticeFor` owns that decision so this component
                  cannot re-derive it differently. */}
              {scheduleNotice && (
                <p data-testid="add-schedule-notice" className="text-[0.78rem] text-muted-foreground">
                  {scheduleNotice}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="add-feed-folder">Add to folder</Label>
              <select
                id="add-feed-folder"
                data-testid="add-folder-select"
                className={selectClass}
                value={folderChoice}
                onChange={(e) => setFolderChoice(e.target.value)}
              >
                <option value={TOP_LEVEL}>Top level (no folder)</option>
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
                <option value={NEW_FOLDER}>＋ New folder…</option>
              </select>
              {folderChoice === NEW_FOLDER && (
                <Input
                  data-testid="new-folder-name"
                  placeholder="New folder name"
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  className="mt-2"
                  autoFocus
                />
              )}
            </div>

            {showPostLimit && <PostLimitField idSuffix="url" value={postLimit} onChange={setPostLimit} />}

            {urlError && (
              <p role="alert" className="text-sm text-destructive" data-testid="add-error">
                {urlError}
              </p>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="ghost" onClick={close}>
                Cancel
              </Button>
              <Button
                type="button"
                data-testid="add-button"
                disabled={adding || !url.trim() || (folderChoice === NEW_FOLDER && !newFolderName.trim())}
                onClick={() => void submitUrl()}
              >
                {adding ? 'Adding…' : 'Subscribe'}
              </Button>
            </div>
          </TabsContent>

          {/* --- Import OPML --- */}
          <TabsContent value="opml" className="mt-4 space-y-4">
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault()
                setDragging(true)
              }}
              onDragEnter={(e) => {
                e.preventDefault()
                setDragging(true)
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
              className={`flex w-full flex-col items-center gap-1.5 rounded-md border border-dashed p-6 text-center transition-colors ${
                dragging ? 'border-primary bg-primary/10' : opmlName ? 'border-primary bg-muted' : 'border-border bg-background'
              }`}
              data-testid="opml-choose"
            >
              <Upload className={`h-6 w-6 ${dragging || opmlName ? 'text-primary' : 'text-muted-foreground'}`} aria-hidden />
              <div className="min-w-0">
                <div className="text-sm font-semibold text-foreground">
                  {opmlName || (dragging ? 'Drop to import' : 'Drag an .opml file here, or click to choose')}
                </div>
                <div className="text-[0.78rem] text-muted-foreground">
                  {opmlName ? 'Click or drop to replace' : 'Exported from Feedly, NetNewsWire, Inoreader…'}
                </div>
              </div>
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".opml,.xml,application/xml,text/xml,text/x-opml"
              className="hidden"
              data-testid="opml-file"
              onChange={onChooseFile}
            />

            <p className="text-[0.78rem] text-muted-foreground">
              Folders are mapped from the file's own structure. Feeds already in your list are skipped. The import
              runs in the background, so you can keep reading while your feeds appear in the sidebar.
            </p>

            <PostLimitField idSuffix="opml" value={postLimit} onChange={setPostLimit} />

            {opmlError && (
              <p role="alert" className="text-sm text-destructive" data-testid="opml-error">
                {opmlError}
              </p>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="ghost" onClick={close}>
                Cancel
              </Button>
              <Button type="button" data-testid="opml-import" disabled={!opmlText} onClick={startOpmlImport}>
                Import
              </Button>
            </div>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}
