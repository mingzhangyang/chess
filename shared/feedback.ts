export const FEEDBACK_KINDS = ['bug', 'idea', 'other'] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];

export const MAX_FEEDBACK_LENGTH = 4_000;
export const MAX_EMAIL_LENGTH = 254;
/** What goes along with a report about a fault, if the visitor leaves it ticked. */
export const DIAGNOSTIC_FIELDS = ['version', 'page', 'browser', 'language', 'screen', 'errors'] as const;
export type Diagnostics = Record<(typeof DIAGNOSTIC_FIELDS)[number], string>;

export interface Feedback {
  kind: FeedbackKind;
  text: string;
  /** Only if the visitor wants an answer. */
  email?: string;
  diagnostics?: Diagnostics;
}

export interface StoredFeedback extends Feedback {
  id: string;
  createdAt: string;
  handled?: true;
}
