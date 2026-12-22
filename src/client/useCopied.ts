/**
 * A Copy button's state: `copy(text)` puts it on the clipboard and `copied` holds for a moment. A refused clipboard
 * shows nothing: silence is recoverable, a false confirmation has the commander paste the text before it.
 */
import { useEffect, useRef, useState } from "react";
import { copyText } from "./copyText";

export function useCopied(ms: number): [copied: boolean, copy: (text: string) => void] {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = (text: string) => {
    window.clearTimeout(timer.current);
    copyText(text).then(
      () => {
        setCopied(true);
        timer.current = window.setTimeout(() => setCopied(false), ms);
      },
      () => setCopied(false),
    );
  };
  return [copied, copy];
}
