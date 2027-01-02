import React, { createContext, useEffect, useRef, useState } from 'react';
import { ArrowDownUp, Check, Ellipsis, Eraser, Expand, Pencil, Share2, Shrink } from 'lucide-react';
import type { Color } from 'chess.js';
import { useI18n } from '../i18n/I18nContext';
import type { Drop, TakenPiece } from '../utils/capture';
import { sharePosition, type ShareResult } from '../utils/sharePosition';

const labels = {
  en: ['Board tools', 'Flip board', 'Full screen', 'Exit full screen', 'Annotate', 'Finish drawing', 'Clear annotations', 'Tap to circle, drag to draw an arrow.'],
  zh: ['棋盘工具', '翻转棋盘', '全屏', '退出全屏', '标注', '结束标注', '清除标注', '轻点圈选，拖动画箭头。'],
  fr: ['Outils', 'Retourner le plateau', 'Plein écran', 'Quitter le plein écran', 'Annoter', 'Terminer', 'Effacer les annotations', 'Touchez pour encercler, glissez pour tracer une flèche.'],
  es: ['Herramientas', 'Girar tablero', 'Pantalla completa', 'Salir de pantalla completa', 'Anotar', 'Terminar', 'Borrar anotaciones', 'Toca para rodear y arrastra para dibujar una flecha.'],
  ja: ['盤面ツール', '盤面を反転', '全画面', '全画面を終了', '書き込む', '書き込みを終了', '書き込みを消去', 'タップで丸、ドラッグで矢印を描きます。'],
};

interface BoardView {
  bottom: Color;
  reviewing: boolean;
  /** Set when there is a live game to return to by touching the board. */
  exitReview?: () => void;
  drawing: boolean;
  cleared: number;
  /** What the latest move took. The piece itself may still be on the board. */
  taken: TakenPiece | null;
  /** Tells that the move about to be shown was dropped there, so that nothing slides. */
  setDrop: (drop: Drop) => void;
}
export const BoardViewContext = createContext<BoardView | null>(null);

interface ToolsProps {
  stage: React.RefObject<HTMLDivElement | null>;
  flipped: boolean;
  flip: () => void;
  drawing: boolean;
  setDrawing: (drawing: boolean) => void;
  clear: () => void;
  expanded: boolean;
  setExpanded: (expanded: boolean) => void;
  /** The position on the board, offered as a link. */
  fen: string;
}

const SHARE_MESSAGES: Partial<Record<ShareResult, string>> = {
  shared: 'setup.shared', copied: 'setup.copied', failed: 'setup.copyFailed',
};

export function BoardTools({ stage, flipped, flip, drawing, setDrawing, clear, expanded, setExpanded, fen }: ToolsProps) {
  const { language, t } = useI18n();
  const [shareStatus, setShareStatus] = useState<{ message: string; url?: string } | null>(null);
  const [tools, flipLabel, full, exit, draw, done, erase, hint] = labels[language];
  const menu = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  const close = () => {
    if (!menu.current) return;
    menu.current.open = false;
    menu.current.querySelector('summary')?.focus({ preventScroll: true });
  };

  // Fullscreen the room so that promotion, game results and incoming requests
  // stay in the browser's top layer. The same layout works without native support.
  const toggleFull = () => {
    const room = stage.current?.closest<HTMLElement>('.h-dvh');
    if (!room) return;
    setExpanded(!expanded);
    if (document.fullscreenElement === room) void document.exitFullscreen().catch(() => {});
    else if (!expanded) void room.requestFullscreen?.().catch(() => {});
  };
  useEffect(() => {
    const sync = () => { if (!document.fullscreenElement) setExpanded(false); };
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, [setExpanded]);

  // The link of the position shown, including one being reviewed.
  const share = async () => {
    close();
    const { result, url } = await sharePosition(fen, t('setup.title'));
    const message = SHARE_MESSAGES[result];
    setShareStatus(message ? { message: t(message), url: result === 'failed' ? url : undefined } : null);
  };
  useEffect(() => {
    if (!shareStatus || shareStatus.url) return;
    const timer = window.setTimeout(() => setShareStatus(null), 2500);
    return () => window.clearTimeout(timer);
  }, [shareStatus]);

  useEffect(() => {
    if (!open && !expanded && !drawing) return;
    const outside = (event: PointerEvent) => {
      if (menu.current && !menu.current.contains(event.target as Node)) menu.current.open = false;
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || document.querySelector('[aria-modal="true"]')) return;
      if (open) close();
      else if (drawing) setDrawing(false);
      else if (!document.fullscreenElement) setExpanded(false);
      event.preventDefault();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape, true);
    };
  }, [open, expanded, drawing, setDrawing, setExpanded]);

  return (
    <div className="board-tools">
      {drawing && <button type="button" title={done} aria-label={done} className="button-accent" onClick={() => setDrawing(false)}><Check size={17} /></button>}
      {expanded && <button type="button" title={exit} aria-label={exit} onClick={toggleFull}><Shrink size={16} /></button>}
      <details ref={menu} onToggle={event => setOpen(event.currentTarget.open)}>
        <summary aria-label={tools} title={tools}><Ellipsis size={19} /></summary>
        <div className="surface-panel-strong">
          <button type="button" aria-pressed={flipped} onClick={() => { flip(); close(); }}><ArrowDownUp size={16} />{flipLabel}</button>
          {!expanded && <button type="button" onClick={() => { toggleFull(); close(); }}><Expand size={16} />{full}</button>}
          <button type="button" aria-pressed={drawing} onClick={() => { setDrawing(!drawing); close(); }}>
            <Pencil size={16} />{drawing ? done : draw}
          </button>
          <button type="button" onClick={() => { clear(); close(); }}><Eraser size={16} />{erase}</button>
          <button type="button" onClick={() => { void share(); }}><Share2 size={16} />{t('setup.sharePosition')}</button>
          <p>{hint}</p>
        </div>
      </details>
      <div role="status" className="board-tools-status">
        {shareStatus && (
          <span className="surface-panel-strong">
            {shareStatus.message}
            {shareStatus.url && (
              <>
                <input readOnly value={shareStatus.url} aria-label={t('setup.shareLink')} onFocus={(event) => event.currentTarget.select()} />
                <button type="button" onClick={() => setShareStatus(null)}>{t('common.close')}</button>
              </>
            )}
          </span>
        )}
      </div>
    </div>
  );
}
