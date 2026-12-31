import { useCallback } from 'react';
import type { PlayerColor } from '../../shared/realtimeProtocol';
import { useI18n } from '../i18n/I18nContext';
import { buildChatTranscript } from '../utils/chatExport';
import type { RoomChatMessage } from '../../shared/realtimeProtocol';
import { TextExport } from './TextExport';

const labels = {
  en: { title: 'Export chat', previewLabel: 'Chat transcript', copied: 'Chat copied' },
  zh: { title: '导出聊天记录', previewLabel: '聊天记录', copied: '聊天记录已复制' },
  fr: { title: 'Exporter la discussion', previewLabel: 'Texte de la discussion', copied: 'Discussion copiée' },
  es: { title: 'Exportar chat', previewLabel: 'Texto del chat', copied: 'Chat copiado' },
  ja: { title: 'チャットを出力', previewLabel: 'チャットの記録', copied: 'チャットをコピーしました' },
};

interface ChatExportProps {
  messages: readonly RoomChatMessage[];
  names: Record<PlayerColor, string>;
}

export function ChatExport({ messages, names: { w, b } }: ChatExportProps) {
  const { language, t } = useI18n();
  const build = useCallback(() => buildChatTranscript(
    messages.map((message) => (message.agent ? { ...message, senderName: t('agent.label', { name: message.senderName }) } : message)),
    { w, b },
    language,
  ), [messages, w, b, language, t]);
  if (messages.length === 0) return null;
  return <TextExport {...labels[language]} build={build} fileName="chess-chat.txt" mimeType="text/plain" />;
}
