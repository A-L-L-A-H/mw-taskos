import { useT } from "../../i18n";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@moonwitness/ui/components/button";
import { Input } from "@moonwitness/ui/components/input";
import { Panel } from "@moonwitness/ui/components/panel";
import { taskOsFetch } from "../../app-actions";

interface MeshPresenceRow {
  readonly sessionId: string;
  readonly agent: string;
  readonly runtime: string;
  readonly repoRoot: string;
  readonly repoName: string;
  readonly branch: string;
  readonly status: string;
  readonly activeFiles: readonly string[];
  readonly lastSeenAt: string;
}

interface MeshMessageRow {
  readonly seq: number;
  readonly channel: string;
  readonly fromSession: string;
  readonly fromAgent: string;
  readonly fromRepo: string;
  readonly mentions: readonly string[];
  readonly text: string;
  readonly createdAt: string;
}

export function SwarmMeshPanel() {
  const t = useT();
  const [presence, setPresence] = useState<MeshPresenceRow[]>([]);
  const [messages, setMessages] = useState<MeshMessageRow[]>([]);
  const [head, setHead] = useState(0);
  const [loading, setLoading] = useState(false);
  const [posting, setPosting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [channel, setChannel] = useState("global");
  const [fromAgent, setFromAgent] = useState("owner");
  const [text, setText] = useState("");

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/mesh?channel=*&limit=40");
      if (!res.ok) {
        setError(`Failed to load Global Mesh (HTTP ${res.status})`);
        return;
      }
      const data = (await res.json()) as {
        ok: boolean;
        presence?: MeshPresenceRow[];
        messages?: MeshMessageRow[];
        head?: number;
      };
      setPresence(data.presence ?? []);
      setMessages(data.messages ?? []);
      setHead(data.head ?? 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanText = text.trim();
    if (!cleanText) return;
    setPosting(true);
    setError(null);
    try {
      const res = await taskOsFetch("/api/mesh/post", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          channel: channel.trim() || "global",
          fromAgent: fromAgent.trim() || "owner",
          text: cleanText,
        }),
      });
      if (!res.ok) {
        setError(`Post failed (HTTP ${res.status})`);
        return;
      }
      setText("");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error");
    } finally {
      setPosting(false);
    }
  };

  return (
    <Panel
      title={`Global Cross-Project Mesh (${presence.length} sessions · head #${head})`}
      description={t("legacy.livePresenceActiveFileLocksAnd")}
      surface="default"
      frame="line"
      actions={
        <Button size="xs" variant="outline" disabled={loading} onClick={() => void refresh()}>
          {loading ? "Refreshing..." : "Refresh Mesh"}
        </Button>
      }
    >
      {error && (
        <div className="obs-swarm-action-error" role="alert">
          {error}
        </div>
      )}

      <div className="obs-mesh-sessions">
        {presence.length === 0 ? (
          <div className="obs-mesh-empty">{t("legacy.noActiveCrossProjectSessionsAnnounced")}</div>
        ) : (
          presence.map((p) => (
            <div key={p.sessionId} className="obs-mesh-session-card" data-status={p.status}>
              <div className="obs-mesh-session-head">
                <strong>{p.agent}</strong>
                <span className="obs-mesh-badge">{p.runtime}</span>
                <span className="obs-mesh-status">{p.status}</span>
              </div>
              <div className="obs-mesh-session-meta">
                <span>{p.repoName}</span>
                {p.branch && <span>({p.branch})</span>}
                <span>{p.activeFiles.length} locked file(s)</span>
              </div>
            </div>
          ))
        )}
      </div>

      <form className="obs-mesh-compose" onSubmit={(e) => void handleSubmit(e)}>
        <Input
          style={{ maxWidth: "8.5rem" }}
          placeholder="Channel"
          value={channel}
          onChange={(e) => setChannel(e.target.value)}
          aria-label={t("legacy.meshChannel")}
        />
        <Input
          style={{ maxWidth: "8.5rem" }}
          placeholder="Agent"
          value={fromAgent}
          onChange={(e) => setFromAgent(e.target.value)}
          aria-label={t("legacy.meshSenderAgent")}
        />
        <Input
          style={{ flex: 1, minWidth: "12rem" }}
          placeholder={t("legacy.broadcastToGlobalMeshEG")}
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-label={t("legacy.meshMessageText")}
        />
        <Button size="sm" variant="default" type="submit" disabled={posting || !text.trim()}>{t("legacy.sendMesh")}</Button>
      </form>

      <div className="obs-mesh-feed">
        {messages.length === 0 ? (
          <div className="obs-mesh-empty">{t("legacy.noGlobalMeshMessagesYet")}</div>
        ) : (
          messages.map((m) => (
            <div key={m.seq} className="obs-mesh-message">
              <span className="obs-mesh-seq">#{m.seq}</span>
              <span className="obs-mesh-channel">#{m.channel}</span>
              <strong>{m.fromAgent}</strong>
              <span className="obs-mesh-repo">({m.fromRepo})</span>
              <span className="obs-mesh-text">{m.text}</span>
              <span className="obs-mesh-time">{m.createdAt.slice(11, 19)}</span>
            </div>
          ))
        )}
      </div>
    </Panel>
  );
}
