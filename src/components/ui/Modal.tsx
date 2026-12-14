import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { X } from 'lucide-react';
import { backdropVariants, modalVariants } from './motion';
import { useMotionPrefs } from './useMotionPrefs';
import { useScrollLock } from '../../hooks/useScrollLock';

export interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  description?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  maxWidth?: 'sm' | 'md' | 'lg' | 'xl' | '2xl' | '3xl';
  /** Hide the close affordance for blocking flows. */
  hideClose?: boolean;
  /** Ignore backdrop clicks and Escape. */
  dismissible?: boolean;
}

const widthClasses = {
  sm: 'max-w-sm',
  md: 'max-w-md',
  lg: 'max-w-lg',
  xl: 'max-w-xl',
  '2xl': 'max-w-2xl',
  '3xl': 'max-w-3xl'
};

/** Centred dialog: blurred backdrop, glass panel that springs in, 32px radius. */
export const Modal: React.FC<ModalProps> = ({
  isOpen,
  onClose,
  title,
  description,
  children,
  footer,
  maxWidth = 'md',
  hideClose = false,
  dismissible = true
}) => {
  const { reduced } = useMotionPrefs();
  const body = useRef<HTMLDivElement>(null);

  useScrollLock(isOpen);
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && dismissible) onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose, dismissible]);

  // Rendered on <body> so no parent panel (stacking context, dark scope) can trap or recolour it.
  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 max-md:items-end max-md:p-0 sm:p-6">
          <motion.div
            variants={backdropVariants}
            initial="hidden"
            animate="show"
            exit="exit"
            onClick={dismissible ? onClose : undefined}
            className="absolute inset-0 bg-[var(--tm-scrim)] backdrop-blur-[4px]"
          />

          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={title}
            variants={modalVariants}
            initial={reduced ? 'show' : 'hidden'}
            animate="show"
            exit={reduced ? 'show' : 'exit'}
            className={`glass-strong relative z-10 flex w-full flex-col overflow-hidden
              rounded-[var(--tm-radius-xl)]
              ${widthClasses[maxWidth]} max-h-[calc(100vh-3rem)] max-md:max-h-[92dvh] max-md:max-w-none max-md:rounded-b-none max-md:pb-[env(safe-area-inset-bottom)]`}
          >
            {(title || !hideClose) && (
              <div className="flex items-start justify-between gap-4 px-7 pt-7 pb-4 max-md:px-5 max-md:pt-5">
                <div className="min-w-0">
                  {title && (
                    <h3 className="text-[19px] font-bold tracking-[-0.02em] text-[var(--tm-ink)]">
                      {title}
                    </h3>
                  )}
                  {description && (
                    <p className="mt-1 text-[13px] leading-relaxed text-[var(--tm-ink-muted)]">
                      {description}
                    </p>
                  )}
                </div>
                {!hideClose && (
                  <button
                    onClick={onClose}
                    aria-label="Close dialog"
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-full
                      bg-[var(--tm-solid)] text-[var(--tm-solid-ink)] transition-colors
                      hover:bg-[var(--tm-solid-hover)]"
                  >
                    <X className="h-[18px] w-[18px]" />
                  </button>
                )}
              </div>
            )}

            {/* With no header the body keeps its own top padding, so nothing at the top (a success icon) sits on the rounded edge. */}
            <div ref={body} className={`min-h-0 flex-1 overflow-y-auto px-7 pb-7 max-md:overflow-x-hidden max-md:px-5 max-md:pb-5 ${title || !hideClose ? '' : 'pt-7 max-md:pt-5'}`}>{children}</div>

            {footer && (
              <div className="flex items-center justify-end gap-3 border-t border-[var(--tm-border)] px-7 py-4 max-md:flex-wrap max-md:px-5">
                {footer}
              </div>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
};
