import { useCallback, useEffect, useState } from "react";
import { Badge } from "@moonwitness/ui/components/badge";
import { Button } from "@moonwitness/ui/components/button";
import { Panel } from "@moonwitness/ui/components/panel";
import { taskOsFetch } from "../../app-actions";
import { useT } from "../../i18n";

interface DocItem {
  readonly path: string;
  readonly title: string;
  readonly category: string;
  readonly sizeBytes: number;
}

interface TunnelRouteItem {
  readonly label: string;
  readonly port: number;
  readonly url: string;
}

interface ListeningPortItem {
  readonly port: number;
  readonly autoUrl: string;
}

interface TunnelStatusPayload {
  readonly baseDomain: string;
  readonly suffix: string;
  readonly proxyPort: number;
  readonly autoPattern: string;
  readonly allowedPortRanges: readonly (readonly [number, number])[];
  readonly blockedPorts: readonly number[];
  readonly routes: readonly TunnelRouteItem[];
  readonly listeningPorts: readonly ListeningPortItem[];
}

export function DocsTunnelView() {
  const t = useT();
  const [docs, setDocs] = useState<readonly DocItem[]>([]);
  const [filter, setFilter] = useState("");
  const [selectedPath, setSelectedPath] = useState<string>("");
  const [docContent, setDocContent] = useState<string>("");
  const [docTitle, setDocTitle] = useState<string>("");
  const [docLoading, setDocLoading] = useState(false);

  const [tunnel, setTunnel] = useState<TunnelStatusPayload | null>(null);
  const [portInput, setPortInput] = useState("8000");
  const [domainInput, setDomainInput] = useState("");
  const [tunnelMsg, setTunnelMsg] = useState<string | null>(null);
  const [tunnelBusy, setTunnelBusy] = useState(false);

  const loadDoc = useCallback(async (path: string) => {
    setSelectedPath(path);
    setDocLoading(true);
    try {
      const res = await fetch(`/api/docs/content?path=${encodeURIComponent(path)}`);
      const data = (await res.json()) as { ok?: boolean; title?: string; content?: string; error?: string };
      if (data.ok && typeof data.content === "string") {
        setDocTitle(data.title ?? path);
        setDocContent(data.content);
      } else {
        setDocTitle(path);
        setDocContent(t("docs.loadError", { error: data.error ?? "unknown error" }));
      }
    } catch (err) {
      setDocTitle(path);
      setDocContent(`Error: ${(err as Error).message}`);
    } finally {
      setDocLoading(false);
    }
  }, [t]);

  const refreshTunnel = useCallback(async () => {
    try {
      const res = await fetch("/api/tunnel/status");
      const data = (await res.json()) as { ok?: boolean } & TunnelStatusPayload;
      if (data.ok) setTunnel(data);
    } catch {
      // ignore transient network errors
    }
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/docs");
        const data = (await res.json()) as { ok?: boolean; docs?: DocItem[] };
        if (data.ok && Array.isArray(data.docs)) {
          setDocs(data.docs);
          const initial = data.docs.find((d) => d.path === "TUNNEL_GUIDE.md") ?? data.docs[0];
          if (initial) void loadDoc(initial.path);
        }
      } catch {
        // ignore
      }
    })();
    void refreshTunnel();
  }, [loadDoc, refreshTunnel]);

  const handleExpose = async () => {
    setTunnelBusy(true);
    setTunnelMsg(null);
    try {
      const res = await taskOsFetch("/api/tunnel/expose", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          port: Number(portInput),
          domain: domainInput.trim() || undefined,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; urls?: string[]; error?: string; message?: string };
      if (data.ok) {
        setTunnelMsg(t("docs.tunnelActive", { urls: (data.urls ?? []).join(" · ") }));
        setDomainInput("");
        await refreshTunnel();
      } else {
        setTunnelMsg(t("docs.tunnelFailed", { error: data.message ?? data.error ?? "unknown" }));
      }
    } catch (err) {
      setTunnelMsg(`Error: ${(err as Error).message}`);
    } finally {
      setTunnelBusy(false);
    }
  };

  const handleUnexpose = async (target: string) => {
    setTunnelBusy(true);
    setTunnelMsg(null);
    try {
      const res = await taskOsFetch("/api/tunnel/unexpose", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ target }),
      });
      const data = (await res.json()) as { ok?: boolean; removed?: string[]; error?: string };
      if (data.ok) {
        setTunnelMsg(t("docs.removed", { list: (data.removed ?? []).join(", ") || t("docs.nothingRemoved") }));
        await refreshTunnel();
      } else {
        setTunnelMsg(t("docs.tunnelFailed", { error: data.error ?? "unknown" }));
      }
    } finally {
      setTunnelBusy(false);
    }
  };

  const visibleDocs = docs.filter((d) => {
    const q = filter.trim().toLowerCase();
    if (!q) return true;
    return d.title.toLowerCase().includes(q) || d.path.toLowerCase().includes(q) || d.category.toLowerCase().includes(q);
  });

  return (
    <div style={{ display: "grid", gap: "1rem" }}>
      <Panel title={t("legacy.kontrolCloudflareTunnelALL")}>
        <div style={{ display: "grid", gap: "0.75rem" }}>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", alignItems: "center" }}>
            <Badge>{tunnel ? tunnel.autoPattern : "https://<port>-rz.a-l-l-a-h.com"}</Badge>
            <Badge>Proxy 127.0.0.1:{tunnel?.proxyPort ?? 13425}</Badge>
            <Button size="sm" variant="secondary" onClick={() => void refreshTunnel()} disabled={tunnelBusy}>
              Refresh
            </Button>
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", alignItems: "center" }}>
            <input
              aria-label={t("legacy.portLokal")}
              type="number"
              value={portInput}
              onChange={(e) => setPortInput(e.target.value)}
              placeholder="Port (mis. 8000)"
              style={{ padding: "0.4rem 0.6rem", width: "120px" }}
            />
            <input
              aria-label={t("legacy.subdomainOpsional")}
              type="text"
              value={domainInput}
              onChange={(e) => setDomainInput(e.target.value)}
              placeholder={t("legacy.domainOpsionalKosongRandom")}
              style={{ padding: "0.4rem 0.6rem", minWidth: "240px", flex: 1 }}
            />
            <Button size="sm" onClick={() => void handleExpose()} disabled={tunnelBusy}>{t("legacy.exposePort")}</Button>
          </div>

          {tunnelMsg ? <div style={{ fontSize: "0.85rem" }}>{tunnelMsg}</div> : null}

          {tunnel && tunnel.listeningPorts.length > 0 ? (
            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem", alignItems: "center" }}>
              <span style={{ fontSize: "0.8rem", opacity: 0.8 }}>Port dev aktif:</span>
              {tunnel.listeningPorts.map((lp) => (
                <a
                  key={lp.port}
                  href={lp.autoUrl}
                  target="_blank"
                  rel="noreferrer"
                  style={{ fontSize: "0.8rem", textDecoration: "underline" }}
                >
                  :{lp.port} ({lp.autoUrl})
                </a>
              ))}
            </div>
          ) : null}

          {tunnel && tunnel.routes.length > 0 ? (
            <div style={{ display: "grid", gap: "0.35rem" }}>
              {tunnel.routes.map((r) => (
                <div
                  key={r.label}
                  style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem" }}
                >
                  <a href={r.url} target="_blank" rel="noreferrer" style={{ textDecoration: "underline" }}>
                    {r.url} → 127.0.0.1:{r.port}
                  </a>
                  <Button size="sm" variant="secondary" onClick={() => void handleUnexpose(r.label)} disabled={tunnelBusy}>
                    {t("docs.delete")}
                  </Button>
                </div>
              ))}
            </div>
          ) : (
            <div style={{ fontSize: "0.8rem", opacity: 0.75 }}>
              {t("docs.aliasEmpty")}
            </div>
          )}
        </div>
      </Panel>

      <Panel title={t("legacy.catatanBuguruDokumentasiTaskos")}>
        <div style={{ display: "grid", gridTemplateColumns: "minmax(220px, 280px) 1fr", gap: "1rem" }}>
          <div style={{ display: "grid", gap: "0.4rem", alignContent: "start" }}>
            <input
              aria-label={t("docs.searchLabel")}
              type="search"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder={t("docs.searchPlaceholder")}
              style={{ padding: "0.4rem 0.6rem", width: "100%" }}
            />
            <div style={{ display: "grid", gap: "0.25rem", maxHeight: "520px", overflowY: "auto" }}>
              {visibleDocs.map((d) => (
                <button
                  key={d.path}
                  type="button"
                  onClick={() => void loadDoc(d.path)}
                  style={{
                    textAlign: "left",
                    padding: "0.45rem 0.6rem",
                    cursor: "pointer",
                    fontWeight: d.path === selectedPath ? 700 : 400,
                    border: "1px solid currentColor",
                    opacity: d.path === selectedPath ? 1 : 0.8,
                  }}
                >
                  <div style={{ fontSize: "0.85rem" }}>{d.title}</div>
                  <div style={{ fontSize: "0.72rem", opacity: 0.7 }}>{d.path}</div>
                </button>
              ))}
            </div>
          </div>

          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 700, marginBottom: "0.5rem" }}>
              {docLoading ? "Memuat..." : docTitle || "Pilih dokumen"}
            </div>
            <pre
              style={{
                whiteSpace: "pre-wrap",
                wordBreak: "break-word",
                fontFamily: "var(--font-mono, monospace)",
                fontSize: "0.82rem",
                lineHeight: 1.5,
                maxHeight: "520px",
                overflowY: "auto",
                padding: "0.75rem",
                border: "1px solid currentColor",
              }}
            >
              {docContent}
            </pre>
          </div>
        </div>
      </Panel>
    </div>
  );
}
