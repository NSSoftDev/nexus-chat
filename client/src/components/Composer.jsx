import { useEffect, useRef, useState } from 'react';
import { LIMITS, fileSize } from '@nexus/shared';
import { IconPaperclip, IconImage, IconSend, IconX, IconFile } from './Icons.jsx';

/**
 * Message input: auto-growing textarea, Enter to send (Shift+Enter for a new line),
 * file and image attachments (button, paste or drag-and-drop from the parent).
 */
export function Composer({ roomId, onSend, onTyping, droppedFile, onDropConsumed, onError }) {
  const [text, setText] = useState('');
  const [file, setFile] = useState(null);
  const area = useRef(null);
  const fileInput = useRef(null);
  const imageInput = useRef(null);

  // Keep a draft per room while switching between chats.
  const drafts = useRef({});
  useEffect(() => {
    setText(drafts.current[roomId] || '');
    setFile(null);
    area.current?.focus({ preventScroll: true });
  }, [roomId]);

  useEffect(() => {
    if (droppedFile) {
      pickFile(droppedFile);
      onDropConsumed?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [droppedFile]);

  useEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [text]);

  function pickFile(f) {
    if (!f) return;
    if (f.size > LIMITS.FILE_MAX_BYTES) {
      onError?.(`«${f.name}» больше 2 МБ`);
      return;
    }
    setFile(f);
    area.current?.focus();
  }

  function submit() {
    const body = text.trim();
    if (!body && !file) return;
    if (body.length > LIMITS.TEXT_MAX) {
      onError?.(`Сообщение длиннее ${LIMITS.TEXT_MAX} символов`);
      return;
    }
    onSend(body, file);
    setText('');
    setFile(null);
    drafts.current[roomId] = '';
    onTyping(false);
  }

  return (
    <div className="composer-wrap">
      {file && (
        <div className="composer-file">
          <IconFile size={16} />
          <span className="composer-file-name">{file.name}</span>
          <span className="composer-file-size">{fileSize(file.size)}</span>
          <button type="button" className="icon-btn" title="Убрать файл" onClick={() => setFile(null)}>
            <IconX size={15} />
          </button>
        </div>
      )}
      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <button type="button" className="icon-btn" title="Прикрепить файл" onClick={() => fileInput.current?.click()}>
          <IconPaperclip size={19} />
        </button>
        <textarea
          ref={area}
          rows={1}
          value={text}
          placeholder="Написать сообщение…"
          aria-label="Сообщение"
          maxLength={LIMITS.TEXT_MAX + 100}
          onChange={(e) => {
            setText(e.target.value);
            drafts.current[roomId] = e.target.value;
            onTyping(e.target.value.length > 0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          onPaste={(e) => {
            const f = [...(e.clipboardData?.files || [])][0];
            if (f) {
              e.preventDefault();
              pickFile(f);
            }
          }}
        />
        <button type="button" className="icon-btn" title="Отправить картинку" onClick={() => imageInput.current?.click()}>
          <IconImage size={19} />
        </button>
        <button type="submit" className="send-btn" title="Отправить (Enter)" disabled={!text.trim() && !file}>
          <IconSend size={18} />
        </button>
        <input ref={fileInput} type="file" hidden onChange={(e) => (pickFile(e.target.files[0]), (e.target.value = ''))} />
        <input ref={imageInput} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={(e) => (pickFile(e.target.files[0]), (e.target.value = ''))} />
      </form>
    </div>
  );
}
