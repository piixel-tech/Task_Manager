import React from 'react';
import { RichText } from '../../../components/editor/RichText';

/** A review note or feedback: formatted when it came from the rich editor, otherwise the plain text it always was. */
export const RichBody: React.FC<{ text: string; html?: boolean; className?: string }> = ({ text, html, className = '' }) =>
  html ? <RichText html={text} className={className} /> : <p className={`whitespace-pre-wrap leading-relaxed ${className}`}>{text}</p>;
