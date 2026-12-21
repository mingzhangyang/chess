import React from 'react';
import { canVibrate, isMoveVibrationEnabled, setMoveVibrationEnabled } from '../utils/moveHaptics';
import { defaultPieces } from 'react-chessboard';
import { PALETTES, PIECE_SETS, setBoardAppearance, useBoardAppearance } from '../hooks/useBoardAppearance';
import { useI18n } from '../i18n/I18nContext';
import { modernPieces } from './ModernPieces';

const labels = {
  en: { vibration: 'Vibrate on my moves', title: 'Board appearance', palette: 'Board color', green: 'Green', walnut: 'Walnut', slate: 'Slate', pieces: 'Pieces', classic: 'Classic', modern: 'Modern' },
  zh: { vibration: '我走棋时轻振', title: '棋盘外观', palette: '棋盘配色', green: '经典绿', walnut: '胡桃木', slate: '石板蓝', pieces: '棋子样式', classic: '经典', modern: '现代' },
  fr: { vibration: 'Vibrer quand je joue', title: 'Apparence', palette: 'Couleur du plateau', green: 'Vert', walnut: 'Noyer', slate: 'Ardoise', pieces: 'Pièces', classic: 'Classique', modern: 'Moderne' },
  es: { vibration: 'Vibrar al mover', title: 'Aspecto del tablero', palette: 'Color del tablero', green: 'Verde', walnut: 'Nogal', slate: 'Pizarra', pieces: 'Piezas', classic: 'Clásicas', modern: 'Modernas' },
  ja: { vibration: '自分が指したときに振動', title: '盤面の外観', palette: '盤の色', green: 'グリーン', walnut: 'クルミ', slate: 'ブルー', pieces: '駒の種類', classic: 'クラシック', modern: 'モダン' },
};

export function BoardAppearanceSettings() {
  const { language } = useI18n();
  const label = labels[language];
  const appearance = useBoardAppearance();
  return (
    <details className="board-appearance rounded-lg border border-[var(--panel-border)] bg-[var(--panel-strong)] text-sm">
      <summary className="cursor-pointer px-3 py-3 font-medium">{label.title}</summary>
      <fieldset className="min-w-0 px-3 pb-3">
        <legend className="mb-1 text-xs text-[var(--text-muted)]">{label.palette}</legend>
        <div className="grid grid-cols-3 gap-1">
          {PALETTES.map(palette => (
            <button type="button" key={palette} aria-pressed={appearance.palette === palette}
              onClick={() => setBoardAppearance({ palette })}>
              <span aria-hidden="true" data-board-theme={palette} className="board-swatch" />
              {label[palette]}
            </button>
          ))}
        </div>
      </fieldset>
      <fieldset className="min-w-0 px-3 pb-3">
        <legend className="mb-1 text-xs text-[var(--text-muted)]">{label.pieces}</legend>
        <div className="grid grid-cols-2 gap-1">
          {PIECE_SETS.map(pieces => {
            const Knight = pieces === 'classic' ? defaultPieces.wN : modernPieces.wN;
            return (
              <button type="button" key={pieces} aria-pressed={appearance.pieces === pieces}
                onClick={() => setBoardAppearance({ pieces })}>
                <span aria-hidden="true" className="size-7"><Knight /></span>
                {label[pieces]}
              </button>
            );
          })}
        </div>
      </fieldset>
      {canVibrate() && (
        <label className="flex min-h-11 cursor-pointer items-center gap-2 border-t border-[var(--panel-border)] px-3">
          <input
            type="checkbox"
            defaultChecked={isMoveVibrationEnabled()}
            onChange={event => setMoveVibrationEnabled(event.currentTarget.checked)}
            className="size-4 accent-[var(--accent)]"
          />
          {label.vibration}
        </label>
      )}
    </details>
  );
}
