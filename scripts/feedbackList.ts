import { DIAGNOSTIC_FIELDS, type StoredFeedback } from '../shared/feedback';

export function formatFeedback(items: readonly StoredFeedback[]): string {
  if (items.length === 0) {
    return 'No feedback.';
  }
  return items.map(({ id, createdAt, kind, text, email, diagnostics, handled }) => [
    `${id}  ${createdAt.slice(0, 16).replace('T', ' ')} UTC  ${kind}${handled ? '  handled' : ''}`,
    ...text.split('\n').map((line) => `  ${line}`),
    ...(email ? [`  Answer to: ${email}`] : []),
    ...DIAGNOSTIC_FIELDS.filter((field) => diagnostics?.[field])
      .map((field) => `    ${field}: ${diagnostics![field].replaceAll('\n', '\n      ')}`),
  ].join('\n')).join('\n\n');
}
