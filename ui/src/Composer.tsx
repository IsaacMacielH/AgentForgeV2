import { useLayoutEffect, useRef, useState } from "react";
import type { ConversationInfo } from "./generated/ConversationInfo";

export function Composer({
  conversation,
  disabled,
  onSend,
  onStop,
}: {
  conversation: ConversationInfo;
  disabled: boolean;
  onSend: (text: string) => void;
  onStop: () => void;
}) {
  const [text, setText] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  const running = conversation.turn.state === "running";
  const folder = conversation.conversacion.raices[0]?.ruta ?? "";

  useLayoutEffect(() => {
    const element = input.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, 200)}px`;
  });

  const submit = () => {
    if (disabled || running || !text.trim()) return;
    onSend(text);
    setText("");
  };

  return (
    <div className="mx-auto w-full max-w-[760px] px-6 pb-5">
      <form
        className="rounded-[16px] border border-line-strong bg-surface focus-within:border-ink-faint"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <label className="sr-only" htmlFor="composer">
          Mensaje para Claude
        </label>
        <textarea
          id="composer"
          ref={input}
          rows={1}
          autoFocus
          value={text}
          disabled={disabled}
          data-testid="composer-input"
          placeholder={running ? "Claude está trabajando" : "Escribe a Claude"}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              submit();
            }
          }}
          className="block w-full resize-none bg-transparent px-4 pt-3 pb-1 text-[15px] outline-none! placeholder:text-ink-faint disabled:opacity-50"
        />
        <div className="flex items-center gap-3 px-3 pb-2">
          <span
            aria-hidden
            className="flex size-5 items-center justify-center rounded-[5px] bg-[#c15f3c] text-[11px] font-medium text-white"
          >
            C
          </span>
          <span className="text-[13px] font-medium">Claude</span>
          <span className="ml-auto text-xs text-ink-soft" data-testid="mode">
            Solo lee por ahora: pedir permiso llega en H3
          </span>
          {running ? (
            <button
              type="button"
              aria-label="Detener"
              data-testid="stop"
              disabled={disabled}
              onClick={onStop}
              className="flex size-8 items-center justify-center rounded-full bg-ink text-sidebar disabled:opacity-50"
            >
              <span aria-hidden className="size-2.5 rounded-[2px] bg-sidebar" />
            </button>
          ) : (
            <button
              type="submit"
              aria-label="Enviar"
              data-testid="send"
              disabled={disabled || !text.trim()}
              className="flex size-8 items-center justify-center rounded-full bg-ink text-sidebar disabled:opacity-30"
            >
              <span aria-hidden>↑</span>
            </button>
          )}
        </div>
        <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-1.5 text-xs text-ink-soft">
          <span className="truncate font-mono text-[12px]" title={folder}>
            {folder}
          </span>
          <span>Directo</span>
        </div>
      </form>
    </div>
  );
}
