import { useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@moonwitness/ui/components/badge";
import type { ObservatoryPlanSnapshot, WorkspaceRegistryEntry } from "../types";
import { ALL_VALUE, TAB_LABELS, type LegacyTabId, type TabId } from "./observatory-shell/constants";

export interface CommandPaletteProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly plans: readonly ObservatoryPlanSnapshot[];
  readonly workspaces: readonly WorkspaceRegistryEntry[];
  readonly activeTab: TabId;
  readonly focusMode: boolean;
  readonly onSelectTab: (tab: TabId | LegacyTabId) => void;
  readonly onSelectWorkspace: (path: string) => void;
  readonly onInspectTask: (taskCode: string) => void;
  readonly onScanOs: () => void;
  readonly onReindex: () => void;
  readonly onReap: () => void;
  readonly onToggleFocusMode: () => void;
}

interface PaletteEntry {
  readonly id: string;
  readonly category: "Action" | "Tab" | "Task" | "Workspace";
  readonly title: string;
  readonly subtitle: string;
  readonly badge?: string;
  readonly searchText: string;
  readonly run: () => void;
}

function badgeVariantFor(category: PaletteEntry["category"]) {
  if (category === "Action") return "warning";
  if (category === "Task") return "cyan";
  if (category === "Workspace") return "magenta";
  return "default";
}

function matchesTokens(entry: PaletteEntry, tokens: readonly string[]): boolean {
  if (tokens.length === 0) return true;
  return tokens.every((token) => entry.searchText.includes(token));
}

/** Global Cmd+K / Ctrl+K command palette across tabs, tasks, workspaces, and OS actions. */
export function CommandPalette(props: CommandPaletteProps) {
  const {
    open,
    onOpenChange,
    plans,
    workspaces,
    activeTab,
    focusMode,
    onSelectTab,
    onSelectWorkspace,
    onInspectTask,
    onScanOs,
    onReindex,
    onReap,
    onToggleFocusMode,
  } = props;

  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onGlobalKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener("keydown", onGlobalKeyDown);
    return () => window.removeEventListener("keydown", onGlobalKeyDown);
  }, [open, onOpenChange]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActiveIndex(0);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [open]);

  const entries = useMemo<PaletteEntry[]>(() => {
    const actions: PaletteEntry[] = [
      {
        id: "action:scan-os",
        category: "Action",
        title: "Absen Kelas & Crayon OS (Scan OS)",
        subtitle: "Cari semua folder project, buku .plan, dan kotak crayon IDE/agen",
        searchText: "action scan os workspaces discover coding agents absen kelas",
        run: onScanOs,
      },
      {
        id: "action:reindex",
        category: "Action",
        title: "Rapihin Index Buku & Peta Garis (Reindex)",
        subtitle: "Susun ulang indeks SQLite dan jalur Peta Garis WorkGraph",
        searchText: "action reindex plans knowledge graph rebuild sqlite rapihin",
        run: onReindex,
      },
      {
        id: "action:reap",
        category: "Action",
        title: "Sapu Crayon Nganggur (Reap Expired Leases)",
        subtitle: "Ambil alih lagi halaman yang ditinggal agen ketiduran",
        searchText: "action reap expired leases recover stale tasks sapu",
        run: onReap,
      },
      {
        id: "action:focus",
        category: "Action",
        title: focusMode ? "Keluar Mode Fokus (Exit Focus)" : "Masuk Mode Fokus (Focus Mode)",
        subtitle: "Lipat hiasan atas biar khusyuk mewarnai satu halaman penuh",
        searchText: "action focus mode toggle zen header",
        run: onToggleFocusMode,
      },
      {
        id: "action:all-workspaces",
        category: "Action",
        title: "Show All Workspaces",
        subtitle: "Clear workspace filter",
        searchText: "action reset all workspaces filter",
        run: () => onSelectWorkspace(ALL_VALUE),
      },
    ];

    const tabs: PaletteEntry[] = (Object.entries(TAB_LABELS) as Array<[TabId, string]>).map(
      ([tabId, label]) => ({
        id: `tab:${tabId}`,
        category: "Tab",
        title: label,
        subtitle: tabId === activeTab ? `${tabId} · active` : `Switch to #${tabId}`,
        badge: tabId === activeTab ? "Active" : undefined,
        searchText: `tab ${tabId} ${label}`.toLowerCase(),
        run: () => onSelectTab(tabId),
      }),
    );

    const seenTasks = new Set<string>();
    const tasks: PaletteEntry[] = [];
    for (const plan of plans) {
      for (const task of plan.tasks) {
        if (seenTasks.has(task.urn)) continue;
        seenTasks.add(task.urn);
        tasks.push({
          id: `task:${task.urn}`,
          category: "Task",
          title: `${task.code} — ${task.title}`,
          subtitle: `${task.planId} · ${task.status} · ${task.waveId} · ${task.risk}`,
          badge: task.status,
          searchText: `task ${task.code} ${task.title} ${task.urn} ${task.planId} ${task.status} ${task.ownerFiles.join(" ")}`.toLowerCase(),
          run: () => onInspectTask(task.code),
        });
      }
    }

    const wsEntries: PaletteEntry[] = workspaces.map((ws) => ({
      id: `ws:${ws.path}`,
      category: "Workspace",
      title: ws.name,
      subtitle: `${ws.kind} · ${ws.path}`,
      badge: ws.planIds.length > 0 ? `${ws.planIds.length} plans` : undefined,
      searchText: `workspace ${ws.name} ${ws.kind} ${ws.path}`.toLowerCase(),
      run: () => onSelectWorkspace(ws.path),
    }));

    return [...actions, ...tabs, ...tasks, ...wsEntries];
  }, [
    plans,
    workspaces,
    activeTab,
    focusMode,
    onSelectTab,
    onSelectWorkspace,
    onInspectTask,
    onScanOs,
    onReindex,
    onReap,
    onToggleFocusMode,
  ]);

  const filtered = useMemo(() => {
    const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return entries.filter((entry) => matchesTokens(entry, tokens)).slice(0, 40);
  }, [entries, query]);

  useEffect(() => {
    if (activeIndex >= filtered.length) {
      setActiveIndex(0);
    }
  }, [filtered.length, activeIndex]);

  if (!open) return null;

  const executeEntry = (entry: PaletteEntry | undefined) => {
    if (!entry) return;
    onOpenChange(false);
    entry.run();
  };

  return (
    <div
      className="obs-palette-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onOpenChange(false);
      }}
    >
      <div
        className="obs-palette-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Observatory Command Palette"
      >
        <div className="obs-palette-header">
          <input
            ref={inputRef}
            type="text"
            className="obs-palette-input"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                if (filtered.length > 0) setActiveIndex((i) => (i + 1) % filtered.length);
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                if (filtered.length > 0) setActiveIndex((i) => (i - 1 + filtered.length) % filtered.length);
              } else if (event.key === "Enter") {
                event.preventDefault();
                executeEntry(filtered[activeIndex]);
              } else if (event.key === "Escape") {
                event.preventDefault();
                onOpenChange(false);
              }
            }}
            placeholder="Lompat ke tab, kode tugas, kelas, atau aksi..."
            aria-label="Search commands, tabs, tasks, and workspaces"
          />
          <span className="obs-palette-kbd">ESC</span>
        </div>

        <div className="obs-palette-list" role="listbox" aria-label="Command results">
          {filtered.length === 0 ? (
            <div className="obs-palette-empty">Gak ada tab, tugas, kelas, atau aksi yang cocok.</div>
          ) : (
            filtered.map((entry, idx) => (
              <button
                key={entry.id}
                type="button"
                role="option"
                aria-selected={idx === activeIndex}
                data-active={idx === activeIndex ? "true" : "false"}
                className="obs-palette-item"
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => executeEntry(entry)}
              >
                <span className="obs-palette-item-main">
                  <span className="obs-palette-item-title">{entry.title}</span>
                  <span className="obs-palette-item-sub">{entry.subtitle}</span>
                </span>
                <span className="obs-palette-item-meta">
                  {entry.badge ? <Badge variant="default" size="sm">{entry.badge}</Badge> : null}
                  <Badge variant={badgeVariantFor(entry.category)} size="sm">{entry.category}</Badge>
                </span>
              </button>
            ))
          )}
        </div>

        <div className="obs-palette-footer">
          <span>↑↓ Navigate · ↵ Run · Esc Close</span>
          <span>{filtered.length} results</span>
        </div>
      </div>
    </div>
  );
}
