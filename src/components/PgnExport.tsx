import { useCallback } from 'react';
import { useI18n } from '../i18n/I18nContext';
import { buildPgn, type PgnInput } from '../utils/pgnExport';
import { TextExport } from './TextExport';

const labels = {
  en: { title: 'Export PGN', copied: 'PGN copied', unavailable: 'Waiting for synchronized moves.' },
  zh: { title: '导出 PGN 棋谱', copied: '棋谱已复制', unavailable: '正在等待走棋记录同步。' },
  fr: { title: 'Exporter en PGN', copied: 'PGN copié', unavailable: 'En attente de synchronisation des coups.' },
  es: { title: 'Exportar PGN', copied: 'PGN copiado', unavailable: 'Esperando la sincronización de las jugadas.' },
  ja: { title: 'PGN を出力', copied: '棋譜をコピーしました', unavailable: '棋譜の同期を待っています。' },
};

export function PgnExport({ names: { w, b }, moves, startFen, endFen, result }: PgnInput) {
  const { language } = useI18n();
  const build = useCallback(() => {
    try {
      return buildPgn({ names: { w, b }, moves, startFen, endFen, result });
    } catch {
      // A local move may still be awaiting the server's authoritative history.
      return null;
    }
  }, [w, b, moves, startFen, endFen, result]);
  return <TextExport {...labels[language]} previewLabel="PGN" build={build} fileName="game.pgn" mimeType="application/x-chess-pgn" />;
}
