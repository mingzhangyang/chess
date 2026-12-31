import React from 'react';
import { canVibrate, isMoveVibrationEnabled, setMoveVibrationEnabled } from '../utils/moveHaptics';
import { defaultPieces } from 'react-chessboard';
import { MATERIALS, PALETTES, PIECE_SETS, VIEWS, setBoardAppearance, useBoardAppearance } from '../hooks/useBoardAppearance';
import { useI18n } from '../i18n/I18nContext';
import { modernPieces } from './ModernPieces';
import { pieceImage } from './SculptedPieces';

const labels = {
  en: { vibration: 'Vibrate on my moves', title: 'Board appearance', view: 'View', flat: 'Flat', tilted: '2.5D', palette: 'Board color', green: 'Green', walnut: 'Walnut', slate: 'Slate', pieces: 'Pieces', classic: 'Classic', modern: 'Modern', material: 'Piece material', ivory: 'Ivory', wood: 'Wood', jade: 'Jade', brass: 'Brass', marble: 'Marble', porcelain: 'Porcelain', crystal: 'Crystal', sandalwood: 'Sandalwood' },
  zh: { vibration: '我走棋时轻振', title: '棋盘外观', view: '视角', flat: '平面', tilted: '2.5D', palette: '棋盘配色', green: '经典绿', walnut: '胡桃木', slate: '石板蓝', pieces: '棋子样式', classic: '经典', modern: '现代', material: '棋子材质', ivory: '象牙', wood: '木质', jade: '玉石', brass: '黄铜', marble: '大理石', porcelain: '青花瓷', crystal: '水晶', sandalwood: '紫檀' },
  fr: { vibration: 'Vibrer quand je joue', title: 'Apparence', view: 'Vue', flat: 'À plat', tilted: '2,5D', palette: 'Couleur du plateau', green: 'Vert', walnut: 'Noyer', slate: 'Ardoise', pieces: 'Pièces', classic: 'Classique', modern: 'Moderne', material: 'Matière des pièces', ivory: 'Ivoire', wood: 'Bois', jade: 'Jade', brass: 'Laiton', marble: 'Marbre', porcelain: 'Porcelaine', crystal: 'Cristal', sandalwood: 'Santal' },
  es: { vibration: 'Vibrar al mover', title: 'Aspecto del tablero', view: 'Vista', flat: 'Plana', tilted: '2,5D', palette: 'Color del tablero', green: 'Verde', walnut: 'Nogal', slate: 'Pizarra', pieces: 'Piezas', classic: 'Clásicas', modern: 'Modernas', material: 'Material de las piezas', ivory: 'Marfil', wood: 'Madera', jade: 'Jade', brass: 'Latón', marble: 'Mármol', porcelain: 'Porcelana', crystal: 'Cristal', sandalwood: 'Sándalo' },
  ja: { vibration: '自分が指したときに振動', title: '盤面の外観', view: '視点', flat: '平面', tilted: '2.5D', palette: '盤の色', green: 'グリーン', walnut: 'クルミ', slate: 'ブルー', pieces: '駒の種類', classic: 'クラシック', modern: 'モダン', material: '駒の素材', ivory: 'アイボリー', wood: '木', jade: '翡翠', brass: '真鍮', marble: '大理石', porcelain: '染付', crystal: '水晶', sandalwood: '紫檀' },
};

export function BoardAppearanceSettings() {
  const { language } = useI18n();
  const label = labels[language];
  const appearance = useBoardAppearance();
  return (
    <details className="settings-item board-appearance">
      <summary><span>{label.title}</span></summary>
      <fieldset className="min-w-0 px-3 pb-3">
        <legend className="mb-1 text-xs text-[var(--text-muted)]">{label.view}</legend>
        <div className="grid grid-cols-2 gap-1">
          {VIEWS.map(view => (
            <button type="button" key={view} aria-pressed={appearance.view === view}
              onClick={() => setBoardAppearance({ view })}>
              <span aria-hidden="true" data-board-theme={appearance.palette} data-view={view} className="board-swatch" />
              {label[view]}
            </button>
          ))}
        </div>
      </fieldset>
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
      {appearance.view === 'flat' ? <fieldset className="min-w-0 px-3 pb-3">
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
      </fieldset> : <fieldset className="min-w-0 px-3 pb-3">
        <legend className="mb-1 text-xs text-[var(--text-muted)]">{label.material}</legend>
        <div className="grid grid-cols-3 gap-1">
          {MATERIALS.map(material => (
            <button type="button" key={material} aria-pressed={appearance.material === material}
              onClick={() => setBoardAppearance({ material })}>
              <span aria-hidden="true" className="flex">
                {['wN', 'bN'].map(piece => <img key={piece} src={pieceImage(material, piece)} alt="" loading="lazy" className="-ml-1 h-8 w-auto" />)}
              </span>
              {label[material]}
            </button>
          ))}
        </div>
      </fieldset>}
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
