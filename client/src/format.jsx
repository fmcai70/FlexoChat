// Message text helpers. Mentions are stored as <@userId>, <!channel> and <!here>;
// in the composer people see and type them as @Full Name / @channel.

const TOKEN_RE = /(<@\d+>|<!(?:channel|here)>|https?:\/\/[^\s<]+[^\s<.,:;"')\]])/g;
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** "@Maria Santos hi" -> "<@3> hi" (longest names first so "Ana Cruz" doesn't eat "Ana Cruz-Lim"). */
export function toTokens(text, users) {
  let out = text;
  const list = Object.values(users).sort((a, b) => b.name.length - a.name.length);
  for (const u of list) {
    out = out.replace(new RegExp(`@${escapeRe(u.name)}(?![\\p{L}\\p{N}_])`, 'giu'), `<@${u.id}>`);
  }
  return out.replace(/@(channel|here)(?![\p{L}\p{N}_])/giu, (_, w) => `<!${w.toLowerCase()}>`);
}

/** "<@3> hi" -> "@Maria Santos hi" */
export function fromTokens(body, users) {
  return body
    .replace(/<@(\d+)>/g, (_, id) => `@${users[id]?.name ?? 'unknown'}`)
    .replace(/<!(channel|here)>/g, '@$1');
}

export const plainText = fromTokens;

export function mentionsMe(m, meId) {
  return (m.mentionIds ?? []).includes(meId);
}

/** Render message text with highlighted mentions and clickable links. */
export function renderBody(body, users, meId, onOpenDm) {
  return body.split(TOKEN_RE).map((part, i) => {
    if (i % 2 === 0) return part;
    if (part.startsWith('<@')) {
      const id = Number(part.slice(2, -1));
      const name = users[id]?.name ?? 'unknown';
      return (
        <button key={i} className={`mention ${id === meId ? 'me' : ''}`} onClick={() => onOpenDm?.(id)}>
          @{name}
        </button>
      );
    }
    if (part.startsWith('<!')) {
      return (
        <span key={i} className="mention me">
          @{part.slice(2, -1)}
        </span>
      );
    }
    return (
      <a key={i} href={part} target="_blank" rel="noopener noreferrer">
        {part}
      </a>
    );
  });
}

export function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export const isImage = (mime) => /^image\/(png|jpeg|gif|webp)$/.test(mime);

export function fileIcon(name) {
  const ext = name.split('.').pop().toLowerCase();
  if (ext === 'pdf') return '📕';
  if (['xls', 'xlsx', 'csv'].includes(ext)) return '📗';
  if (['doc', 'docx', 'txt', 'rtf'].includes(ext)) return '📘';
  if (['ppt', 'pptx'].includes(ext)) return '📙';
  if (['zip', 'rar', '7z'].includes(ext)) return '🗜️';
  if (['mp4', 'mov', 'avi', 'mkv'].includes(ext)) return '🎬';
  return '📄';
}
