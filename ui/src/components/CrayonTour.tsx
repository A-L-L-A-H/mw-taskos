import { useState } from "react";
import { Button } from "@moonwitness/ui/components/button";
import mascotBuGuruUrl from "@moonwitness/assets/illustrations/crayon-pack/characters/mascot-bu-guru.webp";
import type { LegacyTabId } from "./observatory-shell/constants";

interface CrayonTourProps {
  readonly activeSwarmMembers: number;
  readonly workspaceCount: number;
  readonly onOpenTab: (tab: LegacyTabId) => void;
  readonly onDismiss: () => void;
}

const TOUR_STEPS = [
  {
    badge: "LANGKAH 1 / 3 · KENALAN DULU",
    title: "Halo Wali Kelas! Selamat datang di Buku Gambar 24 Crayon",
    body:
      "Kotak crayon kamu sekarang isinya sampai 24 coding agent & IDE (Qoder, WorkBuddy, Magpie, Claude, Codex, Gemini, dll). " +
      "TaskOS memastikan setiap crayon mewarnai DI DALAM GARIS (strict write-ownership) biar gak ada drama rebutan kertas atau file ketimpa!",
  },
  {
    badge: "LANGKAH 2 / 3 · ACTIVITY VIEW",
    title: "Cek Activity View & Tombol CLASH!!",
    body:
      "Di tab Activity View, kamu bisa lihat agen-agen beraksi kayak komik Persona-5 lengkap dengan HP Boss Kertas Raksasa, " +
      "peta buku, dan Coretan Live Kelas. Pencet tombol CLASH!! kapan saja buat tes tampilan!",
  },
  {
    badge: "LANGKAH 3 / 3 · ATURAN BINTANG 100",
    title: "Claim -> Warnai -> Cek Bu Guru -> Stempel Sah",
    body:
      "Mulai halaman pertama pakai `plan-taskos init`, bagi tugas lewat Meja Kerja (Flow Board), lalu verifikasi buktinya sebelum disegel Stempel Bintang 100. Gak ada laporan halu!",
  },
] as const;

export function CrayonTour({
  activeSwarmMembers,
  workspaceCount,
  onOpenTab,
  onDismiss,
}: CrayonTourProps) {
  const [step, setStep] = useState(0);
  const current = TOUR_STEPS[step] ?? TOUR_STEPS[0];
  const isLast = step === TOUR_STEPS.length - 1;

  return (
    <section
      aria-label="First-Run Crayon Tour"
      style={{
        margin: "0.75rem 0 1rem",
        padding: "1rem 1.25rem",
        borderRadius: "10px",
        border: "2px solid var(--riot-cyan, #22d3ee)",
        boxShadow: "4px 4px 0 var(--riot-shadow, #040509)",
        background: "var(--riot-card, rgba(15, 23, 42, 0.92))",
        color: "var(--riot-fg, #f8fafc)",
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "1rem",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "1rem", flex: "1 1 28rem" }}>
        <img
          src={mascotBuGuruUrl}
          alt="Bu Guru Crayon Mascot"
          style={{
            width: "68px",
            height: "68px",
            borderRadius: "10px",
            objectFit: "cover",
            border: "2px solid var(--riot-yellow, #ffe600)",
            flexShrink: 0,
          }}
        />
        <div>
          <div
            style={{
              fontFamily: "var(--mw-font-mono, monospace)",
              fontSize: "var(--riot-font-size-cap, 0.75rem)",
              letterSpacing: "var(--riot-letter-spacing-cap, 0.08em)",
              color: "var(--riot-cyan, #22d3ee)",
              marginBottom: "0.2rem",
              fontWeight: 700,
            }}
          >
            {current.badge} · {workspaceCount} KELAS · {activeSwarmMembers} CRAYON AKTIF
          </div>
          <div
            style={{
              display: "inline-block",
              fontWeight: 800,
              fontSize: "var(--riot-font-size-lg, 1rem)",
              background: "var(--riot-yellow, #ffe600)",
              color: "var(--riot-yellow-ink, #07080d)",
              padding: "0.12rem 0.45rem",
              borderRadius: "4px",
              marginBottom: "0.3rem",
            }}
          >
            {current.title}
          </div>
          <div style={{ fontSize: "var(--riot-font-size-base, 0.875rem)", lineHeight: 1.5 }}>{current.body}</div>
        </div>
      </div>

      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "center" }}>
        {step > 0 && (
          <Button size="sm" variant="outline" onClick={() => setStep((s) => Math.max(0, s - 1))}>
            Mundur
          </Button>
        )}
        <Button
          size="sm"
          variant="magenta"
          onClick={() => {
            onOpenTab("riot");
            onDismiss();
          }}
        >
          Buka Activity View
        </Button>
        {!isLast ? (
          <Button size="sm" variant="default" onClick={() => setStep((s) => Math.min(TOUR_STEPS.length - 1, s + 1))}>
            Lanjut -&gt;
          </Button>
        ) : (
          <Button size="sm" variant="default" onClick={onDismiss}>
            Siap, Bu Guru! (Mulai)
          </Button>
        )}
        <Button size="sm" variant="outline" onClick={onDismiss}>
          Lewati
        </Button>
      </div>
    </section>
  );
}
