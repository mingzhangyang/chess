import React, { useMemo, useRef, useState } from 'react';
import { Copy, Download, Share2 } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';

const labels = {
  en: { download: 'Download', copy: 'Copy', share: 'Share', manual: 'Select the text above to copy it.' },
  zh: { download: '下载', copy: '复制', share: '分享', manual: '请选中上方文字手动复制。' },
  fr: { download: 'Télécharger', copy: 'Copier', share: 'Partager', manual: 'Sélectionnez le texte ci-dessus pour le copier.' },
  es: { download: 'Descargar', copy: 'Copiar', share: 'Compartir', manual: 'Selecciona el texto de arriba para copiarlo.' },
  ja: { download: '保存', copy: 'コピー', share: '共有', manual: '上の文字を選択してコピーしてください。' },
};

interface TextExportProps {
  title: string;
  /** Names the preview for screen readers. */
  previewLabel: string;
  /** Called only while the section is open. Null if there is nothing to export yet. Keep it stable between renders. */
  build: () => string | null;
  copied: string;
  unavailable?: string;
  fileName: string;
  mimeType: string;
}

/** A section of the game menu that shows a text and lets the player download, copy or share it. */
export function TextExport({ title, previewLabel, build, copied, unavailable, fileName, mimeType }: TextExportProps) {
  const { language } = useI18n();
  const label = labels[language];
  const [open, setOpen] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; message: string } | null>(null);
  const preview = useRef<HTMLTextAreaElement>(null);
  const text = useMemo(() => (open ? build() : null), [open, build]);

  async function copyOrShare(share: boolean) {
    if (!text) return;
    setFeedback(null);
    try {
      if (share) await navigator.share({ text });
      else {
        await navigator.clipboard.writeText(text);
        setFeedback({ text, message: copied });
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      preview.current?.select();
      setFeedback({ text, message: label.manual });
    }
  }

  const action = 'button-neutral flex min-h-11 min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-lg px-1 py-2 text-center text-xs [overflow-wrap:anywhere]';
  return (
    <details className="settings-item"
      onToggle={event => { setOpen(event.currentTarget.open); setFeedback(null); }}>
      <summary><span>{title}</span></summary>
      {open && (
        <div className="space-y-2 px-3 pb-3">
          {text ? <>
            <textarea ref={preview} aria-label={previewLabel} readOnly rows={4} value={text}
              className="input-control block w-full rounded-lg p-2 font-mono text-base" />
            <div className="flex gap-1">
              <a className={action} href={`data:${mimeType};charset=utf-8,${encodeURIComponent(text)}`} download={fileName}>
                <Download size={16} aria-hidden="true" />{label.download}
              </a>
              <button className={action} type="button" onClick={() => void copyOrShare(false)}>
                <Copy size={16} aria-hidden="true" />{label.copy}
              </button>
              {typeof navigator.share === 'function' && (
                <button className={action} type="button" onClick={() => void copyOrShare(true)}>
                  <Share2 size={16} aria-hidden="true" />{label.share}
                </button>
              )}
            </div>
          </> : <p>{unavailable}</p>}
          <div role="status" className="text-xs empty:hidden">{feedback?.text === text && feedback?.message}</div>
        </div>
      )}
    </details>
  );
}
