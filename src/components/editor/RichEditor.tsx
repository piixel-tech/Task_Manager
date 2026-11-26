import { Suspense, forwardRef, lazy } from 'react';
import type { RichEditorHandle, RichEditorProps } from './RichEditorImpl';

export type { MentionPerson, RichEditorHandle, RichEditorProps } from './RichEditorImpl';

/**
 * The rich text box. Its code (TipTap / ProseMirror, a big share of the app) is a separate file loaded when a screen first shows an
 * editor, and warmed up once the app is idle (`warmRichEditor`), so it is normally ready before anyone clicks. Until then a
 * placeholder holds the editor's place.
 */
const loadImpl = () => import('./RichEditorImpl');
const Impl = lazy(() => loadImpl().then((m) => ({ default: m.RichEditor })));

export const warmRichEditor = () => {
  void loadImpl();
};

export const RichEditor = forwardRef<RichEditorHandle, RichEditorProps>(function RichEditor(props, ref) {
  return (
    <Suspense fallback={<div className="skeleton h-[72px] w-full" aria-hidden />}>
      <Impl ref={ref} {...props} />
    </Suspense>
  );
});
