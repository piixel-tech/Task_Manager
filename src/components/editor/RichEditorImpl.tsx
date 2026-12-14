import React, { Suspense, forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Mention from '@tiptap/extension-mention';
import Placeholder from '@tiptap/extension-placeholder';
import type { SuggestionKeyDownProps, SuggestionProps } from '@tiptap/suggestion';
import { Bold, Braces, Code, Italic, Link2, List, ListOrdered, Quote, Smile, Strikethrough, Underline as UnderlineIcon } from 'lucide-react';

import { FloatingMenu } from '../ui/FloatingMenu';

const EmojiPicker = React.lazy(() => import('emoji-picker-react'));

export interface MentionPerson {
  id: string;
  name: string;
  role?: string;
}

export interface RichEditorHandle {
  clear: () => void;
  focus: () => void;
  isEmpty: () => boolean;
  /** Sanitized on the server; this is what the editor produced. */
  html: () => string;
  setHtml: (html: string) => void;
}

export interface RichEditorProps {
  /** Starting content. Change the component's `key` to load something else. */
  initialHtml?: string;
  placeholder?: string;
  /** Who the @ picker offers. Leave out for no mentions. */
  people?: MentionPerson[];
  onChange?: (state: { html: string; empty: boolean }) => void;
  /** Called on Enter (Shift+Enter makes a new line). Leave out for a multi-line field with a button elsewhere. */
  onSubmit?: () => void;
  autoFocus?: boolean;
  disabled?: boolean;
  /** Controls at the left and right of the bottom row (attach, voice note, send...). */
  leading?: React.ReactNode;
  trailing?: React.ReactNode;
  /** Chat variant: more controls inside the rounded box, at its right (photo picker, voice note). */
  inside?: React.ReactNode;
  /** Tallest the writing area grows before it scrolls. */
  maxHeightClass?: string;
  label?: string;
  /** `chat`: attach | grey rounded input with Aa (formatting) and emoji | voice / send, with the formatting bar tucked away until Aa is pressed. */
  variant?: 'default' | 'chat';
  /** Chat variant: what the emoji button opens, instead of the plain emoji list (the chat's Emoji | GIF | Stickers picker). */
  emojiPanel?: (ctx: { insertEmoji: (emoji: string) => void; close: () => void }) => React.ReactNode;
}

const MAX_SUGGESTIONS = 6;

const normalizeUrl = (raw: string): string => {
  const url = raw.trim();
  if (/^(https?:|mailto:)/i.test(url)) return url;
  if (/^[\w.+-]+@[\w-]+\.[\w.-]+$/.test(url)) return `mailto:${url}`;
  return `https://${url}`;
};

/** A small popup list for @mentions, drawn by hand so it needs no extra library. */
function mentionPopup() {
  let box: HTMLDivElement | null = null;
  let items: MentionPerson[] = [];
  let index = 0;
  let pick: ((p: MentionPerson) => void) | null = null;

  const draw = (rect: DOMRect | null) => {
    if (!box) return;
    box.replaceChildren(
      ...items.map((p, i) => {
        const row = document.createElement('button');
        row.type = 'button';
        row.setAttribute('role', 'option');
        row.className = `flex w-full items-center gap-2 rounded-[var(--tm-radius-sm)] px-3 py-1.5 text-left text-[13px] font-semibold ${
          i === index ? 'bg-[var(--tm-primary-soft)] text-[var(--tm-primary-dark)]' : 'text-[var(--tm-ink)] hover:bg-[var(--tm-bg-sunken)]'
        }`;
        row.textContent = p.name + (p.role === 'client' ? ' (client)' : '');
        row.onmousedown = (e) => {
          e.preventDefault(); // keep the editor focused
          pick?.(p);
        };
        return row;
      })
    );
    if (items.length === 0) {
      const none = document.createElement('div');
      none.className = 'px-3 py-2 text-[12.5px] text-[var(--tm-ink-muted)]';
      none.textContent = 'No one matches';
      box.append(none);
    }
    if (rect) {
      box.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - 232))}px`;
      // Above the caret (the composer sits at the bottom), or below it when there is no room above.
      const above = rect.top - box.offsetHeight - 6;
      box.style.top = `${above >= 8 ? above : Math.min(rect.bottom + 6, window.innerHeight - box.offsetHeight - 8)}px`;
    }
  };

  return {
    onStart: (props: SuggestionProps<MentionPerson>) => {
      box = document.createElement('div');
      box.setAttribute('role', 'listbox');
      box.setAttribute('aria-label', 'Mention someone');
      box.className = 'fixed z-[200] max-h-64 w-56 overflow-y-auto rounded-[var(--tm-radius-sm)] glass-strong p-1';
      document.body.append(box);
      items = props.items;
      index = 0;
      pick = (p) => props.command({ id: p.id, label: p.name } as never);
      draw(props.clientRect?.() ?? null);
    },
    onUpdate: (props: SuggestionProps<MentionPerson>) => {
      items = props.items;
      index = Math.min(index, Math.max(items.length - 1, 0));
      pick = (p) => props.command({ id: p.id, label: p.name } as never);
      draw(props.clientRect?.() ?? null);
    },
    onKeyDown: (props: SuggestionKeyDownProps) => {
      const { key } = props.event;
      if (key === 'Escape') return false;
      if (items.length === 0) return false;
      if (key === 'ArrowDown' || key === 'ArrowUp') {
        index = (index + (key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        draw(null);
        return true;
      }
      if (key === 'Enter' || key === 'Tab') {
        pick?.(items[index]);
        return true;
      }
      return false;
    },
    onExit: () => {
      box?.remove();
      box = null;
    }
  };
}

/**
 * The rich message box shared across the app: bold, italic, underline, strike, links, lists, quotes, code,
 * emoji and @mentions. It produces HTML; the server cleans it again before storing, and RichText shows it safely.
 */
export const RichEditor = forwardRef<RichEditorHandle, RichEditorProps>(function RichEditor(
  { initialHtml = '', placeholder = 'Type a message', people, onChange, onSubmit, autoFocus, disabled, leading, trailing, inside, maxHeightClass = 'max-h-40', label = 'Message', variant = 'default', emojiPanel },
  ref
) {
  const peopleRef = useRef(people);
  const submitRef = useRef(onSubmit);
  const changeRef = useRef(onChange);
  const editorRef = useRef<Editor | null>(null);
  const suggesting = useRef(false);
  peopleRef.current = people;
  submitRef.current = onSubmit;
  changeRef.current = onChange;

  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [formatOpen, setFormatOpen] = useState(false);
  const pickerRef = useRef<HTMLDivElement>(null);
  const emojiButton = useRef<HTMLButtonElement>(null);

  // The chat picker closes on a click outside it (the emoji button toggles it itself) and on Escape.
  useEffect(() => {
    if (!emojiOpen || !emojiPanel) return;
    const down = (e: MouseEvent) => {
      const t = e.target as Element | null;
      if (pickerRef.current?.contains(t) || t?.closest?.('[aria-label="Emoji"]')) return;
      setEmojiOpen(false);
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setEmojiOpen(false);
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('mousedown', down);
      document.removeEventListener('keydown', key);
    };
  }, [emojiOpen, emojiPanel]);

  const editor = useEditor({
    content: initialHtml,
    autofocus: autoFocus ? 'end' : false,
    editable: !disabled,
    extensions: [
      StarterKit.configure({
        heading: false,
        horizontalRule: false,
        link: { openOnClick: false, autolink: true, HTMLAttributes: { rel: 'noopener noreferrer nofollow', target: '_blank' } }
      }),
      Placeholder.configure({ placeholder }),
      Mention.configure({
        HTMLAttributes: { class: 'mention' },
        suggestion: {
          char: '@',
          items: ({ query }: { query: string }) => {
            const q = query.trim().toLowerCase();
            return (peopleRef.current ?? []).filter((p) => p.name.toLowerCase().includes(q)).slice(0, MAX_SUGGESTIONS);
          },
          render: () => {
            const popup = mentionPopup();
            return {
              onStart: (p: SuggestionProps<MentionPerson>) => {
                suggesting.current = true;
                popup.onStart(p);
              },
              onUpdate: popup.onUpdate,
              onKeyDown: popup.onKeyDown,
              onExit: () => {
                suggesting.current = false;
                popup.onExit();
              }
            };
          }
        }
      })
    ],
    editorProps: {
      attributes: { class: 'rich-content tiptap min-h-[24px] outline-none text-[14px] leading-snug text-[var(--tm-ink)]', role: 'textbox', 'aria-multiline': 'true', 'aria-label': label },
      handleKeyDown: (_view, e) => {
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
          e.preventDefault();
          setLinkUrl(editorRef.current?.getAttributes('link').href ?? '');
          setLinkOpen(true);
          setEmojiOpen(false);
          return true;
        }
        if (e.key !== 'Enter' || e.isComposing || !submitRef.current) return false;
        const ed = editorRef.current;
        const inBlock = !!ed && (ed.isActive('bulletList') || ed.isActive('orderedList') || ed.isActive('codeBlock'));
        if (e.ctrlKey || e.metaKey || (!e.shiftKey && !suggesting.current && !inBlock)) {
          e.preventDefault();
          submitRef.current();
          return true;
        }
        return false;
      }
    },
    onUpdate: ({ editor: ed }) => changeRef.current?.({ html: ed.getHTML(), empty: ed.isEmpty })
  });
  editorRef.current = editor;

  useEffect(() => {
    editor?.setEditable(!disabled);
  }, [editor, disabled]);

  useImperativeHandle(
    ref,
    () => ({
      clear: () => {
        editor?.commands.clearContent(true);
        changeRef.current?.({ html: '', empty: true });
      },
      focus: () => editor?.commands.focus('end'),
      isEmpty: () => !editor || editor.isEmpty,
      html: () => editor?.getHTML() ?? '',
      setHtml: (html) => editor?.commands.setContent(html, { emitUpdate: true })
    }),
    [editor]
  );

  const active = useEditorState({
    editor,
    selector: ({ editor: ed }) => ({
      bold: !!ed?.isActive('bold'),
      italic: !!ed?.isActive('italic'),
      underline: !!ed?.isActive('underline'),
      strike: !!ed?.isActive('strike'),
      link: !!ed?.isActive('link'),
      bullet: !!ed?.isActive('bulletList'),
      ordered: !!ed?.isActive('orderedList'),
      quote: !!ed?.isActive('blockquote'),
      code: !!ed?.isActive('code'),
      codeBlock: !!ed?.isActive('codeBlock')
    })
  });

  if (!editor) return null;

  const applyLink = () => {
    const url = linkUrl.trim();
    const chain = editor.chain().focus();
    if (!url) {
      chain.extendMarkRange('link').unsetLink().run();
    } else if (editor.state.selection.empty && !editor.isActive('link')) {
      const href = normalizeUrl(url);
      chain.insertContent(`<a href="${href.replace(/"/g, '&quot;')}">${url.replace(/</g, '&lt;')}</a> `).run();
    } else {
      chain.extendMarkRange('link').setLink({ href: normalizeUrl(url) }).run();
    }
    setLinkOpen(false);
    setLinkUrl('');
  };

  /**
   * The link box sits inside whatever form the editor is used in (New task, edit task, ...), so it is not a <form> itself:
   * a nested submit would bubble up and save/close the parent. Enter applies the link, Escape closes just this box.
   */
  const linkKeys = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      applyLink();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setLinkOpen(false);
      setLinkUrl('');
      editor.commands.focus();
    }
  };
  const closeLink = () => {
    setLinkOpen(false);
    setLinkUrl('');
    editor.commands.focus();
  };
  // Clicks in the link box never count as an outside click for a popup the editor sits in.
  const linkBoxProps = { onKeyDown: linkKeys, onMouseDown: (e: React.MouseEvent) => e.stopPropagation(), onClick: (e: React.MouseEvent) => e.stopPropagation() };

  const buttons: { label: string; icon: React.ReactNode; on: boolean; run: () => void }[] = [
    { label: 'Bold', icon: <Bold className="h-4 w-4" strokeWidth={1.75} />, on: active.bold, run: () => editor.chain().focus().toggleBold().run() },
    { label: 'Italic', icon: <Italic className="h-4 w-4" strokeWidth={1.75} />, on: active.italic, run: () => editor.chain().focus().toggleItalic().run() },
    { label: 'Underline', icon: <UnderlineIcon className="h-4 w-4" strokeWidth={1.75} />, on: active.underline, run: () => editor.chain().focus().toggleUnderline().run() },
    { label: 'Strikethrough', icon: <Strikethrough className="h-4 w-4" strokeWidth={1.75} />, on: active.strike, run: () => editor.chain().focus().toggleStrike().run() },
    {
      label: 'Link',
      icon: <Link2 className="h-4 w-4" />,
      on: active.link,
      run: () => {
        setLinkUrl(editor.getAttributes('link').href ?? '');
        setLinkOpen((o) => !o);
        setEmojiOpen(false);
      }
    },
    { label: 'Bulleted list', icon: <List className="h-4 w-4" strokeWidth={1.75} />, on: active.bullet, run: () => editor.chain().focus().toggleBulletList().run() },
    { label: 'Numbered list', icon: <ListOrdered className="h-4 w-4" strokeWidth={1.75} />, on: active.ordered, run: () => editor.chain().focus().toggleOrderedList().run() },
    { label: 'Quote', icon: <Quote className="h-4 w-4" strokeWidth={1.75} />, on: active.quote, run: () => editor.chain().focus().toggleBlockquote().run() },
    { label: 'Inline code', icon: <Code className="h-4 w-4" strokeWidth={1.75} />, on: active.code, run: () => editor.chain().focus().toggleCode().run() },
    { label: 'Code block', icon: <Braces className="h-4 w-4" strokeWidth={1.75} />, on: active.codeBlock, run: () => editor.chain().focus().toggleCodeBlock().run() }
  ];

  if (variant === 'chat') {
    const small = 'grid h-8 w-8 shrink-0 place-items-center rounded-full text-[var(--tm-ink-soft)] transition-colors hover:bg-[var(--tm-bg-sunken)] hover:text-[var(--tm-ink)]';
    return (
      <div className="relative">
        {formatOpen && (
          <div role="toolbar" aria-label="Formatting" className="mb-2 flex items-center gap-0.5 overflow-x-auto border-b border-[var(--tm-border)] pb-2">
            {buttons.map((b) => (
              <button
                key={b.label}
                type="button"
                title={b.label}
                aria-label={b.label}
                aria-pressed={b.on}
                disabled={disabled}
                onMouseDown={(e) => e.preventDefault()}
                onClick={b.run}
                className={`grid h-7 w-7 shrink-0 place-items-center rounded-[var(--tm-radius-sm)] transition-colors ${
                  b.on ? 'bg-[var(--tm-bg-sunken)] text-[var(--tm-ink)]' : 'text-[var(--tm-ink-soft)] hover:bg-[var(--tm-bg-sunken)] hover:text-[var(--tm-ink)]'
                }`}
              >
                {b.icon}
              </button>
            ))}
            <button
              type="button"
              title="Emoji"
              aria-label="Emoji"
              aria-expanded={emojiOpen}
              disabled={disabled}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setEmojiOpen((o) => !o);
                setLinkOpen(false);
              }}
              className="grid h-7 w-7 shrink-0 place-items-center rounded-[var(--tm-radius-sm)] text-[var(--tm-ink-soft)] transition-colors hover:bg-[var(--tm-bg-sunken)] hover:text-[var(--tm-ink)]"
            >
              <Smile className="h-4 w-4" />
            </button>
          </div>
        )}
        {linkOpen && (
          <div role="group" aria-label="Add a link" className="mb-2 flex items-center gap-2" {...linkBoxProps}>
            <input
              autoFocus
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
              placeholder="Paste a web address"
              aria-label="Link address"
              className="min-w-0 flex-1 rounded-full bg-[var(--tm-card-muted)] px-4 py-1.5 text-[13px] outline-none"
            />
            <button type="button" onClick={applyLink} className="rounded-full bg-[var(--tm-ink)] px-3.5 py-1.5 text-[12.5px] font-semibold text-[var(--tm-card)]">
              {linkUrl.trim() ? 'Apply' : 'Remove'}
            </button>
            <button type="button" onClick={closeLink} className="rounded-full px-3 py-1.5 text-[12.5px] font-semibold text-[var(--tm-ink-soft)] hover:bg-[var(--tm-bg-sunken)]">
              Cancel
            </button>
          </div>
        )}
        {emojiOpen && emojiPanel && (
          // Anchored above the composer, inside its own width (never wider than the chat panel), 360 px when there is room.
          <div ref={pickerRef} className="absolute bottom-full left-0 z-50 mb-2 w-[min(360px,100%)]">
            {emojiPanel({ insertEmoji: (e) => editor.chain().focus().insertContent(e).run(), close: () => setEmojiOpen(false) })}
          </div>
        )}
        {emojiOpen && !emojiPanel && (
          <div className="absolute bottom-full right-0 z-50 mb-2">
            <Suspense fallback={<div className="rounded-[var(--tm-radius-sm)] border border-[var(--tm-border)] bg-[var(--tm-card)] p-4 text-[12px]">Loading emoji…</div>}>
              <EmojiPicker
                width={320}
                height={380}
                lazyLoadEmojis
                previewConfig={{ showPreview: false }}
                onEmojiClick={(e) => {
                  editor.chain().focus().insertContent(e.emoji).run();
                }}
              />
            </Suspense>
          </div>
        )}
        <div className="flex items-end gap-2">
          <div className="tc-glass-pill flex min-w-0 flex-1 items-end gap-1 rounded-[26px] py-1 pl-2 pr-1.5 max-md:flex-wrap max-md:justify-end">
            <button
              type="button"
              title="Emoji"
              aria-label="Emoji"
              aria-expanded={emojiOpen}
              disabled={disabled}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setEmojiOpen((o) => !o);
                setLinkOpen(false);
              }}
              className={`${small} mb-px max-md:hidden`}
            >
              <Smile className="h-[18px] w-[18px]" />
            </button>
            <div className={`${maxHeightClass} min-w-0 flex-1 cursor-text overflow-y-auto py-1.5 max-md:order-first max-md:basis-full max-md:pl-2`} onClick={() => editor.commands.focus()}>
              <EditorContent editor={editor} />
            </div>
            <button
              type="button"
              title="Formatting"
              aria-label="Formatting"
              aria-expanded={formatOpen}
              disabled={disabled}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setFormatOpen((o) => !o)}
              className={`${small} text-[13px] font-bold ${formatOpen ? 'bg-[var(--tm-bg-sunken)] text-[var(--tm-ink)]' : ''}`}
            >
              Aa
            </button>
            <div className="flex shrink-0 items-center gap-0.5">{leading}</div>
            {inside}
          </div>
          <div className="flex shrink-0 items-center gap-1 pb-0.5">{trailing}</div>
        </div>
      </div>
    );
  }

  return (
    <div className="relative rounded-[var(--tm-radius-md)] border border-[var(--tm-border)] bg-[var(--tm-bg)] focus-within:border-[var(--tm-primary)]">
      <div role="toolbar" aria-label="Formatting" className="flex items-center gap-0.5 overflow-x-auto border-b border-[var(--tm-border)] px-2 py-1">
        {buttons.map((b) => (
          <button
            key={b.label}
            type="button"
            title={b.label}
            aria-label={b.label}
            aria-pressed={b.on}
            disabled={disabled}
            onMouseDown={(e) => e.preventDefault()} // don't steal the selection from the editor
            onClick={b.run}
            className={`grid h-7 w-7 shrink-0 place-items-center rounded-[var(--tm-radius-sm)] ${
              b.on ? 'bg-[var(--tm-primary-soft)] text-[var(--tm-primary-dark)]' : 'text-[var(--tm-ink-soft)] hover:bg-[var(--tm-bg-sunken)]'
            }`}
          >
            {b.icon}
          </button>
        ))}
        <button
          ref={emojiButton}
          type="button"
          title="Emoji"
          aria-label="Emoji"
          aria-expanded={emojiOpen}
          disabled={disabled}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            setEmojiOpen((o) => !o);
            setLinkOpen(false);
          }}
          className="grid h-7 w-7 shrink-0 place-items-center rounded-[var(--tm-radius-sm)] text-[var(--tm-ink-soft)] hover:bg-[var(--tm-bg-sunken)]"
        >
          <Smile className="h-4 w-4" />
        </button>
      </div>

      {linkOpen && (
        <div role="group" aria-label="Add a link" className="flex items-center gap-2 border-b border-[var(--tm-border)] px-3 py-2" {...linkBoxProps}>
          <input
            autoFocus
            value={linkUrl}
            onChange={(e) => setLinkUrl(e.target.value)}
            placeholder="Paste a web address"
            aria-label="Link address"
            className="min-w-0 flex-1 rounded-[var(--tm-radius-sm)] border border-[var(--tm-border)] bg-[var(--tm-card)] px-3 py-1.5 text-[13px] outline-none focus:border-[var(--tm-primary)]"
          />
          <button type="button" onClick={applyLink} className="rounded-[var(--tm-radius-sm)] bg-[var(--tm-primary)] px-3 py-1.5 text-[12.5px] font-bold text-[var(--tm-on-primary)]">
            {linkUrl.trim() ? 'Apply' : 'Remove'}
          </button>
          <button type="button" onClick={closeLink} className="rounded-[var(--tm-radius-sm)] px-3 py-1.5 text-[12.5px] font-semibold text-[var(--tm-ink-soft)] hover:bg-[var(--tm-bg-sunken)]">
            Cancel
          </button>
        </div>
      )}

      {/* On <body>: inside a dialog (editing a message) the picker would otherwise be cut off. */}
      <FloatingMenu open={emojiOpen} onClose={() => setEmojiOpen(false)} anchor={emojiButton} placement="below" width={334} role="dialog" label="Emoji picker">
          <Suspense fallback={<div className="rounded-[var(--tm-radius-sm)] border border-[var(--tm-border)] bg-[var(--tm-card)] p-4 text-[12px]">Loading emoji…</div>}>
            <EmojiPicker
              width={320}
              height={380}
              lazyLoadEmojis
              previewConfig={{ showPreview: false }}
              onEmojiClick={(e) => {
                editor.chain().focus().insertContent(e.emoji).run();
              }}
            />
          </Suspense>
      </FloatingMenu>

      <div className={`${maxHeightClass} overflow-y-auto px-3.5 py-2.5`} onClick={() => editor.commands.focus()}>
        <EditorContent editor={editor} />
      </div>

      {(leading || trailing) && (
        <div className="flex items-center justify-between gap-2 px-2 pb-2">
          <div className="flex items-center gap-1">{leading}</div>
          <div className="flex items-center gap-1">{trailing}</div>
        </div>
      )}
    </div>
  );
});
