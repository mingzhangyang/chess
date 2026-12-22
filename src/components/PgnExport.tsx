import React, { useMemo, useRef, useState } from 'react';
import { Copy, Download, Share2 } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { buildPgn, type PgnInput } from '../utils/pgnExport';

const labels = {
  en: { title: 'Export PGN', download: 'Download', copy: 'Copy', share: 'Share', copied: 'PGN copied', manual: 'Select the text above to copy it.', unavailable: 'Waiting for synchronized moves.' },
  zh: { title: '导出 PGN 棋谱', download: '下载', copy: '复制', share: '分享', copied: '棋谱已复制', manual: '请选择上方棋谱手动复制。', unavailable: '正在等待走棋记录同步。' },
  fr: { title: 'Exporter en PGN', download: 'Télécharger', copy: 'Copier', share: 'Partager', copied: 'PGN copié', manual: 'Sélectionnez le texte ci-dessus pour le copier.', unavailable: 'En attente de synchronisation des coups.' },
  es: { title: 'Exportar PGN', download: 'Descargar', copy: 'Copiar', share: 'Compartir', copied: 'PGN copiado', manual: 'Selecciona el texto de arriba para copiarlo.', unavailable: 'Esperando la sincronización de las jugadas.' },
  ja: { title: 'PGN を出力', download: '保存', copy: 'コピー', share: '共有', copied: '棋譜をコピーしました', manual: '上の棋譜を選択してコピーしてください。', unavailable: '棋譜の同期を待っています。' },
};

export function PgnExport({ names: { w, b }, moves, startFen, endFen, result }: PgnInput) {
  const { language } = useI18n();
  const text = labels[language];
  const [open, setOpen] = useState(false);
  const [feedback, setFeedback] = useState<{ pgn: string; message: 'manual' | 'copied' } | null>(null);
  const preview = useRef<HTMLTextAreaElement>(null);
  const pgn = useMemo(() => {
    if (!open) return null;
    try {
      return buildPgn({ names: { w, b }, moves, startFen, endFen, result });
    } catch {
      // A local move may still be awaiting the server's authoritative history.
      return null;
    }
  }, [open, w, b, moves, startFen, endFen, result]);

  async function copyOrShare(share: boolean) {
    if (!pgn) return;
    setFeedback(null);
    try {
      if (share) await navigator.share({ text: pgn });
      else {
        await navigator.clipboard.writeText(pgn);
        setFeedback({ pgn, message: 'copied' });
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      preview.current?.select();
      setFeedback({ pgn, message: 'manual' });
    }
  }

  const action = 'button-neutral flex min-h-11 min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-lg px-1 py-2 text-center text-xs [overflow-wrap:anywhere]';
  return (
    <details className="w-full rounded-lg border border-[var(--panel-border)] bg-[var(--panel-strong)] text-sm"
      onToggle={event => { setOpen(event.currentTarget.open); setFeedback(null); }}>
      <summary className="cursor-pointer px-3 py-3 font-medium">{text.title}</summary>
      {open && (
        <div className="space-y-2 px-3 pb-3">
          {pgn ? <>
            <textarea ref={preview} aria-label="PGN" readOnly rows={4} value={pgn}
              className="input-control block w-full rounded-lg p-2 font-mono text-base" />
            <div className="flex gap-1">
              <a className={action} href={`data:application/x-chess-pgn;charset=utf-8,${encodeURIComponent(pgn)}`} download="game.pgn">
                <Download size={16} aria-hidden="true" />{text.download}
              </a>
              <button className={action} type="button" onClick={() => void copyOrShare(false)}>
                <Copy size={16} aria-hidden="true" />{text.copy}
              </button>
              {typeof navigator.share === 'function' && (
                <button className={action} type="button" onClick={() => void copyOrShare(true)}>
                  <Share2 size={16} aria-hidden="true" />{text.share}
                </button>
              )}
            </div>
          </> : <p>{text.unavailable}</p>}
          <div role="status" className="text-xs empty:hidden">{feedback?.pgn === pgn && text[feedback.message]}</div>
        </div>
      )}
    </details>
  );
}
