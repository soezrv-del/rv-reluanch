import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { History, MessageSquarePlus, Trash2, X } from "lucide-react";
import type { ChatSession } from "@/lib/rvgrok/types";
import { formatRelativeTime, cn } from "@/lib/utils";
import { useKeyboardInset } from "@/lib/hooks/useKeyboardInset";

export function HistoryPanel({
  open,
  sessions,
  onClose,
  onLoad,
  onDelete,
  onNewChat,
}: {
  open: boolean;
  sessions: ChatSession[];
  onClose: () => void;
  onLoad: (s: ChatSession) => void;
  onDelete: (id: string) => void;
  onNewChat: () => void;
}) {
  const kb = useKeyboardInset();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!open || !mounted) return null;

  /*
   * Portal out of the swipe pane (into .app-shell, so the light-mode
   * colour rules that are scoped to .app-shell still apply). Rendered in place, this `fixed` sheet is positioned
   * against the Ask RV Grok swipe pane (transformed + contain: paint), which
   * ends just above the bottom tab bar. The sheet is bottom-aligned inside a
   * full-viewport-height layer, so its lower part, and the end of the chat
   * list, was clipped by the pane and sat under the tab bar: the list looked
   * locked and the oldest chats could not be reached or tapped.
   */
  const host = document.querySelector<HTMLElement>(".app-shell") ?? document.body;

  return createPortal(
    <div
      data-history-panel=""
      className="fixed inset-x-0 top-0 z-[100] flex items-end justify-center sm:items-center"
      style={{
        height: kb.vvHeight > 0 ? `${kb.vvHeight}px` : "100dvh",
        top: kb.vvOffsetTop || 0,
        paddingTop: "var(--safe-top, 0px)",
        paddingLeft: "max(0.75rem, var(--safe-left, 0px))",
        paddingRight: "max(0.75rem, var(--safe-right, 0px))",
        paddingBottom: kb.open
          ? `max(var(--safe-bottom, 0px), ${kb.inset + 12}px)`
          : "max(0.75rem, var(--safe-bottom, env(safe-area-inset-bottom)))",
      }}
    >
      {/* A div, not a button: the light-mode rule that paints .app-shell
          buttons white would turn this scrim into a solid white sheet. */}
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-black/70 backdrop-blur-[2px]"
        onClick={onClose}
      />
      <div
        data-history-sheet=""
        className="relative z-10 flex min-h-0 w-full max-w-md flex-col overflow-hidden rounded-t-[var(--radius-2xl)] border border-border-strong bg-bg-elevated shadow-[var(--shadow-panel)] sm:rounded-[var(--radius-2xl)]"
        style={{
          maxHeight: kb.open
            ? `min(85dvh, calc(var(--vv-height, 100dvh) - ${kb.inset + 32}px))`
            : "min(85dvh, var(--vv-height, 85dvh))",
        }}
      >
        <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-white/15 sm:hidden" />
        <div className="flex items-center gap-2 border-b border-border px-4 py-3">
          <History className="size-4 text-sapphire" />
          <h2 className="flex-1 text-sm font-semibold">Last Chats</h2>
          {sessions.length > 0 && (
            <span className="rounded-full bg-sapphire px-2 py-0.5 text-[10px] font-bold text-white">
              {sessions.length}
            </span>
          )}
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1.5 text-white transition hover:bg-white/5 hover:text-white"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="border-b border-border px-4 py-3">
          <button
            type="button"
            onClick={() => {
              onNewChat();
              onClose();
            }}
            className="flex w-full items-center justify-center gap-2 rounded-[var(--radius-md)] border border-sapphire/40 bg-sapphire/10 px-3 py-2.5 text-sm font-semibold text-sapphire transition hover:bg-sapphire/15"
          >
            <MessageSquarePlus className="size-4" />
            New chat
          </button>
        </div>

        <div
          data-history-list=""
          className="rv-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-2"
          style={{ touchAction: "pan-y", WebkitOverflowScrolling: "touch" }}
        >
          {sessions.length === 0 ? (
            <p className="px-2 py-8 text-center text-sm text-white">No saved conversations yet.</p>
          ) : (
            <ul className="space-y-1.5">
              {sessions.map((s) => (
                <li key={s.id}>
                  <div
                    className={cn(
                      "group flex items-start gap-2 rounded-[var(--radius-md)] border border-transparent bg-surface/60 px-3 py-2.5 transition hover:border-ruby-border/40 hover:bg-surface",
                    )}
                  >
                    <button
                      type="button"
                      className="min-w-0 flex-1 text-left"
                      onClick={() => {
                        onLoad(s);
                        onClose();
                      }}
                    >
                      <p className="truncate text-sm font-medium text-white">{s.title}</p>
                      <p className="mt-0.5 text-[11px] text-white">
                        {formatRelativeTime(s.updated_at)} · {s.messages?.length ?? 0} messages
                      </p>
                    </button>
                    <button
                      type="button"
                      aria-label="Delete chat"
                      onClick={() => onDelete(s.id)}
                      className="rounded-md p-1.5 text-white opacity-70 transition hover:bg-ruby-soft hover:text-ruby group-hover:opacity-100"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>,
    host,
  );
}
