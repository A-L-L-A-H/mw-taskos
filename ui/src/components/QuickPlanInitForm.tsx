import { useState, type FormEvent } from "react";
import { Button } from "@moonwitness/ui/components/button";
import { Input } from "@moonwitness/ui/components/input";
import { CrayonNibIcon } from "./CrayonIcons";
import { taskOsFetch } from "../app-actions";

interface Props {
  readonly onCreated: () => void;
}

export function QuickPlanInitForm({ onCreated }: Props) {
  const [planId, setPlanId] = useState("misi-pertama");
  const [title, setTitle] = useState("Gambar Pertama");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleanId = planId.trim();
    const cleanTitle = title.trim();
    if (!cleanId || !cleanTitle) {
      setError("Isi ID buku dan judul dulu ya, Guru.");
      return;
    }
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await taskOsFetch("/api/plans/init", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ planId: cleanId, title: cleanTitle }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string; planId?: string };
      if (!res.ok) {
        setError(data.error === "PLAN_ALREADY_EXISTS" ? `Buku '${cleanId}' sudah ada!` : `Gagal (${data.error ?? res.status})`);
        return;
      }
      setSuccess(`Halaman baru '${cleanId}' resmi dibuka!`);
      onCreated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal membuka halaman baru");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      style={{ display: "flex", flexWrap: "wrap", gap: "0.45rem", alignItems: "center", marginTop: "0.6rem" }}
      aria-label="Buat halaman buku gambar baru"
    >
      <Input
        aria-label="ID Buku Gambar"
        placeholder="id-buku (misal: misi-pertama)"
        value={planId}
        onChange={(e) => setPlanId(e.target.value)}
        style={{ width: "12rem" }}
      />
      <Input
        aria-label="Judul Buku Gambar"
        placeholder="Judul rencana"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        style={{ width: "14rem" }}
      />
      <Button
        type="submit"
        size="sm"
        variant="magenta"
        disabled={busy}
        style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem" }}
      >
        <CrayonNibIcon size={14} />
        {busy ? "Membuka..." : "Buka Halaman Baru"}
      </Button>
      {error && <span role="alert" className="obs-card-meta" style={{ color: "var(--riot-magenta)" }}>{error}</span>}
      {success && <span role="status" className="obs-card-meta" style={{ color: "var(--riot-lime)" }}>{success}</span>}
    </form>
  );
}
