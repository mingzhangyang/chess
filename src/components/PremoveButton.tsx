import React, { createContext, useContext } from 'react';
import type { Color } from 'chess.js';
import { X } from 'lucide-react';
import type { Premove } from '../utils/premove';
import { useI18n } from '../i18n/I18nContext';

export const PremoveContext = createContext<(Premove & { cancel: () => void }) | null>(null);

const labels = {
  en: ['Premove', 'Cancel premove'],
  zh: ['预走', '取消预走'],
  es: ['Prejugada', 'Cancelar prejugada'],
  fr: ['Coup anticipé', 'Annuler le coup anticipé'],
  ja: ['先行入力', '先行入力を取り消す'],
};

export function PremoveButton({ color }: { color: Color }) {
  const queued = useContext(PremoveContext);
  const { language } = useI18n();
  if (!queued || queued.color !== color) return null;
  const [label, cancel] = labels[language];
  const move = queued.to ? `${queued.from}–${queued.to}` : queued.from;
  return (
    <button type="button" onClick={queued.cancel} aria-label={`${cancel} ${move}`} title={cancel}
      className="ml-auto inline-flex min-h-7 shrink-0 items-center gap-1 rounded-full bg-rose-800 px-2 text-xs font-medium text-white">
      <span aria-live="polite">{label} {move}</span>
      <X aria-hidden="true" size={14} />
    </button>
  );
}
