import { clock, fileSize, isImageMime } from '@nexus/shared';
import { api } from '../api/index.js';
import { Avatar } from './Avatar.jsx';
import { IconFile, IconDownload, IconChecks, IconCheck, IconClock, IconAlert } from './Icons.jsx';

const URL_RE = /(https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)])/g;

/** Renders text with clickable links and optional search highlighting (no innerHTML). */
export function RichText({ text, highlight }) {
  const parts = text.split(URL_RE);
  const mark = (s, key) => {
    if (!highlight) return s;
    const i = s.toLowerCase().indexOf(highlight.toLowerCase());
    if (i < 0) return s;
    return (
      <span key={key}>
        {s.slice(0, i)}
        <mark>{s.slice(i, i + highlight.length)}</mark>
        {s.slice(i + highlight.length)}
      </span>
    );
  };
  return parts.map((p, i) =>
    i % 2 === 1 ? (
      <a key={i} href={p} target="_blank" rel="noopener noreferrer">
        {p}
      </a>
    ) : (
      mark(p, i)
    ),
  );
}

export function Attachment({ attachment, mine, pendingPreview }) {
  const meta = attachment || pendingPreview;
  if (!meta) return null;
  const url = attachment ? api.fileUrl(attachment) : '';
  if (isImageMime(meta.mime) && url) {
    return (
      <a className="att-image" href={url} target="_blank" rel="noopener noreferrer" title={meta.name}>
        <img src={url} alt={meta.name} loading="lazy" />
        <span className="att-image-name">{meta.name}</span>
      </a>
    );
  }
  return (
    <a className={`att-file${mine ? ' is-mine' : ''}`} href={url || undefined} download={meta.name} target="_blank" rel="noopener noreferrer">
      <span className="att-file-icon">
        <IconFile size={18} />
      </span>
      <span className="att-file-meta">
        <span className="att-file-name">{meta.name}</span>
        <span className="att-file-size">
          {fileSize(meta.size)} · {(meta.name.split('.').pop() || '').toUpperCase()}
        </span>
      </span>
      {url && <IconDownload size={16} className="att-file-dl" />}
    </a>
  );
}

/** Delivery status under one of my messages. */
export function Status({ message, pending, readByOthers, onRetry, onDiscard }) {
  if (pending) {
    if (pending.status === 'failed') {
      return (
        <span className="msg-status is-failed">
          <IconAlert size={13} /> {pending.error || 'Не отправлено'} ·{' '}
          <button type="button" onClick={onRetry}>
            Повторить
          </button>{' '}
          ·{' '}
          <button type="button" onClick={onDiscard}>
            Удалить
          </button>
        </span>
      );
    }
    return (
      <span className="msg-status">
        <IconClock size={12} /> {pending.status === 'queued' ? 'ждёт сети…' : pending.file && !pending.attachment ? 'загрузка…' : 'отправка…'}
      </span>
    );
  }
  return (
    <span className={`msg-status${readByOthers ? ' is-read' : ''}`}>
      {clock(message.ts)} · {readByOthers ? <IconChecks size={14} /> : <IconCheck size={13} />} {readByOthers ? 'прочитано' : 'доставлено'}
    </span>
  );
}

/**
 * One group of consecutive messages from the same author.
 * `items` are stored messages or pending entries ({ pending: true, … }).
 */
export function MessageGroup({ author, mine, items, readOf, highlight, onRetry, onDiscard, showName }) {
  return (
    <div className={`msg-group${mine ? ' is-mine' : ''}`}>
      {!mine && <Avatar user={author} size={34} />}
      <div className="msg-stack">
        {showName && !mine && <span className="msg-author">{author?.name}</span>}
        {items.map((m, i) => {
          const last = i === items.length - 1;
          const pending = m.pending ? m : null;
          return (
            <div key={m.id || m.clientId} className={`msg${pending ? ' is-pending' : ''}${pending?.status === 'failed' ? ' is-failed' : ''}`} data-id={m.id || ''}>
              {m.text && (
                <div className="bubble">
                  <RichText text={m.text} highlight={highlight} />
                </div>
              )}
              {(m.attachment || pending?.preview) && <Attachment attachment={m.attachment && m.attachment.id ? m.attachment : null} mine={mine} pendingPreview={pending?.preview} />}
              {mine && (last || pending) ? (
                <Status message={m} pending={pending} readByOthers={!pending && readOf(m.id)} onRetry={() => onRetry(m.clientId)} onDiscard={() => onDiscard(m.clientId)} />
              ) : (
                last && !mine && <span className="msg-time">{clock(m.ts)}</span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
