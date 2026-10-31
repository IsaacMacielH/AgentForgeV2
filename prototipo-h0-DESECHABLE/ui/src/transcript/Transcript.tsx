import { useVirtualizer } from "@tanstack/react-virtual";
import { memo, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { Chevron } from "../components/Icons";
import { IncrementalMarkdown } from "./markdown";
import { transcript, type Msg } from "./store";

const BlockView = memo(function BlockView({ html }: { html: string }) {
  return <div className="md-block" dangerouslySetInnerHTML={{ __html: html }} />;
});

// Sobrevive al desmontaje de la fila: al hacer scroll no se vuelve a analizar ni a resaltar.
const parsed = new Map<string, IncrementalMarkdown>();

function Markdown({ cacheKey, text, done }: { cacheKey: string; text: string; done: boolean }) {
  let md = parsed.get(cacheKey);
  if (!md) {
    md = new IncrementalMarkdown();
    parsed.set(cacheKey, md);
  }
  const blocks = md.update(text, done);
  return (
    <div className="md">
      {blocks.map((b, i) => <BlockView key={i} html={b.html} />)}
    </div>
  );
}

const ACTIVITY = /\n\n\*\*Actividad:\*\* (.+?)\n\n([\s\S]*)$/;

function Activity({ id, summary, list, done }: { id: number; summary: string; list: string; done: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-2 flex flex-col gap-1 text-secondary">
      <button aria-expanded={open} onClick={() => setOpen(!open)} className="flex items-center gap-1.5 py-0.5 text-left">
        Trabajó · {summary}
        <Chevron />
      </button>
      {open && (
        <div className="ml-1.5 border-l border-line pl-3.5 text-[13px]">
          <Markdown cacheKey={`${id}:lista`} text={list} done={done} />
        </div>
      )}
    </div>
  );
}

const Row = memo(function Row({ msg, text, done }: { msg: Msg; text: string; done: boolean }) {
  if (msg.role === "user") {
    return <div className="ml-auto w-fit max-w-[80%] rounded-[14px] bg-elevated px-3.5 py-2.5 whitespace-pre-wrap">{text}</div>;
  }
  const activity = msg.kind === "activity" ? ACTIVITY.exec(text) : null;
  if (activity) {
    return (
      <>
        <Markdown cacheKey={String(msg.id)} text={text.slice(0, activity.index)} done />
        <Activity id={msg.id} summary={activity[1]} list={activity[2]} done={done} />
      </>
    );
  }
  return <Markdown cacheKey={String(msg.id)} text={text} done={done} />;
});

const BOTTOM_GAP = 48;

export function Transcript({ compact, footer }: { compact: boolean; footer?: React.ReactNode }) {
  useSyncExternalStore(transcript.subscribe, transcript.getVersion);
  const msgs = transcript.msgs;
  const scroller = useRef<HTMLDivElement>(null);
  const [following, setFollowing] = useState(true);
  const followingRef = useRef(true);

  const virtual = useVirtualizer({
    count: msgs.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => 180,
    overscan: 5,
    getItemKey: (i) => msgs[i].id,
  });

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < BOTTOM_GAP;
    if (near !== followingRef.current) {
      followingRef.current = near;
      setFollowing(near);
    }
  };

  // Un gesto hacia arriba deja de seguir antes de que llegue el siguiente delta.
  const onWheel = (e: React.WheelEvent) => {
    if (e.deltaY < 0 && followingRef.current) {
      followingRef.current = false;
      setFollowing(false);
    }
  };

  const toBottom = () => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  };

  useLayoutEffect(() => {
    if (followingRef.current) toBottom();
  });

  // Las alturas medidas cambian después de pintar: sigue pegado también entonces.
  useEffect(() => {
    if (followingRef.current) toBottom();
  });

  const items = virtual.getVirtualItems();
  const offset = items[0]?.start ?? 0;

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div ref={scroller} data-testid="transcript" onScroll={onScroll} onWheel={onWheel} className={`min-h-0 flex-1 overflow-y-auto ${compact ? "" : "px-6"}`} style={{ overflowAnchor: "none" }}>
        <div className={compact ? "" : "mx-auto max-w-[760px]"} style={{ height: virtual.getTotalSize(), position: "relative" }}>
          <div style={{ transform: `translateY(${offset}px)` }}>
            {items.map((item) => {
              const msg = msgs[item.index];
              return (
                <div key={item.key} data-index={item.index} data-testid="msg" ref={virtual.measureElement} className="pt-3.5">
                  <Row msg={msg} text={msg.text} done={msg.done} />
                </div>
              );
            })}
          </div>
        </div>
        {footer && <div className={compact ? "" : "mx-auto max-w-[760px]"}>{footer}</div>}
      </div>
      {!following && (
        <button data-testid="to-bottom" onClick={() => { followingRef.current = true; setFollowing(true); toBottom(); }} className="control absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full border border-strong bg-elevated px-3 py-1 text-[13px]">
          Ir al final
        </button>
      )}
    </div>
  );
}
