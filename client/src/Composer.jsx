import { useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { uploadFile } from './api.js';
import { Avatar } from './ui.jsx';
import { fileIcon, formatSize, toTokens } from './format.jsx';

const MENTION_QUERY_RE = /(?:^|\s)@([^\s@]*(?: [^\s@]*)?)$/;
let nextKey = 1;

/**
 * Message input with @mention autocomplete and file attachments.
 * `ref.current.addFiles(files)` lets a parent forward drag-and-drop.
 */
export default function Composer({
  ref,
  channelId,
  placeholder,
  users,
  allowBroadcast,
  maxUploadMb,
  draft,
  onDraftChange,
  onSend,
  onTyping,
  autoFocus = true,
}) {
  const inputRef = useRef(null);
  const fileRef = useRef(null);
  const [attachments, setAttachments] = useState([]); // { key, name, size, progress, file, error }
  const [mention, setMention] = useState(null); // { query, start, index }

  useImperativeHandle(ref, () => ({ addFiles, focus: () => inputRef.current?.focus() }));

  useEffect(() => {
    const el = inputRef.current;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [draft]);

  // ---------- attachments ----------
  function addFiles(fileList) {
    for (const file of [...fileList].slice(0, 10)) {
      const key = nextKey++;
      const tooBig = file.size > maxUploadMb * 1024 * 1024;
      setAttachments((a) => [
        ...a,
        { key, name: file.name || 'pasted-image.png', size: file.size, progress: 0, file: null, error: tooBig ? `Over ${maxUploadMb} MB` : null },
      ]);
      if (tooBig) continue;
      const update = (patch) => setAttachments((a) => a.map((x) => (x.key === key ? { ...x, ...patch } : x)));
      uploadFile(channelId, file, (progress) => update({ progress }))
        .then((stored) => update({ file: stored, progress: 1 }))
        .catch((err) => update({ error: err.message }));
    }
    inputRef.current?.focus();
  }

  const uploading = attachments.some((a) => !a.file && !a.error);
  const ready = attachments.filter((a) => a.file);

  // ---------- mentions ----------
  const options = useMemo(() => {
    if (!mention) return [];
    const q = mention.query.toLowerCase();
    const people = Object.values(users)
      .filter((u) => {
        const n = u.name.toLowerCase();
        return n.startsWith(q) || n.split(/\s+/).some((w) => w.startsWith(q)) || u.email.toLowerCase().startsWith(q);
      })
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, 8)
      .map((u) => ({ key: u.id, label: u.name, sub: u.title || u.email, user: u, insert: u.name }));
    const special = allowBroadcast
      ? [
          { key: 'channel', label: '@channel', sub: 'Notify everyone in this channel', insert: 'channel' },
          { key: 'here', label: '@here', sub: 'Notify everyone in this channel', insert: 'here' },
        ].filter((s) => s.insert.startsWith(q))
      : [];
    return [...people, ...special];
  }, [mention, users, allowBroadcast]);

  function detectMention(el) {
    const caret = el.selectionStart;
    if (caret !== el.selectionEnd) return setMention(null);
    const m = el.value.slice(0, caret).match(MENTION_QUERY_RE);
    if (!m) return setMention(null);
    setMention((prev) => ({ query: m[1], start: caret - m[1].length - 1, index: prev?.query === m[1] ? prev.index : 0 }));
  }

  function pickMention(opt) {
    const el = inputRef.current;
    const caret = el.selectionStart;
    const insert = `@${opt.insert} `;
    const next = draft.slice(0, mention.start) + insert + draft.slice(caret);
    onDraftChange(next);
    setMention(null);
    const pos = mention.start + insert.length;
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(pos, pos);
    });
  }

  // ---------- send ----------
  async function send() {
    if (uploading) return;
    const text = draft.trim();
    if (!text && !ready.length) return;
    const body = toTokens(text, users);
    const fileIds = ready.map((a) => a.file.id);
    const prevAttachments = attachments;
    onDraftChange('');
    setAttachments([]);
    setMention(null);
    const ok = await onSend(body, fileIds);
    if (!ok) {
      onDraftChange(text);
      setAttachments(prevAttachments);
    }
  }

  function onKeyDown(e) {
    if (mention && options.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const delta = e.key === 'ArrowDown' ? 1 : -1;
        setMention((m) => ({ ...m, index: (m.index + delta + options.length) % options.length }));
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        pickMention(options[mention.index] ?? options[0]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setMention(null);
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  }

  const canSend = !uploading && (draft.trim() || ready.length);

  return (
    <div className="composer-wrap">
      {mention && options.length > 0 && (
        <ul className="mention-menu" role="listbox">
          {options.map((o, i) => (
            <li key={o.key}>
              <button
                className={i === mention.index ? 'active' : ''}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pickMention(o);
                }}
                onMouseEnter={() => setMention((m) => ({ ...m, index: i }))}
              >
                {o.user ? <Avatar user={o.user} size={22} /> : <span className="mention-at">@</span>}
                <span className="mention-label">{o.label}</span>
                <span className="muted small">{o.sub}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="composer">
        {attachments.length > 0 && (
          <div className="pending-files">
            {attachments.map((a) => (
              <div key={a.key} className={`pending-file ${a.error ? 'error' : ''}`} title={a.error || a.name}>
                <span className="att-icon">{fileIcon(a.name)}</span>
                <span className="att-meta">
                  <span className="att-name">{a.name}</span>
                  <span className="small muted">
                    {a.error ? a.error : a.file ? formatSize(a.size) : `Uploading ${Math.round(a.progress * 100)}%`}
                  </span>
                </span>
                {!a.file && !a.error && (
                  <span className="progress" style={{ width: `${Math.round(a.progress * 100)}%` }} />
                )}
                <button
                  className="icon-btn"
                  aria-label={`Remove ${a.name}`}
                  onClick={() => setAttachments((list) => list.filter((x) => x.key !== a.key))}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="composer-row">
          <button className="icon-btn attach" title={`Attach files (up to ${maxUploadMb} MB)`} onClick={() => fileRef.current.click()}>
            📎
          </button>
          <input
            ref={fileRef}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              addFiles(e.target.files);
              e.target.value = '';
            }}
          />
          <textarea
            ref={inputRef}
            rows={1}
            value={draft}
            placeholder={placeholder}
            autoFocus={autoFocus}
            onChange={(e) => {
              onDraftChange(e.target.value);
              detectMention(e.target);
              if (e.target.value) onTyping?.();
            }}
            onSelect={(e) => detectMention(e.target)}
            onBlur={() => setMention(null)}
            onKeyDown={onKeyDown}
            onPaste={(e) => {
              const files = [...e.clipboardData.files];
              if (files.length) {
                e.preventDefault();
                addFiles(files);
              }
            }}
          />
          <button className="btn primary send" disabled={!canSend} onClick={send} title="Send (Enter)">
            Send
          </button>
        </div>
      </div>
    </div>
  );
}
